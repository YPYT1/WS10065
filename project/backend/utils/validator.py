from typing import Dict, Any, List


def validate_solution(data: Dict[str, Any], results: Dict[str, Any], solver_cfg: Dict[str, Any] | None = None) -> Dict[str, Any]:
    errors: List[str] = []
    warnings: List[str] = []

    selected_centers = [r.get("租用配送中心") for r in results.get("location_decision", [])]
    max_centers = int((solver_cfg or {}).get("max_centers", 10**9))
    if len(selected_centers) > max_centers:
        errors.append(f"选址数量超限: {len(selected_centers)} > {max_centers}")

    location_decision = results.get("location_decision", [])
    lease_costs = data.get("lease_costs", {})
    orders = data.get("orders")
    if orders is not None and len(location_decision) > 0:
        days = int((orders["order_date"].max() - orders["order_date"].min()).days + 1)
        w1_calc = sum(float(lease_costs.get(r["租用配送中心"], 0)) for r in location_decision) * days
    else:
        w1_calc = 0.0

    allocation = results.get("allocation_plan", [])
    fulfillment = results.get("fulfillment_plan", [])
    inventory = results.get("inventory_monitor", [])
    costs = results.get("costs", {})

    w2_calc = sum(float(r.get("调拨费用", 0)) for r in allocation)
    w4_calc = sum(float(r.get("运输费用", 0)) for r in fulfillment)

    holding_df = data.get("holding_costs")
    holding_map = {}
    if holding_df is not None:
        for _, row in holding_df.iterrows():
            holding_map[(str(row["center"]), str(row["product"]))] = float(row["holding_cost"])

    w3_calc = 0.0
    for row in inventory:
        key = (str(row.get("物流配送中心", "")), str(row.get("产品名称", "")))
        ie = max(float(row.get("期末库存", 0)), 0.0)
        w3_calc += ie * holding_map.get(key, 0.0)

    total_calc = w1_calc + w2_calc + w3_calc + w4_calc

    eps_error = 1.0
    eps_warn = 1e-1

    def _check_cost_item(name: str, out_val: float, calc_val: float):
        delta = abs(out_val - calc_val)
        if delta > eps_error:
            errors.append(f"{name}不一致: 输出={round(out_val, 2)}, 回算={round(calc_val, 2)}")
        elif delta > eps_warn:
            warnings.append(f"{name}存在舍入差异: 输出={round(out_val, 2)}, 回算={round(calc_val, 2)}")

    _check_cost_item("W1", float(costs.get("W1", 0)), w1_calc)
    _check_cost_item("W2", float(costs.get("W2", 0)), w2_calc)
    _check_cost_item("W3", float(costs.get("W3", 0)), w3_calc)
    _check_cost_item("W4", float(costs.get("W4", 0)), w4_calc)
    _check_cost_item("总成本", float(costs.get("total", 0)), total_calc)

    orders_df = data.get("orders")
    if orders_df is not None:
        order_ids = set(orders_df["order_id"].astype(str).tolist())
        out_order_ids = set(str(r.get("订单编号", "")) for r in fulfillment)
        missing = sorted(order_ids - out_order_ids)
        extras = sorted(out_order_ids - order_ids)
        if missing:
            warnings.append(f"未履约订单数: {len(missing)}")
        if extras:
            warnings.append(f"结果中存在无源订单: {len(extras)}")

    deadlines = data.get("delivery_deadlines", {})
    delivery_times_df = data.get("delivery_times")
    dt_map = {}
    if delivery_times_df is not None:
        for _, row in delivery_times_df.iterrows():
            dt_map[(str(row["center"]), str(row["city"]))] = int(row["delivery_days"])

    time_violations = 0
    for row in fulfillment:
        center = str(row.get("物流配送中心", ""))
        city = str(row.get("收货城市", ""))
        t = dt_map.get((center, city))
        d = deadlines.get(city)
        if t is None or d is None:
            continue
        if int(t) > int(d):
            time_violations += 1
    if time_violations > 0:
        errors.append(f"时效违规记录数: {time_violations}")

    negative_inventory = 0
    for row in inventory:
        if float(row.get("期末库存", 0)) < -1e-6:
            negative_inventory += 1
    if negative_inventory > 0:
        errors.append(f"负库存记录数: {negative_inventory}")

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "metrics": {
            "W1_calc": round(w1_calc, 2),
            "W2_calc": round(w2_calc, 2),
            "W3_calc": round(w3_calc, 2),
            "W4_calc": round(w4_calc, 2),
            "total_calc": round(total_calc, 2),
            "allocation_count": len(allocation),
            "fulfillment_count": len(fulfillment),
            "inventory_count": len(inventory),
        },
    }
