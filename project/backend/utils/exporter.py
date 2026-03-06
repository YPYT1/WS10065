import os
import pandas as pd
from typing import Dict, Any, List
from backend.utils.logger import get_logger


class ExcelExporter:
    """导出求解结果到Excel"""

    def __init__(self, output_dir: str):
        self.output_dir = output_dir
        self.log = get_logger()
        os.makedirs(output_dir, exist_ok=True)

    def export_all(self, results: Dict[str, Any]):
        """导出全部结果表"""
        self.log.info(f"开始导出结果到 {self.output_dir}")

        self._export_location(results.get("location_decision", []))
        self._export_allocation(results.get("allocation_plan", []))
        self._export_fulfillment(results.get("fulfillment_plan", []))
        self._export_inventory(results.get("inventory_monitor", []))
        self._export_cost_summary(results.get("costs", {}))

        self.log.info("全部结果导出完成")

    def _export_location(self, data: List[Dict]):
        path = os.path.join(self.output_dir, "1.选址决策_output.xlsx")
        df = pd.DataFrame(data)
        if df.empty:
            df = pd.DataFrame(columns=["租用配送中心", "日租金"])
        df.to_excel(path, index=False, engine="openpyxl")
        self.log.info(f"选址决策已导出: {len(df)}条 -> {path}")

    def _export_allocation(self, data: List[Dict]):
        path = os.path.join(self.output_dir, "2.调拨计划_output.xlsx")
        df = pd.DataFrame(data)
        if df.empty:
            df = pd.DataFrame(columns=[
                "日期", "工厂", "物流配送中心", "产品明细",
                "车型概览", "总配送量", "调拨费用"
            ])
        df.to_excel(path, index=False, engine="openpyxl")
        self.log.info(f"调拨计划已导出: {len(df)}条 -> {path}")

    def _export_fulfillment(self, data: List[Dict]):
        path = os.path.join(self.output_dir, "3.订单履约_output.xlsx")
        df = pd.DataFrame(data)
        if df.empty:
            df = pd.DataFrame(columns=[
                "日期", "该批次车辆", "收货省份", "收货城市",
                "订单编号", "配送量", "运输费用", "物流配送中心", "产品名称"
            ])
        df.to_excel(path, index=False, engine="openpyxl")
        self.log.info(f"订单履约已导出: {len(df)}条 -> {path}")

    def _export_inventory(self, data: List[Dict]):
        path = os.path.join(self.output_dir, "4.库存监控_output.xlsx")
        df = pd.DataFrame(data)
        if df.empty:
            df = pd.DataFrame(columns=[
                "物流配送中心", "产品名称", "日期",
                "期初库存", "调拨入库", "订单出库", "期末库存"
            ])
        df.to_excel(path, index=False, engine="openpyxl")
        self.log.info(f"库存监控已导出: {len(df)}条 -> {path}")

    def _export_cost_summary(self, costs: Dict):
        """额外输出: 成本明细汇总表"""
        path = os.path.join(self.output_dir, "5.成本明细_output.xlsx")
        rows = [
            {"成本项": "W1-租赁成本", "金额(元)": costs.get("W1", 0)},
            {"成本项": "W2-调拨成本", "金额(元)": costs.get("W2", 0)},
            {"成本项": "W3-库存成本", "金额(元)": costs.get("W3", 0)},
            {"成本项": "W4-履约成本", "金额(元)": costs.get("W4", 0)},
            {"成本项": "总成本", "金额(元)": costs.get("total", 0)},
        ]
        df = pd.DataFrame(rows)
        df.to_excel(path, index=False, engine="openpyxl")
        self.log.info(f"成本明细已导出 -> {path}")
