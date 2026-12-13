"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudLightning,
  CloudRain,
  Compass,
  Flame,
  Globe2,
  Hospital,
  MapPin,
  Mountain,
  Navigation,
  Plane,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  Route,
  ShieldAlert,
  ShieldCheck,
  Square,
  TrainFront,
  Users,
  Waves,
  Waypoints,
  Wind,
  Zap,
} from "lucide-react";
import semeruGraphRaw from "../../data/semeru_graph.json";
import hazardZonesRaw from "../../data/hazard_zones_semeru.json";
import { extractNationalHazards } from "@/lib/national-hazards";
import { ComplianceBanner } from "@/components/ComplianceBanner";
import { ComplianceFooter } from "@/components/ComplianceFooter";
import { HazardMap } from "@/components/HazardMap";
import { TopCommandBar } from "@/components/TopCommandBar";
import { OfficerAuthModal, OfficerRequestError, resetOfficerDemo, type OfficerSession } from "@/components/OfficerAuthModal";
import { PoskoPanel } from "@/components/PoskoPanel";
import { PrintableBrief, type BriefResponse } from "@/components/PrintableBrief";
import { Badge } from "@/components/ui/badge";
import { CollapsibleCard } from "@/components/ui/collapsible";
import { Select } from "@/components/ui/select";
import { fetchSnapshot, prepareOfflineShell, readSnapshot, saveSnapshot } from "@/lib/offline-db";
import { PublicVillageView } from "@/components/PublicVillageView";
import { createLatestRequest, selectUsableRoute, submitRoadSignal } from "@/components/public-workflow";
import type {
  ApiMeta,
  AppMode,
  AssetSector,
  BmkgNowcastData,
  MapScope,
  NationalHazardFilter,
  NationalHotspotSummary,
  OfficialSemeruSummary,
  PriorityAssetItem,
  PriorityTier,
  RoutePayload,
  SectorFilter,
  UserGpsPosition,
  VillageRouteData,
  WeatherContextData,
  ZoneCheckData,
} from "@/components/types";

const HAZARD_FILTER_OPTIONS: Array<{ id: NationalHazardFilter; label: string }> = [
  { id: "all", label: "Semua Bencana" },
  { id: "volcano", label: "Gunung Api" },
  { id: "quake", label: "Gempa Bumi" },
  { id: "tsunami", label: "Tsunami" },
  { id: "landslide", label: "Gerakan Tanah" },
];

const NATIONAL_TEST_LOCATIONS: Array<{ id: string; label: string; region: string; lat: number; lng: number }> = [
  { id: "merapi", label: "G. Merapi", region: "DIY / Jateng", lat: -7.542, lng: 110.446 },
  { id: "lewotobi", label: "G. Lewotobi", region: "Flores Timur, NTT", lat: -8.542, lng: 122.775 },
  { id: "cianjur", label: "Cianjur", region: "Jawa Barat", lat: -6.822, lng: 107.14 },
  { id: "palu", label: "Palu", region: "Sulawesi Tengah", lat: -0.898, lng: 119.87 },
];

function assetMatchesHazardFilter(asset: PriorityAssetItem, filter: NationalHazardFilter): boolean {
  if (filter === "all") return true;
  if (asset.hotspot_hazard_type) {
    return asset.hotspot_hazard_type === filter;
  }
  const p = asset.score_breakdown.profile_detail;
  const e = asset.score_breakdown.exposure_detail;
  switch (filter) {
    case "volcano":
      return p.volcano_indga > 0 || p.lahar_advisory > 0 || e.volcano_activity_proximity >= 4;
    case "quake":
      return p.earthquake_zone > 0 || e.earthquake_tsunami_release > 0;
    case "tsunami":
      return p.tsunami_zone > 0;
    case "landslide":
      return p.ground_movement > 0;
  }
}

type SheetSnap = "collapsed" | "half" | "full";

interface VillageOption {
  id: string;
  name: string;
  district: string;
  population: number;
}

interface VillageAdm4Meta {
  adm4: string;
  emsifaId: string;
  reference: string;
}

// Kode wilayah Kemendagri (adm4) & referensi emsifa/api-wilayah-indonesia khusus tampilan UI warga
// (tidak mengubah field backend/graf di data/semeru_graph.json)
const VILLAGE_ADM4_MAP: Record<string, VillageAdm4Meta> = {
  village_pronojiwo: { adm4: "35.08.02.2002", emsifaId: "3508020002", reference: "emsifa/api-wilayah-indonesia" },
  village_supiturang: { adm4: "35.08.02.2006", emsifaId: "3508020006", reference: "emsifa/api-wilayah-indonesia" },
  village_oro_oro_ombo: { adm4: "35.08.02.2005", emsifaId: "3508020005", reference: "emsifa/api-wilayah-indonesia" },
  village_tempursari: { adm4: "35.08.01.2005", emsifaId: "3508010005", reference: "emsifa/api-wilayah-indonesia" },
  village_sumberwuluh: { adm4: "35.08.03.2005", emsifaId: "3508030005", reference: "emsifa/api-wilayah-indonesia" },
  village_jugosari: { adm4: "35.08.03.2001", emsifaId: "3508030001", reference: "emsifa/api-wilayah-indonesia" },
  village_penanggal: { adm4: "35.08.03.2007", emsifaId: "3508030007", reference: "emsifa/api-wilayah-indonesia" },
  village_candipuro: { adm4: "35.08.03.2003", emsifaId: "3508030003", reference: "emsifa/api-wilayah-indonesia" },
  village_pasirian: { adm4: "35.08.04.2008", emsifaId: "3508040008", reference: "emsifa/api-wilayah-indonesia" },
  village_pasrujambe: { adm4: "35.08.15.2001", emsifaId: "3508150001", reference: "emsifa/api-wilayah-indonesia" },
};

const VILLAGE_OPTIONS = (semeruGraphRaw.villages as VillageOption[]).map((v) => ({
  id: v.id,
  name: v.name,
  district: v.district,
  population: v.population,
  adm4: VILLAGE_ADM4_MAP[v.id]?.adm4 ?? "--",
  adm4Reference: VILLAGE_ADM4_MAP[v.id]?.reference ?? "emsifa/api-wilayah-indonesia",
}));

function formatClockWib(iso: string | null | undefined): string {
  if (!iso) return "--:-- WIB";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  try {
    const t = new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Jakarta",
    }).format(parsed);
    return `${t} WIB`;
  } catch {
    return iso;
  }
}

interface LocalHazardCircle {
  centerLat: number;
  centerLng: number;
  radiusKm: number;
}

const LOCAL_HAZARD_ZONES = (hazardZonesRaw.zones as LocalHazardCircle[]).map((z) => ({
  centerLat: z.centerLat,
  centerLng: z.centerLng,
  radiusKm: z.radiusKm,
}));

function haversineKmLocal(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pointInHazardZones(lat: number, lng: number, zones: typeof LOCAL_HAZARD_ZONES): boolean {
  return zones.some(
    (z) => haversineKmLocal(lat, lng, z.centerLat, z.centerLng) <= z.radiusKm,
  );
}

function bearingDegLocal(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dLambda = ((lng2 - lng1) * Math.PI) / 180;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

interface PolylineMetrics {
  coords: [number, number][];
  cumKm: number[];
  totalKm: number;
}

function buildPolylineMetrics(coords: [number, number][]): PolylineMetrics {
  const cumKm: number[] = [0];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineKmLocal(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
    cumKm.push(total);
  }
  return { coords, cumKm, totalKm: total };
}

function pointAtDistanceKm(metrics: PolylineMetrics, targetKm: number): [number, number] {
  const { coords, cumKm, totalKm } = metrics;
  if (coords.length === 0) return [112.96, -8.13];
  if (targetKm <= 0 || totalKm <= 0) return coords[0];
  if (targetKm >= totalKm) return coords[coords.length - 1];
  let lo = 0;
  let hi = cumKm.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumKm[mid] <= targetKm) lo = mid;
    else hi = mid;
  }
  const segLen = cumKm[hi] - cumKm[lo];
  const t = segLen > 0 ? (targetKm - cumKm[lo]) / segLen : 0;
  return [
    coords[lo][0] + (coords[hi][0] - coords[lo][0]) * t,
    coords[lo][1] + (coords[hi][1] - coords[lo][1]) * t,
  ];
}

function sampleRouteState(
  metrics: PolylineMetrics,
  fraction: number,
): {
  lat: number;
  lng: number;
  headingDeg: number;
  traveledKm: number;
  totalKm: number;
  traveledCoords: [number, number][];
} {
  const clamped = Math.max(0, Math.min(1, fraction));
  const distKm = metrics.totalKm * clamped;
  const [lng, lat] = pointAtDistanceKm(metrics, distKm);
  const lookAheadKm = Math.min(metrics.totalKm, distKm + 0.3);
  const [aheadLng, aheadLat] = pointAtDistanceKm(metrics, lookAheadKm);
  const [fallbackPrevLng, fallbackPrevLat] = pointAtDistanceKm(metrics, Math.max(0, distKm - 0.2));
  const headingDeg =
    lookAheadKm - distKm > 0.01
      ? bearingDegLocal(lng, lat, aheadLng, aheadLat)
      : bearingDegLocal(fallbackPrevLng, fallbackPrevLat, lng, lat);

  const traveledCoords: [number, number][] = [];
  for (let i = 0; i < metrics.coords.length; i++) {
    if (metrics.cumKm[i] <= distKm) {
      traveledCoords.push(metrics.coords[i]);
    } else {
      break;
    }
  }
  traveledCoords.push([lng, lat]);

  return { lat, lng, headingDeg, traveledKm: distKm, totalKm: metrics.totalKm, traveledCoords };
}

const SECTOR_OPTIONS: Array<{
  id: SectorFilter;
  shortLabel: string;
}> = [
  { id: "all", shortLabel: "Semua" },
  { id: "pu_bridge", shortLabel: "Jembatan" },
  { id: "health_facility", shortLabel: "Kesehatan" },
  { id: "pln_substation", shortLabel: "PLN" },
  { id: "rail_airport", shortLabel: "Rel/Bandara" },
  { id: "evacuation_point", shortLabel: "Evakuasi" },
];

function SectorIcon({ sector, assetId }: { sector: AssetSector; assetId?: string }) {
  if (sector === "pu_bridge") return <Waypoints className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />;
  if (sector === "health_facility") return <Hospital className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />;
  if (sector === "pln_substation") return <Zap className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />;
  if (sector === "evacuation_point") return <ShieldCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />;
  if (assetId?.includes("bandara")) return <Plane className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />;
  return <TrainFront className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />;
}

function sectorLabel(sector: AssetSector): string {
  switch (sector) {
    case "pu_bridge":
      return "Jembatan / PU";
    case "health_facility":
      return "RS / Puskesmas";
    case "pln_substation":
      return "Gardu PLN";
    case "rail_airport":
      return "Rel KAI / Bandara";
    case "evacuation_point":
      return "Titik Evakuasi";
  }
}

function priorityScorePillClasses(priority: PriorityTier): string {
  if (priority === "P1") return "bg-red-600 text-white";
  if (priority === "P2") return "bg-amber-50 text-amber-800 ring-1 ring-amber-200/90";
  return "bg-slate-100 text-slate-700 ring-1 ring-slate-200/80";
}

function sectorTileClasses(priority: PriorityTier): string {
  if (priority === "P1") return "bg-red-50 text-red-700 ring-1 ring-red-200/80";
  if (priority === "P2") return "bg-amber-50 text-amber-700 ring-1 ring-amber-200/80";
  return "bg-slate-100 text-slate-600 ring-1 ring-slate-200/80";
}

function pillarBarColor(val: number, max: number): string {
  const ratio = max > 0 ? val / max : 0;
  if (ratio >= 0.75) return "bg-red-600";
  if (ratio >= 0.45) return "bg-amber-500";
  return "bg-slate-800";
}

function activeFactors(entries: Array<[string, number]>): Array<{ label: string; pts: number }> {
  return entries.filter(([, pts]) => pts > 0).map(([label, pts]) => ({ label, pts }));
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function parseOfficialSummary(overviewData: Record<string, unknown> | null): OfficialSemeruSummary {
  if (!overviewData) {
    return {
      volcanoName: "Gunung Semeru (SMR)",
      statusText: null,
      releasedAt: null,
      recommendation: null,
      vonaCode: null,
      vonaDescription: null,
      venSummary: null,
      deltaCount: 0,
    };
  }

  const varWrap = asRecord(overviewData.var);
  const varPayload = varWrap?.payload;
  const varList = Array.isArray(varPayload) ? varPayload : asRecord(varPayload)?.data;
  const smrVar = Array.isArray(varList)
    ? varList.map(asRecord).find((entry) => asRecord(entry?.gunung_api)?.code === "SMR")
    : undefined;
  const laporan = asRecord(smrVar?.laporan_terakhir);
  const recommendation = typeof laporan?.rekomendasi === "string" ? laporan.rekomendasi : null;

  const statusWrap = asRecord(overviewData.status);
  const statusGroups = asRecord(statusWrap?.payload)?.latest;
  const smrGroup = Array.isArray(statusGroups)
    ? statusGroups
        .map(asRecord)
        .find(
          (group) =>
            Array.isArray(group?.daftar_gunungapi) &&
            group.daftar_gunungapi.map(asRecord).some((v) => v?.name === "Semeru"),
        )
    : undefined;
  const statusText =
    typeof smrGroup?.status === "string"
      ? smrGroup.status
      : typeof asRecord(smrVar?.gunung_api)?.status === "number"
        ? `Level ${asRecord(smrVar?.gunung_api)?.status}`
        : null;

  const vonaWrap = asRecord(overviewData.vona);
  const vonaData = asRecord(asRecord(vonaWrap?.payload)?.data);
  const vonaCode =
    vonaData?.code_id === "SMR" && typeof vonaData.cu_code === "string" ? vonaData.cu_code : null;
  const vonaDescription =
    vonaData?.code_id === "SMR" && typeof vonaData.vch_other === "string"
      ? vonaData.vch_other
      : typeof vonaData?.vas === "string"
        ? vonaData.vas
        : null;

  const venWrap = asRecord(overviewData.ven);
  const venData = asRecord(asRecord(venWrap?.payload)?.data);
  const venSummary =
    venData?.code_ga === "SMR" && typeof asRecord(venData.deskripsi)?.visual === "string"
      ? String(asRecord(venData.deskripsi)?.visual)
      : null;

  const deltas = Array.isArray(overviewData.deltas) ? overviewData.deltas : [];
  const releasedAt =
    typeof laporan?.tanggal === "string"
      ? laporan.tanggal
      : typeof varWrap?.released_at === "string"
        ? varWrap.released_at
        : null;

  return {
    volcanoName: "Gunung Semeru (SMR)",
    statusText,
    releasedAt,
    recommendation,
    vonaCode,
    vonaDescription,
    venSummary,
    deltaCount: deltas.length,
  };
}

function firstMeaningfulLine(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line.toLowerCase() !== "rekomendasi");
  return lines[0] ?? text.trim();
}

