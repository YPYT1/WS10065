"use client";
import { useEffect, useRef, useState } from "react";
import { fetchApi, postApi, API_BASE } from "@/lib/api";

interface SolverConfig {
  max_centers: number;
  max_backlog_days: number;
  force_full_truck: boolean;
  solve_time_limit: number;
  optimize_until_time_limit: boolean;
  detailed_log_rounds: number;
  initial_inventory_days: number;
  rop_days: number;
  force_factory_participation: boolean;
  factory_balance_weight: number;
}

interface IntervalRule {
  min_distance_km: number;
  max_distance_km: number | null;
  min_quantity_ton: number;
  max_quantity_ton: number | null;
  unit_cost_multiplier: number;
  fixed_cost_multiplier: number;
  note: string;
}

interface CostConfig {
  use_interval_pricing: boolean;
  interval_rules: IntervalRule[];
}

interface DataOverrides {
  transport_distances?: Record<string, unknown>;
  transport_times?: Record<string, unknown>;
  delivery_times?: Record<string, unknown>;
  lease_costs?: Record<string, unknown>;
  holding_costs?: Record<string, unknown>;
  vehicle_costs?: Record<string, unknown>;
  vehicle_fixed_costs?: Record<string, unknown>;
  vehicle_capacities?: Record<string, unknown>;
  order_deadlines?: Record<string, unknown>;
  delivery_coords?: Record<string, unknown>;
}

type OverrideKey = keyof DataOverrides;
type SectionKey = "solver" | "cost" | "overrides" | "data";

const DEFAULT_SOLVER: SolverConfig = {
  max_centers: 3,
  max_backlog_days: 2,
  force_full_truck: true,
  solve_time_limit: 7200,
  optimize_until_time_limit: true,
  detailed_log_rounds: 6,
  initial_inventory_days: 2,
  rop_days: 1,
  force_factory_participation: true,
  factory_balance_weight: 50,
};

const DEFAULT_COST: CostConfig = {
  use_interval_pricing: false,
  interval_rules: [],
};

const SOLVER_FIELDS: { key: keyof SolverConfig; label: string; desc: string; min: number; max: number; step?: number; type?: "checkbox" }[] = [
  { key: "max_centers", label: "选址上限 P", desc: "最多选择的配送中心数量", min: 1, max: 20 },
  { key: "max_backlog_days", label: "最大压单天数", desc: "订单允许的最大等待天数", min: 0, max: 7 },
  { key: "initial_inventory_days", label: "初始库存天数", desc: "按未来N天需求设定初始库存", min: 1, max: 14 },
  { key: "rop_days", label: "ROP天数", desc: "再订货点=未来N天需求量", min: 1, max: 14 },
  { key: "solve_time_limit", label: "求解时间上限(秒)", desc: "持续优化的总时长上限", min: 30, max: 28800, step: 10 },
  { key: "optimize_until_time_limit", label: "持续优化到时间上限", desc: "开启后在时限内持续改进结果", min: 0, max: 1, type: "checkbox" },
  { key: "detailed_log_rounds", label: "详细日志轮次", desc: "仅前N轮输出详细调拨/履约日志", min: 0, max: 50 },
  { key: "force_full_truck", label: "强制整车运输", desc: "启用后每次调拨装满整车", min: 0, max: 1, type: "checkbox" },
  { key: "force_factory_participation", label: "优先覆盖全部工厂", desc: "启用后优先让未参与工厂先参与调拨", min: 0, max: 1, type: "checkbox" },
  { key: "factory_balance_weight", label: "工厂均衡权重", desc: "越大越均衡，越小越偏向最短距离", min: 0, max: 500, step: 1 },
];

const DEFAULT_INTERVAL_RULE: IntervalRule = {
  min_distance_km: 0,
  max_distance_km: 300,
  min_quantity_ton: 0,
  max_quantity_ton: null,
  unit_cost_multiplier: 1.0,
  fixed_cost_multiplier: 1.0,
  note: "默认规则",
};

const OVERRIDE_KEYS: OverrideKey[] = [
  "transport_distances",
  "transport_times",
  "delivery_times",
  "lease_costs",
  "holding_costs",
  "vehicle_costs",
  "vehicle_fixed_costs",
  "vehicle_capacities",
  "order_deadlines",
  "delivery_coords",
];

