"use client";
import { useEffect, useMemo, useState } from "react";
import { fetchApi } from "@/lib/api";
import { ProgressMessage } from "@/lib/useWebSocket";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend, AreaChart, Area,
} from "recharts";

interface InventoryRow {
  "物流配送中心": string;
  "产品名称": string;
  "日期": string;
  "期初库存": number;
  "调拨入库": number;
  "订单出库": number;
  "期末库存": number;
}

const COLORS = ["#2563EB", "#F97316", "#16A34A", "#8B5CF6", "#DC2626", "#D97706"];

interface Props {
  solving: boolean;
  progress: ProgressMessage;
}

export default function InventoryChart({ solving, progress }: Props) {
  const [resultData, setResultData] = useState<InventoryRow[]>([]);
  const [liveDataMap, setLiveDataMap] = useState<Record<string, InventoryRow>>({});
  const [selectedCenter, setSelectedCenter] = useState("");
  const [chartType, setChartType] = useState<"line" | "area">("line");

  useEffect(() => {
    if (solving) return;
    fetchApi("/api/solve/results/inventory").then((res) => {
      if (res.data) {
        setResultData(res.data as InventoryRow[]);
      }
    }).catch(() => {});
  }, [solving]);

  useEffect(() => {
    if (!solving) return;
    const timer = setTimeout(() => {
      setResultData([]);
      setLiveDataMap({});
    }, 0);
    return () => clearTimeout(timer);
  }, [solving]);

  useEffect(() => {
    if (!solving) return;
    const activeDate = progress.active_date;
    const snapshot = Array.isArray(progress.inventory_snapshot) ? progress.inventory_snapshot : [];
    if (!activeDate || snapshot.length === 0) return;
    const timer = setTimeout(() => {
      setLiveDataMap((prev) => {
        const next = { ...prev };
        for (const item of snapshot) {
          const center = String(item.center || "");
          const product = String(item.product || "");
          if (!center || !product) continue;
          const key = `${activeDate}|${center}|${product}`;
          next[key] = {
            "物流配送中心": center,
            "产品名称": product,
            "日期": activeDate,
            "期初库存": Number(item.begin_inventory || 0),
            "调拨入库": Number(item.alloc_in || 0),
            "订单出库": Number(item.outbound || 0),
            "期末库存": Number(item.ending_inventory || 0),
          };
        }
        return next;
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [solving, progress.active_date, progress.inventory_snapshot]);

  const data = useMemo(() => {
    if (solving) return Object.values(liveDataMap);
    return resultData;
  }, [solving, liveDataMap, resultData]);

  const centers = useMemo(
    () => [...new Set(data.map((r) => r["物流配送中心"]))],
    [data],
  );
  const products = useMemo(
    () => [...new Set(data.map((r) => r["产品名称"]))],
    [data],
  );
  const effectiveCenter = centers.includes(selectedCenter) ? selectedCenter : (centers[0] || "");
  const filtered = data.filter((r) => r["物流配送中心"] === effectiveCenter);

  /* 按日期+产品聚合 */
  const dateMap = new Map<string, Record<string, number>>();
  for (const row of filtered) {
    if (!dateMap.has(row["日期"])) dateMap.set(row["日期"], {});
    const entry = dateMap.get(row["日期"])!;
    entry[row["产品名称"]] = row["期末库存"];
  }

  const chartData = Array.from(dateMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, vals]) => ({ date: date.slice(5), ...vals }));

  /* 汇总统计 */
  const totalIn = filtered.reduce((s, r) => s + (r["调拨入库"] || 0), 0);
  const totalOut = filtered.reduce((s, r) => s + (r["订单出库"] || 0), 0);
  const lastStock = filtered.length > 0 ? filtered.reduce((s, r) => s + (r["期末库存"] || 0), 0) / Math.max(products.length, 1) : 0;

  return (
    <div className="space-y-4">
      {/* 统计摘要 */}
      {data.length > 0 && (
        <div className="grid grid-cols-3 gap-4">
          <div className="stat-card">
            <div className="stat-label">总调拨入库</div>
            <div className="stat-value text-lg" style={{ color: "var(--primary)" }}>{totalIn.toLocaleString()}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">总订单出库</div>
            <div className="stat-value text-lg" style={{ color: "var(--accent)" }}>{totalOut.toLocaleString()}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">平均期末库存</div>
            <div className="stat-value text-lg" style={{ color: "var(--success)" }}>{Math.round(lastStock).toLocaleString()}</div>
          </div>
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="px-5 py-3 flex items-center justify-between" style={{ borderBottom: "1px solid var(--border)" }}>
          <div className="flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="1.8">
              <line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>
            </svg>
            <h2 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>库存动态趋势</h2>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setChartType("line")}
              className="text-xs px-2 py-1 rounded transition-colors cursor-pointer"
              style={{ background: chartType === "line" ? "var(--primary-bg)" : "transparent", color: chartType === "line" ? "var(--primary)" : "var(--muted)" }}>
              折线
            </button>
            <button onClick={() => setChartType("area")}
              className="text-xs px-2 py-1 rounded transition-colors cursor-pointer"
              style={{ background: chartType === "area" ? "var(--primary-bg)" : "transparent", color: chartType === "area" ? "var(--primary)" : "var(--muted)" }}>
              面积
            </button>
          </div>
        </div>

        {data.length === 0 ? (
          <div className="flex items-center justify-center h-64">
            <span className="text-sm" style={{ color: "var(--muted)" }}>
              {solving ? "求解进行中，实时库存正在更新..." : "暂无数据，请先启动求解"}
            </span>
          </div>
        ) : (
          <>
            {/* 配送中心选择 */}
            <div className="px-5 py-2 flex gap-1.5 flex-wrap" style={{ borderBottom: "1px solid var(--border-light)" }}>
              {centers.map((c) => (
                <button key={c} onClick={() => setSelectedCenter(c)}
                  className="rounded-full px-3 py-1 text-xs font-medium transition-all cursor-pointer"
                  style={{
                    background: effectiveCenter === c ? "var(--primary)" : "var(--card-bg-alt)",
                    color: effectiveCenter === c ? "#fff" : "var(--text-secondary)",
                  }}>
                  {c}
                </button>
              ))}
            </div>

            <div className="p-4">
              <ResponsiveContainer width="100%" height={320}>
                {chartType === "line" ? (
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={{ stroke: "#E2E8F0" }} />
                    <YAxis tick={{ fontSize: 11, fill: "#64748B" }} axisLine={{ stroke: "#E2E8F0" }} />
                    <Tooltip
                      contentStyle={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12, boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.07)" }}
                      labelStyle={{ color: "#1E293B", fontWeight: 600 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {products.map((p, i) => (
                      <Line key={p} type="monotone" dataKey={p} stroke={COLORS[i % COLORS.length]}
                        strokeWidth={2} dot={false} animationDuration={1500} />
                    ))}
                  </LineChart>
                ) : (
                  <AreaChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={{ stroke: "#E2E8F0" }} />
                    <YAxis tick={{ fontSize: 11, fill: "#64748B" }} axisLine={{ stroke: "#E2E8F0" }} />
                    <Tooltip
                      contentStyle={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12, boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.07)" }}
                      labelStyle={{ color: "#1E293B", fontWeight: 600 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {products.map((p, i) => (
                      <Area key={p} type="monotone" dataKey={p} stroke={COLORS[i % COLORS.length]}
                        fill={COLORS[i % COLORS.length]} fillOpacity={0.15} strokeWidth={2} animationDuration={1500} />
                    ))}
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