export default function HomePage() {
  const [mode, setMode] = useState<AppMode>("posko");
  const [mapScope, setMapScope] = useState<MapScope>("corridor");
  const [hazardFilter, setHazardFilter] = useState<NationalHazardFilter>("all");
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; zoom?: number; nonce: number } | null>(null);
  const [manualLat, setManualLat] = useState("");
  const [manualLng, setManualLng] = useState("");
  const [sectorFilter, setSectorFilter] = useState<SectorFilter>("all");
  const [priorityFilter, setPriorityFilter] = useState<PriorityTier | "all">("all");
  const [assets, setAssets] = useState<PriorityAssetItem[]>([]);
  const [nationalAssets, setNationalAssets] = useState<PriorityAssetItem[]>([]);
  const [nationalHotspots, setNationalHotspots] = useState<NationalHotspotSummary[]>([]);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(null);
  const [showHotspotRecommendation, setShowHotspotRecommendation] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [hoveredAssetId, setHoveredAssetId] = useState<string | null>(null);
  const [weather, setWeather] = useState<WeatherContextData | null>(null);
  const [bmkgNowcast, setBmkgNowcast] = useState<BmkgNowcastData | null>(null);
  const [showFullBmkg, setShowFullBmkg] = useState(false);
  const [officialSummary, setOfficialSummary] = useState<OfficialSemeruSummary>(() =>
    parseOfficialSummary(null),
  );
  const [meta, setMeta] = useState<ApiMeta>({
    source: "MAGMA Indonesia, PVMBG",
    weather_source: "Open-Meteo (CC BY 4.0)",
    released_at: null,
    fetched_at: null,
    is_stale: false,
    is_simulation: false,
    disclaimer: "Bukan kanal peringatan resmi PVMBG. Rujuk magma.esdm.go.id untuk informasi resmi.",
  });

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [hasOfflineDashboard, setHasOfflineDashboard] = useState(false);
  const [brief, setBrief] = useState<BriefResponse | null>(null);
  const [printPending, setPrintPending] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const [overview, setOverview] = useState<Record<string, unknown> | null>(null);
  const [overviewMeta, setOverviewMeta] = useState<ApiMeta | null>(null);
  const [officer, setOfficer] = useState<OfficerSession | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<PriorityAssetItem | null>(null);
  const [officerFeedback, setOfficerFeedback] = useState<string | null>(null);
  const [resetPending, setResetPending] = useState(false);
  const [showFullRecommendation, setShowFullRecommendation] = useState(false);

  // Active route & public mode state
  const [activeRoute, setActiveRoute] = useState<RoutePayload | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeFeedback, setRouteFeedback] = useState<string | null>(null);
  const [roadReportStatus, setRoadReportStatus] = useState<string | null>(null);
  const [roadReportPending, setRoadReportPending] = useState(false);
  const [gpsOwnsMap, setGpsOwnsMap] = useState(false);
  const [zoneMeta, setZoneMeta] = useState<ApiMeta | null>(null);
  const [selectedVillage, setSelectedVillage] = useState<string>("Pronojiwo");
  const [villageRouteData, setVillageRouteData] = useState<VillageRouteData | null>(null);
  const [offlineRouteStatus, setOfflineRouteStatus] = useState<string | null>(null);
  const [savingRoute, setSavingRoute] = useState(false);
  const [routeFromCache, setRouteFromCache] = useState(false);
  const [zoneCheckData, setZoneCheckData] = useState<ZoneCheckData | null>(null);
  const [simulationActive, setSimulationActive] = useState(false);
  const [simulationLabel, setSimulationLabel] = useState<string | null>(null);
  const [highlightedPoint, setHighlightedPoint] = useState<{
    lat: number;
    lng: number;
    label: string;
  } | null>(null);
  const [navigation3D, setNavigation3D] = useState(false);
  const [userPosition, setUserPosition] = useState<UserGpsPosition | null>(null);
  const [isNavigatingExit, setIsNavigatingExit] = useState(false);
  const [traveledCoordinates, setTraveledCoordinates] = useState<[number, number][] | null>(null);
  const [navProgress, setNavProgress] = useState<{
    traveledKm: number;
    totalKm: number;
    inHazardZone: boolean;
    arrived: boolean;
  } | null>(null);

  const hazardZones = useRef(LOCAL_HAZARD_ZONES);
  const printRoot = useRef<HTMLDivElement>(null);
  const isPointInLocalHazardZones = useCallback((lat: number, lng: number) => pointInHazardZones(lat, lng, hazardZones.current), []);
  const rafRef = useRef<number | null>(null);
  const detailScrollRef = useRef<HTMLDivElement | null>(null);
  const routeRequest = useRef(createLatestRequest());
  const dashboardRequest = useRef(createLatestRequest());
  const roadReportVersion = useRef(0);
  const reportedRoads = useRef(new Set<string>());
  const rerouteBaselines = useRef(new Map<string, RoutePayload | null>());
  const refreshCurrentRoute = useRef<() => void>(() => {});

  const [sheetSnap, setSheetSnap] = useState<SheetSnap>("half");
  const sheetDragStartY = useRef<number | null>(null);
  const sheetDidDrag = useRef(false);

  useEffect(() => {
    if (detailScrollRef.current) {
      detailScrollRef.current.scrollTop = 0;
    }
  }, [selectedAssetId]);

  const stopExitSimulation = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsNavigatingExit(false);
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const fetchDashboardData = useCallback(async () => {
    const { signal } = dashboardRequest.current.begin();
    setIsLoading(true);
    setLoadError(null);
    try {
      const [overviewResult, priorityResult, bmkgRes] = await Promise.all([
        fetchSnapshot<{ meta?: ApiMeta; data?: Record<string, unknown> }>(
          "magma_overview", "/api/magma/overview", signal, (value) => Boolean(value?.data && !value.data.error)),
        fetchSnapshot<{
          meta?: ApiMeta;
          data?: {
            assets?: PriorityAssetItem[];
            national_hotspot_assets?: PriorityAssetItem[];
            national_hotspots?: NationalHotspotSummary[];
            weather?: WeatherContextData | null;
          };
        }>(
          "assets_priority", "/api/assets/priority", signal, (value) => Array.isArray(value?.data?.assets)),
        navigator.onLine ? fetch("/api/weather/bmkg-nowcast", { cache: "no-store", signal }).catch(() => null) : null,
      ]);
      const overviewJson = overviewResult?.payload;
      const priorityJson = priorityResult?.payload;
      const bmkgJson = bmkgRes?.ok ? await bmkgRes.json().catch(() => null) as BmkgNowcastData | null : null;
      if (signal.aborted) return;
      setHasOfflineDashboard(Boolean(overviewResult?.cached || priorityResult?.cached));
      if (bmkgJson) {
        setBmkgNowcast(bmkgJson);
      }

      if (overviewJson?.data && !overviewJson.data.error) {
        setOverview(overviewJson.data);
        setOverviewMeta(overviewJson.meta ?? null);
        setOfficialSummary(parseOfficialSummary(overviewJson.data));
      } else {
        setOverview(null);
        setOverviewMeta(null);
        setOfficialSummary(parseOfficialSummary(null));
      }

      if (priorityJson?.data?.assets) {
        setAssets(priorityJson.data.assets);
        setNationalAssets(Array.isArray(priorityJson.data.national_hotspot_assets) ? priorityJson.data.national_hotspot_assets : []);
        setNationalHotspots(Array.isArray(priorityJson.data.national_hotspots) ? priorityJson.data.national_hotspots : []);
        setWeather(priorityJson.data.weather ?? null);
        if (priorityJson.meta) {
          setMeta(priorityJson.meta);
        }
      } else {
        setLoadError(
          "Data prioritas belum tersedia. Buka Posko saat online untuk menyimpan data.",
        );
        if (overviewJson?.meta) {
          setMeta(overviewJson.meta);
        }
      }
    } catch {
      if (!signal.aborted) {
        setOverview(null);
        setOverviewMeta(null);
        setOfficialSummary(parseOfficialSummary(null));
        setLoadError("Gagal terhubung ke API LokaSiaga. Periksa koneksi jaringan atau server lokal.");
      }
    } finally {
      if (!signal.aborted) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const onOnline = () => {
      setIsOnline(true);
      void fetchDashboardData();
      void prepareOfflineShell().catch(() => {});
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [fetchDashboardData]);

  useEffect(() => {
    try {
      const mode = sessionStorage.getItem("lokasiaga-mode");
      const village = sessionStorage.getItem("lokasiaga-village");
      if (mode === "public") setMode("public");
      if (village) setSelectedVillage(village);
    } catch { /* Defaults remain usable when browser storage is disabled. */ }
    if (navigator.onLine) {
      void saveSnapshot("hazard_zones", LOCAL_HAZARD_ZONES).catch(() => {});
      void prepareOfflineShell().catch(() => {});
    } else {
      void readSnapshot<typeof LOCAL_HAZARD_ZONES>("hazard_zones").then((zones) => {
        if (zones) hazardZones.current = zones;
      });
    }
  }, []);

  useEffect(() => {
    const dashboard = dashboardRequest.current;
    const route = routeRequest.current;
    void fetchDashboardData();
    const timer = window.setInterval(() => {
      void fetchDashboardData();
    }, 60_000);
    return () => {
      window.clearInterval(timer);
      dashboard.cancel();
      route.cancel();
    };
  }, [fetchDashboardData]);

  const loadAssetEvacuationRoute = useCallback(async (asset: PriorityAssetItem) => {
    const { signal } = routeRequest.current.begin();
    setActiveRoute(null);
    setRouteLoading(true);
    try {
      const params = new URLSearchParams({
        from_asset_id: asset.asset_id,
        to_sector: "health_facility",
      });
      const res = await fetch(`/api/route/evacuation?${params.toString()}`, { cache: "no-store", signal });
      if (!res.ok || signal.aborted) return;
      const json = (await res.json()) as { data?: { route?: RoutePayload | null } };
      if (!signal.aborted) setActiveRoute(selectUsableRoute(json.data?.route));
    } catch {
      if (!signal.aborted) setActiveRoute(null);
    } finally {
      if (!signal.aborted) setRouteLoading(false);
    }
  }, []);

  const handleSelectAsset = useCallback(
    (asset: PriorityAssetItem) => {
      setSelectedAssetId(asset.asset_id);
      setHighlightedPoint(null);
      if (asset.analysis_mode === "hazard_radius") {
        routeRequest.current.cancel();
        setActiveRoute(null);
        setRouteLoading(false);
        if (asset.hotspot_id) {
          setActiveHotspotId(asset.hotspot_id);
          setMapScope("national");
        }
        return;
      }
      if (mode === "posko") {
        if (asset.sector === "health_facility") {
          routeRequest.current.cancel();
          setActiveRoute(null);
          setRouteLoading(false);
        } else {
          void loadAssetEvacuationRoute(asset);
        }
      }
    },
    [mode, loadAssetEvacuationRoute],
  );

  const handleSelectHotspot = useCallback((hotspotId: string | null) => {
    setActiveHotspotId(hotspotId);
    setShowHotspotRecommendation(false);
    if (hotspotId) {
      setMapScope("national");
      setSelectedAssetId(null);
      setActiveRoute(null);
      setSectorFilter("all");
      setPriorityFilter("all");
    }
  }, []);

  const handleMapScopeChange = useCallback((nextScope: MapScope) => {
    setMapScope(nextScope);
    if (nextScope === "corridor") {
      setActiveHotspotId(null);
      setShowHotspotRecommendation(false);
      setSelectedAssetId((cur) => (cur?.startsWith("osm_") ? null : cur));
      if (sectorFilter === "evacuation_point") setSectorFilter("all");
    }
  }, [sectorFilter]);

  const handleCloseInspector = useCallback(() => {
    routeRequest.current.cancel();
    setSelectedAssetId(null);
    setActiveRoute(null);
    setRouteLoading(false);
  }, []);

  const loadVillageRoute = useCallback(
    async (villageName: string, avoidAssetId?: string, previousRoute?: RoutePayload | null) => {
      const { signal } = routeRequest.current.begin();
      stopExitSimulation();
      setGpsOwnsMap(false);
      setSimulationActive(false);
      setSimulationLabel(null);
      setZoneCheckData(null);
      setZoneMeta(null);
      if (!avoidAssetId) setVillageRouteData(null);
      setRouteFromCache(false);
      setOfflineRouteStatus(null);
      setActiveRoute(null);
      setUserPosition(null);
      setHighlightedPoint(null);
      setNavigation3D(false);
      setRouteFeedback(null);
      setNavProgress(null);
      setTraveledCoordinates(null);
      setRouteLoading(true);
      try {
        const params = new URLSearchParams({ village_name: villageName });
        if (avoidAssetId) params.set("avoid_asset_id", avoidAssetId);
        const result = await fetchSnapshot<{ data?: VillageRouteData; meta?: ApiMeta }>(
          "village_route:" + villageName, "/api/public/village-route?" + params, signal,
          (value) => value?.data?.village.name === villageName && (!avoidAssetId || value.data.avoided_on_request === avoidAssetId),
        );
        if (signal.aborted) return;
        if (!result) throw new Error("Rute desa belum tersedia.");
        const json = result.payload;
        if (json.data) {
          setVillageRouteData(json.data);
          setZoneMeta(json.meta ?? null);
          setRouteFromCache(result.cached);
          setOfflineRouteStatus(result.cached ? "Rute tersimpan dipulihkan untuk " + villageName + "." : null);
          const chosenRoute = selectUsableRoute(json.data.alternate_evacuation_route, json.data.primary_route);
          if (!chosenRoute) {
            setRouteFeedback("Tidak ada rute keluar yang dapat digambar oleh model untuk pilihan ini.");
          } else if (avoidAssetId) {
            const changed = previousRoute && JSON.stringify(previousRoute.geojson?.geometry) !== JSON.stringify(chosenRoute.geojson?.geometry);
            setRouteFeedback(changed ? "Rute alternatif ditemukan oleh model." : "Rute model tidak berubah setelah ruas dihindari.");
          }
          setActiveRoute(chosenRoute);
          setHighlightedPoint({
            lat: json.data.village.lat,
            lng: json.data.village.lng,
            label: `Desa ${json.data.village.name}`,
          });

          const coords = chosenRoute?.geojson?.geometry?.coordinates;
          if (chosenRoute?.reachable && coords && coords.length >= 2) {
            const metrics = buildPolylineMetrics(coords);
            const startSample = sampleRouteState(metrics, 0);
            const inZone = isPointInLocalHazardZones(startSample.lat, startSample.lng);
            setUserPosition({
              lat: startSample.lat,
              lng: startSample.lng,
              headingDeg: startSample.headingDeg,
              label: `DESA ${json.data.village.name.toUpperCase()}`,
              inHazardZone: inZone,
            });
          } else {
            const inZone = isPointInLocalHazardZones(json.data.village.lat, json.data.village.lng);
            setUserPosition({
              lat: json.data.village.lat,
              lng: json.data.village.lng,
              headingDeg: 0,
              label: `DESA ${json.data.village.name.toUpperCase()}`,
              inHazardZone: inZone,
            });
          }
        }
      } catch {
        if (!signal.aborted) setRouteFeedback("Rute " + villageName + " belum tersedia. Buka desa ini saat online untuk menyimpan rute.");
      } finally {
        if (!signal.aborted) setRouteLoading(false);
      }
    },
    [stopExitSimulation, isPointInLocalHazardZones],
  );

  useEffect(() => {
    if (mode === "public") {
      setSelectedAssetId(null);
      void loadVillageRoute(selectedVillage);
    } else {
      routeRequest.current.cancel();
      stopExitSimulation();
      setRouteLoading(false);
      setGpsOwnsMap(false);
      setZoneMeta(null);
      setVillageRouteData(null);
      setZoneCheckData(null);
      setHighlightedPoint(null);
      setUserPosition(null);
      setNavigation3D(false);
      setNavProgress(null);
      setTraveledCoordinates(null);
      setSimulationActive(false);
      setSimulationLabel(null);
      setActiveRoute(null);
    }
  }, [mode, selectedVillage, isOnline, loadVillageRoute, stopExitSimulation]);

  const handleSimulateZoneEntry = async () => {
    const { signal } = routeRequest.current.begin();
    stopExitSimulation();
    setGpsOwnsMap(false);
    setZoneMeta(null);
    setZoneCheckData(null);
    setActiveRoute(null);
    setUserPosition(null);
    setHighlightedPoint(null);
    setRouteFeedback(null);
    setSimulationActive(true);
    setSimulationLabel("Simulasi Masuk Zona Gladak Perak");
    setNavProgress(null);
    setTraveledCoordinates(null);
    setRouteLoading(true);
    try {
      const res = await fetch(
        "/api/public/zone-check?lat=-8.181508&lng=113.019303&simulate=true",
        { cache: "no-store", signal },
      );
      if (!res.ok) throw new Error("Cek zona simulasi gagal.");
      const json = (await res.json()) as { meta?: ApiMeta; data?: ZoneCheckData };
      if (signal.aborted) return;
      if (json.data) {
        setZoneCheckData(json.data);
        setZoneMeta(json.meta ?? null);
        setHighlightedPoint({
          lat: -8.181508,
          lng: 113.019303,
          label: "Simulasi Posisi Gladak Perak",
        });
        const escapeRoute = selectUsableRoute(json.data.escape_route);
        setActiveRoute(escapeRoute);
        const coords = escapeRoute?.geojson?.geometry?.coordinates;
        const initialHeading =
          coords && coords.length >= 2
            ? sampleRouteState(buildPolylineMetrics(coords), 0).headingDeg
            : 90;
        setUserPosition({
          lat: -8.181508,
          lng: 113.019303,
          headingDeg: initialHeading,
          label: json.data.in_hazard_zone ? "SIMULASI · ZONA RAWAN" : "SIMULASI POSISI",
          inHazardZone: json.data.in_hazard_zone,
        });
        setNavigation3D(true);
      }
    } catch {
      if (!signal.aborted) setRouteFeedback("Simulasi gagal dimuat. Coba lagi atau kembali ke rute desa.");
    } finally {
      if (!signal.aborted) setRouteLoading(false);
    }
  };

  const handleStartExitSimulation = useCallback(() => {
    const coords = activeRoute?.geojson?.geometry?.coordinates;
    if (!activeRoute?.reachable || !coords || coords.length < 2) return;
    stopExitSimulation();

    const metrics = buildPolylineMetrics(coords);
    if (metrics.totalKm <= 0) return;

    // Kecepatan tenang & nyaman di mata (18–26 detik) tanpa memutar peta liar
    const durationMs = Math.min(26_000, Math.max(16_000, metrics.totalKm * 1250));
    const displayTotalKm = activeRoute.distance_km ?? metrics.totalKm;
    setNavigation3D(true);
    setIsNavigatingExit(true);

    const startTime = performance.now();
    const tick = (now: number) => {
      const frac = Math.min(1, (now - startTime) / durationMs);
      const sample = sampleRouteState(metrics, frac);
      const inZone = isPointInLocalHazardZones(sample.lat, sample.lng);
      const arrived = frac >= 1;

      setUserPosition({
        lat: sample.lat,
        lng: sample.lng,
        headingDeg: sample.headingDeg,
        label: arrived
          ? `TIBA · ${(activeRoute.target_name ?? "TITIK AMAN").toUpperCase()}`
          : inZone
            ? "KELUAR ZONA RAWAN"
            : "JALUR AMAN · MENUJU FASKES",
        inHazardZone: inZone,
      });
      setTraveledCoordinates(sample.traveledCoords);
      setNavProgress({
        traveledKm: Number((displayTotalKm * frac).toFixed(1)),
        totalKm: Number(displayTotalKm.toFixed(1)),
        inHazardZone: inZone,
        arrived,
      });

      if (arrived) {
        rafRef.current = null;
        setIsNavigatingExit(false);
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [activeRoute, stopExitSimulation]);

  const handleResetExitPosition = useCallback(() => {
    stopExitSimulation();
    setNavProgress(null);
    setTraveledCoordinates(null);
    const coords = activeRoute?.geojson?.geometry?.coordinates;
    if (simulationActive) {
      const heading =
        coords && coords.length >= 2
          ? sampleRouteState(buildPolylineMetrics(coords), 0).headingDeg
          : 90;
      setUserPosition({
        lat: -8.181508,
        lng: 113.019303,
        headingDeg: heading,
        label: "SIMULASI · ZONA RAWAN",
        inHazardZone: true,
      });
      return;
    }
    if (coords && coords.length >= 2) {
      const startSample = sampleRouteState(buildPolylineMetrics(coords), 0);
      setUserPosition({
        lat: startSample.lat,
        lng: startSample.lng,
        headingDeg: startSample.headingDeg,
        label: `DESA ${selectedVillage.toUpperCase()}`,
        inHazardZone: isPointInLocalHazardZones(startSample.lat, startSample.lng),
      });
    }
  }, [activeRoute, simulationActive, selectedVillage, stopExitSimulation]);

  const handleExitSimulation = () => {
    stopExitSimulation();
    setNavProgress(null);
    setTraveledCoordinates(null);
    setSimulationActive(false);
    setSimulationLabel(null);
    setZoneCheckData(null);
    setHighlightedPoint(null);
    setNavigation3D(false);
    if (mode === "public") {
      void loadVillageRoute(selectedVillage);
    } else {
      setUserPosition(null);
      setActiveRoute(null);
    }
  };

  const handleGpsStart = () => {
    routeRequest.current.cancel();
    stopExitSimulation();
    setGpsOwnsMap(true);
    setActiveRoute(null);
    setZoneCheckData(null);
    setZoneMeta(null);
    setHighlightedPoint(null);
    setUserPosition(null);
    setNavProgress(null);
    setTraveledCoordinates(null);
    setRouteFeedback(null);
  };

  const clearGpsResult = () => {
    setUserPosition(null);
    setZoneCheckData(null);
    setZoneMeta(null);
    setActiveRoute(null);
  };

  const handleGpsPosition = (position: UserGpsPosition, data: ZoneCheckData, gpsMeta: ApiMeta | null) => {
    setUserPosition(position);
    setZoneCheckData(data);
    setZoneMeta(gpsMeta);
    setActiveRoute(data.in_hazard_zone ? selectUsableRoute(data.escape_route) : null);
    if (data.coverage === "nasional_pvmbg" || data.coverage === "nasional_cache") {
      setFocusTarget({ lat: position.lat, lng: position.lng, zoom: 9.2, nonce: Date.now() });
    }
  };

  const handleCheckNationalLocation = async (lat: number, lng: number, label: string) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -11 || lat > 6 || lng < 95 || lng > 141) {
      setRouteFeedback("Koordinat harus berada di wilayah Indonesia (Lintang -11 s.d. 6, Bujur 95 s.d. 141).");
      return;
    }
    const { signal } = routeRequest.current.begin();
    stopExitSimulation();
    setGpsOwnsMap(false);
    setSimulationActive(false);
    setSimulationLabel(null);
    setZoneMeta(null);
    setZoneCheckData(null);
    setActiveRoute(null);
    setNavigation3D(false);
    setNavProgress(null);
    setTraveledCoordinates(null);
    setRouteFeedback(null);
    setRouteLoading(true);
    try {
      const params = new URLSearchParams({ lat: lat.toFixed(6), lng: lng.toFixed(6), simulate: "false" });
      const res = await fetch(`/api/public/zone-check?${params}`, { cache: "no-store", signal });
      if (!res.ok) throw new Error("Pengecekan zona nasional gagal.");
      const json = (await res.json()) as { meta?: ApiMeta; data?: ZoneCheckData };
      if (signal.aborted) return;
      if (json.data) {
        setZoneCheckData(json.data);
        setZoneMeta(json.meta ?? null);
        setHighlightedPoint({ lat, lng, label });
        setUserPosition({
          lat,
          lng,
          headingDeg: 0,
          label: `${label.toUpperCase()} · ${json.data.in_hazard_zone ? "WASPADA" : "CEK PVMBG"}`,
          inHazardZone: json.data.in_hazard_zone,
        });
        setFocusTarget({ lat, lng, zoom: 9.2, nonce: Date.now() });
        const escapeRoute = selectUsableRoute(json.data.escape_route);
        setActiveRoute(escapeRoute);
      }
    } catch {
      if (!signal.aborted) setRouteFeedback("Pemeriksaan lokasi nasional belum dapat dimuat. Periksa koneksi.");
    } finally {
      if (!signal.aborted) setRouteLoading(false);
    }
  };

  const handleGpsStop = () => {
    if (!gpsOwnsMap) return;
    void loadVillageRoute(selectedVillage);
  };

  const handleModeChange = (next: AppMode) => {
    if (next === mode) return;
    routeRequest.current.cancel();
    roadReportVersion.current++;
    setRoadReportPending(false);
    setRoadReportStatus(null);
    setMode(next);
    try { sessionStorage.setItem("lokasiaga-mode", next); } catch { /* Optional browser preference. */ }
  };

  const handleVillageChange = (next: string) => {
    routeRequest.current.cancel();
    roadReportVersion.current++;
    setRoadReportPending(false);
    setRoadReportStatus(null);
    setVillageRouteData(null);
    setSelectedVillage(next);
    try { sessionStorage.setItem("lokasiaga-village", next); } catch { /* Optional browser preference. */ }
  };

  const saveOfflineRoute = async () => {
    if (!villageRouteData || villageRouteData.village.name !== selectedVillage) return;
    setSavingRoute(true);
    try {
      await saveSnapshot("village_route:" + selectedVillage, { data: villageRouteData, meta: zoneMeta ?? undefined });
      setOfflineRouteStatus("Rute " + selectedVillage + " tersimpan di perangkat ini.");
    } catch {
      setOfflineRouteStatus("Rute gagal disimpan. Periksa penyimpanan browser.");
    } finally {
      setSavingRoute(false);
    }
  };

  const handleRoadReport = async () => {
    if (!isOnline || !villageRouteData || villageRouteData.village.name !== selectedVillage || roadReportPending || routeLoading) return;
    const { name, primaryCorridorAssetId } = villageRouteData.village;
    if (!rerouteBaselines.current.has(name) || !villageRouteData.avoided_on_request) {
      rerouteBaselines.current.set(name, selectUsableRoute(villageRouteData.alternate_evacuation_route, villageRouteData.primary_route));
    }
    const before = rerouteBaselines.current.get(name);
    if (!villageRouteData.avoided_on_request) void loadVillageRoute(name, primaryCorridorAssetId, before);
    if (reportedRoads.current.has(primaryCorridorAssetId)) {
      setRoadReportStatus(`Sinyal untuk ruas ${name} sudah diterima, belum terverifikasi.`);
      return;
    }
    const version = ++roadReportVersion.current;
    setRoadReportPending(true);
    setRoadReportStatus(`Mengirim sinyal untuk ${name}…`);
    try {
      await submitRoadSignal(primaryCorridorAssetId);
      reportedRoads.current.add(primaryCorridorAssetId);
      if (version === roadReportVersion.current) {
        setRoadReportStatus(`Sinyal ${name} diterima, belum terverifikasi. Sinyal ini tidak menutup jalan.`);
      }
      void fetchDashboardData();
    } catch (error) {
      if (version === roadReportVersion.current) {
        setRoadReportStatus(`Sinyal ${name} tidak terkirim. ${error instanceof Error ? error.message : "Coba lagi."}`);
      }
    } finally {
      if (version === roadReportVersion.current) setRoadReportPending(false);
    }
  };

  const nationalHazards = useMemo(() => extractNationalHazards(overview), [overview]);

  const isNationalAssetContext = mapScope === "national" || activeHotspotId !== null;

  const activeHotspotObj = useMemo(
    () => (activeHotspotId ? nationalHotspots.find((h) => h.id === activeHotspotId) ?? null : null),
    [activeHotspotId, nationalHotspots],
  );

  const activeContextAssets = useMemo(() => {
    if (!isNationalAssetContext) return assets;
    if (activeHotspotId) {
      return nationalAssets.filter((a) => a.hotspot_id === activeHotspotId);
    }
    return nationalAssets;
  }, [isNationalAssetContext, activeHotspotId, assets, nationalAssets]);

  const hazardScopedAssets = useMemo(
    () => activeContextAssets.filter((a) => assetMatchesHazardFilter(a, hazardFilter)),
    [activeContextAssets, hazardFilter],
  );

  const sectorCounts = useMemo(() => {
    const map: Record<SectorFilter, number> = {
      all: hazardScopedAssets.length,
      pu_bridge: 0,
      health_facility: 0,
      pln_substation: 0,
      rail_airport: 0,
      evacuation_point: 0,
    };
    for (const a of hazardScopedAssets) {
      map[a.sector]++;
    }
    return map;
  }, [hazardScopedAssets]);

  const visibleSectorOptions = useMemo(
    () =>
      SECTOR_OPTIONS.filter((opt) => {
        if (opt.id === "all") return true;
        if (opt.id === "evacuation_point") return isNationalAssetContext || sectorCounts.evacuation_point > 0;
        if (opt.id === "rail_airport") return !isNationalAssetContext || sectorCounts.rail_airport > 0;
        return true;
      }),
    [isNationalAssetContext, sectorCounts],
  );

  const counts = useMemo(() => {
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    for (const item of hazardScopedAssets) {
      if (sectorFilter !== "all" && item.sector !== sectorFilter) continue;
      if (item.priority === "P1") p1++;
      else if (item.priority === "P2") p2++;
      else p3++;
    }
    return { p1, p2, p3 };
  }, [hazardScopedAssets, sectorFilter]);

  const filteredAssets = useMemo(() => {
    return hazardScopedAssets.filter((a) => {
      if (sectorFilter !== "all" && a.sector !== sectorFilter) return false;
      if (priorityFilter !== "all" && a.priority !== priorityFilter) return false;
      return true;
    });
  }, [hazardScopedAssets, sectorFilter, priorityFilter]);

  const disruptedAssetIds = useMemo(() => {
    const set = new Set<string>();
    for (const a of assets) {
      if (
        a.inspection_status === "ditutup" ||
        (a.sector === "pu_bridge" &&
          (a.score_breakdown.profile_detail.lahar_advisory > 0 ||
            a.score_breakdown.profile_detail.volcano_indga >= 9))
      ) {
        set.add(a.asset_id);
      }
    }
    return [...set];
  }, [assets]);

  const mapAssets = useMemo(() => {
    if (mode === "posko") {
      return isNationalAssetContext ? assets : filteredAssets;
    }
    const disrupted = new Set(disruptedAssetIds);
    return assets.filter(
      (a) => a.sector === "health_facility" || disrupted.has(a.asset_id) || a.priority === "P1",
    );
  }, [mode, isNationalAssetContext, filteredAssets, assets, disruptedAssetIds]);

  const mapNationalAssets = useMemo(() => {
    if (mode !== "posko") return nationalAssets;
    return nationalAssets.filter((a) => {
      if (activeHotspotId && a.hotspot_id !== activeHotspotId) return false;
      if (!assetMatchesHazardFilter(a, hazardFilter)) return false;
      if (sectorFilter !== "all" && a.sector !== sectorFilter) return false;
      if (priorityFilter !== "all" && a.priority !== priorityFilter) return false;
      return true;
    });
  }, [mode, nationalAssets, activeHotspotId, hazardFilter, sectorFilter, priorityFilter]);

  const avoidedCorridorAssets = useMemo(() => {
    const avoided = new Set<string>(villageRouteData?.alternate_evacuation_route?.avoided_asset_ids ?? []);
    if (villageRouteData?.avoided_on_request) {
      avoided.add(villageRouteData.avoided_on_request);
    }
    return assets.filter((a) => a.sector === "pu_bridge" && avoided.has(a.asset_id));
  }, [assets, villageRouteData]);

  const selectedAsset = useMemo(
    () =>
      assets.find((a) => a.asset_id === selectedAssetId) ??
      nationalAssets.find((a) => a.asset_id === selectedAssetId) ??
      null,
    [assets, nationalAssets, selectedAssetId],
  );

  const selectedVillageAdm4 = useMemo(() => {
    const targetId = villageRouteData?.village.id;
    if (targetId && VILLAGE_ADM4_MAP[targetId]) {
      return VILLAGE_ADM4_MAP[targetId];
    }
    const found = VILLAGE_OPTIONS.find((v) => v.name === selectedVillage);
    return found ? VILLAGE_ADM4_MAP[found.id] ?? null : null;
  }, [villageRouteData, selectedVillage]);

  const requestBrief = async () => {
    if (printPending) return;
    setPrintPending(true);
    setPrintError(null);
    try {
      const response = await fetch("/api/brief", { cache: "no-store" });
      const payload = await response.json() as BriefResponse;
      if (!response.ok || !payload.data?.min_logistics || !payload.meta) throw new Error();
      setBrief(payload);
    } catch {
      setPrintError("Brief belum bisa dimuat. Periksa koneksi atau coba lagi.");
      setPrintPending(false);
    }
  };

  useEffect(() => {
    if (!brief) return;
    let cancelled = false;
    const image = printRoot.current?.querySelector("img");
    void (async () => {
      if (image) {
        try { await image.decode(); } catch { image.hidden = true; }
      }
      if (!cancelled) {
        try { window.print(); } finally { setPrintPending(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [brief]);

  const currentMeta = mode === "public" && zoneMeta ? zoneMeta : meta;
  const surfaceMeta = !isOnline || hasOfflineDashboard || (mode === "public" && routeFromCache)
    ? { ...currentMeta, is_stale: true } : currentMeta;
  const isSimulation = surfaceMeta.is_simulation || simulationActive;

  const openOfficer = (asset: PriorityAssetItem | null = null) => {
    setOfficerFeedback(null);
    setEditingAsset(asset);
    setAuthOpen(true);
  };

  useLayoutEffect(() => {
    refreshCurrentRoute.current = () => {
      if (mode === "posko" && selectedAsset && selectedAsset.sector !== "health_facility") {
        void loadAssetEvacuationRoute(selectedAsset);
      } else if (mode === "public") {
        void loadVillageRoute(selectedVillage);
      } else {
        routeRequest.current.cancel();
        setActiveRoute(null);
        setRouteLoading(false);
      }
    };
  }, [mode, selectedAsset, selectedVillage, loadAssetEvacuationRoute, loadVillageRoute]);

  const refreshAfterMutation = () => {
    void fetchDashboardData();
    refreshCurrentRoute.current();
  };

  const handleResetDemo = async () => {
    if (!officer || resetPending) return;
    setResetPending(true);
    setOfficerFeedback("Mereset status demo…");
    try {
      const warning = await resetOfficerDemo(officer);
      roadReportVersion.current++;
      reportedRoads.current.clear();
      rerouteBaselines.current.clear();
      setRoadReportPending(false);
      setRoadReportStatus(null);
      refreshAfterMutation();
      setOfficerFeedback(warning || "Status demo telah direset.");
    } catch (error) {
      if (error instanceof OfficerRequestError && error.status === 401) setOfficer(null);
      setOfficerFeedback(error instanceof Error ? error.message : "Reset demo gagal.");
    } finally {
      setResetPending(false);
    }
  };

  const cycleSheetSnap = () => {
    if (sheetDidDrag.current) {
      sheetDidDrag.current = false;
      return;
    }
    setSheetSnap((prev) => (prev === "collapsed" ? "half" : prev === "half" ? "full" : "collapsed"));
  };

  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    sheetDragStartY.current = e.clientY;
    sheetDidDrag.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleSheetPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (sheetDragStartY.current === null) return;
    const dy = e.clientY - sheetDragStartY.current;
    sheetDragStartY.current = null;
    if (Math.abs(dy) >= 24) {
      sheetDidDrag.current = true;
      if (dy < 0) {
        // Tarik ke atas -> buka penuh bila jauh, atau naik 1 tingkat
        if (dy <= -110) setSheetSnap("full");
        else setSheetSnap((prev) => (prev === "collapsed" ? "half" : "full"));
      } else {
        // Tarik ke bawah -> turun sampai bawah bila jauh, atau turun 1 tingkat
        if (dy >= 110) setSheetSnap("collapsed");
        else setSheetSnap((prev) => (prev === "full" ? "half" : "collapsed"));
      }
    }
  };

  const sheetHeightClass =
    sheetSnap === "collapsed" ? "h-auto" : sheetSnap === "half" ? "h-[54%]" : "h-[88%]";

  const togglePriorityFilter = (tier: PriorityTier) => {
    setPriorityFilter((prev) => (prev === tier ? "all" : tier));
  };

  const panelBody = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
      {mode === "posko" ? (
        <PoskoPanel overview={overview} overviewMeta={overviewMeta} assets={assets} priority={selectedAsset ? (
          /* MASTER-DETAIL INSPECTOR (Airbnb Listing Detail × Linear Issue Inspector) */
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
            <div className="z-10 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-5">
              <button
                type="button"
                onClick={handleCloseInspector}
                className="inline-flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950"
              >
                <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                <span>Antrean ({filteredAssets.length})</span>
              </button>
              <span className="mono-num rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                {selectedAsset.lat.toFixed(4)}, {selectedAsset.lng.toFixed(4)}
              </span>
            </div>

            <div
              ref={detailScrollRef}
              key={selectedAsset.asset_id}
              className="ops-scroll min-h-0 flex-1 overflow-y-auto px-5 py-5"
            >
              <div className="space-y-5">
                {/* Identitas Aset & Skor */}
                <section>
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`mono-num inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${priorityScorePillClasses(
                            selectedAsset.priority,
                          )}`}
                        >
                          {selectedAsset.priority}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                          <SectorIcon sector={selectedAsset.sector} assetId={selectedAsset.asset_id} />
                          <span>{sectorLabel(selectedAsset.sector)}</span>
                        </span>
                        <Badge
                          variant={selectedAsset.analysis_mode === "hazard_radius" ? "info" : "safe"}
                          className="text-[10.5px]"
                        >
                          {selectedAsset.analysis_mode === "hazard_radius"
                            ? "Analisis Radius Bahaya MAGMA"
                            : "Analisis Graf Jalan Penuh"}
                        </Badge>
                        {selectedAsset.analysis_mode !== "hazard_radius" && (
                          <span className="text-[11px] font-medium capitalize text-slate-500">
                            {selectedAsset.inspection_status.replace("_", " ")}
                          </span>
                        )}
                        {selectedAsset.road_signals_count > 0 && (
                          <span className="mono-num rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950">
                            {selectedAsset.road_signals_count} sinyal warga
                          </span>
                        )}
                      </div>

                      <h2 className="mt-2.5 text-[17px] font-semibold leading-snug tracking-[-0.02em] text-slate-950">
                        {selectedAsset.name}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">{selectedAsset.priority_label}</p>
                    </div>

                    <div className="flex shrink-0 flex-col items-center justify-center rounded-2xl bg-slate-50 px-3.5 py-2 ring-1 ring-slate-200/80">
                      <span className="mono-num text-[22px] font-bold leading-none text-slate-950">
                        {selectedAsset.total_score}
                      </span>
                      <span className="mono-num mt-1 text-[10px] font-medium text-slate-500">
                        dari 100
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {selectedAsset.evidence_photo_url && (
                      <a href={selectedAsset.evidence_photo_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-xs font-semibold text-p3-fg underline underline-offset-2">
                        {/* The photo is served by the application's evidence handler. */}
                        <img src={selectedAsset.evidence_photo_url} alt={`Foto bukti ${selectedAsset.name}`} width={72} height={54} className="aspect-[4/3] rounded-lg border border-slate-200 object-cover" />
                        Foto bukti
                      </a>
                    )}
                    {officer && selectedAsset.analysis_mode !== "hazard_radius" && (
                      <button type="button" onClick={() => openOfficer(selectedAsset)} className="min-h-11 rounded-full border border-slate-300 px-3 text-xs font-semibold text-slate-900 hover:bg-slate-50">
                        Update Status
                      </button>
                    )}
                  </div>

                  {/* Kartu Status Radius Bahaya MAGMA (Nasional) atau Faskes / Rute Aman (Koridor Semeru) */}
                  {selectedAsset.analysis_mode === "hazard_radius" ? (
                    <div className="mt-4 space-y-3 rounded-xl border border-blue-200/90 bg-blue-50/50 p-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-950">
                            Titik bahaya terdekat: {selectedAsset.hotspot_name ?? "Hotspot MAGMA"}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-600">
                            {selectedAsset.hotspot_status_text ?? "Status aktif PVMBG"} · Radius evaluasi 15 km
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] font-bold text-white tabular-nums">
                          {selectedAsset.distance_to_hazard_km !== null && selectedAsset.distance_to_hazard_km !== undefined
                            ? `${selectedAsset.distance_to_hazard_km.toFixed(1)} km`
                            : "≤15 km"}
                        </span>
                      </div>

                      {selectedAsset.official_recommendation && (
                        <div className="rounded-xl border border-slate-200/90 bg-white p-3">
                          <p className="text-[10.5px] font-semibold text-slate-500">
                            Rekomendasi resmi PVMBG (utuh dari cache MAGMA)
                          </p>
                          <p className="ops-scroll mt-1.5 max-h-40 overflow-y-auto whitespace-pre-line text-[11.5px] leading-[1.55] text-slate-800">
                            {selectedAsset.official_recommendation}
                          </p>
                        </div>
                      )}
                    </div>
                  ) : selectedAsset.sector === "health_facility" ? (
                    <div className="mt-4 flex items-start gap-3 rounded-xl border border-emerald-200/90 bg-emerald-50/70 p-3.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-safe-fg shadow-2xs ring-1 ring-emerald-200/80">
                        <Hospital className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                      </span>
                      <div className="min-w-0 text-xs">
                        <p className="font-semibold text-emerald-900">
                          Aset ini merupakan fasilitas kesehatan rujukan tujuan evakuasi.
                        </p>
                        <p className="mt-0.5 text-[11px] text-emerald-800/80">
                          Dipakai sebagai simpul tujuan aman untuk rute evakuasi koridor Semeru.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 rounded-xl border border-slate-200/90 bg-slate-50/80 p-3.5">
                      {routeLoading ? (
                        <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                          <Route className="h-4 w-4 animate-pulse text-p3-fg" strokeWidth={2} aria-hidden="true" />
                          <span>Menghitung rute aman ke fasilitas kesehatan terdekat...</span>
                        </div>
                      ) : activeRoute?.reachable ? (
                        <div className="flex items-start gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-p3-fg shadow-2xs ring-1 ring-slate-200/80">
                            <Route className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <p className="truncate text-xs font-semibold text-slate-900">
                                {activeRoute.target_name}
                              </p>
                              <span className="mono-num shrink-0 rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                                {activeRoute.distance_km?.toFixed(1)} km
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] leading-snug text-slate-500">
                              {activeRoute.notice}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs font-medium text-slate-600">
                          Rute evakuasi belum tersedia untuk titik ini.
                        </p>
                      )}
                    </div>
                  )}
                </section>

                {/* Rincian Skor Operasional */}
                <section className="border-t border-slate-100 pt-4">
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-slate-900">
                      Rincian skor operasional
                    </h3>
                    <span className="text-[11px] text-slate-500">3 pilar deterministik</span>
                  </div>

                  <div className="mt-3 space-y-3.5">
                    {(selectedAsset.analysis_mode === "hazard_radius"
                      ? ([
                          {
                            label: "Severitas bahaya MAGMA",
                            val: selectedAsset.score_breakdown.profile_my_location_max30,
                            max: 30,
                            chips: activeFactors([
                              ["Gunung Api", selectedAsset.score_breakdown.profile_detail.volcano_indga],
                              ["Gerakan Tanah", selectedAsset.score_breakdown.profile_detail.ground_movement],
                              ["Gempa Bumi", selectedAsset.score_breakdown.profile_detail.earthquake_zone],
                              ["Tsunami", selectedAsset.score_breakdown.profile_detail.tsunami_zone],
                            ]),
                          },
                          {
                            label: "Jarak Haversine & rilis MAGMA",
                            val: selectedAsset.score_breakdown.exposure_magma_weather_max35,
                            max: 35,
                            chips: activeFactors([
                              ["Kedekatan radius", selectedAsset.score_breakdown.exposure_detail.volcano_activity_proximity],
                              ["VONA / VEN", selectedAsset.score_breakdown.exposure_detail.vona_ash_exposure],
                              ["Rilis Gempa/Tsunami", selectedAsset.score_breakdown.exposure_detail.earthquake_tsunami_release],
                            ]),
                          },
                          {
                            label: "Kritikalitas jenis fasilitas",
                            val: selectedAsset.score_breakdown.criticality_network_max35,
                            max: 35,
                            chips: activeFactors([
                              ["Bobot infrastruktur", selectedAsset.score_breakdown.criticality_detail.betweenness_networkx],
                              ["Bobot layanan vital", selectedAsset.score_breakdown.criticality_detail.dependent_population],
                            ]),
                          },
                        ] as const)
                      : ([
                          {
                            label: "Profil bahaya lokasi",
                            val: selectedAsset.score_breakdown.profile_my_location_max30,
                            max: 30,
                            chips: activeFactors([
                              ["KRB", selectedAsset.score_breakdown.profile_detail.volcano_indga],
                              ["Lahar", selectedAsset.score_breakdown.profile_detail.lahar_advisory],
                              ["Longsor", selectedAsset.score_breakdown.profile_detail.ground_movement],
                              ["Gempa", selectedAsset.score_breakdown.profile_detail.earthquake_zone],
                              ["Tsunami", selectedAsset.score_breakdown.profile_detail.tsunami_zone],
                            ]),
                          },
                          {
                            label: "Paparan rilis MAGMA & cuaca",
                            val: selectedAsset.score_breakdown.exposure_magma_weather_max35,
                            max: 35,
                            chips: activeFactors([
                              ["Gunung api", selectedAsset.score_breakdown.exposure_detail.volcano_activity_proximity],
                              ["VONA", selectedAsset.score_breakdown.exposure_detail.vona_ash_exposure],
                              ["Gempa rilis", selectedAsset.score_breakdown.exposure_detail.earthquake_tsunami_release],
                              ["Cuaca", selectedAsset.score_breakdown.exposure_detail.weather_context_open_meteo],
                            ]),
                          },
                          {
                            label: "Kritikalitas koridor & warga",
                            val: selectedAsset.score_breakdown.criticality_network_max35,
                            max: 35,
                            chips: activeFactors([
                              ["NetworkX", selectedAsset.score_breakdown.criticality_detail.betweenness_networkx],
                              ["Populasi", selectedAsset.score_breakdown.criticality_detail.dependent_population],
                              ["Sinyal warga", selectedAsset.score_breakdown.criticality_detail.citizen_road_signals],
                              ["Status tutup", selectedAsset.score_breakdown.criticality_detail.disruption_status_bonus],
                            ]),
                          },
                        ] as const)
                    ).map((row) => (
                      <div key={row.label}>
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-700">{row.label}</span>
                          <span className="mono-num font-semibold text-slate-900">
                            {row.val}
                            <span className="font-normal text-slate-400">/{row.max}</span>
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${pillarBarColor(row.val, row.max)}`}
                            style={{ width: `${Math.round((row.val / row.max) * 100)}%` }}
                          />
                        </div>
                        {row.chips.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {row.chips.map((c) => (
                              <span
                                key={c.label}
                                className="inline-flex items-center gap-1 rounded-full bg-slate-100/90 px-2 py-0.5 text-[10.5px] font-medium text-slate-600"
                              >
                                <span>{c.label}</span>
                                <span className="mono-num font-semibold text-slate-900">+{c.pts}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>

                {/* Dampak Warga & Koridor (Graf Penuh) atau Transparansi Analisis Radius (Nasional) */}
                {selectedAsset.analysis_mode === "hazard_radius" ? (
                  <section className="border-t border-slate-100 pt-4">
                    <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-slate-900">
                      Cakupan analisis &amp; sumber data
                    </h3>
                    <div className="mt-2.5 space-y-2 rounded-xl bg-slate-50 p-3.5 text-xs text-slate-700 ring-1 ring-slate-200/75">
                      <p className="font-semibold text-slate-900">{selectedAsset.structural_vulnerability}</p>
                      <p className="leading-relaxed text-slate-600">
                        Skor dihitung secara deterministik (0% AI/LLM) dari level/severitas bahaya MAGMA terdekat,
                        jarak Haversine ke titik bahaya, dan bobot kritikalitas jenis fasilitas. Analisis graf jalan
                        Dijkstra &amp; simulasi isolasi desa penuh aktif di Koridor Semeru.
                      </p>
                      <p className="text-[11px] font-medium text-slate-500">
                        Sumber fasilitas: {selectedAsset.osm_source ?? "OpenStreetMap (ODbL 1.0)"} · Sumber bahaya: MAGMA Indonesia, PVMBG.
                      </p>
                    </div>
                  </section>
                ) : (
                  <>
                    {/* Dampak Warga & Koridor */}
                    <section className="border-t border-slate-100 pt-4">
                      <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-slate-900">
                        Dampak warga &amp; koridor
                      </h3>
                      <div className="mt-3 grid grid-cols-2 gap-3">
                        <div className="rounded-xl bg-slate-50 px-3.5 py-2.5 ring-1 ring-slate-200/70">
                          <span className="block text-[11px] font-medium text-slate-500">Warga terkait</span>
                          <span className="mono-num mt-0.5 block text-lg font-bold tracking-tight text-slate-950">
                            {selectedAsset.dependent_pop.toLocaleString("id-ID")}
                            <span className="ml-1 font-sans text-xs font-normal text-slate-500">jiwa</span>
                          </span>
                        </div>
                        <div className="rounded-xl bg-slate-50 px-3.5 py-2.5 ring-1 ring-slate-200/70">
                          <span className="block text-[11px] font-medium text-slate-500">Tambahan pengalihan</span>
                          <span
                            className={`mono-num mt-0.5 block text-lg font-bold tracking-tight ${
                              selectedAsset.max_detour_km !== null && selectedAsset.max_detour_km > 0
                                ? "text-p2-fg"
                                : "text-slate-950"
                            }`}
                          >
                            {selectedAsset.max_detour_km !== null && selectedAsset.max_detour_km > 0
                              ? `+${selectedAsset.max_detour_km.toFixed(1)} km`
                              : "Normal"}
                          </span>
                        </div>
                      </div>
                      {selectedAsset.dependent_villages.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {selectedAsset.dependent_villages.map((village) => (
                            <span
                              key={village}
                              className="rounded-full border border-slate-200/90 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700"
                            >
                              {village}
                            </span>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Estimasi Kebutuhan Minimum Awal */}
                    <section className="border-t border-slate-100 pt-4">
                      <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-slate-900">
                        Kebutuhan minimum awal
                      </h3>
                      <div className="mt-3 grid grid-cols-3 gap-2.5">
                        <div className="rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70">
                          <span className="block text-[10.5px] font-medium text-slate-500">Air / hari</span>
                          <span className="mono-num mt-0.5 block text-sm font-bold text-slate-950">
                            {selectedAsset.min_logistics.air_bersih_liter_per_hari.toLocaleString("id-ID")} L
                          </span>
                        </div>
                        <div className="rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70">
                          <span className="block text-[10.5px] font-medium text-slate-500">Masker VONA</span>
                          <span className="mono-num mt-0.5 block text-sm font-bold text-slate-950">
                            {selectedAsset.min_logistics.masker_abu_vulkanik.toLocaleString("id-ID")}
                          </span>
                        </div>
                        <div className="rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70">
                          <span className="block text-[10.5px] font-medium text-slate-500">Posko 30%</span>
                          <span className="mono-num mt-0.5 block text-sm font-bold text-slate-950">
                            {selectedAsset.min_logistics.estimasi_kapasitas_posko.toLocaleString("id-ID")}
                          </span>
                        </div>
                      </div>
                      <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500">
                        {selectedAsset.min_logistics.catatan}
                      </p>
                    </section>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* MASTER QUEUE VIEW — Satu kontainer scroll terpadu agar selalu bisa naik-turun di semua tinggi layar */
          <div className="ops-scroll min-h-0 flex-1 overflow-y-auto bg-white">
            {/* Header Situasi 4 Bencana Nasional + Koridor Semeru & Filter */}
            <div className="border-b border-slate-200/80 bg-white px-4 pt-3.5 pb-3 sm:px-5">
              {/* Strip Ringkasan 4 Bencana Geologi (Nasional — MAGMA Indonesia, PVMBG) */}
              <div className="mb-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold text-slate-700">
                    <Globe2 className="h-3.5 w-3.5 shrink-0 text-slate-500" strokeWidth={2} aria-hidden="true" />
                    <span className="leading-tight">4 Bencana Geologi Nasional (PVMBG)</span>
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleMapScopeChange(mapScope === "national" ? "corridor" : "national")}
                      className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-[background-color,color,transform] duration-150 ease-out hover:bg-slate-200 hover:text-slate-950 active:scale-[0.98]"
                    >
                      {mapScope === "national" ? "Fokus Semeru" : "Peta Nasional"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void fetchDashboardData()}
                      disabled={isLoading}
                      aria-label="Segarkan data dari cache server"
                      title="Segarkan dari cache server"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 transition-[background-color,color,transform] duration-150 ease-out hover:bg-slate-100 hover:text-slate-900 active:scale-[0.96] disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Ringkasan 4 bencana geologi nasional">
                  {nationalHazards.summaryCards.map((item) => {
                    const active = hazardFilter === item.kind;
                    const Icon =
                      item.kind === "volcano"
                        ? Flame
                        : item.kind === "quake"
                          ? Activity
                          : item.kind === "tsunami"
                            ? Waves
                            : Mountain;
                    const severityMeta =
                      item.severity === "critical"
                        ? { dot: "bg-red-600", label: "Kritis", tone: active ? "text-red-300" : "text-red-700" }
                        : item.severity === "high"
                          ? { dot: "bg-amber-500", label: "Siaga", tone: active ? "text-amber-300" : "text-amber-800" }
                          : { dot: "bg-emerald-500", label: "Aman", tone: active ? "text-emerald-300" : "text-emerald-700" };
                    return (
                      <button
                        key={item.kind}
                        type="button"
                        onClick={() => {
                          const next = active ? "all" : item.kind;
                          setHazardFilter(next);
                          if (activeHotspotObj && next !== "all" && activeHotspotObj.hazard_type !== next) {
                            setActiveHotspotId(null);
                          }
                          if (next === "quake" || next === "tsunami" || next === "landslide") {
                            setMapScope("national");
                          }
                        }}
                        aria-pressed={active}
                        className={`flex min-h-[82px] flex-col rounded-xl border px-2.5 py-2 text-left transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.98] ${
                          active
                            ? "border-slate-900 bg-slate-900 text-white shadow-2xs"
                            : "border-slate-200/85 bg-slate-50/75 text-slate-900 hover:border-slate-300 hover:bg-white"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex min-w-0 items-center gap-1 text-[10.5px] font-semibold">
                            <Icon
                              className={`h-3 w-3 shrink-0 ${active ? "text-slate-200" : "text-slate-500"}`}
                              strokeWidth={2}
                              aria-hidden="true"
                            />
                            <span className="truncate">{item.title}</span>
                          </span>
                          <span className={`inline-flex shrink-0 items-center gap-1 text-[9.5px] font-semibold ${severityMeta.tone}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${severityMeta.dot}`} aria-hidden="true" />
                            <span>{severityMeta.label}</span>
                          </span>
                        </div>
                        <span
                          className={`mt-1 line-clamp-2 text-[11.5px] font-semibold leading-snug tabular-nums ${
                            active ? "text-white" : "text-slate-950"
                          }`}
                        >
                          {item.headline}
                        </span>
                        <span
                          className={`mt-0.5 line-clamp-2 text-[10.5px] leading-snug tabular-nums ${
                            active ? "text-slate-300" : "text-slate-500"
                          }`}
                        >
                          {item.detail}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Baris 1: Konteks Aktif — Hotspot MAGMA Nasional (Analisis Radius) atau Koridor Detail Semeru (Graf Penuh) */}
              {isNationalAssetContext ? (
                <div className="space-y-2 border-t border-slate-100 pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <h1 className="text-[13.5px] font-semibold tracking-[-0.015em] text-slate-950">
                        {activeHotspotObj ? activeHotspotObj.name : "Fasilitas Vital Sekitar Hotspot MAGMA"}
                      </h1>
                      <Badge variant="info" className="text-[10px]">
                        Analisis Radius Bahaya MAGMA
                      </Badge>
                      {activeHotspotObj && (
                        <Badge
                          variant={activeHotspotObj.severity_level >= 3 ? "critical" : "warning"}
                          className="text-[10px]"
                        >
                          {activeHotspotObj.status_text}
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Select
                      ariaLabel="Pilih titik hotspot MAGMA nasional"
                      value={activeHotspotId ?? ""}
                      onValueChange={(nextVal) => handleSelectHotspot(nextVal || null)}
                      options={[
                        {
                          value: "",
                          label: `Semua hotspot aktif (${nationalHotspots.length} titik · ${nationalAssets.length} fas)`,
                          description: "Menampilkan fasilitas vital OSM sekitar seluruh hotspot MAGMA",
                        },
                        ...nationalHotspots.map((hs) => ({
                          value: hs.id,
                          label: `${hs.name} (${hs.facility_count} fas)`,
                          description: `${hs.p1_count} P1 / ${hs.p2_count} P2 · ${hs.status_text}`,
                        })),
                      ]}
                      className="min-w-0 flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => handleMapScopeChange("corridor")}
                      className="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-slate-100 px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-200 hover:text-slate-950"
                    >
                      Semeru
                    </button>
                  </div>

                  {activeHotspotObj?.official_recommendation && (
                    <CollapsibleCard
                      open={showHotspotRecommendation}
                      onToggle={() => setShowHotspotRecommendation((v) => !v)}
                      toggleLabel={showHotspotRecommendation ? "Tutup" : "Utuh"}
                      className="bg-slate-50 ring-slate-200/80"
                      trigger={
                        <span className="line-clamp-2 text-[11.5px] leading-snug text-slate-600">
                          <span className="font-semibold text-slate-900">Rekomendasi PVMBG: </span>
                          {firstMeaningfulLine(activeHotspotObj.official_recommendation)}
                        </span>
                      }
                    >
                      <p className="ops-scroll max-h-44 overflow-y-auto whitespace-pre-line border-t border-slate-200/80 pt-2 text-[12px] leading-[1.6] text-slate-700">
                        {activeHotspotObj.official_recommendation}
                      </p>
                    </CollapsibleCard>
                  )}

                  <p className="text-[10.5px] text-slate-500">
                    Klik titik bencana di peta atau zoom &ge; 9 untuk melihat pin fasilitas vital (radius 15 km · OpenStreetMap ODbL 1.0).
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2 border-t border-slate-100 pt-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h1 className="text-[14px] font-semibold tracking-[-0.015em] text-slate-950">
                          Koridor Detail: {officialSummary.volcanoName}
                        </h1>
                        <Badge variant="critical" className="px-2.5 py-0.5">
                          {officialSummary.statusText ?? "Menunggu cache"}
                        </Badge>
                        {officialSummary.vonaCode && (
                          <Badge variant="vona">VONA {officialSummary.vonaCode}</Badge>
                        )}
                        <Badge variant="safe" className="text-[10px]">
                          Graf Jalan Penuh
                        </Badge>
                      </div>
                    </div>
                  </div>

                  {/* Accordion Rekomendasi Resmi PVMBG (shadcn CollapsibleCard) */}
                  {officialSummary.recommendation && (
                    <CollapsibleCard
                      open={showFullRecommendation}
                      onToggle={() => setShowFullRecommendation((v) => !v)}
                      toggleLabel={showFullRecommendation ? "Tutup" : "Utuh"}
                      className="mt-2.5 bg-slate-50 ring-slate-200/80"
                      trigger={
                        <span className="line-clamp-2 text-[11.5px] leading-snug text-slate-600">
                          <span className="font-semibold text-slate-900">Rekomendasi PVMBG: </span>
                          {firstMeaningfulLine(officialSummary.recommendation)}
                        </span>
                      }
                    >
                      <p className="ops-scroll max-h-48 overflow-y-auto whitespace-pre-line border-t border-slate-200/80 pt-2 text-[12px] leading-[1.6] text-slate-700">
                        {officialSummary.recommendation}
                      </p>
                    </CollapsibleCard>
                  )}
                </>
              )}

              {/* Accordion Peringatan Cuaca BMKG (Jawa Timur) — Atribusi Terpisah dari PVMBG & Open-Meteo */}
              {bmkgNowcast && (
                <CollapsibleCard
                  open={showFullBmkg}
                  onToggle={() => setShowFullBmkg((v) => !v)}
                  toggleLabel={showFullBmkg ? "Tutup" : "Detail"}
                  className={`mt-2 ${
                    bmkgNowcast.has_active_alert
                      ? "bg-amber-50/75 ring-amber-200/90"
                      : "bg-slate-50/80 ring-slate-200/80"
                  }`}
                  trigger={
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <CloudLightning
                          className={`h-3.5 w-3.5 shrink-0 ${
                            bmkgNowcast.has_active_alert ? "text-amber-700" : "text-slate-400"
                          }`}
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        <span className="text-[11.5px] font-semibold leading-snug text-slate-900">
                          Peringatan Cuaca BMKG (Jawa Timur)
                        </span>
                        <Badge variant={bmkgNowcast.has_active_alert ? "warning" : "safe"} className="text-[10px]">
                          {bmkgNowcast.has_active_alert
                            ? bmkgNowcast.corridor_affected
                              ? "Koridor terdampak"
                              : "Aktif"
                            : "Kondusif"}
                        </Badge>
                      </div>
                      <p className="line-clamp-2 text-[10.5px] leading-snug text-slate-600">
                        <span className="font-medium text-slate-800">{bmkgNowcast.title}</span>
                        {" · "}
                        <span className="text-slate-500">Sumber Peringatan Cuaca: BMKG</span>
                      </p>
                    </div>
                  }
                >
                  <div className="space-y-1.5 border-t border-amber-200/70 pt-2 text-[11.5px] leading-relaxed text-slate-700">
                    {bmkgNowcast.corridor_areas.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10.5px] font-semibold text-amber-950">
                          Kecamatan koridor:
                        </span>
                        {bmkgNowcast.corridor_areas.map((area) => (
                          <span
                            key={area}
                            className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-amber-200"
                          >
                            {area}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="ops-scroll max-h-28 overflow-y-auto text-[11.5px] text-slate-700">
                      {bmkgNowcast.description}
                    </p>
                    <p className="text-[10.5px] text-slate-500 tabular-nums">
                      Terbit: {formatClockWib(bmkgNowcast.published_at)}
                      {bmkgNowcast.expires_at ? ` · Berlaku s.d. ${formatClockWib(bmkgNowcast.expires_at)}` : ""}
                      {" · "}Konteks potensi hujan pemicu lahar &amp; longsor
                    </p>
                  </div>
                </CollapsibleCard>
              )}

              {/* Filter Jenis Bencana (4 Bencana Geologi) dengan fade-edge scroll indicator */}
              <div
                role="group"
                aria-label="Filter jenis bencana geologi"
                className="no-scrollbar scroll-fade-x mt-2.5 flex items-center gap-1.5 overflow-x-auto pr-6 pb-0.5"
              >
                {HAZARD_FILTER_OPTIONS.map((opt) => {
                  const active = hazardFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setHazardFilter(opt.id)}
                      className={`inline-flex min-h-8 shrink-0 items-center rounded-full px-3 py-1 text-[11.5px] font-semibold transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.98] ${
                        active
                          ? "bg-slate-900 text-white shadow-2xs"
                          : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-950"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* Filter Sektor ala Airbnb Pill Bar dengan fade-edge scroll indicator */}
              <div
                role="tablist"
                aria-label="Filter sektor fasilitas vital"
                className="no-scrollbar scroll-fade-x mt-2 flex items-center gap-1.5 overflow-x-auto pr-6 pb-0.5"
              >
                {visibleSectorOptions.map((opt) => {
                  const active = sectorFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSectorFilter(opt.id)}
                      className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.98] ${
                        active
                          ? "bg-slate-900 text-white shadow-2xs"
                          : "bg-slate-100/90 text-slate-600 hover:bg-slate-200/70 hover:text-slate-950"
                      }`}
                    >
                      <span>{opt.shortLabel}</span>
                      <span
                        className={`text-[11px] font-semibold tabular-nums ${
                          active ? "text-slate-300" : "text-slate-400"
                        }`}
                      >
                        {sectorCounts[opt.id]}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Filter Prioritas Ringkas + Konteks Cuaca Open-Meteo (konsisten tabular-nums) */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                <div className="flex items-center gap-1" role="group" aria-label="Filter prioritas">
                  {(
                    [
                      {
                        tier: "P1" as const,
                        count: counts.p1,
                        dot: "bg-red-600",
                        active: "bg-red-600 text-white",
                        idle: "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50",
                      },
                      {
                        tier: "P2" as const,
                        count: counts.p2,
                        dot: "bg-amber-500",
                        active: "bg-amber-600 text-white",
                        idle: "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50",
                      },
                      {
                        tier: "P3" as const,
                        count: counts.p3,
                        dot: "bg-blue-600",
                        active: "bg-slate-900 text-white",
                        idle: "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50",
                      },
                    ] as const
                  ).map((item) => {
                    const isSelected = priorityFilter === item.tier;
                    return (
                      <button
                        key={item.tier}
                        type="button"
                        onClick={() => togglePriorityFilter(item.tier)}
                        aria-pressed={isSelected}
                        className={`inline-flex min-h-7 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.98] ${
                          isSelected ? item.active : item.idle
                        }`}
                      >
                        {!isSelected && (
                          <span className={`h-1.5 w-1.5 rounded-full ${item.dot}`} aria-hidden="true" />
                        )}
                        <span>{item.tier}</span>
                        <span>{item.count}</span>
                      </button>
                    );
                  })}
                  {priorityFilter !== "all" && (
                    <button
                      type="button"
                      onClick={() => setPriorityFilter("all")}
                      className="ml-1 text-[11px] font-semibold text-slate-500 hover:text-slate-900"
                    >
                      Reset
                    </button>
                  )}
                </div>

                {weather && (
                  <div
                    className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 tabular-nums"
                    title="Sumber Konteks Cuaca & Udara: Open-Meteo (CC BY 4.0)"
                  >
                    <span>Open-Meteo (CC BY 4.0){weather.is_stale ? " · cache" : ""}</span>
                    <span className="inline-flex items-center gap-1">
                      <CloudRain className="h-3 w-3 text-p3-fg" strokeWidth={2} aria-hidden="true" />
                      <span className="font-semibold text-slate-800">{weather.rainMm1h.toFixed(1)} mm/j</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Wind className="h-3 w-3 text-slate-400" strokeWidth={2} aria-hidden="true" />
                      <span className="font-semibold text-slate-800">{weather.windSpeedKmh.toFixed(1)} km/j</span>
                    </span>
                    <span>
                      PM2.5 <span className="font-semibold text-slate-800">{weather.pm25.toFixed(0)} µg/m³</span>
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Antrean Fasilitas Vital Bersih (pb-8 agar item terbawah tidak pernah terpotong footer) */}
            <div className="bg-white px-3 pt-2 pb-8">
              {loadError && (
                <div
                  role="alert"
                  className="mx-2 my-2 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-p1-fg"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                  <div>
                    <p className="font-semibold">Gagal memuat data prioritas</p>
                    <p className="mt-0.5 text-[11px] text-red-800/80">{loadError}</p>
                  </div>
                </div>
              )}

              {isLoading && assets.length === 0 ? (
                <div className="space-y-2 px-2 py-2">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div key={n} className="flex items-center justify-between rounded-xl p-2.5">
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 animate-pulse rounded-xl bg-slate-100" />
                        <div className="space-y-1.5">
                          <div className="h-3.5 w-48 animate-pulse rounded-full bg-slate-200" />
                          <div className="h-3 w-32 animate-pulse rounded-full bg-slate-100" />
                        </div>
                      </div>
                      <div className="h-6 w-10 animate-pulse rounded-full bg-slate-100" />
                    </div>
                  ))}
                </div>
              ) : filteredAssets.length === 0 ? (
                <div className="mx-2 my-4 rounded-xl border border-slate-200/90 bg-slate-50/70 p-4 text-xs text-slate-600">
                  <p className="font-semibold text-slate-900">
                    {hazardFilter === "tsunami"
                      ? "Tidak ada aset daratan Koridor Semeru pada zona KRB Tsunami PVMBG."
                      : "Tidak ada aset yang cocok dengan filter aktif."}
                  </p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
                    {hazardFilter === "tsunami"
                      ? "Gunakan tampilan Nasional Indonesia untuk memantau status potensi tsunami rilis gempa PVMBG se-Indonesia, atau uji koordinat pesisir di Mode Warga."
                      : "Ubah filter jenis bencana, sektor, atau prioritas untuk menampilkan antrean aset koridor."}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {hazardFilter === "tsunami" && (
                      <button
                        type="button"
                        onClick={() => setMapScope("national")}
                        className="rounded-full bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                      >
                        Lihat Peta Nasional
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setHazardFilter("all");
                        setSectorFilter("all");
                        setPriorityFilter("all");
                      }}
                      className="rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
                    >
                      Reset Filter
                    </button>
                  </div>
                </div>
              ) : (
                <ul className="space-y-0.5">
                  {filteredAssets.map((asset) => (
                    <li
                      key={asset.asset_id}
                      onMouseEnter={() => setHoveredAssetId(asset.asset_id)}
                      onMouseLeave={() =>
                        setHoveredAssetId((cur) => (cur === asset.asset_id ? null : cur))
                      }
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectAsset(asset)}
                        className="group flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2.5 text-left transition-[background-color,transform] duration-150 ease-out hover:bg-slate-50 active:scale-[0.99]"
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <span
                            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-transform duration-150 ease-out group-hover:scale-[1.03] ${sectorTileClasses(
                              asset.priority,
                            )}`}
                          >
                            <SectorIcon sector={asset.sector} assetId={asset.asset_id} />
                          </span>

                          <div className="min-w-0">
                            <p className="line-clamp-2 text-[13.5px] font-semibold leading-snug tracking-[-0.01em] text-slate-900 group-hover:text-slate-950">
                              {asset.name}
                            </p>
                            {/* Metadata tanpa trailing middot gantung & angka konsisten tabular-nums */}
                            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-slate-500 tabular-nums">
                              <span>{sectorLabel(asset.sector)}</span>
                              {asset.analysis_mode === "hazard_radius" ? (
                                <>
                                  {asset.distance_to_hazard_km !== null && asset.distance_to_hazard_km !== undefined && (
                                    <span className="font-semibold text-slate-700">
                                      {asset.distance_to_hazard_km.toFixed(1)} km
                                    </span>
                                  )}
                                  {!activeHotspotId && asset.hotspot_name && (
                                    <span className="truncate text-slate-500">{asset.hotspot_name}</span>
                                  )}
                                </>
                              ) : (
                                <>
                                  <span className="inline-flex items-center gap-1 text-slate-600">
                                    <Users className="h-3 w-3 text-slate-400" strokeWidth={1.8} aria-hidden="true" />
                                    <span>{asset.dependent_pop.toLocaleString("id-ID")}</span>
                                  </span>
                                  {asset.max_detour_km !== null && asset.max_detour_km > 0 && (
                                    <span className="font-semibold text-p2-fg">
                                      +{asset.max_detour_km.toFixed(0)} km
                                    </span>
                                  )}
                                </>
                              )}
                              {asset.inspection_status === "ditutup" && (
                                <Badge variant="critical" className="px-1.5 py-0 text-[10px]">
                                  Ditutup
                                </Badge>
                              )}
                              {asset.inspection_status === "aman" && (
                                <Badge variant="safe" className="px-1.5 py-0 text-[10px]">
                                  Aman
                                </Badge>
                              )}
                              {asset.road_signals_count > 0 && (
                                <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                                  {asset.road_signals_count} sinyal
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <span
                            title={`Skor prioritas inspeksi ${asset.total_score} dari 100 (${asset.priority})`}
                            aria-label={`Prioritas ${asset.priority}, skor ${asset.total_score} dari 100`}
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-bold tabular-nums ${priorityScorePillClasses(
                              asset.priority,
                            )}`}
                          >
                            <span className="text-[10px] font-semibold opacity-85">{asset.priority}</span>
                            <span>{asset.total_score}</span>
                          </span>
                          <ChevronRight
                            className="h-4 w-4 text-slate-300 transition-transform duration-150 ease-out group-hover:translate-x-0.5 group-hover:text-slate-700"
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )} />
      ) : (
        /* Mode Publik Tanpa Login: Cek Rute & Zona Warga (pb-10 agar item bawah tidak terpotong footer) */
        <div className="ops-scroll min-h-0 flex-1 overflow-y-auto bg-slate-50/50 p-4 pb-10 sm:p-5 sm:pb-10">
          <PublicVillageView onStart={handleGpsStart} onStop={handleGpsStop} onPosition={handleGpsPosition} onUnavailable={clearGpsResult} suspended={simulationActive || routeLoading || !isOnline}
            offlineRouteStatus={offlineRouteStatus}
            onSaveOfflineRoute={!savingRoute && !routeLoading && villageRouteData?.village.name === selectedVillage &&
              selectUsableRoute(villageRouteData.alternate_evacuation_route, villageRouteData.primary_route) ? () => void saveOfflineRoute() : undefined}>
          <div className="space-y-4">
            {routeFeedback && <p role="status" className="rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-700">{routeFeedback}</p>}
            {/* Kartu 1: Pantau Zona Rawan (Nasional Indonesia & Koridor Semeru) */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-red-50 text-p1-fg ring-1 ring-red-100">
                  <Radar className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-slate-950">
                    Cek zona rawan (Nasional &amp; Semeru)
                  </h2>
                  <p className="text-[11.5px] text-slate-500">
                    Koridor Semeru memakai geofence &amp; rute lokal; wilayah lain di Indonesia memakai cache 4 bencana PVMBG.
                  </p>
                </div>
              </div>

              <div className="mt-3.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleSimulateZoneEntry()}
                  disabled={routeLoading || !isOnline}
                  className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-950 ring-1 ring-amber-300/90 transition-colors hover:bg-amber-100 disabled:opacity-50"
                >
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-700" strokeWidth={2} aria-hidden="true" />
                  <span>Simulasi masuk zona Semeru</span>
                </button>

                 {activeRoute?.reachable && !gpsOwnsMap && (
                  <button
                    type="button"
                    onClick={isNavigatingExit ? stopExitSimulation : handleStartExitSimulation}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition-all ${
                      isNavigatingExit
                        ? "bg-red-600 text-white hover:bg-red-700"
                        : "bg-slate-900 text-white hover:bg-slate-800"
                    }`}
                  >
                    {isNavigatingExit ? (
                      <>
                        <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                        <span>Hentikan</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                        <span>Simulasi jalan keluar</span>
                      </>
                    )}
                  </button>
                )}

                {(simulationActive || isNavigatingExit || navProgress) && (
                  <button
                    type="button"
                    onClick={simulationActive ? handleExitSimulation : handleResetExitPosition}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-2 text-xs font-medium text-slate-600 ring-1 ring-slate-200 transition-colors hover:bg-slate-50 hover:text-slate-950"
                  >
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              {/* Cek Cepat Lokasi Rawan Nasional se-Indonesia (4 Bencana PVMBG) */}
              <div className="mt-3 border-t border-slate-100 pt-3">
                <p className="text-[11px] font-semibold text-slate-600">
                  Uji 4 bencana geologi di luar Koridor Semeru (se-Indonesia):
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {NATIONAL_TEST_LOCATIONS.map((loc) => (
                    <button
                      key={loc.id}
                      type="button"
                      disabled={routeLoading || !isOnline}
                      onClick={() => void handleCheckNationalLocation(loc.lat, loc.lng, `${loc.label} (${loc.region})`)}
                      className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-900 hover:text-white disabled:opacity-50"
                    >
                      <Globe2 className="h-3 w-3 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                      <span>{loc.label}</span>
                    </button>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const latNum = Number(manualLat.replace(",", "."));
                    const lngNum = Number(manualLng.replace(",", "."));
                    void handleCheckNationalLocation(latNum, lngNum, `Koordinat ${latNum.toFixed(3)}, ${lngNum.toFixed(3)}`);
                  }}
                  className="mt-2 flex flex-wrap items-center gap-1.5"
                >
                  <input
                    type="text"
                    inputMode="decimal"
                    value={manualLat}
                    onChange={(e) => setManualLat(e.target.value)}
                    placeholder="Lintang (mis. -7.542)"
                    aria-label="Lintang Indonesia"
                    className="mono-num w-32 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11.5px] text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    value={manualLng}
                    onChange={(e) => setManualLng(e.target.value)}
                    placeholder="Bujur (mis. 110.446)"
                    aria-label="Bujur Indonesia"
                    className="mono-num w-32 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11.5px] text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={routeLoading || !isOnline || !manualLat.trim() || !manualLng.trim()}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
                  >
                    Cek Titik
                  </button>
                </form>
              </div>

              {/* Telemetri Progres Jalan Keluar */}
              {(isNavigatingExit || navProgress) && activeRoute?.reachable && (
                <div
                  className={`mt-3.5 rounded-xl border p-3 text-xs ${
                    navProgress?.inHazardZone
                      ? "border-red-200 bg-red-50/70"
                      : "border-emerald-200 bg-emerald-50/70"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 font-semibold ${
                        navProgress?.inHazardZone ? "text-red-800" : "text-emerald-800"
                      }`}
                    >
                      {navProgress?.arrived ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Navigation className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                      )}
                      <span>
                        {navProgress?.arrived
                          ? `Tiba di ${activeRoute.target_name ?? "Titik Aman"}`
                          : navProgress?.inHazardZone
                            ? "Keluar dari zona rawan"
                            : "Keluar zona · menuju titik aman"}
                      </span>
                    </span>
                    <span className="mono-num font-semibold text-slate-900">
                      {(navProgress?.traveledKm ?? 0).toFixed(1)} /{" "}
                      {(navProgress?.totalKm ?? activeRoute.distance_km ?? 0).toFixed(1)} km
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/80">
                    <div
                      className={`h-full rounded-full transition-[width] duration-150 ${
                        navProgress?.inHazardZone ? "bg-red-600" : "bg-emerald-600"
                      }`}
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((navProgress?.traveledKm ?? 0) /
                              Math.max(0.1, navProgress?.totalKm ?? activeRoute.distance_km ?? 1)) *
                              100,
                          ),
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Kotak Peringatan Bahaya PVMBG Utuh */}
              {(simulationActive || zoneCheckData) && (
                <div className="mt-3.5 space-y-3 rounded-xl border border-red-200 bg-red-50/65 p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold text-red-900">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" strokeWidth={2} aria-hidden="true" />
                      <span>
                        {!zoneCheckData ? (routeLoading ? "Memeriksa zona…" : "Hasil cek zona belum tersedia")
                          : zoneCheckData.coverage === "di_luar_cakupan_demo" ? "Di luar cakupan demo"
                          : zoneCheckData.national_profile
                            ? zoneCheckData.in_hazard_zone
                              ? `Terdeteksi ${zoneCheckData.matched_zones.length} bahaya geologi (Nasional)`
                              : "Profil 4 bencana geologi nasional (PVMBG)"
                          : zoneCheckData.in_hazard_zone ? `Masuk ${zoneCheckData.matched_zones.length} zona rawan`
                          : "Tidak terdeteksi di zona geofence demo"}
                      </span>
                    </span>
                    {zoneCheckData?.coverage && (
                      <span className="mono-num rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-red-800 ring-1 ring-red-200">
                        {zoneCheckData.coverage}
                      </span>
                    )}
                  </div>

                  {/* Profil 4 Bencana Geologi Nasional (bila titik berada di luar Koridor Semeru) */}
                  {zoneCheckData?.national_profile ? (
                    <div className="space-y-2 rounded-xl border border-slate-200/90 bg-white p-3 text-[11.5px] text-slate-800">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-semibold text-slate-950">
                          {[zoneCheckData.national_profile.area.regency, zoneCheckData.national_profile.area.province]
                            .filter(Boolean)
                            .join(", ") || highlightedPoint?.label || "Wilayah Indonesia"}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          {zoneCheckData.national_profile.sourceMode === "my_location_cache"
                            ? "Cache Server my-location PVMBG"
                            : "Fallback Cache Feed Nasional"}
                        </span>
                      </div>
                      <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        <div className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                          <dt className="text-[10px] font-semibold text-slate-500">1. Gunung Api</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {zoneCheckData.national_profile.volcano
                              ? `${zoneCheckData.national_profile.volcano.name ?? "KRB"} (KRB ${zoneCheckData.national_profile.volcano.indga || "Lahar"})`
                              : zoneCheckData.national_profile.nearestVolcano
                                ? `Terdekat: G. ${zoneCheckData.national_profile.nearestVolcano.name} (${zoneCheckData.national_profile.nearestVolcano.statusText}, ${zoneCheckData.national_profile.nearestVolcano.distanceKm} km)`
                                : "Di luar KRB gunung api statis"}
                          </dd>
                        </div>
                        <div className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                          <dt className="text-[10px] font-semibold text-slate-500">2. Gempa Bumi</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {zoneCheckData.national_profile.earthquake?.kelas ?? "Tidak tercatat di KRB gempa tinggi"}
                          </dd>
                        </div>
                        <div className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                          <dt className="text-[10px] font-semibold text-slate-500">3. Tsunami</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {zoneCheckData.national_profile.tsunami?.kelas ?? "Tidak berada di zona KRB tsunami"}
                          </dd>
                        </div>
                        <div className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                          <dt className="text-[10px] font-semibold text-slate-500">4. Gerakan Tanah</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">
                            {zoneCheckData.national_profile.groundMovement?.unsur ?? "Tidak tercatat di zona rentan tinggi"}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  ) : (
                    /* Status Resmi PVMBG Utuh (Koridor Semeru) */
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11.5px] font-semibold text-slate-900">
                        {officialSummary.volcanoName}
                      </span>
                      <span className="rounded-full bg-red-600 px-2 py-0.5 text-[10.5px] font-semibold text-white">
                        {officialSummary.statusText ?? "Menunggu cache PVMBG"}
                      </span>
                      {officialSummary.vonaCode && (
                        <span className="mono-num rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 ring-1 ring-amber-200">
                          VONA {officialSummary.vonaCode}
                        </span>
                      )}
                    </div>
                  )}

                  {zoneCheckData && zoneCheckData.matched_zones.length > 0 && (
                    <ul className="space-y-1.5">
                      {zoneCheckData.matched_zones.map((z) => (
                        <li
                          key={z.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-white/85 px-2.5 py-1.5 text-[11px] ring-1 ring-red-200/70"
                        >
                          <span className="font-medium text-slate-800">{z.name}</span>
                          <span className="mono-num shrink-0 font-semibold text-red-700">
                            {z.distanceKm.toFixed(1)} km
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {(zoneCheckData?.official_warning ?? (!zoneCheckData?.national_profile ? officialSummary.recommendation : null)) && (
                    <div className="rounded-xl border border-red-200/80 bg-white p-3 text-[11.5px] leading-relaxed text-slate-800">
                      <p className="text-[11px] font-semibold text-slate-500">
                        Rekomendasi resmi PVMBG (utuh dari cache API)
                      </p>
                      <p className="ops-scroll mt-1.5 max-h-40 overflow-y-auto whitespace-pre-line">
                        {zoneCheckData?.official_warning ?? officialSummary.recommendation}
                      </p>
                    </div>
                  )}

                  {zoneCheckData?.notice && (
                    <p className="text-[11px] leading-snug text-slate-600">{zoneCheckData.notice}</p>
                  )}
                  {zoneCheckData?.in_hazard_zone && (
                    <p className="rounded-lg bg-white p-2 font-medium text-slate-800">
                      {activeRoute
                        ? `Rute keluar model: ${activeRoute.target_name ?? "tujuan rujukan"}${activeRoute.distance_km === null ? "" : ` · ${activeRoute.distance_km.toFixed(1)} km`}.`
                        : zoneCheckData.national_profile
                          ? "Rute graf evakuasi detail tersedia untuk Koridor Semeru; di luar koridor ikuti arahan evakuasi BPBD setempat."
                          : "Rute keluar belum dapat ditentukan oleh model."}
                    </p>
                  )}
                </div>
              )}
            </section>

            {/* Kartu 1.5: Peringatan Cuaca BMKG (Jawa Timur) — Atribusi Terpisah */}
            {bmkgNowcast && (
              <section
                className={`rounded-2xl border p-4 shadow-2xs ${
                  bmkgNowcast.has_active_alert
                    ? "border-amber-200 bg-amber-50/55"
                    : "border-slate-200/90 bg-white"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                        bmkgNowcast.has_active_alert
                          ? "bg-amber-100 text-amber-800 ring-amber-200"
                          : "bg-slate-100 text-slate-600 ring-slate-200"
                      }`}
                    >
                      <CloudLightning className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="text-[13.5px] font-semibold tracking-[-0.01em] text-slate-950">
                        Peringatan Cuaca BMKG (Jawa Timur)
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        Konteks potensi hujan pemicu banjir lahar &amp; longsor
                      </p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                      bmkgNowcast.has_active_alert
                        ? "bg-amber-600 text-white"
                        : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                    }`}
                  >
                    {bmkgNowcast.has_active_alert ? "Peringatan aktif" : "Kondusif"}
                  </span>
                </div>

                <p className="mt-2.5 text-xs font-semibold text-slate-900">{bmkgNowcast.title}</p>

                {bmkgNowcast.corridor_areas.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {bmkgNowcast.corridor_areas.map((area) => (
                      <span
                        key={area}
                        className="rounded-full bg-white px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-900 ring-1 ring-amber-200"
                      >
                        {area}
                      </span>
                    ))}
                  </div>
                )}

                <p className="mt-2 line-clamp-3 text-[11.5px] leading-relaxed text-slate-600">
                  {bmkgNowcast.description}
                </p>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2 text-[10.5px] text-slate-500">
                  <span className="font-semibold text-slate-700">Sumber Peringatan Cuaca: BMKG</span>
                  <span className="mono-num">
                    {bmkgNowcast.published_at ? `Terbit ${formatClockWib(bmkgNowcast.published_at)}` : "Mode fallback"}
                    {bmkgNowcast.expires_at ? ` · s.d. ${formatClockWib(bmkgNowcast.expires_at)}` : ""}
                  </span>
                </div>
              </section>
            )}

            {/* Kartu 2: Cek Rute Keluar Desa */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-p3-fg ring-1 ring-blue-100">
                  <Navigation className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-slate-950">
                    Rute keluar desa
                  </h2>
                  <p className="text-[11.5px] text-slate-500">
                    Menghindari ruas ditutup petugas dan alur lahar (indga &ge; 3).
                  </p>
                </div>
              </div>

              <div className="mt-3.5 space-y-3.5">
                <label className="block">
                  <span className="text-[11.5px] font-medium text-slate-600">Pilih desa koridor Semeru</span>
                  <select
                    value={selectedVillage}
                     onChange={(e) => handleVillageChange(e.target.value)}
                    className="mt-1.5 block w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs font-medium text-slate-900 transition-colors focus:border-slate-900 focus:bg-white focus:outline-none"
                  >
                    {VILLAGE_OPTIONS.map((v) => (
                      <option key={v.id} value={v.name}>
                        {v.name} · {v.district} ({v.population.toLocaleString("id-ID")} jiwa · adm4 {v.adm4})
                      </option>
                    ))}
                  </select>
                </label>

                {villageRouteData && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-950">
                          <MapPin className="h-3.5 w-3.5 text-p3-fg" strokeWidth={2} aria-hidden="true" />
                          Desa {villageRouteData.village.name}
                        </span>
                        {selectedVillageAdm4 && (
                          <p className="mt-0.5 text-[10.5px] text-slate-500">
                            Kode wilayah Kemendagri (adm4):{" "}
                            <span className="mono-num font-semibold text-slate-700">
                              {selectedVillageAdm4.adm4}
                            </span>{" "}
                            · Ref: {selectedVillageAdm4.reference}
                          </p>
                        )}
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                          villageRouteData.corridor_disrupted
                            ? "bg-red-50 text-red-700 ring-1 ring-red-200"
                            : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                        }`}
                      >
                         {villageRouteData.avoided_on_request ? "Penghindaran atas permintaan"
                           : villageRouteData.corridor_disrupted ? "Koridor terganggu" : "Akses terbuka menurut model"}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-slate-50/60">
                      {villageRouteData.alternate_evacuation_route && (
                        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                          <div className="min-w-0">
                            <span className="block text-[11px] font-medium text-p3-fg">
                              RS rujukan terdekat (aman)
                            </span>
                            <span className="block truncate font-semibold text-slate-950">
                              {villageRouteData.alternate_evacuation_route.target_name ?? "Belum tersedia"}
                            </span>
                          </div>
                          <span className="mono-num shrink-0 rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                            {villageRouteData.alternate_evacuation_route.distance_km !== null
                              ? `${villageRouteData.alternate_evacuation_route.distance_km.toFixed(1)} km`
                              : "--"}
                          </span>
                        </div>
                      )}

                      {villageRouteData.primary_route && (
                        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                          <span className="text-slate-600">Jalur ke RSUD dr. Haryoto Lumajang</span>
                          <span className="mono-num font-semibold text-slate-900">
                            {villageRouteData.primary_route.distance_km !== null
                              ? `${villageRouteData.primary_route.distance_km.toFixed(1)} km`
                              : "Terputus"}
                          </span>
                        </div>
                      )}
                    </div>

                    {villageRouteData.corridor_disrupted && avoidedCorridorAssets.length > 0 && (
                      <div className="rounded-xl border border-amber-200/90 bg-amber-50/60 p-3 text-[11.5px] leading-snug text-slate-700">
                        <p className="font-semibold text-amber-950">
                          Mengapa diarahkan menjauh dari jalur lebih dekat?
                        </p>
                        <p className="mt-1 text-slate-600">
                           Ruas yang dihindari oleh model:{" "}
                          <span className="font-medium text-slate-900">
                            {avoidedCorridorAssets.map((a) => a.name).join(", ")}
                          </span>
                          .
                        </p>
                      </div>
                    )}

                    <button
                      type="button"
                       onClick={() => void handleRoadReport()}
                       disabled={!isOnline || routeLoading || roadReportPending || Boolean(villageRouteData.avoided_on_request && reportedRoads.current.has(villageRouteData.village.primaryCorridorAssetId))}
                       className="min-h-11 w-full rounded-xl border border-red-200 bg-red-50/80 px-3.5 py-2.5 text-xs font-semibold text-red-800 transition-colors hover:bg-red-100/80 disabled:opacity-60"
                    >
                       Jalur Ini Terputus? Cari Rute Lain
                    </button>

                    <p className="text-[11px] leading-relaxed text-slate-500">
                      {villageRouteData.notice}
                    </p>
                  </div>
                )}
                {routeLoading && <p role="status" className="text-xs text-slate-600">Mencari rute…</p>}
                {roadReportStatus && <p role="status" className="text-xs text-slate-700">{roadReportStatus}</p>}
              </div>
            </section>
          </div>
          </PublicVillageView>
        </div>
      )}

      {/* Footer Kepatuhan Pasal 8 (ultra-tipis agar ruang konten maksimal) */}
      <ComplianceFooter
        releasedAt={surfaceMeta.released_at ?? officialSummary.releasedAt}
        fetchedAt={surfaceMeta.fetched_at}
        weatherFetchedAt={weather?.fetchedAt ?? null}
        bmkgFetchedAt={bmkgNowcast?.fetched_at ?? null}
        slim
      />
    </div>
  );

  return (
    <div className="app-shell flex h-dvh w-full flex-col overflow-hidden bg-panel text-ink-primary">
      <TopCommandBar
        mode={mode}
        onModeChange={handleModeChange}
        isSimulation={isSimulation}
        isStale={surfaceMeta.is_stale}
        isOnline={isOnline}
        onPrintBrief={() => void requestBrief()}
        officerUsername={officer?.username}
        onOpenAuth={() => openOfficer()}
        onResetDemo={officer ? () => void handleResetDemo() : undefined}
        resetPending={resetPending}
      />

      <ComplianceBanner
        isSimulation={isSimulation}
        isStale={surfaceMeta.is_stale}
        isOnline={isOnline}
        fetchedAt={surfaceMeta.fetched_at}
        hasOfflineData={mode === "public" ? routeFromCache || hasOfflineDashboard : hasOfflineDashboard}
        simulationDetail={simulationLabel}
        onExitSimulation={simulationActive ? handleExitSimulation : undefined}
      />

      {(printPending || printError) && <p role="status" className="no-print px-4 py-2 text-sm">{printError ?? "Memuat brief cetak…"}</p>}

      <OfficerAuthModal open={authOpen} session={officer} asset={editingAsset}
        onClose={() => setAuthOpen(false)} onSessionChange={setOfficer}
        onMutation={() => { refreshAfterMutation(); setOfficerFeedback("Status aset disimpan."); }} />
      {officerFeedback && (
        <div className="no-print shrink-0 border-b border-p3-border bg-p3-bg px-4 py-1.5 text-xs text-p3-fg" role="status">
          {officerFeedback}
        </div>
      )}

      <main className="no-print relative flex min-h-0 flex-1 flex-col lg:flex-row">
        <section
          aria-label="Peta Bahaya dan Rute LokaSiaga"
          className="relative h-full w-full lg:w-[62%]"
        >
          <HazardMap
            assets={mapAssets}
            nationalAssets={mapNationalAssets}
            nationalHotspots={nationalHotspots}
            activeHotspotId={activeHotspotId}
            onSelectHotspot={handleSelectHotspot}
            selectedAssetId={selectedAssetId}
            hoveredAssetId={hoveredAssetId}
            onSelectAsset={handleSelectAsset}
            onClearRoute={mode === "posko" ? handleCloseInspector : () => {
              if (simulationActive) handleExitSimulation();
              else { routeRequest.current.cancel(); setActiveRoute(null); setRouteLoading(false); }
            }}
            activeRoute={
              mode === "posko" && selectedAsset?.sector === "health_facility" && !activeRoute?.reachable
                ? null
                : activeRoute
            }
            disruptedAssetIds={disruptedAssetIds}
            highlightedPoint={highlightedPoint}
            mode={mode}
            userPosition={userPosition}
            navigation3D={navigation3D}
            onToggleNavigation3D={setNavigation3D}
            isNavigatingExit={isNavigatingExit}
            traveledCoordinates={traveledCoordinates}
            mapScope={mapScope}
            onMapScopeChange={handleMapScopeChange}
            hazardFilter={hazardFilter}
            nationalHazards={nationalHazards}
            focusTarget={focusTarget}
          />
        </section>

        <aside
          aria-label="Panel Operasional LokaSiaga"
          className={`absolute inset-x-0 bottom-0 z-20 flex min-h-0 flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white shadow-[0_-10px_30px_rgba(15,23,42,0.14)] transition-[height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] lg:static lg:inset-auto lg:z-auto lg:h-full lg:w-[38%] lg:rounded-none lg:border-t-0 lg:border-l lg:border-slate-200/80 lg:shadow-none ${sheetHeightClass}`}
        >
          {/* Mobile/Tablet Bottom-Sheet Handle: bisa ditarik naik/turun sampai bawah penuh (90% peta terbuka) */}
          <div
            onPointerDown={handleSheetPointerDown}
            onPointerUp={handleSheetPointerUp}
            className="flex shrink-0 cursor-ns-resize touch-none select-none flex-col items-center rounded-t-2xl border-b border-slate-200/80 bg-white px-4 py-2 lg:hidden"
          >
            <button
              type="button"
              onClick={cycleSheetSnap}
              aria-label="Ubah tinggi panel"
              className="mb-1.5 flex w-full justify-center py-0.5"
            >
              <span className="h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
            </button>
            <div className="flex w-full items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={cycleSheetSnap}
                className="flex min-w-0 items-center gap-1.5 text-left font-semibold text-slate-900"
              >
                <Compass className="h-3.5 w-3.5 shrink-0 text-slate-500" strokeWidth={2} aria-hidden="true" />
                {mode === "posko" ? (
                  <span className="truncate tabular-nums">
                    {activeHotspotObj ? `${activeHotspotObj.name} · ` : isNationalAssetContext ? "Nasional · " : "Panel Posko · "}
                    <span className="text-p1-fg">{counts.p1} P1</span> /{" "}
                    <span className="text-p2-fg">{counts.p2} P2</span>
                  </span>
                ) : (
                  <span className="truncate">Cek Rute &amp; Zona Warga</span>
                )}
              </button>

              <div className="flex shrink-0 items-center gap-1">
                {sheetSnap !== "collapsed" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSheetSnap("collapsed");
                    }}
                    aria-label="Turunkan panel ke bawah"
                    className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-[background-color,transform] duration-150 ease-out hover:bg-slate-200 active:scale-[0.98]"
                  >
                    <span>Turun</span>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                )}
                {sheetSnap !== "full" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSheetSnap(sheetSnap === "collapsed" ? "half" : "full");
                    }}
                    aria-label={sheetSnap === "collapsed" ? "Buka panel" : "Perbesar panel penuh"}
                    className="inline-flex items-center gap-0.5 rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white transition-[background-color,transform] duration-150 ease-out hover:bg-slate-800 active:scale-[0.98]"
                  >
                    <span>{sheetSnap === "collapsed" ? "Buka" : "Penuh"}</span>
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Saat collapsed di HP/tablet: sembunyikan isi panel, tampilkan footer atribusi Pasal 8 ringkas agar ~90% layar terbuka untuk peta */}
          <div
            className={`min-h-0 flex-1 flex-col overflow-hidden ${
              sheetSnap === "collapsed" ? "hidden lg:flex" : "flex"
            }`}
          >
            {panelBody}
          </div>
          {sheetSnap === "collapsed" && (
            <div className="lg:hidden">
              <ComplianceFooter
                releasedAt={surfaceMeta.released_at ?? officialSummary.releasedAt}
                fetchedAt={surfaceMeta.fetched_at}
                weatherFetchedAt={weather?.fetchedAt ?? null}
                bmkgFetchedAt={bmkgNowcast?.fetched_at ?? null}
                slim
              />
            </div>
          )}
        </aside>
      </main>
      <div ref={printRoot} className="print-only">{brief && <PrintableBrief brief={brief} />}</div>
    </div>
  );
}
