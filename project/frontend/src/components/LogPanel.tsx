"use client";
import { useRef, useEffect } from "react";
import { LogMessage } from "@/lib/useWebSocket";

interface Props {
  logs: LogMessage[];
  onClear: () => void;
}

function levelBadge(level: string) {
  const map: Record<string, { bg: string; color: string }> = {
    ERROR: { bg: "var(--danger-bg)", color: "var(--danger)" },
    WARNING: { bg: "var(--warning-bg)", color: "var(--warning)" },
    DEBUG: { bg: "var(--card-bg-alt)", color: "var(--muted)" },
    INFO: { bg: "var(--primary-bg)", color: "var(--primary)" },
  };
  return map[level] || map.INFO;
}

export default function LogPanel({ logs, onClear }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs.length]);

  return (
    <div className="card p-4 flex flex-col" style={{ height: "100%" }}>
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-secondary)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
          </svg>
          <h2 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>运行日志</h2>
          <span className="badge badge-primary text-xs">{logs.length}</span>
        </div>
        <button onClick={onClear} className="btn-outline text-xs py-1 px-2" title="清空">
          清空
        </button>
      </div>

      <div className="flex-1 overflow-auto rounded-lg p-2 font-mono text-xs leading-6"
        style={{ background: "var(--card-bg-alt)", maxHeight: 360 }}>
        {logs.length === 0 ? (
          <p className="text-center py-6" style={{ color: "var(--muted)" }}>等待日志输出...</p>
        ) : (
          logs.map((log, i) => {
            const badge = levelBadge(log.level);
            return (
              <div key={i} className="flex items-start gap-2 py-1 px-1 rounded"
                style={{ borderBottom: "1px solid var(--border-light)" }}>
                <span className="shrink-0 w-14 text-right" style={{ color: "var(--muted-light)" }}>
                  {log.timestamp?.slice(11, 19)}
                </span>
                <span className="shrink-0 text-center font-semibold rounded px-1.5"
                  style={{ background: badge.bg, color: badge.color, fontSize: 10, lineHeight: "18px" }}>
                  {log.level}
                </span>
                <span style={{ color: "var(--foreground)", wordBreak: "break-all" }}>{log.message}</span>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
