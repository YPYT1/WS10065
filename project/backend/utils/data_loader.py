import os
import re
import pandas as pd
import numpy as np
from typing import Dict, Any
from backend.utils.logger import get_logger


def _clean_col(col: str) -> str:
    """清洗列名：去换行、去多余空格、去单位括号"""
    col = str(col).replace("\n", "").replace("\r", "").strip()
    col = re.sub(r"\s+", "", col)
    return col


def _read_file(path: str) -> pd.DataFrame:
    """统一读取CSV或XLSX"""
    ext = os.path.splitext(path)[1].lower()
    if ext == ".csv":
        for enc in ["utf-8-sig", "utf-8", "gbk", "gb18030"]:
            try:
                df = pd.read_csv(path, encoding=enc)
                break
            except Exception:
                continue
        else:
            raise ValueError(f"无法读取CSV: {path}")
    elif ext in (".xlsx", ".xls"):
        df = pd.read_excel(path, sheet_name=0)
    else:
        raise ValueError(f"不支持的格式: {ext}")
    df.columns = [_clean_col(c) for c in df.columns]
    return df


class DataLoader:
    """加载project/data目录下全部数据"""

    def __init__(self, data_dir: str):
        self.data_dir = data_dir
        self.log = get_logger()
        self.data: Dict[str, Any] = {}

    def _find_file(self, keyword: str, exact: bool = False) -> str:
        """按关键词查找数据文件, exact=True时精确匹配文件名"""
        candidates = []
        for f in os.listdir(self.data_dir):
            if f == "数据集合3-3.xlsx":
                continue
            name = os.path.splitext(f)[0]
            if exact and name == keyword:
                return os.path.join(self.data_dir, f)
            if not exact and keyword in name:
                candidates.append((f, name))
        if exact:
            raise FileNotFoundError(f"未找到文件[{keyword}]")
        if candidates:
            # 优先返回最短文件名(最精确匹配)
            candidates.sort(key=lambda x: len(x[1]))
            return os.path.join(self.data_dir, candidates[0][0])
        raise FileNotFoundError(f"未找到包含[{keyword}]的数据文件")

    def load_all(self) -> Dict[str, Any]:
        """加载全部数据并返回字典"""
        self.log.info("开始加载数据...")

        # 产品集合
        df = _read_file(self._find_file("产品集合"))
        self.data["products"] = df.iloc[:, 0].tolist()
        self.log.info(f"产品集合: {len(self.data['products'])}个")

        # 工厂集合
        df = _read_file(self._find_file("工厂集合"))
        df.columns = ["factory", "lat", "lng"]
        self.data["factories"] = df
        self.log.info(f"工厂集合: {len(df)}个")

        # 物流配送中心候选点集合
        df = _read_file(self._find_file("候选点集合"))
        self.data["centers"] = df.iloc[:, 0].tolist()
        self.log.info(f"配送中心候选点: {len(self.data['centers'])}个")

        # 候选点位置
        df = _read_file(self._find_file("候选点位置"))
        df.columns = ["lng", "lat"]
        # 去掉度符号
        for c in ["lng", "lat"]:
            df[c] = df[c].astype(str).str.replace("°", "").astype(float)
        df.index = self.data["centers"]
        self.data["center_coords"] = df
        self.log.info("配送中心坐标已加载")

        # 租赁成本
        df = _read_file(self._find_file("租赁成本"))
        col_map = {}
        for c in df.columns:
            if "候选点" in c:
                col_map[c] = "center"
            elif "元/天）" in c or c.endswith("元/天)"):
                col_map[c] = "daily_cost"
            elif "区域" in c:
                col_map[c] = "area"
            elif "平米" in c and "成本" not in c:
                col_map[c] = "sqm"
            elif "元/天/平米" in c:
                col_map[c] = "cost_per_sqm"
        df = df.rename(columns=col_map)
        if "daily_cost" not in df.columns:
            # 尝试取最后一列
            df.columns = list(df.columns[:-1]) + ["daily_cost"]
        self.data["lease_costs"] = df.set_index("center")["daily_cost"].to_dict()
        self.log.info("租赁成本已加载")

        # 单位库存持有成本
        df = _read_file(self._find_file("单位库存持有成本"))
        df.columns = ["center", "product", "holding_cost"]
        self.data["holding_costs"] = df
        self.log.info("库存持有成本已加载")

        # 工厂到候选点运输距离
        df = _read_file(self._find_file("运输距离"))
        records = []
        cols = df.columns.tolist()
        # 处理并列列的情况
        i = 0
        while i < len(cols) - 2:
            group = df.iloc[:, i:i+3].copy()
            group.columns = ["factory", "center", "distance"]
            group = group.dropna(subset=["factory", "center"])
            records.append(group)
            i += 3
        dist_df = pd.concat(records, ignore_index=True)
        dist_df["distance"] = pd.to_numeric(dist_df["distance"], errors="coerce")
        self.data["transport_distances"] = dist_df
        self.log.info(f"运输距离: {len(dist_df)}条记录")

        # 工厂到候选点运输时间
        df = _read_file(self._find_file("运输时间"))
        # 排除配送订单的运输时间
        try:
            path = self._find_file("工厂—物流配送中心候选点运输时间")
            df = _read_file(path)
        except FileNotFoundError:
            pass
        if len(df.columns) >= 3:
            df.columns = ["factory", "center", "transport_days"][:len(df.columns)]
        self.data["transport_times"] = df
        self.log.info("工厂-中心运输时间已加载")

        # 车型集合
        df = _read_file(self._find_file("车型集合"))
        self.data["vehicles"] = df.iloc[:, 0].tolist()
        self.log.info(f"车型: {len(self.data['vehicles'])}种")

        # 车型参数
        df_cost = _read_file(self._find_file("车型单位运输成本"))
        df_cost.columns = ["vehicle", "unit_cost"]
        df_fixed = _read_file(self._find_file("车型固定使用成本"))
        df_fixed.columns = ["vehicle", "fixed_cost"]
        df_cap = _read_file(self._find_file("车型最大载重"))
        df_cap.columns = ["vehicle", "capacity"]

        vehicle_params = df_cost.merge(df_fixed, on="vehicle").merge(df_cap, on="vehicle")
        vehicle_params["vehicle"] = vehicle_params["vehicle"].astype(str)
        self.data["vehicle_params"] = vehicle_params
        self.log.info("车型参数已加载")

        # 订单明细
        df = _read_file(self._find_file("订单", exact=True))
        if len(df.columns) >= 6:
            df.columns = ["order_id", "order_date", "province", "city", "product", "quantity"]
            df["order_date"] = pd.to_datetime(df["order_date"])
            df["order_id"] = df["order_id"].astype(str)
        self.data["orders"] = df
        self.log.info(f"订单: {len(df)}条")

        # 订单配送点坐标
        df = _read_file(self._find_file("订单配送点坐标"))
        df.columns = ["city", "lng", "lat"]
        self.data["delivery_coords"] = df
        self.log.info("配送点坐标已加载")

        # 订单配送点时效
        df = _read_file(self._find_file("订单配送点时效"))
        df.columns = ["city", "deadline_days"]
        self.data["delivery_deadlines"] = df.set_index("city")["deadline_days"].to_dict()
        self.log.info("配送时效已加载")

        # 配送订单的运输时间
        df = _read_file(self._find_file("配送订单的运输时间"))
        df.columns = ["center", "city", "delivery_days"]
        self.data["delivery_times"] = df
        self.log.info("配送运输时间已加载")

        self.log.info(f"数据加载完成，共加载{len(self.data)}个数据集")
        return self.data
