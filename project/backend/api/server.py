import os
import json
import asyncio
import threading
import copy
from typing import Optional
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, FileResponse
from pydantic import BaseModel
import pandas as pd

from backend.utils.logger import setup_logger, get_ws_handler, get_progress_handler
from backend.utils.config import AppConfig, SolverConfig, CostConfig, DataOverrides
from backend.utils.data_loader import DataLoader
from backend.utils.exporter import ExcelExporter
from backend.utils.validator import validate_solution
from backend.models.solver import MTSOptimizer

app = FastAPI(title="MTS选址运营优化系统")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 全局状态
DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "data")
OUTPUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "output")

_config = AppConfig()
_solve_thread: Optional[threading.Thread] = None
_solving = False
_results = {}
_validation = {}
_loaded_data = {}
_optimizer: Optional[MTSOptimizer] = None

logger = setup_logger(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "logs"))


def _clone_data_for_runtime(data: dict) -> dict:
    runtime = {}
    for key, val in data.items():
        if hasattr(val, "copy"):
            try:
                runtime[key] = val.copy(deep=True)
                continue
            except TypeError:
                runtime[key] = val.copy()
                continue
        if isinstance(val, dict):
            runtime[key] = copy.deepcopy(val)
        elif isinstance(val, list):
            runtime[key] = list(val)
        else:
            runtime[key] = copy.deepcopy(val)
    return runtime


def _extract_rows(payload) -> list[dict]:
    if payload is None:
        return []
    if isinstance(payload, list):
        return [r for r in payload if isinstance(r, dict)]
    if isinstance(payload, dict):
        if isinstance(payload.get("rows"), list):
            return [r for r in payload["rows"] if isinstance(r, dict)]
        if isinstance(payload.get("data"), list):
            return [r for r in payload["data"] if isinstance(r, dict)]
        if all(isinstance(v, dict) for v in payload.values()):
            return list(payload.values())
    return []


def _extract_map(payload) -> dict:
    if payload is None:
        return {}
    if isinstance(payload, dict):
        if isinstance(payload.get("map"), dict):
            return payload["map"]
        if isinstance(payload.get("data"), dict):
            return payload["data"]
        if "rows" in payload or "data" in payload:
            rows = _extract_rows(payload)
            map_obj = {}
            for r in rows:
                key = r.get("key")
                val = r.get("value")
                if key is not None:
                    map_obj[str(key)] = val
            if map_obj:
                return map_obj
        return payload
    return {}


def _rows_df(payload, expected_cols: list[str]) -> pd.DataFrame:
    rows = _extract_rows(payload)
    if not rows:
        return pd.DataFrame(columns=expected_cols)
    df = pd.DataFrame(rows)
    for col in expected_cols:
        if col not in df.columns:
            df[col] = None
    return df[expected_cols]


def _apply_data_overrides(data: dict, overrides: DataOverrides) -> dict:
    runtime = _clone_data_for_runtime(data)
    ov = overrides.model_dump(exclude_none=True)
    if not ov:
        return runtime

    if "transport_distances" in ov:
        td = _rows_df(ov["transport_distances"], ["factory", "center", "distance"])
        if not td.empty:
            td["distance"] = pd.to_numeric(td["distance"], errors="coerce").fillna(0.0)
            runtime["transport_distances"] = td

    if "transport_times" in ov:
        tt = _rows_df(ov["transport_times"], ["factory", "center", "transport_days"])
        if not tt.empty:
            tt["transport_days"] = pd.to_numeric(tt["transport_days"], errors="coerce").fillna(0).astype(int)
            runtime["transport_times"] = tt

    if "delivery_times" in ov:
        dt = _rows_df(ov["delivery_times"], ["center", "city", "delivery_days"])
        if not dt.empty:
            dt["delivery_days"] = pd.to_numeric(dt["delivery_days"], errors="coerce").fillna(999).astype(int)
            runtime["delivery_times"] = dt

    if "lease_costs" in ov:
        lm = _extract_map(ov["lease_costs"])
        if lm:
            runtime["lease_costs"] = {str(k): float(v) for k, v in lm.items()}

    if "holding_costs" in ov:
        hc = _rows_df(ov["holding_costs"], ["center", "product", "holding_cost"])
        if not hc.empty:
            hc["holding_cost"] = pd.to_numeric(hc["holding_cost"], errors="coerce").fillna(0.0)
            runtime["holding_costs"] = hc

    if "vehicle_costs" in ov or "vehicle_fixed_costs" in ov or "vehicle_capacities" in ov:
        vp = runtime.get("vehicle_params")
        if vp is not None and hasattr(vp, "copy"):
            vp = vp.copy()
            unit_map = _extract_map(ov.get("vehicle_costs"))
            fixed_map = _extract_map(ov.get("vehicle_fixed_costs"))
            cap_map = _extract_map(ov.get("vehicle_capacities"))
            if unit_map:
                vp["unit_cost"] = vp.apply(lambda r: float(unit_map.get(str(r["vehicle"]), r["unit_cost"])), axis=1)
            if fixed_map:
                vp["fixed_cost"] = vp.apply(lambda r: float(fixed_map.get(str(r["vehicle"]), r["fixed_cost"])), axis=1)
            if cap_map:
                vp["capacity"] = vp.apply(lambda r: float(cap_map.get(str(r["vehicle"]), r["capacity"])), axis=1)
            runtime["vehicle_params"] = vp

    if "order_deadlines" in ov:
        dm = _extract_map(ov["order_deadlines"])
        if dm:
            runtime["delivery_deadlines"] = {str(k): int(v) for k, v in dm.items()}

    if "delivery_coords" in ov:
        dc = _rows_df(ov["delivery_coords"], ["city", "lng", "lat"])
        if not dc.empty:
            dc["lng"] = pd.to_numeric(dc["lng"], errors="coerce").fillna(0.0)
            dc["lat"] = pd.to_numeric(dc["lat"], errors="coerce").fillna(0.0)
            runtime["delivery_coords"] = dc

    return runtime


