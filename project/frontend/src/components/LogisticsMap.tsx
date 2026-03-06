"use client";
import { useState, useEffect, useMemo } from "react";
import ReactEChartsCore from "echarts-for-react/lib/core";
import * as echarts from "echarts/core";
import { EffectScatterChart, LinesChart, ScatterChart } from "echarts/charts";
import { GeoComponent, TooltipComponent, LegendComponent, VisualMapComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { fetchApi } from "@/lib/api";
import { ProgressMessage } from "@/lib/useWebSocket";

echarts.use([EffectScatterChart, LinesChart, ScatterChart, GeoComponent, TooltipComponent, LegendComponent, VisualMapComponent, CanvasRenderer]);

const CITY_COORDS: Record<string, [number, number]> = {
  "北京市": [116.46, 39.92], "天津市": [117.20, 39.13], "上海市": [121.48, 31.22],
  "重庆市": [106.54, 29.59], "成都市": [104.07, 30.67], "广州市": [113.23, 23.16],
  "深圳市": [114.07, 22.62], "杭州市": [120.19, 30.26], "南京市": [118.78, 32.04],
  "武汉市": [114.31, 30.52], "西安市": [108.95, 34.27], "沈阳市": [123.38, 41.80],
  "大连市": [121.62, 38.92], "青岛市": [120.33, 36.07], "济南市": [117.00, 36.65],
  "郑州市": [113.65, 34.76], "长沙市": [112.94, 28.23], "合肥市": [117.27, 31.86],
  "福州市": [119.30, 26.08], "厦门市": [118.10, 24.46], "石家庄市": [114.48, 38.03],
  "太原市": [112.55, 37.87], "呼和浩特市": [111.65, 40.82], "长春市": [125.35, 43.88],
  "哈尔滨市": [126.63, 45.75], "南昌市": [115.89, 28.68], "昆明市": [102.73, 25.04],
  "贵阳市": [106.71, 26.57], "南宁市": [108.33, 22.84], "海口市": [110.35, 20.02],
  "兰州市": [103.73, 36.03], "银川市": [106.27, 38.47], "西宁市": [101.74, 36.56],
  "乌鲁木齐市": [87.68, 43.77], "拉萨市": [91.11, 29.97],
  "苏州市": [120.62, 31.32], "无锡市": [120.29, 31.59], "宁波市": [121.55, 29.87],
  "温州市": [120.65, 28.01], "烟台市": [121.39, 37.54], "潍坊市": [119.10, 36.62],
  "东营市": [118.49, 37.46], "淄博市": [118.05, 36.78], "临沂市": [118.35, 35.05],
  "徐州市": [117.15, 34.26], "常州市": [119.95, 31.79], "珠海市": [113.52, 22.30],
  "东莞市": [113.75, 23.04], "佛山市": [113.11, 23.05], "中山市": [113.38, 22.52],
  "惠州市": [114.42, 23.09], "汕头市": [116.69, 23.39], "湖州市": [120.02, 30.87],
  "嘉兴市": [120.76, 30.77], "绍兴市": [120.58, 30.01], "金华市": [119.65, 29.08],
  "衢州市": [118.87, 28.97], "台州市": [121.42, 28.66], "丽水市": [119.92, 28.45],
  "岳阳市": [113.13, 29.37], "衡阳市": [112.61, 26.89], "株洲市": [113.16, 27.83],
  "湘潭市": [112.91, 27.83], "常德市": [111.69, 29.05], "长丰": [117.17, 32.48],
  "秦皇岛": [119.57, 39.95], "巴彦淖尔": [107.39, 40.74], "赤峰": [118.87, 42.26],
  "宜昌市": [111.30, 30.70], "襄阳市": [112.14, 32.04], "洛阳市": [112.44, 34.63],
  "衡水市": [115.72, 37.74], "商洛市": [109.94, 33.87], "秦皇岛市": [119.57, 39.95],
  "赤峰市": [118.87, 42.26], "巴彦淖尔市": [107.39, 40.74], "长丰基地": [117.17, 32.48],
  "秦皇岛基地": [119.57, 39.95], "巴彦淖尔市基地": [107.39, 40.74], "赤峰基地": [118.87, 42.26],
};

function getCoord(name: string): [number, number] | null {
  if (CITY_COORDS[name]) return CITY_COORDS[name];
  for (const key of Object.keys(CITY_COORDS)) {
    if (key.includes(name) || name.includes(key.replace(/[市基地]/g, ""))) return CITY_COORDS[key];
  }
  return null;
}

interface RouteItem {
  from: string;
  to: string;
  type: "allocation" | "delivery";
  qty?: number;
}

interface Props {
  solving: boolean;
  progress: ProgressMessage;
}

interface ResultState {
  factories: string[];
  selected_centers: string[];
  transfer_plan: RouteItem[];
  fulfillment: RouteItem[];
}

type GeoPoint = { name: string; value: [number, number, number] };
type RouteLine = { coords: [number, number][]; value?: number };

export default function LogisticsMap({ solving, progress }: Props) {
  const [geoJson, setGeoJson] = useState<object | null>(null);
  const [results, setResults] = useState<ResultState>({
    factories: [],
    selected_centers: [],
    transfer_plan: [],
    fulfillment: [],
  });

  useEffect(() => {
    fetch("https://geo.datav.aliyun.com/areas_v3/bound/100000_full.json")
      .then((r) => r.json())
      .then((data) => {
        echarts.registerMap("china", data);
        setGeoJson(data);
      })
      .catch(() => {
      });
  }, []);

  useEffect(() => {
    if (solving) return;
    fetchApi("/api/solve/results")
      .then((data) => {
        if (data && !data.error) {
          setResults({
            factories: Array.isArray(data.factories) ? data.factories : [],
            selected_centers: Array.isArray(data.selected_centers) ? data.selected_centers : [],
            transfer_plan: Array.isArray(data.transfer_plan) ? data.transfer_plan.map((r: Record<string, unknown>) => ({
              from: String(r.factory || ""),
              to: String(r.center || ""),
              type: "allocation" as const,
              qty: Number(r.quantity || 0),
            })) : [],
            fulfillment: Array.isArray(data.fulfillment) ? data.fulfillment.map((r: Record<string, unknown>) => ({
              from: String(r.center || ""),
              to: String(r.city || ""),
              type: "delivery" as const,
              qty: Number(r.quantity || 0),
            })) : [],
          });
        }
      })
      .catch(() => {});
  }, [solving]);

  const option = useMemo(() => {
    if (!geoJson) return {};

    const liveRoutes: RouteItem[] = Array.isArray(progress.active_routes) ? progress.active_routes : [];
    const activeFactories = results.factories;
    const activeCenters = solving
      ? (Array.isArray(progress.selected_centers) && progress.selected_centers.length > 0 ? progress.selected_centers : results.selected_centers)
      : results.selected_centers;

    const transferRoutesRaw = solving
      ? liveRoutes.filter((r) => r.type === "allocation")
      : results.transfer_plan;

    const deliveryRoutesRaw = solving
      ? liveRoutes.filter((r) => r.type === "delivery")
      : results.fulfillment;

    const transferRoutes = solving ? transferRoutesRaw : Array.from(new Map(
      transferRoutesRaw.map((r) => [`${r.from}->${r.to}`, r] as const),
    ).values());

    const deliveryRoutes = solving ? deliveryRoutesRaw : Array.from(new Map(
      deliveryRoutesRaw.map((r) => [`${r.from}->${r.to}`, r] as const),
    ).values());

    const factoryData: GeoPoint[] = (activeFactories.length > 0 ? activeFactories : ["长丰基地", "秦皇岛基地", "巴彦淖尔市基地", "赤峰基地"])
      .map((name) => {
        const c = getCoord(name);
        return c ? { name, value: [...c, 100] } : null;
      })
      .filter((x): x is GeoPoint => x !== null);

    const centerData: GeoPoint[] = activeCenters
      .map((name) => {
        const c = getCoord(name);
        return c ? { name, value: [...c, 80] } : null;
      })
      .filter((x): x is GeoPoint => x !== null);

    const transferLines: RouteLine[] = transferRoutes
      .map((item) => {
        const from = getCoord(item.from);
        const to = getCoord(item.to);
        if (!from || !to) return null;
        return { coords: [from, to], value: item.qty || 0 };
      })
      .filter((x) => x !== null) as RouteLine[];

    const citySet = new Set<string>();
    deliveryRoutes.forEach((r) => {
      if (r.to) citySet.add(r.to);
    });
    const cityData: GeoPoint[] = Array.from(citySet)
      .map((name) => {
        const c = getCoord(name);
        return c ? { name, value: [...c, 30] } : null;
      })
      .filter((x): x is GeoPoint => x !== null);

    const deliveryLines: RouteLine[] = deliveryRoutes
      .map((item) => {
        const from = getCoord(item.from);
        const to = getCoord(item.to);
        if (!from || !to) return null;
        return { coords: [from, to] };
      })
      .filter((x) => x !== null) as RouteLine[];

    const showTransferEffect = transferLines.length > 0;
    const showDeliveryEffect = deliveryLines.length > 0;

    return {
      backgroundColor: "transparent",
      tooltip: { trigger: "item", confine: true, backgroundColor: "#fff", borderColor: "#E2E8F0", textStyle: { color: "#1E293B", fontSize: 12 } },
      legend: {
        orient: "horizontal", bottom: 10, left: "center",
        textStyle: { color: "#475569", fontSize: 12 },
        data: ["工厂", "配送中心", "收货城市", "调拨路线", "配送路线"],
        selectedMode: false,
      },
      geo: {
        map: "china",
        roam: !solving,
        silent: solving,
        selectedMode: false,
        zoom: 1.2,
        center: [105, 36],
        label: { show: false },
        itemStyle: { areaColor: "#ECF2FF", borderColor: "#BFDBFE", borderWidth: 0.7, shadowColor: "rgba(37,99,235,0.08)", shadowBlur: 8 },
        emphasis: { itemStyle: { areaColor: "#E2E8F0" }, label: { show: false } },
      },
      series: [
        {
          id: "factory-series",
          name: "工厂", type: "effectScatter", coordinateSystem: "geo",
          data: factoryData,
          silent: true,
          selectedMode: false,
          symbolSize: 14, showEffectOn: "render",
          rippleEffect: { brushType: "stroke", scale: 3, period: 4 },
          itemStyle: { color: "#DC2626" },
          label: { show: true, formatter: "{b}", position: "right", fontSize: 11, color: "#1E293B", fontWeight: 500 },
          zlevel: 3,
        },
        {
          id: "center-series",
          name: "配送中心", type: "effectScatter", coordinateSystem: "geo",
          data: centerData,
          silent: true,
          selectedMode: false,
          symbolSize: 12, showEffectOn: "render",
          rippleEffect: { brushType: "stroke", scale: 2.5, period: 5 },
          itemStyle: { color: "#2563EB" },
          label: { show: true, formatter: "{b}", position: "right", fontSize: 11, color: "#1E293B", fontWeight: 500 },
          zlevel: 3,
        },
        {
          id: "city-series",
          name: "收货城市", type: "scatter", coordinateSystem: "geo",
          data: cityData,
          silent: true,
          selectedMode: false,
          symbolSize: 6,
          itemStyle: { color: "#16A34A", opacity: 0.8 },
          label: { show: true, formatter: "{b}", position: "right", fontSize: 9, color: "#475569" },
          zlevel: 2,
        },
        {
          id: "allocation-lines",
          name: "调拨路线", type: "lines", coordinateSystem: "geo",
          data: transferLines,
          silent: true,
          selectedMode: false,
          polyline: false,
          effect: { show: showTransferEffect, period: 3.2, trailLength: 0.45, symbol: "arrow", symbolSize: 7, color: "#2563EB" },
          lineStyle: { color: "#3B82F6", width: 2.4, opacity: 0.68, curveness: 0.22 },
          progressiveThreshold: 500,
          zlevel: 1,
        },
        {
          id: "delivery-lines",
          name: "配送路线", type: "lines", coordinateSystem: "geo",
          data: deliveryLines,
          silent: true,
          selectedMode: false,
          polyline: false,
          effect: { show: showDeliveryEffect, period: 4.8, trailLength: 0.35, symbol: "circle", symbolSize: 4, color: "#16A34A" },
          lineStyle: { color: "#22C55E", width: 1.3, opacity: 0.45, curveness: 0.18, type: "dashed" },
          progressiveThreshold: 500,
          zlevel: 1,
        },
      ],
      animationDurationUpdate: 350,
      animationEasingUpdate: "cubicOut",
    };
  }, [geoJson, results, solving, progress.active_routes, progress.selected_centers]);

  if (!geoJson) {
    return (
      <div className="card p-8 text-center">
        <div className="animate-pulse-dot inline-block w-3 h-3 rounded-full mb-3" style={{ background: "var(--primary)" }} />
        <p style={{ color: "var(--muted)" }}>加载中国地图数据...</p>
      </div>
    );
  }

  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-3 flex items-center justify-between" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="flex items-center gap-2">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="1.8"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" /><line x1="8" y1="2" x2="8" y2="18" /><line x1="16" y1="6" x2="16" y2="22" /></svg>
          <h2 className="text-sm font-semibold" style={{ color: "var(--foreground)" }}>物流网络地图</h2>
        </div>
        <div className="flex items-center gap-3 text-xs" style={{ color: "var(--muted)" }}>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full" style={{ background: "#DC2626" }} /> 工厂</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full" style={{ background: "#2563EB" }} /> 配送中心</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full" style={{ background: "#16A34A" }} /> 收货城市</span>
          {solving && <span className="badge badge-primary">实时动画中</span>}
          {solving && progress.active_date && (
            <span className="badge badge-warning">
              {progress.active_date} · {Array.isArray(progress.active_routes) ? progress.active_routes.length : 0} 条活动路径
            </span>
          )}
        </div>
      </div>
      <div className="px-5 py-2 flex flex-wrap gap-2 text-xs" style={{ borderBottom: "1px solid var(--border)", background: "linear-gradient(90deg, rgba(37,99,235,0.08), rgba(22,163,74,0.08))" }}>
        <span className="badge badge-primary">中心数: {(solving ? progress.selected_centers?.length : results.selected_centers.length) || 0}</span>
        <span className="badge badge-success">活动路径: {Array.isArray(progress.active_routes) ? progress.active_routes.length : 0}</span>
        <span className="badge badge-warning">地图交互: 缩放/拖拽可用</span>
      </div>
      <ReactEChartsCore
        echarts={echarts}
        option={option}
        style={{ height: "600px", width: "100%" }}
        notMerge={false}
        lazyUpdate={true}
      />
    </div>
  );
}
