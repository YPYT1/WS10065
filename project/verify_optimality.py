from __future__ import annotations

import json
import time
from itertools import combinations
from typing import Any, Dict, List

from backend.models.solver import MTSOptimizer
from backend.utils.config import CostConfig, SolverConfig
from backend.utils.data_loader import DataLoader
from backend.utils.validator import validate_solution


def _all_center_combos(centers: List[str], max_centers: int) -> List[List[str]]:
    p = min(max(int(max_centers), 1), len(centers))
    combos: List[List[str]] = []
    for k in range(1, p + 1):
        combos.extend([list(c) for c in combinations(centers, k)])
    return combos


def run_verification() -> Dict[str, Any]:
    loader = DataLoader("data")
    data = loader.load_all()

    solver_cfg = SolverConfig(
        max_centers=3,
        max_backlog_days=2,
        force_full_truck=True,
        solve_time_limit=120,
        optimize_until_time_limit=True,
        detailed_log_rounds=0,
        initial_inventory_days=2,
        rop_days=1,
    )
    cost_cfg = CostConfig(use_interval_pricing=False, interval_rules=[])

    opt = MTSOptimizer(data, solver_cfg, cost_cfg)
    start = time.time()
    solved = opt.solve()
    solve_elapsed = time.time() - start
    solved_validation = validate_solution(data, solved, solver_cfg.model_dump())

    combos = _all_center_combos(data["centers"], solver_cfg.max_centers)
    brute = MTSOptimizer(data, solver_cfg, cost_cfg)

    brute_best_feasible = {
        "cost": float("inf"),
        "combo": None,
    }
    brute_best_any = {
        "cost": float("inf"),
        "combo": None,
    }
    feasible_count = 0
    rank_rows = []

    for idx, combo in enumerate(combos, start=1):
        result = brute._simulate_operations(
            selected_centers=combo,
            start_time=time.time(),
            round_idx=idx,
            combo_index=idx - 1,
            total_combos=len(combos),
        )
        total_cost = float(result["costs"]["total"])
        is_feasible = bool(result.get("is_feasible", False))
        rank_rows.append(
            {
                "rank_key_cost": total_cost,
                "combo": combo,
                "cost": round(total_cost, 2),
                "is_feasible": is_feasible,
                "unassigned_orders": int(result.get("unassigned_orders", 0)),
                "time_violations": int(result.get("time_violations", 0)),
                "unfulfilled_count": int(result.get("unfulfilled_count", 0)),
            }
        )

        if total_cost < brute_best_any["cost"]:
            brute_best_any = {"cost": total_cost, "combo": combo}

        if is_feasible:
            feasible_count += 1
            if total_cost < brute_best_feasible["cost"]:
                brute_best_feasible = {"cost": total_cost, "combo": combo}

    rank_rows.sort(key=lambda r: r["rank_key_cost"])
    for row in rank_rows:
        row.pop("rank_key_cost", None)

    solved_combo = solved.get("selected_centers", [])
    solved_cost = float(solved.get("costs", {}).get("total", 0.0))
    best_feasible_combo = brute_best_feasible["combo"] or []
    best_feasible_cost = float(brute_best_feasible["cost"]) if brute_best_feasible["combo"] else None

    return {
        "summary": {
            "solve_elapsed_seconds": round(solve_elapsed, 2),
            "combo_space": len(combos),
            "feasible_combo_count": feasible_count,
            "solver_solution_type": solved.get("solution_type"),
            "solver_is_feasible": bool(solved.get("is_feasible", False)),
            "solver_combo": solved_combo,
            "solver_cost": round(solved_cost, 2),
            "solver_optimality_cert": solved.get("optimality", {}),
            "solver_validation_ok": bool(solved_validation.get("ok", False)),
            "solver_validation_errors": solved_validation.get("errors", []),
            "solver_validation_warnings": solved_validation.get("warnings", []),
            "bruteforce_best_feasible_combo": best_feasible_combo,
            "bruteforce_best_feasible_cost": round(best_feasible_cost, 2) if best_feasible_cost is not None else None,
            "bruteforce_best_any_combo": brute_best_any["combo"] or [],
            "bruteforce_best_any_cost": round(float(brute_best_any["cost"]), 2),
            "is_globally_optimal_feasible": (
                bool(best_feasible_combo)
                and sorted(best_feasible_combo) == sorted(solved_combo)
                and best_feasible_cost is not None
                and abs(best_feasible_cost - solved_cost) < 1e-6
            ),
        },
        "top10_by_cost": rank_rows[:10],
    }


if __name__ == "__main__":
    report = run_verification()
    print(json.dumps(report, ensure_ascii=False, indent=2))