@app.on_event("startup")
async def on_startup():
    loop = asyncio.get_running_loop()
    get_ws_handler().set_loop(loop)
    get_progress_handler().set_loop(loop)


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.get("/api/config")
async def get_config():
    """获取当前配置"""
    return _config.model_dump()


@app.post("/api/config")
async def update_config(config: AppConfig):
    """更新配置"""
    global _config
    _config = config
    logger.info(f"配置已更新: P={config.solver.max_centers}, 压单={config.solver.max_backlog_days}天")
    return {"status": "ok", "config": _config.model_dump()}


@app.post("/api/config/solver")
async def update_solver_config(cfg: SolverConfig):
    """单独更新求解器参数"""
    global _config
    _config.solver = cfg
    logger.info(f"求解参数已更新: P={cfg.max_centers}")
    return {"status": "ok"}


@app.post("/api/config/cost")
async def update_cost_config(cfg: CostConfig):
    """单独更新计费参数"""
    global _config
    _config.cost = cfg
    logger.info(f"计费参数已更新: 区间计费={cfg.use_interval_pricing}")
    return {"status": "ok"}


@app.get("/api/data/summary")
async def get_data_summary():
    """获取已加载数据摘要"""
    global _loaded_data
    if not _loaded_data:
        try:
            loader = DataLoader(DATA_DIR)
            _loaded_data = loader.load_all()
        except Exception as e:
            return JSONResponse(status_code=500, content={"error": str(e)})

    summary = {}
    for key, val in _loaded_data.items():
        if isinstance(val, list):
            summary[key] = {"type": "list", "count": len(val), "sample": val[:5]}
        elif hasattr(val, "shape"):
            summary[key] = {
                "type": "dataframe",
                "rows": int(val.shape[0]),
                "columns": list(val.columns) if hasattr(val, "columns") else [],
            }
        elif isinstance(val, dict):
            summary[key] = {"type": "dict", "count": len(val)}
    return summary


@app.get("/api/data/table/{table_name}")
async def get_data_table(table_name: str):
    """获取指定数据表内容（供前端编辑）"""
    global _loaded_data
    if not _loaded_data:
        loader = DataLoader(DATA_DIR)
        _loaded_data = loader.load_all()

    if table_name not in _loaded_data:
        return JSONResponse(status_code=404, content={"error": f"表 {table_name} 不存在"})

    val = _loaded_data[table_name]
    if hasattr(val, "to_dict"):
        return {"data": val.reset_index().to_dict(orient="records")}
    elif isinstance(val, list):
        return {"data": val}
    elif isinstance(val, dict):
        return {"data": val}
    return {"data": str(val)}


@app.post("/api/data/table/{table_name}")
async def update_data_table(table_name: str, payload: dict):
    """前端直接更新数据表"""
    global _loaded_data
    import pandas as pd

    if table_name not in _loaded_data:
        return JSONResponse(status_code=404, content={"error": f"表 {table_name} 不存在"})

    data = payload.get("data", [])
    if isinstance(_loaded_data[table_name], list):
        _loaded_data[table_name] = data
    elif isinstance(_loaded_data[table_name], dict):
        _loaded_data[table_name] = data
    else:
        _loaded_data[table_name] = pd.DataFrame(data)

    logger.info(f"数据表[{table_name}]已通过前端更新")
    return {"status": "ok"}


