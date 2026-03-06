from pathlib import Path
from backend.utils.data_loader import DataLoader
from backend.utils.validator import validate_solution


def main():
    base_dir = Path(__file__).resolve().parent
    data_dir = base_dir / "data"
    output_dir = base_dir / "output"

    loader = DataLoader(str(data_dir))
    data = loader.load_all()

    import pandas as pd

    location = pd.read_excel(output_dir / "1.选址决策_output.xlsx").to_dict(orient="records")
    allocation = pd.read_excel(output_dir / "2.调拨计划_output.xlsx").to_dict(orient="records")
    fulfillment = pd.read_excel(output_dir / "3.订单履约_output.xlsx").to_dict(orient="records")
    inventory = pd.read_excel(output_dir / "4.库存监控_output.xlsx").to_dict(orient="records")
    cost_df = pd.read_excel(output_dir / "5.成本明细_output.xlsx")

    cost_map = {str(r["成本项"]): float(r["金额(元)"]) for _, r in cost_df.iterrows()}
    results = {
        "location_decision": location,
        "allocation_plan": allocation,
        "fulfillment_plan": fulfillment,
        "inventory_monitor": inventory,
        "costs": {
            "W1": cost_map.get("W1-租赁成本", 0),
            "W2": cost_map.get("W2-调拨成本", 0),
            "W3": cost_map.get("W3-库存成本", 0),
            "W4": cost_map.get("W4-履约成本", 0),
            "total": cost_map.get("总成本", 0),
        },
    }

    summary = validate_solution(data=data, results=results, solver_cfg={"max_centers": 3})
    print(summary)


if __name__ == "__main__":
    main()
