"use client";
import { useState } from "react";
import { useWebSocket } from "@/lib/useWebSocket";
import { postApi } from "@/lib/api";
import ConfigPanel from "@/components/ConfigPanel";
import ProgressPanel from "@/components/ProgressPanel";
import LogPanel from "@/components/LogPanel";
import InventoryChart from "@/components/InventoryChart";
import LogisticsMap from "@/components/LogisticsMap";
import ResultsPanel from "@/components/ResultsPanel";
import RouteAnimation from "@/components/RouteAnimation";

type Page = "dashboard" | "config" | "results" | "map" | "inventory";

/* 侧边栏菜单项SVG图标 */
function SvgDashboard() {
  return (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>);
}
function SvgConfig() {
  return (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>);
}
function SvgMap() {
  return (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>);
}
function SvgChart() {
  return (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>);
}
function SvgResults() {
  return (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>);
}

const NAV_ITEMS: { key: Page; label: string; icon: React.ReactNode }[] = [
  { key: "dashboard", label: "监控总览", icon: <SvgDashboard /> },
  { key: "config", label: "参数配置", icon: <SvgConfig /> },
  { key: "map", label: "物流地图", icon: <SvgMap /> },
  { key: "inventory", label: "库存分析", icon: <SvgChart /> },
  { key: "results", label: "求解结果", icon: <SvgResults /> },
];