@app.post("/api/data/upload")
async def upload_data(file: UploadFile = File(...)):
    """上传数据文件替换"""
    save_path = os.path.join(DATA_DIR, file.filename)
    content = await file.read()
    with open(save_path, "wb") as f:
        f.write(content)

    # 重新加载数据
    global _loaded_data
    loader = DataLoader(DATA_DIR)
    _loaded_data = loader.load_all()
    logger.info(f"数据文件已上传并重新加载: {file.filename}")
    return {"status": "ok", "filename": file.filename}


@app.post("/api/solve/start")
async def start_solve():
    """启动求解"""
    global _solve_thread, _solving, _results, _loaded_data, _validation

    if _solving:
        return JSONResponse(status_code=400, content={"error": "求解正在进行中"})
    _validation = {}

    if not _loaded_data:
        loader = DataLoader(DATA_DIR)
        _loaded_data = loader.load_all()

    def run_solver():
        global _solving, _results, _optimizer, _validation
        _solving = True
        try:
            runtime_data = _apply_data_overrides(_loaded_data, _config.data_overrides)
            override_keys = list(_config.data_overrides.model_dump(exclude_none=True).keys())
            if override_keys:
                logger.info(f"本轮求解启用主数据覆盖: {', '.join(override_keys)}")

            _optimizer = MTSOptimizer(runtime_data, _config.solver, _config.cost)
            _results = _optimizer.solve()
            _validation = validate_solution(
                data=runtime_data,
                results=_results,
                solver_cfg=_config.solver.model_dump(),
            )
            logger.info(
                f"结果校验: ok={_validation.get('ok')}, "
                f"errors={len(_validation.get('errors', []))}, "
                f"warnings={len(_validation.get('warnings', []))}"
            )

            exporter = ExcelExporter(OUTPUT_DIR)
            exporter.export_all(_results)
        except Exception as e:
            logger.error(f"求解异常: {e}")
            import traceback
            logger.error(traceback.format_exc())
        finally:
            _solving = False
            _optimizer = None

    _solve_thread = threading.Thread(target=run_solver, daemon=True)
    _solve_thread.start()
    logger.info("求解任务已启动")
    return {"status": "started"}


@app.post("/api/solve/pause")
async def pause_solve():
    """暂停求解"""
    global _optimizer
    if not _solving or _optimizer is None:
        return JSONResponse(status_code=400, content={"error": "当前没有正在运行的求解任务"})
    _optimizer.pause()
    return {"status": "paused"}


@app.post("/api/solve/resume")
async def resume_solve():
    """继续求解"""
    global _optimizer
    if not _solving or _optimizer is None:
        return JSONResponse(status_code=400, content={"error": "当前没有正在运行的求解任务"})
    _optimizer.resume()
    return {"status": "resumed"}


@app.post("/api/solve/stop")
async def stop_solve():
    """停止求解"""
    global _optimizer
    if not _solving or _optimizer is None:
        return JSONResponse(status_code=400, content={"error": "当前没有正在运行的求解任务"})
    _optimizer.stop()
    return {"status": "stopped"}


@app.get("/api/solve/status")
async def solve_status():
    """查询求解状态"""
    progress = get_progress_handler()._progress
    return {
        "solving": _solving,
        **progress,
    }


