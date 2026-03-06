"use client";
import { ProgressMessage } from "@/lib/useWebSocket";

interface Props {
  progress: ProgressMessage;
  paused?: boolean;
}

export default function ProgressPanel({ progress, paused }: Props) {
  const { phase, stage, percent, costs } = progress;

  const costItems = [
    { label: "W1 租赁成本", value: costs.W1, color: "#2563EB" },
    { label: "W2 调拨成本", value: costs.W2, color: "#F97316" },
    { label: "W3 库存成本", value: costs.W3, color: "#D97706" },
    { label: "W4 履约成本", value: costs.W4, color: "#16A34A" },
  ];

  const maxCost = Math.max(...costItems.map((c) => c.value), 1);

  /* 状态文字和颜色 */
  const statusText = phase === "idle" ? "等待启动" :
    phase === "completed" ? "求解完成" :
    paused ? "已暂停" : stage || "求解中";
  const statusColor = phase === "completed" ? "var(--success)" :
    paused ? "var(--warning)" :
    phase === "solving" ? "var(--primary)" : "var(--muted)";

  return (
    <div className="card p-5 space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>求解进度</h2>
        <span className="badge" style={{
          background: phase === "completed" ? "var(--success-bg)" : paused ? "var(--warning-bg)" : phase === "solving" ? "var(--primary-bg)" : "var(--card-bg-alt)",
          color: statusColor,
        }}>
          <span className="w-1.5 h-1.5 rounded-full mr-1.5" style={{ background: statusColor }} />
          {statusText}
        </span>
      </div>

      {/* 进度条 */}
      <div>
        <div className="flex justify-between text-xs mb-2">
          <span style={{ color: "var(--text-secondary)" }}>完成度</span>
          <span className="font-semibold" style={{ color: "var(--foreground)" }}>{percent}%</span>
        </div>
        <div className="rounded-full h-2.5 overflow-hidden" style={{ background: "var(--card-bg-alt)" }}>
          <div
            className={`h-full rounded-full transition-all duration-500 ${phase === "solving" && !paused ? "progress-animated" : ""}`}
            style={{
              width: `${percent}%`,
              background: paused ? "var(--warning)" : `linear-gradient(90deg, var(--primary), var(--secondary))`,
            }}
          />
        </div>
      </div>

      {/* 成本分解条形图 */}
      <div>
        <h3 className="text-xs font-semibold mb-3" style={{ color: "var(--text-secondary)" }}>成本分解</h3>
        <div className="space-y-3">
          {costItems.map((item) => (
            <div key={item.label}>
              <div className="flex justify-between text-xs mb-1">
                <span style={{ color: "var(--text-secondary)" }}>{item.label}</span>
                <span className="font-mono font-semibold" style={{ color: item.color }}>
                  {item.value.toLocaleString("zh-CN", { maximumFractionDigits: 0 })}
                </span>
              </div>
              <div className="rounded-full h-1.5 overflow-hidden" style={{ background: "var(--card-bg-alt)" }}>
                <div className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${(item.value / maxCost) * 100}%`, background: item.color, opacity: 0.85 }} />
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 pt-3 flex justify-between text-sm" style={{ borderTop: "1px solid var(--border)" }}>
          <span className="font-semibold" style={{ color: "var(--foreground)" }}>总成本</span>
          <span className="font-mono font-bold" style={{ color: "var(--primary)" }}>
            {costs.total.toLocaleString("zh-CN", { maximumFractionDigits: 0 })} 元
          </span>
        </div>
      </div>
    </div>
  );
}
