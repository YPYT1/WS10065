"use client";
import { useEffect, useMemo, useState } from "react";
import { fetchApi } from "@/lib/api";
import type { ProgressMessage } from "@/lib/useWebSocket";

interface RouteItem {
  from: string;
  to: string;
  type: "allocation" | "delivery";
  qty: number;
}

interface CoordMap {
  factories: Record<string, { lat: number; lng: number }>;
  centers: Record<string, { lat: number; lng: number }>;
  cities: Record<string, { lat: number; lng: number }>;
}

const STATIC_CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  "成都市": { lat: 30.67, lng: 104.07 },
  "广州市": { lat: 23.16, lng: 113.23 },
  "济南市": { lat: 36.65, lng: 117.0 },
  "合肥市": { lat: 31.86, lng: 117.27 },
  "沈阳市": { lat: 41.8, lng: 123.38 },
};

function geoToSvg(
  lat: number,
  lng: number,
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number },
  width: number,
  height: number,
  padding = 40,
): [number, number] {
  const lngRange = bounds.maxLng - bounds.minLng || 1;
  const latRange = bounds.maxLat - bounds.minLat || 1;
  const x = padding + ((lng - bounds.minLng) / lngRange) * (width - padding * 2);
  const y = padding + ((bounds.maxLat - lat) / latRange) * (height - padding * 2);
  return [x, y];
}