@app.get("/api/solve/results")
async def solve_results():
    """获取求解结果"""
    visible_results = _results
    if not visible_results and _optimizer is not None and getattr(_optimizer, "results", None):
        visible_results = _optimizer.results
    if not visible_results:
        return {
            "status": "pending",
            "solving": _solving,
            "message": "求解进行中，结果尚未就绪",
            "costs": {"W1": 0, "W2": 0, "W3": 0, "W4": 0, "total": 0},
            "location_count": 0,
            "allocation_count": 0,
            "fulfillment_count": 0,
            "inventory_count": 0,
            "elapsed_seconds": 0,
            "selected_centers": [],
            "optimality": {},
            "factory_usage_counts": {},
            "unused_factories": [],
            "transfer_plan": [],
            "fulfillment": [],
            "validation": _validation,
        }

    factories = []
    if "factories" in _loaded_data and hasattr(_loaded_data["factories"], "iterrows"):
        factories = [str(r.get("factory")) for _, r in _loaded_data["factories"].iterrows()]

    transfer_plan = []
    transfer_map = {}
    for row in visible_results.get("allocation_plan", []):
        key = (row.get("工厂"), row.get("物流配送中心"))
        if key not in transfer_map:
            transfer_map[key] = 0.0
        transfer_map[key] += float(row.get("总配送量", 0) or 0)
    for (factory, center), qty in transfer_map.items():
        transfer_plan.append({
            "factory": factory,
            "center": center,
            "quantity": round(qty, 2),
        })

    fulfillment_routes = []
    for row in visible_results.get("fulfillment_plan", []):
        fulfillment_routes.append({
            "center": row.get("物流配送中心"),
            "city": row.get("收货城市"),
            "quantity": row.get("配送量", 0),
        })

    return {
        "costs": visible_results.get("costs", {}),
        "status": visible_results.get("status", "ready"),
        "location_count": len(visible_results.get("location_decision", [])),
        "allocation_count": len(visible_results.get("allocation_plan", [])),
        "fulfillment_count": len(visible_results.get("fulfillment_plan", [])),
        "inventory_count": len(visible_results.get("inventory_monitor", [])),
        "elapsed_seconds": visible_results.get("elapsed_seconds", 0),
        "rounds": visible_results.get("rounds", 0),
        "solution_type": visible_results.get("solution_type", ""),
        "is_feasible": visible_results.get("is_feasible", True),
        "unassigned_orders": visible_results.get("unassigned_orders", 0),
        "time_violations": visible_results.get("time_violations", 0),
        "unfulfilled_count": visible_results.get("unfulfilled_count", 0),
        "selected_centers": visible_results.get("selected_centers", []),
        "optimality": visible_results.get("optimality", {}),
        "interval_pricing_stats": visible_results.get("interval_pricing_stats", {}),
        "factory_usage_counts": visible_results.get("factory_usage_counts", {}),
        "unused_factories": visible_results.get("unused_factories", []),
        "factories": factories,
        "transfer_plan": transfer_plan,
        "fulfillment": fulfillment_routes,
        "validation": _validation,
    }


@app.get("/api/solve/validation")
async def solve_validation():
    """获取结果校验信息"""
    if not _results:
        return {"status": "pending", "ok": False, "errors": [], "warnings": [], "metrics": {}}
    return _validation or {"ok": False, "errors": ["暂无校验结果"], "warnings": [], "metrics": {}}


@app.get("/api/solve/results/{table}")
async def get_result_table(table: str):
    """获取指定结果表数据"""
    mapping = {
        "location": "location_decision",
        "allocation": "allocation_plan",
        "fulfillment": "fulfillment_plan",
        "inventory": "inventory_monitor",
    }
    key = mapping.get(table)
    visible_results = _results
    if not visible_results and _optimizer is not None and getattr(_optimizer, "results", None):
        visible_results = _optimizer.results
    if not key:
        return JSONResponse(status_code=404, content={"error": f"结果表 {table} 不存在"})
    if not visible_results or key not in visible_results:
        return {"status": "pending", "data": []}
    return {"status": visible_results.get("status", "ready"), "data": visible_results[key]}


@app.get("/api/output/download/{filename}")
async def download_output(filename: str):
    """下载输出文件"""
    path = os.path.join(OUTPUT_DIR, filename)
    if not os.path.exists(path):
        return JSONResponse(status_code=404, content={"error": "文件不存在"})
    return FileResponse(path, filename=filename)


@app.get("/api/output/list")
async def list_outputs():
    """列出所有输出文件"""
    if not os.path.exists(OUTPUT_DIR):
        return {"files": []}
    files = [f for f in os.listdir(OUTPUT_DIR) if f.endswith(".xlsx")]
    return {"files": files}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    """WebSocket连接，推送日志和进度"""
    await ws.accept()
    ws_handler = get_ws_handler()
    progress_handler = get_progress_handler()
    ws_handler.add_connection(ws)
    progress_handler.add_connection(ws)
    logger.info("前端WebSocket已连接")

    try:
        while True:
            data = await ws.receive_text()
            msg = json.loads(data)
            if msg.get("type") == "ping":
                await ws.send_json({"type": "pong"})
    except WebSocketDisconnect:
        ws_handler.remove_connection(ws)
        progress_handler.remove_connection(ws)
        logger.info("前端WebSocket已断开")
    except Exception:
        ws_handler.remove_connection(ws)
        progress_handler.remove_connection(ws)
