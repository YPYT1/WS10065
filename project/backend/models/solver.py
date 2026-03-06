import math
import random
import time
import threading
import pandas as pd
from typing import Dict, Any, List, Optional, Tuple
from itertools import combinations
from backend.utils.logger import get_logger, get_progress_handler
from backend.utils.config import SolverConfig, CostConfig, IntervalRule


def haversine(lat1, lng1, lat2, lng2):
    r = 6371
    lat1, lng1, lat2, lng2 = map(math.radians, [lat1, lng1, lat2, lng2])
    dlat = lat2 - lat1
    dlng = lng2 - lng1
    a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlng / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


class MTSOptimizer:
    def __init__(self, data: Dict[str, Any], solver_cfg: SolverConfig, cost_cfg: CostConfig):
        self.data = data
        self.cfg = solver_cfg
        self.cost_cfg = cost_cfg
        self.log = get_logger()
        self.progress = get_progress_handler()
        self.results = {}
        self._pause_event = threading.Event()
        self._pause_event.set()
        self._stop_event = threading.Event()
        self._interval_match_count: Dict[str, int] = {}
        self._transport_cost_calls = 0

    def _combo_key(self, combo: List[str]) -> tuple[str, ...]:
        return tuple(combo)

    def _build_refine_profile(self, pass_idx: int, combo_idx: int) -> Dict[str, Any]:
        seed = pass_idx * 1009 + combo_idx * 97 + len(self.data.get("centers", []))
        rng = random.Random(seed)
        return {
            "name": f"pass-{pass_idx}-combo-{combo_idx + 1}",
            "seed": seed,
            "reorder_factor": round(1.25 + rng.random() * 1.1, 3),
            "center_time_bias": round(10 + rng.random() * 120, 3),
            "factory_time_bias": round(rng.random() * 60, 3),
            "inventory_guard_bias": round(rng.random() * 180, 3),
            "center_choice_top_k": int(rng.choice([1, 2, 3])),
            "factory_choice_top_k": int(rng.choice([1, 2])),
            "city_priority": rng.choice(["deadline", "demand_desc", "cost"]),
        }

    def _select_vehicle_plan(
        self,
        vehicle_params: pd.DataFrame,
        quantity_ton: float,
        distance_km: float,
        force_full_truck: bool,
    ) -> Dict[str, Any]:
        quantity = max(float(quantity_ton), 0.0)
        best_option: Optional[Dict[str, Any]] = None
        for _, row in vehicle_params.iterrows():
            capacity = max(float(row["capacity"]), 0.0)
            if capacity <= 0:
                continue

            trips = max(1, int(math.ceil(quantity / capacity)))
            full_trips = int(math.floor(quantity / capacity))
            remainder = max(quantity - full_trips * capacity, 0.0)
            total_cost = 0.0

            if force_full_truck:
                per_trip_cost = self._calc_transport_cost(
                    unit_cost=float(row["unit_cost"]),
                    fixed_cost=float(row["fixed_cost"]),
                    quantity_ton=capacity,
                    distance_km=distance_km,
                )
                total_cost = trips * per_trip_cost
                delivered_qty = trips * capacity
            else:
                if full_trips > 0:
                    total_cost += full_trips * self._calc_transport_cost(
                        unit_cost=float(row["unit_cost"]),
                        fixed_cost=float(row["fixed_cost"]),
                        quantity_ton=capacity,
                        distance_km=distance_km,
                    )
                if remainder > 0 or full_trips == 0:
                    trip_qty = remainder if remainder > 0 else min(quantity, capacity)
                    total_cost += self._calc_transport_cost(
                        unit_cost=float(row["unit_cost"]),
                        fixed_cost=float(row["fixed_cost"]),
                        quantity_ton=trip_qty,
                        distance_km=distance_km,
                    )
                delivered_qty = quantity

            option = {
                "vehicle": str(row["vehicle"]),
                "capacity": capacity,
                "trips": trips,
                "total_cost": round(total_cost, 6),
                "delivered_qty": round(delivered_qty, 6),
            }
            if best_option is None:
                best_option = option
                continue

            if (option["total_cost"], option["trips"], option["capacity"], option["vehicle"]) < (
                best_option["total_cost"],
                best_option["trips"],
                best_option["capacity"],
                best_option["vehicle"],
            ):
                best_option = option

        if best_option is None:
            fallback = vehicle_params.iloc[0]
            best_option = {
                "vehicle": str(fallback["vehicle"]),
                "capacity": max(float(fallback["capacity"]), quantity, 1.0),
                "trips": 1,
                "total_cost": self._calc_transport_cost(
                    unit_cost=float(fallback["unit_cost"]),
                    fixed_cost=float(fallback["fixed_cost"]),
                    quantity_ton=max(quantity, 1.0),
                    distance_km=distance_km,
                ),
                "delivered_qty": quantity,
            }
        return best_option

    def _refresh_best_snapshot(
        self,
        best_combo: List[str],
        best_operation: Optional[Dict[str, Any]],
        best_total: float,
        done_rounds: int,
        total_combo_space: int,
        feasible_combo_count: int,
        chosen_type: str,
        start_time: float,
        refine_passes_completed: int,
    ) -> None:
        if best_operation is None:
            return
        self.results = {
            "selected_centers": best_combo,
            "location_decision": [
                {"租用配送中心": c, "日租金": self.data["lease_costs"].get(c, 0)} for c in best_combo
            ],
            **best_operation,
            "elapsed_seconds": round(time.time() - start_time, 1),
            "rounds": done_rounds,
            "solution_type": chosen_type,
            "status": "running",
            "optimality": {
                "combo_search_space": total_combo_space,
                "combo_evaluated": total_combo_space,
                "feasible_combo_count": feasible_combo_count,
                "global_combo_optimal": refine_passes_completed == 0,
                "refine_passes_completed": refine_passes_completed,
                "best_feasible_cost": round(best_total, 2),
            },
        }

    def pause(self):
        self._pause_event.clear()
        self.log.info("求解已暂停")
        self.progress.update_progress(stage="已暂停")

    def resume(self):
        self._pause_event.set()
        self.log.info("求解已恢复")

    def stop(self):
        self._stop_event.set()
        self._pause_event.set()
        self.log.info("求解已停止")

    def _check_control(self) -> bool:
        if self._stop_event.is_set():
            return False
        self._pause_event.wait()
        return not self._stop_event.is_set()

    def _elapsed_seconds(self, start_time: float) -> float:
        return round(time.time() - start_time, 1)

    def _percent_with_time(self, fallback_percent: int, elapsed_seconds: float) -> int:
        pct = max(0, min(int(fallback_percent), 99))
        if self.cfg.optimize_until_time_limit and self.cfg.solve_time_limit > 0:
            by_time = int(min(99, (elapsed_seconds / self.cfg.solve_time_limit) * 99))
            pct = max(pct, by_time)
        return pct

    def _emit_progress(self, start_time: float, **kwargs):
        elapsed = self._elapsed_seconds(start_time)
        if kwargs.get("phase") == "completed":
            kwargs["percent"] = 100
        elif "percent" in kwargs:
            kwargs["percent"] = self._percent_with_time(kwargs["percent"], elapsed)
        kwargs["elapsed_seconds"] = elapsed
        self.progress.update_progress(**kwargs)

    def _all_center_combos(self) -> List[List[str]]:
        centers = self.data["centers"]
        p = min(max(int(self.cfg.max_centers), 1), len(centers))
        combos: List[List[str]] = []
        for k in range(1, p + 1):
            combos.extend([list(c) for c in combinations(centers, k)])
        return combos

    def _match_interval_rule(self, distance_km: float, quantity_ton: float) -> Optional[Tuple[int, IntervalRule]]:
        if not self.cost_cfg.use_interval_pricing or not self.cost_cfg.interval_rules:
            return None
        for idx, rule in enumerate(self.cost_cfg.interval_rules):
            min_d = max(float(rule.min_distance_km), 0.0)
            max_d = float(rule.max_distance_km) if rule.max_distance_km is not None else float("inf")
            min_q = max(float(rule.min_quantity_ton), 0.0)
            max_q = float(rule.max_quantity_ton) if rule.max_quantity_ton is not None else float("inf")
            if min_d <= distance_km < max_d and min_q <= quantity_ton < max_q:
                return idx, rule
        return None

    def _calc_transport_cost(self, unit_cost: float, fixed_cost: float, quantity_ton: float, distance_km: float) -> float:
        self._transport_cost_calls += 1
        matched = self._match_interval_rule(distance_km=distance_km, quantity_ton=quantity_ton)
        if matched is None:
            return unit_cost * quantity_ton * distance_km + fixed_cost
        idx, rule = matched
        rule_name = rule.note.strip() or "未命名规则"
        rule_key = f"#{idx + 1}:{rule_name}"
        self._interval_match_count[rule_key] = self._interval_match_count.get(rule_key, 0) + 1
        adj_unit = unit_cost * max(float(rule.unit_cost_multiplier), 0.0)
        adj_fixed = fixed_cost * max(float(rule.fixed_cost_multiplier), 0.0)
        return adj_unit * quantity_ton * distance_km + adj_fixed

    def _build_interval_pricing_stats(self) -> Dict[str, Any]:
        enabled = bool(self.cost_cfg.use_interval_pricing)
        rules = self.cost_cfg.interval_rules or []
        total_matched = int(sum(self._interval_match_count.values()))
        total_calls = int(self._transport_cost_calls)
        rule_hits = []

        for idx, rule in enumerate(rules):
            rule_name = rule.note.strip() or "未命名规则"
            rule_key = f"#{idx + 1}:{rule_name}"
            hits = int(self._interval_match_count.get(rule_key, 0))
            rule_hits.append({
                "rule_index": idx + 1,
                "rule_name": rule_name,
                "hits": hits,
                "min_distance_km": float(rule.min_distance_km),
                "max_distance_km": float(rule.max_distance_km) if rule.max_distance_km is not None else None,
                "min_quantity_ton": float(rule.min_quantity_ton),
                "max_quantity_ton": float(rule.max_quantity_ton) if rule.max_quantity_ton is not None else None,
                "unit_cost_multiplier": float(rule.unit_cost_multiplier),
                "fixed_cost_multiplier": float(rule.fixed_cost_multiplier),
            })

        return {
            "enabled": enabled,
            "total_transport_cost_calls": total_calls,
            "matched_calls": total_matched,
            "match_rate": round((total_matched / total_calls) if total_calls > 0 else 0.0, 4),
            "rule_hits": rule_hits,
        }

    def solve(self) -> Dict[str, Any]:
        start = time.time()
        self._interval_match_count = {}
        self._transport_cost_calls = 0
        self.log.info("========== 求解开始 ==========")
        self._emit_progress(start, phase="solving", stage="初始化", percent=0)

        self._emit_progress(start, stage="选址决策", percent=5)
        selected_centers = self._solve_location(start_time=start)

        all_combos = self._all_center_combos()
        candidate_combos = [selected_centers] + [c for c in all_combos if c != selected_centers]
        total_combo_space = len(all_combos)
        best_feasible_combo = selected_centers
        best_feasible_operation: Optional[Dict[str, Any]] = None
        best_feasible_total = float("inf")
        best_any_combo = selected_centers
        best_any_operation: Optional[Dict[str, Any]] = None
        best_any_total = float("inf")
        combo_history: List[Dict[str, Any]] = []
        combo_best_map: Dict[tuple[str, ...], Dict[str, Any]] = {}

        done_rounds = 0
        total_rounds = len(candidate_combos)

        # 第一阶段：全组合完整枚举，拿到可行全局最优
        for combo_idx, combo in enumerate(candidate_combos):
            if not self._check_control():
                break
            round_idx = combo_idx + 1
            done_rounds = round_idx
            self.log.info(f"运营优化第{round_idx}轮: 使用中心组合 {combo}")
            operation_result = self._simulate_operations(
                selected_centers=combo,
                start_time=start,
                round_idx=round_idx,
                combo_index=combo_idx,
                total_combos=total_rounds,
            )
            total_cost = float(operation_result["costs"]["total"])
            is_feasible = bool(operation_result.get("is_feasible", False))
            combo_history.append({
                "combo": combo,
                "cost": total_cost,
                "is_feasible": is_feasible,
                "operation": operation_result,
            })
            combo_best_map[self._combo_key(combo)] = {
                "combo": combo,
                "cost": total_cost,
                "is_feasible": is_feasible,
                "operation": operation_result,
            }

            if total_cost < best_any_total:
                best_any_total = total_cost
                best_any_combo = combo
                best_any_operation = operation_result

            if is_feasible and total_cost < best_feasible_total:
                best_feasible_total = total_cost
                best_feasible_combo = combo
                best_feasible_operation = operation_result
                feasible_so_far = sum(1 for h in combo_history if h["is_feasible"])
                self._refresh_best_snapshot(
                    best_combo=best_feasible_combo,
                    best_operation=best_feasible_operation,
                    best_total=best_feasible_total,
                    done_rounds=done_rounds,
                    total_combo_space=total_combo_space,
                    feasible_combo_count=feasible_so_far,
                    chosen_type="求解中最佳可行解",
                    start_time=start,
                    refine_passes_completed=0,
                )
                self.log.info(
                    f"发现更优可行解: 第{round_idx}轮, 总成本={best_feasible_total:.2f}元, 中心={best_feasible_combo}"
                )
            elif is_feasible:
                self.log.info(f"第{round_idx}轮完成(可行), 总成本={total_cost:.2f}元")
            else:
                self.log.warning(
                    f"第{round_idx}轮完成(不可行), 总成本={total_cost:.2f}元, "
                    f"未分配订单={operation_result.get('unassigned_orders', 0)}, "
                    f"时效违规={operation_result.get('time_violations', 0)}, "
                    f"未履约={operation_result.get('unfulfilled_count', 0)}"
                )

        # 第二阶段：时限内持续优化（仅在可行候选池内循环）
        feasible_combo_count = sum(1 for h in combo_history if h["is_feasible"])
        self.log.info(
            f"全组合阶段完成: 已评估{len(combo_history)}/{total_combo_space}组, 可行{feasible_combo_count}组"
        )

        run_refine = self.cfg.optimize_until_time_limit and self.cfg.solve_time_limit > 0
        refine_passes_completed = 0
        if run_refine and self._check_control():
            elapsed = time.time() - start
            if elapsed < self.cfg.solve_time_limit:
                avg_combo_seconds = elapsed / max(len(combo_history), 1)
                est_full_pass_seconds = avg_combo_seconds * max(len(candidate_combos), 1)
                self.log.info(
                    f"进入持续优化阶段: 目标时长={self.cfg.solve_time_limit}s, "
                    f"当前已耗时={elapsed:.1f}s, 预计单轮全组合复评约{est_full_pass_seconds:.1f}s"
                )
                if best_feasible_operation is not None:
                    self.log.info(
                        f"全局组合最优已找到: 成本={best_feasible_total:.2f}元, "
                        "进入时限内稳健优化阶段"
                    )

                while self._check_control():
                    elapsed = time.time() - start
                    remaining = self.cfg.solve_time_limit - elapsed
                    if remaining <= 0:
                        break
                    if remaining < max(est_full_pass_seconds * 0.9, avg_combo_seconds):
                        self.log.info(
                            f"剩余时长不足以完成下一轮全组合复评: 剩余{remaining:.1f}s, "
                            f"预计需要{est_full_pass_seconds:.1f}s"
                        )
                        break

                    next_pass = refine_passes_completed + 1
                    pass_improve_count = 0
                    pass_start = time.time()
                    self.log.info(f"持续优化第{next_pass}轮开始: 对全部{len(candidate_combos)}个组合进行复评")
                    for combo_idx, combo in enumerate(candidate_combos):
                        if not self._check_control():
                            break
                        elapsed = time.time() - start
                        if elapsed >= self.cfg.solve_time_limit:
                            break

                        round_idx = done_rounds + 1
                        done_rounds = round_idx
                        profile = self._build_refine_profile(next_pass, combo_idx)
                        operation_result = self._simulate_operations(
                            selected_centers=combo,
                            start_time=start,
                            round_idx=round_idx,
                            combo_index=combo_idx,
                            total_combos=len(candidate_combos),
                            refine_profile=profile,
                        )
                        total_cost = float(operation_result["costs"]["total"])
                        is_feasible = bool(operation_result.get("is_feasible", False))
                        combo_key = self._combo_key(combo)
                        previous = combo_best_map.get(combo_key)
                        previous_cost = float(previous["cost"]) if previous else float("inf")

                        if previous is None or total_cost < previous_cost:
                            combo_best_map[combo_key] = {
                                "combo": combo,
                                "cost": total_cost,
                                "is_feasible": is_feasible,
                                "operation": operation_result,
                            }
                            pass_improve_count += 1

                        if total_cost < best_any_total:
                            best_any_total = total_cost
                            best_any_combo = combo
                            best_any_operation = operation_result

                        if is_feasible and total_cost < best_feasible_total:
                            best_feasible_total = total_cost
                            best_feasible_combo = combo
                            best_feasible_operation = operation_result
                            self._refresh_best_snapshot(
                                best_combo=best_feasible_combo,
                                best_operation=best_feasible_operation,
                                best_total=best_feasible_total,
                                done_rounds=done_rounds,
                                total_combo_space=total_combo_space,
                                feasible_combo_count=feasible_combo_count,
                                chosen_type="持续优化中最佳可行解",
                                start_time=start,
                                refine_passes_completed=next_pass,
                            )
                            self.log.info(
                                f"持续优化发现更优可行解: 第{round_idx}轮, 总成本={best_feasible_total:.2f}元, "
                                f"中心={best_feasible_combo}, 策略={profile['name']}"
                            )

                    pass_elapsed = time.time() - pass_start
                    refine_passes_completed = next_pass
                    avg_combo_seconds = pass_elapsed / max(len(candidate_combos), 1)
                    est_full_pass_seconds = avg_combo_seconds * max(len(candidate_combos), 1)
                    self.log.info(
                        f"持续优化第{refine_passes_completed}轮完成: 新增改进{pass_improve_count}次, "
                        f"本轮耗时={pass_elapsed:.1f}s, 当前最优="
                        f"{(f'{best_feasible_total:.2f}元' if math.isfinite(best_feasible_total) else f'{best_any_total:.2f}元(暂不可行)')}"
                    )

        if best_feasible_operation is not None:
            best_operation = best_feasible_operation
            best_total = best_feasible_total
            best_combo = best_feasible_combo
            chosen_type = "可行最优"
        elif best_any_operation is not None:
            best_operation = best_any_operation
            best_total = best_any_total
            best_combo = best_any_combo
            chosen_type = "不可行备选"
            self.log.warning("所有组合均不可行，返回成本最低的备选方案")
        else:
            best_operation = self._simulate_operations(
                selected_centers=selected_centers,
                start_time=start,
                round_idx=1,
                combo_index=0,
                total_combos=1,
            )
            best_total = best_operation["costs"]["total"]
            best_combo = selected_centers
            chosen_type = "回退方案"

        elapsed = time.time() - start
        interval_pricing_stats = self._build_interval_pricing_stats()
        if interval_pricing_stats["enabled"]:
            self.log.info(
                "区间阶梯计费命中统计: "
                f"命中{interval_pricing_stats['matched_calls']}/"
                f"{interval_pricing_stats['total_transport_cost_calls']}次 "
                f"(命中率{interval_pricing_stats['match_rate'] * 100:.1f}%)"
            )
            for item in interval_pricing_stats["rule_hits"]:
                if item["hits"] == 0:
                    self.log.warning(
                        f"阶梯计费规则未命中: #{item['rule_index']} {item['rule_name']}"
                    )
                else:
                    self.log.info(
                        f"阶梯计费规则命中: #{item['rule_index']} {item['rule_name']} -> {item['hits']}次"
                    )

        self.log.info(
            f"========== 求解完成, 耗时{elapsed:.1f}秒, 共{done_rounds}轮, {chosen_type}成本{best_total:.2f}元 =========="
        )
        self._emit_progress(start, phase="completed", stage="完成", percent=100, selected_centers=best_combo)

        self.results = {
            "selected_centers": best_combo,
            "location_decision": [{"租用配送中心": c, "日租金": self.data["lease_costs"].get(c, 0)} for c in best_combo],
            **best_operation,
            "elapsed_seconds": elapsed,
            "rounds": done_rounds,
            "solution_type": chosen_type,
            "interval_pricing_stats": interval_pricing_stats,
            "optimality": {
                "combo_search_space": total_combo_space,
                "combo_evaluated": len(combo_history),
                "feasible_combo_count": feasible_combo_count,
                "global_combo_optimal": len(combo_history) == total_combo_space and best_feasible_operation is not None,
                "refine_passes_completed": refine_passes_completed,
                "best_feasible_cost": round(best_feasible_total, 2) if best_feasible_operation is not None else None,
                "best_any_cost": round(best_any_total, 2) if best_any_operation is not None else None,
            },
        }
        return self.results

    def _solve_location(self, start_time: float) -> List[str]:
        centers = self.data["centers"]
        p = self.cfg.max_centers
        self.log.info(f"选址阶段开始, 候选中心数={len(centers)}, 上限P={p}")

        orders = self.data["orders"]
        delivery_times = self.data["delivery_times"]
        deadlines = self.data["delivery_deadlines"]
        lease = self.data["lease_costs"]
        date_range = (orders["order_date"].max() - orders["order_date"].min()).days + 1

        best_cost = float("inf")
        best_combo = None
        combos = self._all_center_combos()
        self.log.info(f"需评估{len(combos)}种选址组合")

        for idx, combo in enumerate(combos):
            if not self._check_control():
                break

            combo_list = list(combo)
            w1 = sum(lease.get(c, 0) for c in combo_list) * date_range
            total_delivery_cost = 0.0
            feasible = True

            dt_df = delivery_times[delivery_times["center"].isin(combo_list)]
            for _, order in orders.iterrows():
                city = order["city"]
                deadline = deadlines.get(city, 999)
                options = dt_df[dt_df["city"] == city]
                if options.empty:
                    feasible = False
                    break
                best_option = options.loc[options["delivery_days"].idxmin()]
                if best_option["delivery_days"] > deadline:
                    feasible = False
                    break
                total_delivery_cost += float(order["quantity"]) * 0.5

            if not feasible:
                continue

            est_cost = w1 + total_delivery_cost * 1000
            if est_cost < best_cost:
                best_cost = est_cost
                best_combo = combo_list

            pct = 5 + int(15 * (idx + 1) / max(len(combos), 1))
            self._emit_progress(start_time, percent=pct)

        if best_combo is None:
            self.log.warning("无可行选址方案, 使用全部候选点")
            best_combo = centers[:p]

        self.results["location_decision"] = []
        for c in best_combo:
            self.results["location_decision"].append({
                "租用配送中心": c,
                "日租金": lease.get(c, 0),
            })

        self.log.info(f"选址完成: {best_combo}")
        for c in best_combo:
            self.log.info(f"  中心[{c}] 日租金={lease.get(c, 0)}元")

        w1_total = sum(lease.get(c, 0) for c in best_combo) * (
            (orders["order_date"].max() - orders["order_date"].min()).days + 1
        )
        self._emit_progress(
            start_time,
            costs={"W1": round(w1_total, 2), "W2": 0, "W3": 0, "W4": 0, "total": round(w1_total, 2)},
        )
        return best_combo

    def _simulate_operations(
        self,
        selected_centers: List[str],
        start_time: float,
        round_idx: int,
        combo_index: int,
        total_combos: int,
        refine_profile: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        orders = self.data["orders"]
        products = self.data["products"]
        vehicle_params = self.data["vehicle_params"]
        holding_costs_df = self.data["holding_costs"]
        transport_dist = self.data["transport_distances"]
        delivery_times_df = self.data["delivery_times"]
        factories = self.data["factories"]

        hc_map = {}
        for _, row in holding_costs_df.iterrows():
            hc_map[(row["center"], row["product"])] = row["holding_cost"]

        dist_map = {}
        for _, row in transport_dist.iterrows():
            dist_map[(row["factory"], row["center"])] = row["distance"]

        dt_map = {}
        for _, row in delivery_times_df.iterrows():
            dt_map[(row["center"], row["city"])] = int(row["delivery_days"])
        deadlines = self.data["delivery_deadlines"]
        transport_time_map = {}
        transport_times_df = self.data.get("transport_times")
        if transport_times_df is not None and hasattr(transport_times_df, "iterrows"):
            for _, row in transport_times_df.iterrows():
                transport_time_map[(str(row["factory"]), str(row["center"]))] = int(row["transport_days"])

        coord_map = {}
        for _, row in self.data["delivery_coords"].iterrows():
            coord_map[row["city"]] = (row["lat"], row["lng"])

        center_coords = self.data["center_coords"]
        vp = vehicle_params.sort_values("capacity", ascending=False)
        dates = sorted(orders["order_date"].unique())
        date_range = pd.date_range(dates[0], dates[-1])
        verbose_debug = round_idx <= max(int(self.cfg.detailed_log_rounds), 0)
        reorder_factor = float(refine_profile.get("reorder_factor", 2.0)) if refine_profile else 2.0
        center_time_bias = float(refine_profile.get("center_time_bias", 0.0)) if refine_profile else 0.0
        factory_time_bias = float(refine_profile.get("factory_time_bias", 0.0)) if refine_profile else 0.0
        inventory_guard_bias = float(refine_profile.get("inventory_guard_bias", 0.0)) if refine_profile else 0.0
        center_choice_top_k = int(refine_profile.get("center_choice_top_k", 1)) if refine_profile else 1
        factory_choice_top_k = int(refine_profile.get("factory_choice_top_k", 1)) if refine_profile else 1
        city_priority = str(refine_profile.get("city_priority", "cost")) if refine_profile else "cost"
        rng = random.Random(int(refine_profile.get("seed", round_idx))) if refine_profile else None

        inventory = {}
        for c in selected_centers:
            for p in products:
                inventory[(c, p)] = 0.0

        init_days = self.cfg.initial_inventory_days
        rop_days = self.cfg.rop_days
        for c in selected_centers:
            served_cities = set()
            for _, row in delivery_times_df.iterrows():
                if row["center"] == c:
                    served_cities.add(row["city"])

            for p_name in products:
                future_demand = orders[
                    (orders["city"].isin(served_cities)) &
                    (orders["product"] == p_name) &
                    (orders["order_date"] <= dates[0] + pd.Timedelta(days=init_days))
                ]["quantity"].sum()
                inventory[(c, p_name)] = float(future_demand)
                if verbose_debug:
                    self.log.debug(f"初始库存 中心[{c}] 产品[{p_name}] = {future_demand:.2f}吨")

        allocation_records = []
        fulfillment_records = []
        inventory_records = []
        city_best_cost_map: Dict[str, float] = {}

        # 城市候选中心排序：在时效可行前提下按预估履约成本最小排序
        city_center_rankings: Dict[str, List[str]] = {}
        for city, city_orders in orders.groupby("city"):
            deadline = int(deadlines.get(city, 999))
            sample_qty = float(city_orders["quantity"].mean())
            candidates = []
            for c in selected_centers:
                t = int(dt_map.get((c, city), 999))
                if t > deadline:
                    continue
                c_coord = center_coords.loc[c] if c in center_coords.index else None
                d_coord = coord_map.get(city)
                if c_coord is not None and d_coord is not None:
                    route_dist = haversine(float(c_coord["lat"]), float(c_coord["lng"]), d_coord[0], d_coord[1])
                else:
                    route_dist = 500.0
                vehicle_plan = self._select_vehicle_plan(
                    vehicle_params=vehicle_params,
                    quantity_ton=sample_qty,
                    distance_km=route_dist,
                    force_full_truck=False,
                )
                est_cost = float(vehicle_plan["total_cost"])
                score = est_cost + t * center_time_bias
                candidates.append((score, est_cost, t, c))
            candidates.sort(key=lambda x: (x[0], x[1], x[2], x[3]))
            city_center_rankings[city] = [c for _, _, _, c in candidates]
            city_best_cost_map[city] = candidates[0][1] if candidates else 0.0

        city_center_map = {city: (rankings[0] if rankings else None) for city, rankings in city_center_rankings.items()}

        order_center_map = {}
        unassigned_order_ids = set()
        for _, order in orders.iterrows():
            center = city_center_map.get(order["city"])
            order_center_map[order["order_id"]] = center
            if center is None:
                unassigned_order_ids.add(str(order["order_id"]))

        w1_total = sum(self.data["lease_costs"].get(c, 0) for c in selected_centers) * len(date_range)
        w2_total = 0.0
        w3_total = 0.0
        w4_total = 0.0

        total_days = len(date_range)
        backlog_orders = orders.iloc[0:0].copy()
        inbound_shipments: Dict[pd.Timestamp, List[Dict[str, Any]]] = {}
        factory_usage_counts: Dict[str, int] = {}
        for _, frow in factories.iterrows():
            factory_usage_counts[str(frow["factory"])] = 0

        for day_idx, current_date in enumerate(date_range):
            if not self._check_control():
                self.log.info(f"求解在第{day_idx + 1}天被停止")
                break

            date_str = current_date.strftime("%Y-%m-%d")
            combo_progress = (combo_index + ((day_idx + 1) / max(total_days, 1))) / max(total_combos, 1)
            day_fallback_pct = 20 + int(75 * combo_progress)
            self._emit_progress(
                start_time,
                stage=f"运营模拟 第{round_idx}轮 第{day_idx + 1}/{total_days}天",
                percent=day_fallback_pct,
                message=date_str,
            )

            arrivals = inbound_shipments.pop(current_date, [])
            for shipment in arrivals:
                center = shipment["center"]
                product = shipment["product"]
                qty = float(shipment["qty"])
                inventory[(center, product)] = float(inventory.get((center, product), 0.0)) + qty

            day_begin_inventory = {(c, p): float(inventory.get((c, p), 0.0)) for c in selected_centers for p in products}
            day_alloc_in = {(c, p): 0.0 for c in selected_centers for p in products}
            day_out = {(c, p): 0.0 for c in selected_centers for p in products}
            day_routes = []

            for shipment in arrivals:
                center = shipment["center"]
                product = shipment["product"]
                day_alloc_in[(center, product)] += float(shipment["qty"])

            day_orders = orders[orders["order_date"] == current_date]
            pending_orders = pd.concat([backlog_orders, day_orders], ignore_index=True)
            backlog_orders = orders.iloc[0:0].copy()

            for c in selected_centers:
                for p_name in products:
                    current_inv = inventory.get((c, p_name), 0)

                    future_start = current_date
                    future_end = current_date + pd.Timedelta(days=rop_days)
                    served_cities = set()
                    for _, drow in delivery_times_df.iterrows():
                        if drow["center"] == c:
                            served_cities.add(drow["city"])

                    future_demand = orders[
                        (orders["city"].isin(served_cities)) &
                        (orders["product"] == p_name) &
                        (orders["order_date"] >= future_start) &
                        (orders["order_date"] <= future_end)
                    ]["quantity"].sum()

                    scheduled_inbound = 0.0
                    for arrival_date, shipment_rows in inbound_shipments.items():
                        if current_date <= arrival_date <= future_end:
                            for item in shipment_rows:
                                if item["center"] == c and item["product"] == p_name:
                                    scheduled_inbound += float(item["qty"])

                    effective_stock = current_inv + scheduled_inbound
                    rop = float(future_demand)
                    if effective_stock <= rop and future_demand > 0:
                        candidates: List[Tuple[str, float, float, float]] = []
                        for _, frow in factories.iterrows():
                            factory_name = str(frow["factory"])
                            d = float(dist_map.get((factory_name, c), float("inf")))
                            if math.isfinite(d):
                                lead_days = float(transport_time_map.get((factory_name, c), 0))
                                score = d + lead_days * factory_time_bias
                                score += max(float(self.cfg.factory_balance_weight), 0.0) * factory_usage_counts.get(factory_name, 0)
                                candidates.append((factory_name, d, lead_days, score))

                        best_factory = None
                        best_dist = float("inf")
                        best_lead_days = 0.0
                        if candidates:
                            if self.cfg.force_factory_participation:
                                unused_candidates = [x for x in candidates if factory_usage_counts.get(x[0], 0) == 0]
                                if unused_candidates:
                                    unused_candidates.sort(key=lambda x: (x[3], x[1], x[2], x[0]))
                                    top_candidates = unused_candidates[: max(factory_choice_top_k, 1)]
                                else:
                                    candidates.sort(key=lambda x: (x[3], x[1], x[2], x[0]))
                                    top_candidates = candidates[: max(factory_choice_top_k, 1)]
                            else:
                                candidates.sort(key=lambda x: (x[3], x[1], x[2], x[0]))
                                top_candidates = candidates[: max(factory_choice_top_k, 1)]

                            chosen_candidate = top_candidates[0]
                            if rng is not None and len(top_candidates) > 1:
                                chosen_candidate = top_candidates[rng.randrange(len(top_candidates))]
                            best_factory, best_dist, best_lead_days, _ = chosen_candidate

                        if best_factory is None:
                            continue

                        need_qty = max(float(future_demand) * reorder_factor - effective_stock, 0)
                        if need_qty <= 0:
                            continue

                        vehicle_plan = self._select_vehicle_plan(
                            vehicle_params=vp,
                            quantity_ton=need_qty,
                            distance_km=float(best_dist),
                            force_full_truck=bool(self.cfg.force_full_truck),
                        )
                        alloc_qty = float(vehicle_plan["delivered_qty"])
                        alloc_cost = float(vehicle_plan["total_cost"])
                        w2_total += alloc_cost
                        factory_usage_counts[best_factory] = factory_usage_counts.get(best_factory, 0) + 1

                        arrival_date = current_date + pd.Timedelta(days=int(max(best_lead_days, 0)))
                        if arrival_date <= current_date:
                            inventory[(c, p_name)] = current_inv + alloc_qty
                            day_alloc_in[(c, p_name)] += alloc_qty
                        else:
                            inbound_shipments.setdefault(arrival_date, []).append({
                                "center": c,
                                "product": p_name,
                                "qty": alloc_qty,
                            })

                        allocation_records.append({
                            "日期": date_str,
                            "工厂": best_factory,
                            "物流配送中心": c,
                            "产品明细": p_name,
                            "车型概览": f"{vehicle_plan['vehicle']}米 x{vehicle_plan['trips']}",
                            "总配送量": round(alloc_qty, 2),
                            "调拨费用": round(alloc_cost, 2),
                            "到货日期": arrival_date.strftime("%Y-%m-%d"),
                        })
                        day_routes.append({
                            "from": best_factory,
                            "to": c,
                            "type": "allocation",
                            "qty": round(alloc_qty, 2),
                        })

                        if verbose_debug:
                            self.log.debug(
                                f"调拨: {best_factory}->{c}, {p_name}, "
                                f"{alloc_qty}吨, 费用{alloc_cost:.0f}元"
                            )

            if not pending_orders.empty:
                city_group_rows = []
                for city, group in pending_orders.groupby("city"):
                    total_qty = float(group["quantity"].sum())
                    deadline = int(deadlines.get(city, 999))
                    city_group_rows.append((city, group, total_qty, deadline, city_best_cost_map.get(city, 0.0)))

                if city_priority == "deadline":
                    city_group_rows.sort(key=lambda x: (x[3], -x[2], x[0]))
                elif city_priority == "demand_desc":
                    city_group_rows.sort(key=lambda x: (-x[2], x[3], x[0]))
                else:
                    city_group_rows.sort(key=lambda x: (x[4], x[3], x[0]))

                for city, group, _, _, _ in city_group_rows:
                    ranked_centers = city_center_rankings.get(city, [])
                    if not ranked_centers:
                        backlog_orders = pd.concat([backlog_orders, group], ignore_index=True)
                        continue

                    fulfilled_by_center: Dict[str, List[Dict[str, Any]]] = {}
                    city_backlog_rows: List[Dict[str, Any]] = []

                    for _, o in group.sort_values(["order_date", "quantity"], ascending=[True, False]).iterrows():
                        qty = float(o["quantity"])
                        product = str(o["product"])
                        assigned_center = None
                        center_candidates = []
                        for center_rank, center in enumerate(ranked_centers[: max(center_choice_top_k, 1)]):
                            available = float(inventory.get((center, product), 0.0))
                            if available < qty:
                                continue
                            c_coord = center_coords.loc[center] if center in center_coords.index else None
                            d_coord = coord_map.get(city)
                            if c_coord is not None and d_coord is not None:
                                route_dist = haversine(float(c_coord["lat"]), float(c_coord["lng"]), d_coord[0], d_coord[1])
                            else:
                                route_dist = 500.0
                            vehicle_plan = self._select_vehicle_plan(
                                vehicle_params=vehicle_params,
                                quantity_ton=qty,
                                distance_km=route_dist,
                                force_full_truck=False,
                            )
                            remain_after = max(available - qty, 0.0)
                            guard_penalty = 0.0
                            if inventory_guard_bias > 0 and remain_after < qty:
                                guard_penalty = inventory_guard_bias * (qty - remain_after) / max(qty, 1.0)
                            score = float(vehicle_plan["total_cost"]) + center_rank * 5 + dt_map.get((center, city), 999) * center_time_bias + guard_penalty
                            center_candidates.append((score, center))
                        if center_candidates:
                            center_candidates.sort(key=lambda x: (x[0], x[1]))
                            assigned_center = center_candidates[0][1]
                        if assigned_center is None:
                            city_backlog_rows.append(o.to_dict())
                            continue

                        inventory[(assigned_center, product)] -= qty
                        day_out[(assigned_center, product)] += qty
                        order_row = o.to_dict()
                        order_row["_assigned_center"] = assigned_center
                        fulfilled_by_center.setdefault(assigned_center, []).append(order_row)

                    if city_backlog_rows:
                        backlog_orders = pd.concat([backlog_orders, pd.DataFrame(city_backlog_rows)], ignore_index=True)
                        oldest_order_date = pd.to_datetime(pd.DataFrame(city_backlog_rows)["order_date"]).min()
                        backlog_days = (current_date - oldest_order_date).days
                        if backlog_days >= self.cfg.max_backlog_days:
                            self.log.warning(
                                f"订单[{city}]已压单{backlog_days}天且库存不足, "
                                f"本日未履约{len(city_backlog_rows)}单"
                            )
                        else:
                            self.log.info(f"订单[{city}]库存不足, 压单等待({len(city_backlog_rows)}单)")

                    for assigned_center, shipped_orders in fulfilled_by_center.items():
                        total_qty = float(sum(float(r["quantity"]) for r in shipped_orders))
                        if total_qty <= 0:
                            continue

                        c_coord = center_coords.loc[assigned_center] if assigned_center in center_coords.index else None
                        d_coord = coord_map.get(city)
                        if c_coord is not None and d_coord is not None:
                            route_dist = haversine(float(c_coord["lat"]), float(c_coord["lng"]), d_coord[0], d_coord[1])
                        else:
                            route_dist = 500.0

                        vehicle_plan = self._select_vehicle_plan(
                            vehicle_params=vehicle_params,
                            quantity_ton=total_qty,
                            distance_km=route_dist,
                            force_full_truck=False,
                        )
                        delivery_cost = float(vehicle_plan["total_cost"])
                        w4_total += delivery_cost

                        for o in shipped_orders:
                            qty = float(o["quantity"])
                            cost_share = delivery_cost * (qty / total_qty)
                            fulfillment_records.append({
                                "日期": date_str,
                                "该批次车辆": f"{vehicle_plan['vehicle']}米 x{vehicle_plan['trips']}",
                                "收货省份": o["province"],
                                "收货城市": o["city"],
                                "订单编号": o["order_id"],
                                "配送量": round(qty, 2),
                                "运输费用": round(cost_share, 2),
                                "物流配送中心": assigned_center,
                                "产品名称": o["product"],
                            })

                        day_routes.append({
                            "from": assigned_center,
                            "to": city,
                            "type": "delivery",
                            "qty": round(total_qty, 2),
                        })
                        if verbose_debug:
                            self.log.debug(
                                f"履约: {assigned_center}->{city}, "
                                f"{len(shipped_orders)}单, {total_qty:.1f}吨, 费用{delivery_cost:.0f}元"
                            )

            for c in selected_centers:
                for p_name in products:
                    ie = max(float(inventory.get((c, p_name), 0)), 0.0)
                    hc = float(hc_map.get((c, p_name), 0))
                    w3_total += ie * hc

                    inventory_records.append({
                        "物流配送中心": c,
                        "产品名称": p_name,
                        "日期": date_str,
                        "期初库存": round(day_begin_inventory[(c, p_name)], 2),
                        "调拨入库": round(day_alloc_in[(c, p_name)], 2),
                        "订单出库": round(day_out[(c, p_name)], 2),
                        "期末库存": round(ie, 2),
                    })

            total = w1_total + w2_total + w3_total + w4_total
            inventory_snapshot = []
            inventory_center_totals = []
            for c in selected_centers:
                center_total = 0.0
                for p_name in products:
                    ending_inventory = max(float(inventory.get((c, p_name), 0.0)), 0.0)
                    center_total += ending_inventory
                    inventory_snapshot.append({
                        "center": c,
                        "product": p_name,
                        "begin_inventory": round(day_begin_inventory[(c, p_name)], 2),
                        "alloc_in": round(day_alloc_in[(c, p_name)], 2),
                        "outbound": round(day_out[(c, p_name)], 2),
                        "ending_inventory": round(ending_inventory, 2),
                    })
                inventory_center_totals.append({
                    "center": c,
                    "total_inventory": round(center_total, 2),
                })

            self._emit_progress(
                start_time,
                costs={
                    "W1": round(w1_total, 2),
                    "W2": round(w2_total, 2),
                    "W3": round(w3_total, 2),
                    "W4": round(w4_total, 2),
                    "total": round(total, 2),
                },
                active_routes=day_routes[:120],
                active_date=date_str,
                selected_centers=selected_centers,
                inventory_snapshot=inventory_snapshot,
                inventory_center_totals=inventory_center_totals,
            )

        total_cost = w1_total + w2_total + w3_total + w4_total
        self.log.info(f"成本汇总: W1={w1_total:.0f}, W2={w2_total:.0f}, W3={w3_total:.0f}, W4={w4_total:.0f}")
        self.log.info(f"总成本: {total_cost:.0f}元")

        time_violations = 0
        for row in fulfillment_records:
            city = row["收货城市"]
            center = row["物流配送中心"]
            deadline = int(deadlines.get(city, 999))
            t = int(dt_map.get((center, city), 999))
            if t > deadline:
                time_violations += 1

        is_feasible = (len(unassigned_order_ids) == 0) and (int(len(backlog_orders)) == 0) and (time_violations == 0)
        unused_factories = [f for f, cnt in factory_usage_counts.items() if int(cnt) == 0]

        return {
            "allocation_plan": allocation_records,
            "fulfillment_plan": fulfillment_records,
            "inventory_monitor": inventory_records,
            "costs": {
                "W1": round(w1_total, 2),
                "W2": round(w2_total, 2),
                "W3": round(w3_total, 2),
                "W4": round(w4_total, 2),
                "total": round(total_cost, 2),
            },
            "unfulfilled_count": int(len(backlog_orders)),
            "unassigned_orders": int(len(unassigned_order_ids)),
            "time_violations": int(time_violations),
            "is_feasible": is_feasible,
            "factory_usage_counts": {k: int(v) for k, v in factory_usage_counts.items()},
            "unused_factories": unused_factories,
        }
