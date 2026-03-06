"use client";
import { useState, useEffect } from "react";
import { fetchApi, API_BASE } from "@/lib/api";

interface ResultSummary {
  status?: string;
  costs: { W1: number; W2: number; W3: number; W4: number; total: number };
  location_count: number;
  allocation_count: number;
  fulfillment_count: number;
  inventory_count: number;
  elapsed_seconds: number;
  rounds?: number;
  solution_type?: string;
  is_feasible?: boolean;
  unassigned_orders?: number;
  time_violations?: number;
  unfulfilled_count?: number;
  optimality?: {
    combo_search_space?: number;
    combo_evaluated?: number;
    feasible_combo_count?: number;
    global_combo_optimal?: boolean;
    best_feasible_cost?: number | null;
    best_any_cost?: number | null;
  };
  interval_pricing_stats?: {
    enabled?: boolean;
    total_transport_cost_calls?: number;
    matched_calls?: number;
    match_rate?: number;
    rule_hits?: Array<{
      rule_index: number;
      rule_name: string;
      hits: number;
    }>;
  };
  factory_usage_counts?: Record<string, number>;
  unused_factories?: string[];
  validation?: {
    ok: boolean;
    errors: string[];
    warnings: string[];
    metrics: Record<string, number>;
  };
}

const TABS = [
  { key: "location", label: "选址决策", icon: (<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>) },
  { key: "allocation", label: "调拨计划", icon: (<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>) },
  { key: "fulfillment", label: "订单履约", icon: (<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>) },
  { key: "inventory", label: "库存监控", icon: (<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>) },
];

const fmtNum = (v: number) => v.toLocaleString("zh-CN", { maximumFractionDigits: 0 });

