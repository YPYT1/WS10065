from pydantic import BaseModel, Field
from typing import Dict, Optional, List


class SolverConfig(BaseModel):
    """求解器可调参数，前端动态配置"""
    max_centers: int = Field(default=3, description="选址上限P")
    max_backlog_days: int = Field(default=2, description="最大压单天数")
    force_full_truck: bool = Field(default=True, description="是否强制整车运输")
    solve_time_limit: int = Field(default=7200, description="求解时间上限(秒)")
    optimize_until_time_limit: bool = Field(default=True, description="是否持续优化直到时间上限")
    detailed_log_rounds: int = Field(default=6, description="输出详细DEBUG日志的轮次数")
    initial_inventory_days: int = Field(default=2, description="初始库存按未来N天需求")
    rop_days: int = Field(default=1, description="ROP按未来N天需求")
    force_factory_participation: bool = Field(default=True, description="是否优先保证各工厂参与调拨")
    factory_balance_weight: float = Field(default=50.0, description="工厂均衡调拨权重(越大越均衡)")


class IntervalRule(BaseModel):
    """区间阶梯计费规则"""
    min_distance_km: float = Field(default=0, description="最小距离(含)")
    max_distance_km: Optional[float] = Field(default=None, description="最大距离(不含，None为不设上限)")
    min_quantity_ton: float = Field(default=0, description="最小重量(含)")
    max_quantity_ton: Optional[float] = Field(default=None, description="最大重量(不含，None为不设上限)")
    unit_cost_multiplier: float = Field(default=1.0, description="单位运输成本系数")
    fixed_cost_multiplier: float = Field(default=1.0, description="固定用车成本系数")
    note: str = Field(default="", description="规则备注")


class CostConfig(BaseModel):
    """计费参数，前端动态配置"""
    use_interval_pricing: bool = Field(default=False, description="是否使用区间计费")
    interval_rules: List[IntervalRule] = Field(default_factory=list, description="区间计费规则列表")


class DataOverrides(BaseModel):
    """主数据覆盖配置（前端上传替换或直接编辑）"""
    transport_distances: Optional[Dict] = None
    transport_times: Optional[Dict] = None
    delivery_times: Optional[Dict] = None
    lease_costs: Optional[Dict] = None
    holding_costs: Optional[Dict] = None
    vehicle_costs: Optional[Dict] = None
    vehicle_fixed_costs: Optional[Dict] = None
    vehicle_capacities: Optional[Dict] = None
    order_deadlines: Optional[Dict] = None
    delivery_coords: Optional[Dict] = None


class AppConfig(BaseModel):
    """全局配置"""
    solver: SolverConfig = Field(default_factory=SolverConfig)
    cost: CostConfig = Field(default_factory=CostConfig)
    data_overrides: DataOverrides = Field(default_factory=DataOverrides)