export default function RouteAnimation({ solving, progress }: { solving: boolean; progress: ProgressMessage }) {
  const [coords, setCoords] = useState<CoordMap>({ factories: {}, centers: {}, cities: {} });
  const [resultRoutes, setResultRoutes] = useState<RouteItem[]>([]);
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    async function loadBaseData() {
      try {
        const [factoriesRes, centersRes, citiesRes] = await Promise.all([
          fetchApi("/api/data/table/factories"),
          fetchApi("/api/data/table/center_coords"),
          fetchApi("/api/data/table/delivery_coords"),
        ]);

        const next: CoordMap = { factories: {}, centers: {}, cities: { ...STATIC_CITY_COORDS } };
        const factoryRows = Array.isArray(factoriesRes.data) ? factoriesRes.data : [];
        for (const row of factoryRows) {
          const name = String(row.factory ?? row["factory"] ?? "");
          const lat = Number(row.lat ?? row["lat"] ?? 0);
          const lng = Number(row.lng ?? row["lng"] ?? 0);
          if (name) next.factories[name] = { lat, lng };
        }

        const centerRows = Array.isArray(centersRes.data) ? centersRes.data : [];
        for (const row of centerRows) {
          const name = String(row.index ?? row.center ?? row.name ?? "");
          const lat = Number(row.lat ?? 0);
          const lng = Number(row.lng ?? 0);
          if (name) next.centers[name] = { lat, lng };
        }

        const cityRows = Array.isArray(citiesRes.data) ? citiesRes.data : [];
        for (const row of cityRows) {
          const name = String(row.city ?? "");
          const lat = Number(row.lat ?? 0);
          const lng = Number(row.lng ?? 0);
          if (name) next.cities[name] = { lat, lng };
        }

        setCoords(next);
      } catch {
        // 忽略基础数据加载异常
      }
    }

    loadBaseData();
  }, []);

  useEffect(() => {
    if (solving) return;
    async function loadResultRoutes() {
      try {
        const [allocationRes, fulfillmentRes] = await Promise.all([
          fetchApi("/api/solve/results/allocation"),
          fetchApi("/api/solve/results/fulfillment"),
        ]);
        const routes: RouteItem[] = [];
        const allocationRows = Array.isArray(allocationRes.data) ? allocationRes.data : [];
        for (const row of allocationRows) {
          routes.push({
            from: String(row["工厂"] ?? ""),
            to: String(row["物流配送中心"] ?? ""),
            type: "allocation",
            qty: Number(row["总配送量"] ?? 0),
          });
        }
        const fulfillmentRows = Array.isArray(fulfillmentRes.data) ? fulfillmentRes.data : [];
        for (const row of fulfillmentRows) {
          routes.push({
            from: String(row["物流配送中心"] ?? ""),
            to: String(row["收货城市"] ?? ""),
            type: "delivery",
            qty: Number(row["配送量"] ?? 0),
          });
        }
        setResultRoutes(routes);
      } catch {
        setResultRoutes([]);
      }
    }

    loadResultRoutes();
  }, [solving]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setFrame((prev) => (prev + 1) % 100);
    }, 60);
    return () => window.clearInterval(timer);
  }, []);

  const liveRoutes = Array.isArray(progress.active_routes) ? progress.active_routes : [];
  const routes = solving && liveRoutes.length > 0 ? liveRoutes : resultRoutes;
  const width = 760;
  const height = 420;

  const viewModel = useMemo(() => {
    const points: Array<{ name: string; type: "factory" | "center" | "city"; lat: number; lng: number }> = [];
    Object.entries(coords.factories).forEach(([name, loc]) => points.push({ name, type: "factory", ...loc }));
    Object.entries(coords.centers).forEach(([name, loc]) => points.push({ name, type: "center", ...loc }));
    Object.entries(coords.cities).forEach(([name, loc]) => points.push({ name, type: "city", ...loc }));
    if (points.length === 0) {
      return { nodeMap: new Map<string, { x: number; y: number; type: string }>(), bounds: null as null | Record<string, number> };
    }
    const bounds = {
      minLat: Math.min(...points.map((item) => item.lat)) - 2,
      maxLat: Math.max(...points.map((item) => item.lat)) + 2,
      minLng: Math.min(...points.map((item) => item.lng)) - 4,
      maxLng: Math.max(...points.map((item) => item.lng)) + 4,
    };
    const nodeMap = new Map<string, { x: number; y: number; type: string }>();
    for (const point of points) {
      const [x, y] = geoToSvg(point.lat, point.lng, bounds, width, height);
      nodeMap.set(point.name, { x, y, type: point.type });
    }
    return { nodeMap, bounds };
  }, [coords]);

  if (!viewModel.bounds) {
    return (
      <div className="flex items-center justify-center h-72">
        <span className="text-sm" style={{ color: "var(--muted)" }}>路径底图加载中...</span>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs" style={{ color: "var(--muted)" }}>
        <div className="flex items-center gap-3">
          <span>实时路径: {routes.length} 条</span>
          {solving && <span>业务日期: {progress.active_date || "计算中"}</span>}
        </div>
        <div>已选中心: {(solving ? (progress.selected_centers || []) : []).join("、") || "等待结果"}</div>
      </div>

      {routes.length === 0 ? (
        <div className="flex items-center justify-center h-72 rounded-xl" style={{ background: "var(--card-bg-alt)" }}>
          <span className="text-sm" style={{ color: "var(--muted)" }}>
            {solving ? "求解进行中，实时路径正在生成..." : "暂无路径结果，请先启动求解"}
          </span>
        </div>
      ) : (
        <svg width="100%" viewBox={`0 0 ${width} ${height}`} className="rounded-xl" style={{ background: "linear-gradient(180deg, rgba(37,99,235,0.06), rgba(15,23,42,0.02))" }}>
          <rect x="0" y="0" width={width} height={height} fill="transparent" />
          {routes.map((route, index) => {
            const from = viewModel.nodeMap.get(route.from);
            const to = viewModel.nodeMap.get(route.to);
            if (!from || !to) return null;
            const dash = route.type === "allocation" ? "0" : "6 6";
            const color = route.type === "allocation" ? "#2563EB" : "#16A34A";
            const progressRate = ((frame + index * 7) % 100) / 100;
            const cx = from.x + (to.x - from.x) * progressRate;
            const cy = from.y + (to.y - from.y) * progressRate;
            return (
              <g key={`${route.type}-${route.from}-${route.to}-${index}`}>
                <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={color} strokeWidth={route.type === "allocation" ? 2.4 : 1.6} strokeDasharray={dash} opacity={0.5} />
                <circle cx={cx} cy={cy} r={route.type === "allocation" ? 5 : 4} fill={color} opacity={0.95} />
              </g>
            );
          })}

          {Array.from(viewModel.nodeMap.entries()).map(([name, point]) => {
            const fill = point.type === "factory" ? "#DC2626" : point.type === "center" ? "#2563EB" : "#16A34A";
            const radius = point.type === "city" ? 4 : 6;
            return (
              <g key={name}>
                <circle cx={point.x} cy={point.y} r={radius} fill={fill} opacity={0.95} />
                <text x={point.x + 10} y={point.y - 6} fontSize="10" fill="#334155">
                  {name}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