const OVERRIDE_TEMPLATES: Record<OverrideKey, Record<string, unknown>> = {
  transport_distances: { rows: [{ factory: "长丰基地", center: "合肥市", distance: 85 }] },
  transport_times: { rows: [{ factory: "长丰基地", center: "合肥市", transport_days: 1 }] },
  delivery_times: { rows: [{ center: "合肥市", city: "南京市", delivery_days: 1 }] },
  lease_costs: { map: { 合肥市: 140, 广州市: 150 } },
  holding_costs: { rows: [{ center: "合肥市", product: "产品A", holding_cost: 1.2 }] },
  vehicle_costs: { map: { "4.2": 2.4, "6.8": 2.9 } },
  vehicle_fixed_costs: { map: { "4.2": 260, "6.8": 420 } },
  vehicle_capacities: { map: { "4.2": 8, "6.8": 12 } },
  order_deadlines: { map: { 南京市: 2, 广州市: 3 } },
  delivery_coords: { rows: [{ city: "南京市", lng: 118.78, lat: 32.04 }] },
};

function prettyLabel(key: OverrideKey): string {
  const labels: Record<OverrideKey, string> = {
    transport_distances: "工厂-中心运输距离",
    transport_times: "工厂-中心运输时间",
    delivery_times: "中心-城市配送时效",
    lease_costs: "中心租赁成本",
    holding_costs: "库存持有成本",
    vehicle_costs: "车型单位运输成本",
    vehicle_fixed_costs: "车型固定使用成本",
    vehicle_capacities: "车型容量",
    order_deadlines: "城市订单时效约束",
    delivery_coords: "城市坐标",
  };
  return labels[key];
}