export default function Home() {
  const { connected, logs, progress, clearLogs } = useWebSocket();
  const [activePage, setActivePage] = useState<Page>("dashboard");
  const [starting, setStarting] = useState(false);
  const [paused, setPaused] = useState(false);

  const solving = progress.phase === "solving";
  const completed = progress.phase === "completed";

  /* 启动求解 */
  async function handleStart() {
    setStarting(true);
    setPaused(false);
    try {
      await postApi("/api/solve/start", {});
      setActivePage("dashboard");
    } catch { /* 连接失败 */ }
    setStarting(false);
  }

  /* 暂停求解 */
  async function handlePause() {
    try {
      await postApi("/api/solve/pause", {});
      setPaused(true);
    } catch { /* 暂停失败 */ }
  }

  /* 继续求解 */
  async function handleResume() {
    try {
      await postApi("/api/solve/resume", {});
      setPaused(false);
    } catch { /* 恢复失败 */ }
  }

  /* 停止求解 */
  async function handleStop() {
    try {
      await postApi("/api/solve/stop", {});
      setPaused(false);
    } catch { /* 停止失败 */ }
  }

  /* 格式化成本 */
  const fmtCost = (v: number) => v.toLocaleString("zh-CN");

  /* 预计剩余时间(从progress.elapsed_seconds和percent) */
  const elapsed = progress.elapsed_seconds || 0;
  const pct = progress.percent || 0;
  const eta = pct > 0 && pct < 100 ? Math.round((elapsed / pct) * (100 - pct)) : 0;
  const fmtTime = (s: number) => {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${sec}s`;
    return `${sec}s`;
  };

  return (
    <div className="min-h-screen flex dashboard-bg" style={{ background: "var(--background)" }}>
      {/* 侧边栏 */}
      <aside className="w-60 flex flex-col shrink-0" style={{ background: "var(--card-bg)", borderRight: "1px solid var(--border)" }}>
        {/* Logo */}
        <div className="px-5 py-5 flex items-center gap-3" style={{ borderBottom: "1px solid var(--border)" }}>
          <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "var(--primary)", color: "#fff" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
          </div>
          <div>
            <h1 className="text-sm font-bold" style={{ color: "var(--foreground)" }}>MTS 优化系统</h1>
            <span className="text-xs" style={{ color: "var(--muted)" }}>选址运营决策平台</span>
          </div>
        </div>

        {/* 导航 */}
        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => (
            <button key={item.key}
              onClick={() => setActivePage(item.key)}
              className={`nav-item w-full ${activePage === item.key ? "active" : ""}`}>
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        {/* 连接状态 */}
        <div className="px-4 py-3" style={{ borderTop: "1px solid var(--border)" }}>
          <div className="flex items-center gap-2 text-xs">
            <span className="w-2 h-2 rounded-full" style={{ background: connected ? "var(--success)" : "var(--danger)" }} />
            <span style={{ color: "var(--text-secondary)" }}>WebSocket {connected ? "已连接" : "未连接"}</span>
          </div>
          <div className="flex items-center gap-2 text-xs mt-1">
            <span className="w-2 h-2 rounded-full" style={{ background: "var(--primary)" }} />
            <span style={{ color: "var(--text-secondary)" }}>后端 :10002</span>
          </div>
        </div>
      </aside>

      {/* 主内容区 */}
      <div className="flex-1 flex flex-col min-h-screen overflow-hidden">
        {/* 顶栏 */}
        <header className="flex items-center justify-between px-6 py-3 shrink-0"
          style={{ background: "var(--card-bg)", borderBottom: "1px solid var(--border)" }}>
          <div>
            <h2 className="text-base font-semibold" style={{ color: "var(--foreground)" }}>
              {NAV_ITEMS.find(n => n.key === activePage)?.label}
            </h2>
            <span className="text-xs" style={{ color: "var(--muted)" }}>
              {solving ? `求解中 ${pct}% · 已用 ${fmtTime(elapsed)}${eta > 0 ? ` · 预计剩余 ${fmtTime(eta)}` : ""}` :
               completed ? `已完成 · 总成本 ${fmtCost(progress.costs?.total || 0)} 元` :
               paused ? "已暂停" : "就绪"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {!solving && !paused && (
              <button onClick={handleStart} disabled={starting} className="btn-primary flex items-center gap-2 text-sm">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                {starting ? "启动中..." : "启动求解"}
              </button>
            )}
            {solving && !paused && (
              <>
                <button onClick={handlePause} className="btn-warning flex items-center gap-2 text-sm">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
                  暂停
                </button>
                <button onClick={handleStop} className="btn-danger flex items-center gap-2 text-sm">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>
                  停止
                </button>
              </>
            )}
            {paused && (
              <>
                <button onClick={handleResume} className="btn-success flex items-center gap-2 text-sm">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                  继续
                </button>
                <button onClick={handleStop} className="btn-danger flex items-center gap-2 text-sm">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>
                  停止
                </button>
              </>
            )}
          </div>
        </header>

        {/* 内容 */}
        <main className="flex-1 p-6 overflow-auto">
          {activePage === "dashboard" && (
            <div className="space-y-6 animate-fade-in">
              {/* 统计卡片行 */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="stat-card">
                  <div className="stat-label">W1 租赁成本</div>
                  <div className="stat-value text-xl" style={{ color: "var(--primary)" }}>{fmtCost(progress.costs?.W1 || 0)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">W2 调拨成本</div>
                  <div className="stat-value text-xl" style={{ color: "var(--accent)" }}>{fmtCost(progress.costs?.W2 || 0)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">W3 库存成本</div>
                  <div className="stat-value text-xl" style={{ color: "var(--warning)" }}>{fmtCost(progress.costs?.W3 || 0)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">W4 履约成本</div>
                  <div className="stat-value text-xl" style={{ color: "var(--success)" }}>{fmtCost(progress.costs?.W4 || 0)}</div>
                </div>
                <div className="stat-card" style={{ background: "var(--primary-bg)" }}>
                  <div className="stat-label">总成本</div>
                  <div className="stat-value text-xl" style={{ color: "var(--primary)" }}>{fmtCost(progress.costs?.total || 0)} <span className="text-sm font-normal" style={{ color: "var(--muted)" }}>元</span></div>
                </div>
              </div>

              {/* 进度和日志 */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2">
                  <ProgressPanel progress={progress} paused={paused} />
                </div>
                <div>
                  <LogPanel logs={logs} onClear={clearLogs} />
                </div>
              </div>
            </div>
          )}

          {activePage === "config" && (
            <div className="max-w-4xl mx-auto animate-fade-in">
              <ConfigPanel />
            </div>
          )}

          {activePage === "map" && (
            <div className="animate-fade-in space-y-6">
              <LogisticsMap solving={solving} progress={progress} />
              <div className="card p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>路径动态视图</h3>
                  <span className={`badge ${solving ? "badge-primary" : "badge-success"}`}>
                    {solving ? "求解中实时刷新" : "按结果回放"}
                  </span>
                </div>
                <RouteAnimation solving={solving} progress={progress} />
              </div>
            </div>
          )}

          {activePage === "inventory" && (
            <div className="animate-fade-in">
              <InventoryChart solving={solving} progress={progress} />
            </div>
          )}

          {activePage === "results" && (
            <div className="max-w-6xl mx-auto animate-fade-in">
              <ResultsPanel solving={solving} />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
