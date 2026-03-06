import sys
import os
import subprocess
import signal

PROJECT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, PROJECT_DIR)

BACKEND_PORT = 10002
FRONTEND_PORT = 10003


def start_backend():
    """启动后端服务"""
    import uvicorn
    from backend.utils.logger import setup_logger

    setup_logger(os.path.join(PROJECT_DIR, "logs"))
    uvicorn.run(
        "backend.api.server:app",
        host="0.0.0.0",
        port=BACKEND_PORT,
        reload=False,
        log_level="info",
    )


def start_frontend():
    """启动前端服务"""
    frontend_dir = os.path.join(PROJECT_DIR, "frontend")
    if not os.path.exists(os.path.join(frontend_dir, "node_modules")):
        print("[INFO] 安装前端依赖...")
        subprocess.run(["pnpm", "install"], cwd=frontend_dir, check=True)
    print(f"[INFO] 前端启动中, 端口={FRONTEND_PORT}")
    subprocess.run(
        ["pnpm", "dev", "--port", str(FRONTEND_PORT)],
        cwd=frontend_dir,
    )


def start_solver():
    """仅运行求解（不启动服务）"""
    from backend.utils.logger import setup_logger
    from backend.utils.data_loader import DataLoader
    from backend.utils.config import SolverConfig, CostConfig
    from backend.utils.exporter import ExcelExporter
    from backend.models.solver import MTSOptimizer

    setup_logger(os.path.join(PROJECT_DIR, "logs"))

    data_dir = os.path.join(PROJECT_DIR, "data")
    output_dir = os.path.join(PROJECT_DIR, "output")

    loader = DataLoader(data_dir)
    data = loader.load_all()

    optimizer = MTSOptimizer(data, SolverConfig(), CostConfig())
    results = optimizer.solve()

    exporter = ExcelExporter(output_dir)
    exporter.export_all(results)
    print(f"[INFO] 求解完成, 总成本={results['costs']['total']}元")


def start_all():
    """启动全部（后端+前端）"""
    import threading

    backend_thread = threading.Thread(target=start_backend, daemon=True)
    backend_thread.start()
    print(f"[INFO] 后端已启动, 端口={BACKEND_PORT}")

    try:
        start_frontend()
    except KeyboardInterrupt:
        print("[INFO] 系统关闭")


def main():
    if len(sys.argv) < 2:
        print("用法: python main.py <命令>")
        print("  all      - 启动全部（后端+前端）")
        print("  backend  - 仅启动后端")
        print("  frontend - 仅启动前端")
        print("  solver   - 仅运行求解")
        sys.exit(1)

    cmd = sys.argv[1].lower()
    if cmd == "all":
        start_all()
    elif cmd == "backend":
        start_backend()
    elif cmd == "frontend":
        start_frontend()
    elif cmd == "solver":
        start_solver()
    else:
        print(f"未知命令: {cmd}")
        sys.exit(1)


if __name__ == "__main__":
    main()