export default function ConfigPanel() {
  const [solver, setSolver] = useState<SolverConfig>(DEFAULT_SOLVER);
  const [cost, setCost] = useState<CostConfig>(DEFAULT_COST);
  const [overrideText, setOverrideText] = useState<Record<OverrideKey, string>>(() =>
    OVERRIDE_KEYS.reduce((acc, key) => ({ ...acc, [key]: "" }), {} as Record<OverrideKey, string>),
  );

  const [dataTables, setDataTables] = useState<string[]>([]);
  const [editTable, setEditTable] = useState<string>("");
  const [tableData, setTableData] = useState<Record<string, unknown>[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [activeSection, setActiveSection] = useState<SectionKey>("solver");
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetchApi("/api/config").then((cfg) => {
      if (cfg.solver) setSolver(cfg.solver);
      if (cfg.cost) setCost(cfg.cost);
      const overrides: DataOverrides = cfg.data_overrides || {};
      const next = { ...overrideText };
      OVERRIDE_KEYS.forEach((key) => {
        const val = overrides[key];
        next[key] = val ? JSON.stringify(val, null, 2) : "";
      });
      setOverrideText(next);
    }).catch(() => {});

    fetchApi("/api/data/summary").then((summary) => {
      setDataTables(Object.keys(summary || {}));
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function buildDataOverrides(): DataOverrides {
    const overrides: DataOverrides = {};
    OVERRIDE_KEYS.forEach((key) => {
      const raw = overrideText[key].trim();
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          overrides[key] = parsed as Record<string, unknown>;
        }
      } catch {
        throw new Error(`覆盖参数 [${prettyLabel(key)}] JSON 格式错误`);
      }
    });
    return overrides;
  }

  async function saveConfig() {
    setErrorMsg("");
    setSaving(true);
    try {
      const data_overrides = buildDataOverrides();
      await postApi("/api/config", { solver, cost, data_overrides });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  function exportConfig() {
    try {
      const data_overrides = buildDataOverrides();
      const payload = { solver, cost, data_overrides };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mts-config-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "导出失败");
    }
  }

  async function importConfig(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const cfg = JSON.parse(text);
      if (cfg.solver) setSolver(cfg.solver);
      if (cfg.cost) setCost(cfg.cost);
      const overrides = (cfg.data_overrides || {}) as DataOverrides;
      const next = OVERRIDE_KEYS.reduce((acc, key) => {
        acc[key] = overrides[key] ? JSON.stringify(overrides[key], null, 2) : "";
        return acc;
      }, {} as Record<OverrideKey, string>);
      setOverrideText(next);
      setErrorMsg("");
    } catch {
      setErrorMsg("导入配置失败：文件格式无效");
    } finally {
      e.target.value = "";
    }
  }

  function resetDefaults() {
    setSolver(DEFAULT_SOLVER);
    setCost(DEFAULT_COST);
    setOverrideText(OVERRIDE_KEYS.reduce((acc, key) => ({ ...acc, [key]: "" }), {} as Record<OverrideKey, string>));
    setErrorMsg("");
  }

  async function loadTable(name: string) {
    setEditTable(name);
    const res = await fetchApi(`/api/data/table/${name}`);
    setTableData(Array.isArray(res.data) ? res.data : []);
  }

  async function saveTable() {
    if (!editTable) return;
    setSaving(true);
    setErrorMsg("");
    try {
      await postApi(`/api/data/table/${editTable}`, { data: tableData });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      setErrorMsg("保存数据表失败");
    } finally {
      setSaving(false);
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    await fetch(`${API_BASE}/api/data/upload`, { method: "POST", body: formData });
    const summary = await fetchApi("/api/data/summary");
    setDataTables(Object.keys(summary || {}));
  }

  function updateRule(index: number, patch: Partial<IntervalRule>) {
    const next = [...cost.interval_rules];
    next[index] = { ...next[index], ...patch };
    setCost({ ...cost, interval_rules: next });
  }

  function addRule() {
    setCost({
      ...cost,
      interval_rules: [
        ...cost.interval_rules,
        { ...DEFAULT_INTERVAL_RULE, note: `规则${cost.interval_rules.length + 1}` },
      ],
    });
  }

  function removeRule(index: number) {
    setCost({ ...cost, interval_rules: cost.interval_rules.filter((_, i) => i !== index) });
  }

  const sections = [
    { key: "solver" as const, label: "求解参数" },
    { key: "cost" as const, label: "计费模式" },
    { key: "overrides" as const, label: "主数据覆盖" },
    { key: "data" as const, label: "主数据管理" },
  ];

  return (
    <div className="space-y-6">
      <div
        className="card p-4 flex flex-col md:flex-row gap-3 md:items-center md:justify-between"
        style={{ background: "linear-gradient(120deg, #eff6ff 0%, #f8fafc 45%, #fff7ed 100%)" }}
      >
        <div>
          <h3 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>配置中心</h3>
          <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>
            所有动态参数均可配置。主数据覆盖会在下一次启动求解时生效。
          </p>
          {errorMsg && <p className="text-xs mt-1" style={{ color: "var(--danger)" }}>{errorMsg}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-outline text-xs px-3 py-1.5" onClick={exportConfig}>导出配置</button>
          <button className="btn-outline text-xs px-3 py-1.5" onClick={() => importInputRef.current?.click()}>导入配置</button>
          <input ref={importInputRef} className="hidden" type="file" accept=".json" onChange={importConfig} />
          <button className="btn-outline text-xs px-3 py-1.5" onClick={resetDefaults}>恢复默认</button>
          <button onClick={saveConfig} disabled={saving} className={`text-xs px-3 py-1.5 rounded-lg font-medium ${saved ? "btn-success" : "btn-primary"}`}>
            {saving ? "保存中..." : saved ? "已保存" : "保存全部配置"}
          </button>
        </div>
      </div>

      <div className="flex gap-1 p-1 rounded-lg" style={{ background: "var(--card-bg-alt)" }}>
        {sections.map((s) => (
          <button
            key={s.key}
            onClick={() => setActiveSection(s.key)}
            className="flex-1 py-2 text-sm font-medium rounded-md transition-all cursor-pointer"
            style={{
              background: activeSection === s.key ? "var(--card-bg)" : "transparent",
              color: activeSection === s.key ? "var(--foreground)" : "var(--muted)",
              boxShadow: activeSection === s.key ? "var(--shadow-sm)" : "none",
            }}
          >
            {s.label}
          </button>
        ))}
      </div>

      {activeSection === "solver" && (
        <div className="card p-6 space-y-5 animate-fade-in">
          <h3 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>求解器参数</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {SOLVER_FIELDS.map((f) => (
              <div key={f.key} className="p-3 rounded-lg" style={{ background: "var(--card-bg-alt)" }}>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-sm font-medium" style={{ color: "var(--foreground)" }}>{f.label}</label>
                  {f.type === "checkbox" ? (
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={solver[f.key] as boolean}
                        onChange={(e) => setSolver({ ...solver, [f.key]: e.target.checked })}
                        className="sr-only peer"
                      />
                      <div className="w-9 h-5 rounded-full peer transition-colors" style={{ background: solver[f.key] ? "var(--primary)" : "var(--border)" }}>
                        <div className="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform" style={{ transform: solver[f.key] ? "translateX(16px)" : "translateX(0)" }} />
                      </div>
                    </label>
                  ) : (
                    <input
                      type="number"
                      min={f.min}
                      max={f.max}
                      step={f.step || 1}
                      value={solver[f.key] as number}
                      onChange={(e) => setSolver({ ...solver, [f.key]: +e.target.value })}
                      className="input-field text-right text-sm py-1.5"
                      style={{ width: 84, minWidth: 84 }}
                    />
                  )}
                </div>
                <p className="text-xs" style={{ color: "var(--muted)" }}>{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeSection === "cost" && (
        <div className="card p-6 space-y-5 animate-fade-in">
          <h3 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>计费模式</h3>
          <div className="space-y-3">
            <div
              className="p-4 rounded-lg cursor-pointer transition-all"
              onClick={() => setCost({ ...cost, use_interval_pricing: false })}
              style={{
                background: !cost.use_interval_pricing ? "var(--primary-bg)" : "var(--card-bg-alt)",
                border: `2px solid ${!cost.use_interval_pricing ? "var(--primary)" : "var(--border)"}`,
              }}
            >
              <p className="text-sm font-medium" style={{ color: "var(--foreground)" }}>固定费率计费</p>
              <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>
                运输费 = 单位运输成本 x 重量 x 距离 + 固定用车成本
              </p>
            </div>

            <div
              className="p-4 rounded-lg cursor-pointer transition-all"
              onClick={() => setCost({
                ...cost,
                use_interval_pricing: true,
                interval_rules: cost.interval_rules.length > 0 ? cost.interval_rules : [{ ...DEFAULT_INTERVAL_RULE }],
              })}
              style={{
                background: cost.use_interval_pricing ? "var(--primary-bg)" : "var(--card-bg-alt)",
                border: `2px solid ${cost.use_interval_pricing ? "var(--primary)" : "var(--border)"}`,
              }}
            >
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium" style={{ color: "var(--foreground)" }}>区间阶梯计费</p>
                <span className="badge badge-success text-xs">已启用</span>
              </div>
              <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>根据重量/距离区间使用不同费率</p>
            </div>
          </div>

          {cost.use_interval_pricing && (
            <div className="p-4 rounded-lg space-y-3" style={{ background: "var(--card-bg-alt)" }}>
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium" style={{ color: "var(--foreground)" }}>区间规则</p>
                <button className="btn-outline text-xs px-3 py-1.5" onClick={addRule}>新增规则</button>
              </div>

              {cost.interval_rules.map((rule, idx) => (
                <div key={idx} className="p-3 rounded-lg space-y-2" style={{ background: "var(--card-bg)", border: "1px solid var(--border)" }}>
                  <div className="flex items-center justify-between">
                    <input
                      value={rule.note}
                      onChange={(e) => updateRule(idx, { note: e.target.value })}
                      className="input-field text-sm py-1.5 px-2"
                      style={{ width: 132, minWidth: 132 }}
                      placeholder={`规则${idx + 1}`}
                    />
                    <button className="btn-danger text-xs px-2 py-1.5" onClick={() => removeRule(idx)}>删除</button>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                    <label className="flex flex-col gap-1" style={{ color: "var(--muted)" }}>
                      距离下限(km)
                      <input type="number" value={rule.min_distance_km} onChange={(e) => updateRule(idx, { min_distance_km: +e.target.value })} className="input-field py-1.5 px-2 text-sm" style={{ maxWidth: 132 }} />
                    </label>
                    <label className="flex flex-col gap-1" style={{ color: "var(--muted)" }}>
                      距离上限(km)
                      <input type="number" value={rule.max_distance_km ?? ""} onChange={(e) => updateRule(idx, { max_distance_km: e.target.value === "" ? null : +e.target.value })} className="input-field py-1.5 px-2 text-sm" style={{ maxWidth: 132 }} placeholder="不设上限" />
                    </label>
                    <label className="flex flex-col gap-1" style={{ color: "var(--muted)" }}>
                      重量下限(吨)
                      <input type="number" value={rule.min_quantity_ton} onChange={(e) => updateRule(idx, { min_quantity_ton: +e.target.value })} className="input-field py-1.5 px-2 text-sm" style={{ maxWidth: 132 }} />
                    </label>
                    <label className="flex flex-col gap-1" style={{ color: "var(--muted)" }}>
                      重量上限(吨)
                      <input type="number" value={rule.max_quantity_ton ?? ""} onChange={(e) => updateRule(idx, { max_quantity_ton: e.target.value === "" ? null : +e.target.value })} className="input-field py-1.5 px-2 text-sm" style={{ maxWidth: 132 }} placeholder="不设上限" />
                    </label>
                    <label className="flex flex-col gap-1" style={{ color: "var(--muted)" }}>
                      单位费率系数
                      <input type="number" step="0.01" value={rule.unit_cost_multiplier} onChange={(e) => updateRule(idx, { unit_cost_multiplier: +e.target.value })} className="input-field py-1.5 px-2 text-sm" style={{ maxWidth: 132 }} />
                    </label>
                    <label className="flex flex-col gap-1" style={{ color: "var(--muted)" }}>
                      固定费系数
                      <input type="number" step="0.01" value={rule.fixed_cost_multiplier} onChange={(e) => updateRule(idx, { fixed_cost_multiplier: +e.target.value })} className="input-field py-1.5 px-2 text-sm" style={{ maxWidth: 132 }} />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeSection === "overrides" && (
        <div className="card p-6 space-y-5 animate-fade-in">
          <h3 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>主数据覆盖（JSON）</h3>
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            支持按字段覆盖主数据，格式建议使用 `{"{ map: {...} }"}` 或 `{"{ rows: [...] }"}`。保存后在下一次启动求解生效。
          </p>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {OVERRIDE_KEYS.map((key) => (
              <div key={key} className="p-3 rounded-lg space-y-2" style={{ background: "var(--card-bg-alt)" }}>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium" style={{ color: "var(--foreground)" }}>{prettyLabel(key)}</p>
                  <button
                    className="btn-outline text-xs px-2 py-1"
                    onClick={() => setOverrideText((prev) => ({ ...prev, [key]: JSON.stringify(OVERRIDE_TEMPLATES[key], null, 2) }))}
                  >
                    填入模板
                  </button>
                </div>
                <textarea
                  value={overrideText[key]}
                  onChange={(e) => setOverrideText((prev) => ({ ...prev, [key]: e.target.value }))}
                  className="input-field font-mono text-xs"
                  style={{ minHeight: 150, resize: "vertical", width: "100%" }}
                  placeholder={`请输入 ${prettyLabel(key)} 覆盖 JSON`}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {activeSection === "data" && (
        <div className="card p-6 space-y-5 animate-fade-in">
          <h3 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>主数据管理</h3>
          <label
            className="flex flex-col items-center justify-center py-6 rounded-lg cursor-pointer transition-colors hover:opacity-90"
            style={{ background: "var(--card-bg-alt)", border: "2px dashed var(--border)" }}
          >
            <span className="text-sm mt-2" style={{ color: "var(--text-secondary)" }}>点击上传替换数据文件</span>
            <span className="text-xs mt-1" style={{ color: "var(--muted)" }}>支持 .csv / .xlsx / .xls</span>
            <input type="file" accept=".csv,.xlsx,.xls" onChange={handleUpload} className="hidden" />
          </label>

          {dataTables.length > 0 && (
            <div>
              <p className="text-xs font-medium mb-2" style={{ color: "var(--text-secondary)" }}>
                点击查看/编辑数据表 ({dataTables.length} 个)
              </p>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                {dataTables.map((t) => (
                  <button
                    key={t}
                    onClick={() => loadTable(t)}
                    className="px-3 py-2 text-xs font-medium rounded-lg transition-all text-left cursor-pointer"
                    style={{
                      background: editTable === t ? "var(--primary)" : "var(--card-bg-alt)",
                      color: editTable === t ? "#fff" : "var(--text-secondary)",
                      border: `1px solid ${editTable === t ? "var(--primary)" : "var(--border)"}`,
                    }}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          )}

          {editTable && tableData.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>
                  {editTable} <span className="font-normal text-xs" style={{ color: "var(--muted)" }}>({tableData.length} 行)</span>
                </h4>
                <button
                  onClick={saveTable}
                  disabled={saving}
                  className={`text-xs px-3 py-1.5 rounded-lg font-medium ${saved ? "btn-success" : "btn-primary"}`}
                >
                  {saving ? "保存中..." : saved ? "已保存" : "保存修改"}
                </button>
              </div>
              <div className="overflow-auto rounded-lg" style={{ maxHeight: 320, border: "1px solid var(--border)" }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th className="text-center w-10">#</th>
                      {Object.keys(tableData[0]).map((col) => (
                        <th key={col} className="whitespace-nowrap">{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tableData.slice(0, 50).map((row, i) => (
                      <tr key={i}>
                        <td className="text-center text-xs" style={{ color: "var(--muted)" }}>{i + 1}</td>
                        {Object.entries(row).map(([col, val], j) => (
                          <td key={j} className="p-0">
                            <input
                              value={String(val ?? "")}
                              onChange={(e) => {
                                const updated = [...tableData];
                                updated[i] = { ...updated[i], [col]: e.target.value };
                                setTableData(updated);
                              }}
                              className="w-full bg-transparent text-xs px-3 py-2 outline-none focus:bg-blue-50 transition-colors"
                              style={{ color: "var(--foreground)", minWidth: 80 }}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {tableData.length > 50 && (
                <p className="text-xs text-center" style={{ color: "var(--muted)" }}>
                  仅显示前 50 行，共 {tableData.length} 行
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
