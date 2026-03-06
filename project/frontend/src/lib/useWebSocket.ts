"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import { API_BASE, getWsUrl } from "./api";

export interface LogMessage {
  type: "log";
  level: string;
  message: string;
  timestamp: string;
  module: string;
}

export interface ProgressMessage {
  type: "progress";
  phase: string;
  stage: string;
  percent: number;
  costs: { W1: number; W2: number; W3: number; W4: number; total: number };
  message: string;
  elapsed_seconds?: number;
  active_date?: string;
  selected_centers?: string[];
  active_routes?: Array<{
    from: string;
    to: string;
    type: "allocation" | "delivery";
    qty: number;
  }>;
  inventory_snapshot?: Array<{
    center: string;
    product: string;
    begin_inventory: number;
    alloc_in: number;
    outbound: number;
    ending_inventory: number;
  }>;
  inventory_center_totals?: Array<{
    center: string;
    total_inventory: number;
  }>;
}

export type WsMessage = LogMessage | ProgressMessage;

export function useWebSocket() {
  const wsRef = useRef<WebSocket | null>(null);
  const lastProgressTs = useRef<number>(0);
  const [connected, setConnected] = useState(false);
  const [logs, setLogs] = useState<LogMessage[]>([]);
  const [progress, setProgress] = useState<ProgressMessage>({
    type: "progress",
    phase: "idle",
    stage: "",
    percent: 0,
    costs: { W1: 0, W2: 0, W3: 0, W4: 0, total: 0 },
    message: "",
  });

  useEffect(() => {
    let pingInterval: ReturnType<typeof setInterval>;
    let reconnectTimer: ReturnType<typeof setTimeout>;
    let disposed = false;

    function doConnect() {
      if (disposed) return;
      if (wsRef.current?.readyState === WebSocket.OPEN) return;

      const ws = new WebSocket(getWsUrl());

      ws.onopen = () => {
        setConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const data: WsMessage = JSON.parse(event.data);
          if (data.type === "log") {
            setLogs((prev) => [...prev.slice(-500), data as LogMessage]);
          } else if (data.type === "progress") {
            setProgress(data as ProgressMessage);
            lastProgressTs.current = Date.now();
          }
        } catch {
          // 忽略
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!disposed) {
          reconnectTimer = setTimeout(doConnect, 3000);
        }
      };

      ws.onerror = () => {
        ws.close();
      };

      pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" }));
        }
      }, 30000);

      wsRef.current = ws;
    }

    doConnect();
    const statusPoll = setInterval(async () => {
      if (disposed) return;
      const wsHealthy = wsRef.current?.readyState === WebSocket.OPEN;
      const hasFreshProgress = Date.now() - lastProgressTs.current < 5000;
      if (wsHealthy && hasFreshProgress) return;

      try {
        const res = await fetch(`${API_BASE}/api/solve/status`);
        if (!res.ok) return;
        const status = await res.json();
        setProgress((prev) => ({
          ...prev,
          ...status,
          type: "progress",
          costs: status?.costs || prev.costs,
        }));
        lastProgressTs.current = Date.now();
      } catch {
        // 忽略轮询失败
      }
    }, 2000);

    return () => {
      disposed = true;
      clearInterval(pingInterval);
      clearInterval(statusPoll);
      clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  const clearLogs = useCallback(() => setLogs([]), []);

  return { connected, logs, progress, clearLogs };
}