export default function ResultsPanel({ solving }: { solving: boolean }) {
  const [summary, setSummary] = useState<ResultSummary | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<string>("location");
  const [tableData, setTableData] = useState<Record<string, unknown>[]>([]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;

    async function loadSummary() {
      try {
        const res = await fetchApi("/api/solve/results");
        if (res?.costs) setSummary(res);
      } catch {
        // 忽略摘要加载失败
      }
      try {
        const res = await fetchApi("/api/output/list");
        if (res.files) setFiles(res.files);
      } catch {
        // 忽略文件列表失败
      }
    }

    loadSummary();
    if (solving) {
      timer = setInterval(loadSummary, 3000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [solving]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;

    async function loadTable() {
      try {
        const res = await fetchApi(`/api/solve/results/${activeTab}`);
        if (res.data) setTableData(res.data);
        else setTableData([]);
      } catch {
        setTableData([]);
      }
    }

    loadTable();
    if (solving) {
      timer = setInterval(loadTable, 3000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [activeTab, solving]);

  if (!summary || summary.status === "pending") {
    return (
      <div className="card flex items-center justify-center h-48">
        <div className="text-center">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="1.5" className="mx-auto mb-3">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
          </svg>
          <span className="text-sm" style={{ color: "var(--muted)" }}>
            {solving ? "求解进行中，结果面板正在等待实时快照..." : "暂无结果，请先启动求解"}
          </span>
        </div>
      </div>
    );
  }

  const costBreakdown = [
    { label: "W1 租赁", value: summary.costs.W1, color: "#2563EB", pct: summary.costs.total > 0 ? (summary.costs.W1 / summary.costs.total * 100) : 0 },
    { label: "W2 调拨", value: summary.costs.W2, color: "#F97316", pct: summary.costs.total > 0 ? (summary.costs.W2 / summary.costs.total * 100) : 0 },
    { label: "W3 库存", value: summary.costs.W3, color: "#D97706", pct: summary.costs.total > 0 ? (summary.costs.W3 / summary.costs.total * 100) : 0 },
    { label: "W4 履约", value: summary.costs.W4, color: "#16A34A", pct: summary.costs.total > 0 ? (summary.costs.W4 / summary.costs.total * 100) : 0 },
  ];

  return (
    <div className="space-y-6">
      {/* 成本总览 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 总成本卡片 */}
        <div className="card p-6 flex flex-col items-center justify-center" style={{ background: "var(--primary-bg)" }}>
          <span className="text-xs font-medium" style={{ color: "var(--primary)" }}>总成本</span>
          <span className="text-3xl font-bold mt-1" style={{ color: "var(--primary)" }}>{fmtNum(summary.costs.total)}</span>
          <span className="text-xs mt-1" style={{ color: "var(--muted)" }}>元</span>
        </div>

        {/* 成本分解 */}
        <div className="card p-5 lg:col-span-2">
          <h3 className="text-xs font-semibold mb-3" style={{ color: "var(--text-secondary)" }}>成本构成</h3>
          {/* 堆叠条 */}
          <div className="flex rounded-full h-3 overflow-hidden mb-4">
            {costBreakdown.map(c => (
              <div key={c.label} style={{ width: `${c.pct}%`, background: c.color }} title={`${c.label}: ${c.pct.toFixed(1)}%`} />
            ))}
          </div>
          <div className="grid grid-cols-4 gap-3">
            {costBreakdown.map(c => (
              <div key={c.label} className="text-center">
                <div className="flex items-center justify-center gap-1.5 mb-1">
                  <span className="w-2.5 h-2.5 rounded-sm" style={{ background: c.color }} />
                  <span className="text-xs" style={{ color: "var(--text-secondary)" }}>{c.label}</span>
                </div>
                <div className="text-sm font-bold" style={{ color: c.color }}>{fmtNum(c.value)}</div>
                <div className="text-xs" style={{ color: "var(--muted)" }}>{c.pct.toFixed(1)}%</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 统计指标 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "选址数量", value: summary.location_count, unit: "个", color: "var(--primary)" },
          { label: "调拨次数", value: summary.allocation_count, unit: "次", color: "var(--accent)" },
          { label: "履约订单", value: summary.fulfillment_count, unit: "条", color: "var(--success)" },
          { label: "求解耗时", value: summary.elapsed_seconds.toFixed(1), unit: "秒", color: "var(--warning)" },
        ].map(item => (
          <div key={item.label} className="stat-card">
            <div className="stat-label">{item.label}</div>
            <div className="stat-value text-2xl" style={{ color: item.color }}>
              {item.value}
              <span className="text-xs font-normal ml-1" style={{ color: "var(--muted)" }}>{item.unit}</span>
            </div>
          </div>
        ))}
      </div>

      {summary.validation && (
        <div className="card p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>结果校验</h3>
            <span className={`badge ${summary.validation.ok ? "badge-success" : "badge-danger"}`}>
              {summary.validation.ok ? "通过" : "异常"}
            </span>
          </div>
          <div className="mt-2 text-xs" style={{ color: "var(--text-secondary)" }}>
            解类型: {summary.solution_type || "-"}；可行性: {summary.is_feasible ? "可行" : "不可行"}；
            未分配订单: {summary.unassigned_orders ?? 0}；时效违规: {summary.time_violations ?? 0}；未履约: {summary.unfulfilled_count ?? 0}
          </div>
          {summary.optimality && (
            <div className="mt-2 text-xs" style={{ color: "var(--text-secondary)" }}>
              全组合最优证书: 评估 {summary.optimality.combo_evaluated ?? 0}/{summary.optimality.combo_search_space ?? 0} 组，
              可行 {summary.optimality.feasible_combo_count ?? 0} 组，
              证书状态 {summary.optimality.global_combo_optimal ? "成立" : "未成立"}
            </div>
          )}
          {summary.validation.errors.length > 0 && (
            <div className="mt-2 text-xs" style={{ color: "var(--danger)" }}>
              {summary.validation.errors.join("；")}
            </div>
          )}
          {summary.validation.warnings.length > 0 && (
            <div className="mt-2 text-xs" style={{ color: "var(--warning)" }}>
              {summary.validation.warnings.join("；")}
            </div>
          )}
          {summary.rounds !== undefined && (
            <div className="mt-2 text-xs" style={{ color: "var(--muted)" }}>优化轮次: {summary.rounds}</div>
          )}
          {summary.factory_usage_counts && (
            <div className="mt-2 text-xs" style={{ color: "var(--text-secondary)" }}>
              工厂参与次数：
              {Object.entries(summary.factory_usage_counts).map(([factory, count]) => `${factory}=${count}`).join("；") || "-"}
              {summary.unused_factories && summary.unused_factories.length > 0 ? `；未参与：${summary.unused_factories.join("、")}` : ""}
            </div>
          )}
          {summary.interval_pricing_stats?.enabled && (
            <div className="mt-2 text-xs" style={{ color: "var(--text-secondary)" }}>
              阶梯计费命中：{summary.interval_pricing_stats.matched_calls ?? 0}/{summary.interval_pricing_stats.total_transport_cost_calls ?? 0}
              （命中率 {(((summary.interval_pricing_stats.match_rate || 0) * 100)).toFixed(1)}%）
              {summary.interval_pricing_stats.rule_hits && summary.interval_pricing_stats.rule_hits.length > 0
                ? `；规则：${summary.interval_pricing_stats.rule_hits.map((r) => `#${r.rule_index}${r.rule_name}:${r.hits}`).join("，")}`
                : ""}
            </div>
          )}
        </div>
      )}

      {/* 数据详情 */}
      <div className="card overflow-hidden">
        {/* Tab头 */}
        <div className="flex" style={{ borderBottom: "1px solid var(--border)" }}>
          {TABS.map(tab => (
            <button key={tab.key} onClick={() => setActiveTab(tab.key)}
              className="flex items-center gap-1.5 px-4 py-3 text-sm font-medium transition-all cursor-pointer"
              style={{
                color: activeTab === tab.key ? "var(--primary)" : "var(--muted)",
                borderBottom: activeTab === tab.key ? "2px solid var(--primary)" : "2px solid transparent",
                background: activeTab === tab.key ? "var(--primary-bg)" : "transparent",
              }}>
              {tab.icon}
              {tab.label}
              {activeTab === tab.key && tableData.length > 0 && (
                <span className="badge badge-primary text-xs ml-1">{tableData.length}</span>
              )}
            </button>
          ))}
        </div>

        {/* 数据表 */}
        {tableData.length > 0 ? (
          <div className="overflow-auto" style={{ maxHeight: 400 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th className="text-center w-10">#</th>
                  {Object.keys(tableData[0]).map(col => (
                    <th key={col} className="whitespace-nowrap">{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tableData.slice(0, 100).map((row, i) => (
                  <tr key={i}>
                    <td className="text-center text-xs" style={{ color: "var(--muted)" }}>{i + 1}</td>
                    {Object.values(row).map((val, j) => (
                      <td key={j} className="whitespace-nowrap">{String(val ?? "")}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex items-center justify-center h-32">
            <span className="text-sm" style={{ color: "var(--muted)" }}>暂无数据</span>
          </div>
        )}
        {tableData.length > 100 && (
          <div className="px-4 py-2 text-xs text-center" style={{ color: "var(--muted)", borderTop: "1px solid var(--border)" }}>
            仅显示前 100 行，共 {tableData.length} 行
          </div>
        )}
      </div>

      {/* 下载区域 */}
      {files.length > 0 && (
        <div className="card p-5">
          <div className="flex items-center gap-2 mb-3">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="1.8">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            <h3 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>下载结果文件</h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {files.map(f => (
              <a key={f} href={`${API_BASE}/api/output/download/${encodeURIComponent(f)}`}
                download
                className="flex items-center gap-3 p-3 rounded-lg transition-all hover:shadow-md"
                style={{ background: "var(--card-bg-alt)", border: "1px solid var(--border)" }}>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                  style={{ background: f.endsWith(".xlsx") ? "#16A34A20" : "#2563EB20" }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                    stroke={f.endsWith(".xlsx") ? "#16A34A" : "#2563EB"} strokeWidth="1.8">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
                  </svg>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate" style={{ color: "var(--foreground)" }}>{f}</div>
                  <div className="text-xs" style={{ color: "var(--muted)" }}>点击下载</div>
                </div>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="1.8">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
                </svg>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
