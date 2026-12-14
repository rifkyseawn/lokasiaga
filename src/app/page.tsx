"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudLightning,
  Compass,
  Download,
  FlaskConical,
  Globe2,
  Hospital,
  Info,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Navigation,
  Play,
  RefreshCw,
  RotateCcw,
  Route,
  Share2,
  ShieldAlert,
  Square,
  Tent,
  X,
} from "lucide-react";
import semeruGraphRaw from "../../data/semeru_graph.json";
import hazardZonesRaw from "../../data/hazard_zones_semeru.json";
import nationalVillagesRaw from "../../data/national-hotspot-villages.json";
import { extractNationalHazards } from "@/lib/national-hazards";
import { getGeologicalHazardProfile } from "@/lib/hazard-profiles";
import type { GeocodeResultItem } from "@/lib/geocode-client";
import { mapHazardFilterToLogisticsType, type LogisticsHazardType } from "@/lib/logistics-engine";
import { ComplianceBanner } from "@/components/ComplianceBanner";
import { ComplianceFooter } from "@/components/ComplianceFooter";
import { FieldPhotoLightbox, FieldPhotoStrip } from "@/components/FieldPhotoGallery";
import { HazardMap, SEMERU_REGION_ID } from "@/components/HazardMap";
import { TopCommandBar } from "@/components/TopCommandBar";
import { OfficerAuthModal, OfficerRequestError, resetOfficerDemo, type OfficerSession } from "@/components/OfficerAuthModal";
import { PoskoPanel, type PoskoTabKey } from "@/components/PoskoPanel";
import type { WhatIfMapPreviewPayload } from "@/components/WhatIfPanel";
import { PrintableBrief, type BriefResponse } from "@/components/PrintableBrief";
import { ShelterLogisticsPanel } from "@/components/ShelterLogisticsPanel";
import { Badge } from "@/components/ui/badge";
import { CollapsibleCard } from "@/components/ui/collapsible";
import { Select } from "@/components/ui/select";
import { fetchSnapshot, prepareOfflineShell, readSnapshot, saveSnapshot } from "@/lib/offline-db";
import { usePublicGps } from "@/components/PublicVillageView";
import { createLatestRequest, selectUsableRoute, submitRoadSignal } from "@/components/public-workflow";
import type {
  ApiMeta,
  AppMode,
  AssetSector,
  BmkgNowcastData,
  BridgeImpactPayload,
  NationalHazardFilter,
  NationalHotspotSummary,
  OfficialSemeruSummary,
  PriorityAssetItem,
  PriorityTier,
  RoutePayload,
  SectorFilter,
  ShelterItem,
  TurnByTurnStep,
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

interface NationalVillageOption {
  id: string;
  name: string;
  place_type: string;
  lat: number;
  lng: number;
  hotspot_id: string;
  hotspot_name: string;
  hotspot_hazard_type: "volcano" | "quake" | "tsunami" | "landslide";
  distance_to_hotspot_km: number;
}

const NATIONAL_VILLAGES_LIST: NationalVillageOption[] =
  ((nationalVillagesRaw as unknown as { villages?: NationalVillageOption[] })?.villages ?? []);

const NATIONAL_VILLAGES_BY_HOTSPOT: Record<string, NationalVillageOption[]> = {};
const NATIONAL_VILLAGE_BY_ID: Record<string, NationalVillageOption> = {};
for (const nv of NATIONAL_VILLAGES_LIST) {
  NATIONAL_VILLAGE_BY_ID[nv.id] = nv;
  (NATIONAL_VILLAGES_BY_HOTSPOT[nv.hotspot_id] ??= []).push(nv);
}

function parseCitizenLocationKey(key: string): {
  hotspotId: string | null;
  nationalVillageId: string | null;
  semeruVillageName: string | null;
} {
  if (key.startsWith("nv:")) {
    const rest = key.slice(3);
    const sep = rest.indexOf(":");
    if (sep > 0) {
      return {
        hotspotId: rest.slice(0, sep),
        nationalVillageId: rest.slice(sep + 1),
        semeruVillageName: null,
      };
    }
  }
  if (key.startsWith("hotspot:")) {
    return {
      hotspotId: key.slice("hotspot:".length),
      nationalVillageId: null,
      semeruVillageName: null,
    };
  }
  return {
    hotspotId: null,
    nationalVillageId: null,
    semeruVillageName: key,
  };
}

const NATIONAL_TEST_LOCATIONS: Array<{ id: string; label: string; region: string; lat: number; lng: number }> = [
  { id: "merapi", label: "G. Merapi", region: "DIY / Jateng", lat: -7.542, lng: 110.446 },
  { id: "lewotobi", label: "G. Lewotobi", region: "Flores Timur, NTT", lat: -8.542, lng: 122.775 },
  { id: "cianjur", label: "Cianjur", region: "Jawa Barat", lat: -6.822, lng: 107.14 },
  { id: "palu", label: "Palu", region: "Sulawesi Tengah", lat: -0.898, lng: 119.87 },
];

function inferProvinceForPoint(label: string | null | undefined, lat: number, lng: number): string {
  const lower = (label ?? "").toLowerCase();
  const keywordMap: Array<[RegExp, string]> = [
    [/aceh|seulawah|bur ni telong|peut sague/, "Aceh"],
    [/sumatera utara|sumut|sinabung|sorikmarapi|mandailing/, "Sumatera Utara"],
    [/sumatera barat|sumbar|marapi|talang|tandikat|solok|agam|bukittinggi/, "Sumatera Barat"],
    [/jambi|kerinci/, "Jambi"],
    [/sumatera selatan|sumsel|dempo/, "Sumatera Selatan"],
    [/bengkulu|kaba/, "Bengkulu"],
    [/lampung|anak krakatau/, "Lampung"],
    [/banten/, "Banten"],
    [/jawa barat|jabar|cianjur|tangkuban|papandayan|galunggung|gede|salak|ciremai|guntur|garut|bandung|sukabumi/, "Jawa Barat"],
    [/yogyakarta|\bdiy\b|sleman|bantul/, "DI Yogyakarta"],
    [/jawa tengah|jateng|merapi|slamet|dieng|sumbing|sundoro|boyolali|magelang|klaten/, "Jawa Tengah"],
    [/jawa timur|jatim|semeru|bromo|raung|ijen|kelud|arjuno|lamongan|lumajang|malang/, "Jawa Timur"],
    [/bali|agung|batur/, "Bali"],
    [/nusa tenggara barat|\bntb\b|rinjani|tambora|sangeang/, "Nusa Tenggara Barat"],
    [/nusa tenggara timur|\bntt\b|lewotobi|lewotolok|iya|egon|kelimutu|inierie|inielika|ebulobo|rokatenda|sirung|batutara|flores/, "Nusa Tenggara Timur"],
    [/sulawesi utara|sulut|awu|karangetang|lokon|soputan|mahawu|ambang|tangkoko|ruang|melonguane|talaud|sangihe/, "Sulawesi Utara"],
    [/sulawesi tengah|sulteng|palu|colo/, "Sulawesi Tengah"],
    [/sulawesi barat|sulbar/, "Sulawesi Barat"],
    [/sulawesi selatan|sulsel/, "Sulawesi Selatan"],
    [/maluku utara|malut|dukono|ibu|gamalama|gamkonora|kie besi/, "Maluku Utara"],
    [/maluku|banda api|wurlali/, "Maluku"],
  ];
  for (const [pattern, province] of keywordMap) {
    if (pattern.test(lower)) return province;
  }
  // Coarse geographic fallback across Indonesia
  if (lng < 105.2) return lat > 2 ? "Sumatera Utara" : lat > -2.5 ? "Sumatera Barat" : "Lampung";
  if (lng < 108.8) return "Jawa Barat";
  if (lng < 111.2) return "Jawa Tengah";
  if (lng < 114.6) return "Jawa Timur";
  if (lng < 115.8) return "Bali";
  if (lng < 119.2) return lat < -7 ? "Nusa Tenggara Barat" : "Sulawesi Selatan";
  if (lng < 125.5) return lat < -6 ? "Nusa Tenggara Timur" : "Sulawesi Utara";
  return "Maluku Utara";
}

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
  if (priority === "P1") return "bg-red-50 text-red-700 ring-1 ring-red-200/80";
  if (priority === "P2") return "bg-amber-50 text-amber-800 ring-1 ring-amber-200/80";
  return "bg-slate-100 text-slate-600";
}

function pillarBarColor(val: number, max: number): string {
  const ratio = max > 0 ? val / max : 0;
  if (ratio >= 0.75) return "bg-red-600";
  if (ratio >= 0.45) return "bg-amber-500";
  return "bg-slate-700";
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
  /** ID wilayah bencana aktif tunggal: null = Seluruh Indonesia, "volcano_SMR" = G. Semeru (graf penuh), atau ID hotspot MAGMA */
  const [activeRegionId, setActiveRegionId] = useState<string | null>(null);
  const [hazardFilter, setHazardFilter] = useState<NationalHazardFilter>("all");
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; zoom?: number; nonce: number } | null>(null);
  const [manualLat, setManualLat] = useState("");
  const [manualLng, setManualLng] = useState("");
  const [sectorFilter, setSectorFilter] = useState<SectorFilter>("all");
  const [priorityFilter, setPriorityFilter] = useState<PriorityTier | "all">("all");
  const [signalOnlyFilter, setSignalOnlyFilter] = useState(false);
  const [osrmSteps, setOsrmSteps] = useState<TurnByTurnStep[]>([]);
  const [showAllSteps, setShowAllSteps] = useState(false);
  const [hydratingAreaLabel, setHydratingAreaLabel] = useState<string | null>(null);
  const [dynamicRouteTargets, setDynamicRouteTargets] = useState<Array<{ id: string; name: string; lat: number; lng: number }>>([]);
  const [dynamicRouteTargetIdx, setDynamicRouteTargetIdx] = useState(0);
  const dynamicOriginRef = useRef<{ lat: number; lng: number; label: string } | null>(null);
  const pendingDeepLinkRef = useRef<{ lat: number; lng: number; label: string } | null>(null);
  const [assets, setAssets] = useState<PriorityAssetItem[]>([]);
  const [nationalAssets, setNationalAssets] = useState<PriorityAssetItem[]>([]);
  const [nationalHotspots, setNationalHotspots] = useState<NationalHotspotSummary[]>([]);
  const [selectedMapEvent, setSelectedMapEvent] = useState<NationalHotspotSummary | null>(null);
  const [shelters, setShelters] = useState<ShelterItem[]>([]);
  const [nationalShelters, setNationalShelters] = useState<ShelterItem[]>([]);
  const [selectedShelterId, setSelectedShelterId] = useState<string | null>(null);
  const [poskoTab, setPoskoTab] = useState<PoskoTabKey>("priority");
  const [logisticsHazardType, setLogisticsHazardType] = useState<LogisticsHazardType>("volcano");
  const [bridgeImpact, setBridgeImpact] = useState<BridgeImpactPayload | null>(null);
  const [citizenRouteTarget, setCitizenRouteTarget] = useState<"shelter" | "hospital">("shelter");
  const [showHotspotRecommendation, setShowHotspotRecommendation] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [hoveredAssetId, setHoveredAssetId] = useState<string | null>(null);
  const [weather, setWeather] = useState<WeatherContextData | null>(null);
  const [bmkgNowcast, setBmkgNowcast] = useState<BmkgNowcastData | null>(null);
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
  const [showAssetPvmbgRec, setShowAssetPvmbgRec] = useState(false);
  const [showNationalSummary, setShowNationalSummary] = useState(false);
  const [showCorridorInfo, setShowCorridorInfo] = useState(false);
  const [showPublicPvmbgRec, setShowPublicPvmbgRec] = useState(false);
  const [showPublicBmkg, setShowPublicBmkg] = useState(false);
  const [demoToolsOpen, setDemoToolsOpen] = useState(false);
  const [photoGallery, setPhotoGallery] = useState<{ assetId: string; index: number } | null>(null);
  const [localAvoidedAssetIds, setLocalAvoidedAssetIds] = useState<string[]>([]);
  const [avoidToast, setAvoidToast] = useState<string | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(false);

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
  const [poskoSimActive, setPoskoSimActive] = useState(false);
  const [simCutAssetIds, setSimCutAssetIds] = useState<string[]>([]);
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
  const avoidToastTimerRef = useRef<number | null>(null);
  const localAvoidedRef = useRef<string[]>(localAvoidedAssetIds);
  localAvoidedRef.current = localAvoidedAssetIds;
  const citizenRouteTargetRef = useRef<"shelter" | "hospital">(citizenRouteTarget);
  citizenRouteTargetRef.current = citizenRouteTarget;

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const showAvoidToast = useCallback((message: string) => {
    setAvoidToast(message);
    if (avoidToastTimerRef.current !== null) {
      window.clearTimeout(avoidToastTimerRef.current);
    }
    avoidToastTimerRef.current = window.setTimeout(() => {
      setAvoidToast(null);
      avoidToastTimerRef.current = null;
    }, 5_500);
  }, []);

  useEffect(() => {
    return () => {
      if (avoidToastTimerRef.current !== null) {
        window.clearTimeout(avoidToastTimerRef.current);
      }
    };
  }, []);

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
      const [overviewResult, priorityResult, sheltersResult, bmkgRes] = await Promise.all([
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
        fetchSnapshot<{
          meta?: ApiMeta;
          data?: {
            shelters?: ShelterItem[];
            national_shelters?: ShelterItem[];
          };
        }>(
          "shelters_all", "/api/shelters", signal, (value) => Array.isArray(value?.data?.shelters)),
        navigator.onLine ? fetch("/api/weather/bmkg-nowcast", { cache: "no-store", signal }).catch(() => null) : null,
      ]);
      const overviewJson = overviewResult?.payload;
      const priorityJson = priorityResult?.payload;
      const sheltersJson = sheltersResult?.payload;
      const bmkgJson = bmkgRes?.ok ? await bmkgRes.json().catch(() => null) as BmkgNowcastData | null : null;
      if (signal.aborted) return;
      setHasOfflineDashboard(Boolean(overviewResult?.cached || priorityResult?.cached));
      if (bmkgJson) {
        setBmkgNowcast(bmkgJson);
      }
      if (sheltersJson?.data) {
        if (Array.isArray(sheltersJson.data.shelters)) setShelters(sheltersJson.data.shelters);
        if (Array.isArray(sheltersJson.data.national_shelters)) setNationalShelters(sheltersJson.data.national_shelters);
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
      const search = new URLSearchParams(window.location.search);
      const urlMode = search.get("mode")?.toLowerCase();
      const urlHotspot = search.get("hotspot")?.trim();
      const urlLat = search.get("lat");
      const urlLng = search.get("lng");
      const urlLabel = search.get("label")?.trim();

      if (urlMode === "warga" || urlMode === "public") {
        setMode("public");
      } else if (urlMode === "posko") {
        setMode("posko");
      } else {
        const storedMode = sessionStorage.getItem("lokasiaga-mode");
        if (storedMode === "public") setMode("public");
      }

      if (urlHotspot && /^[a-z0-9_-]{2,80}$/i.test(urlHotspot)) {
        setActiveRegionId(urlHotspot);
        if (urlMode === "warga" || urlMode === "public") {
          if (urlHotspot === SEMERU_REGION_ID) {
            setSelectedVillage(VILLAGE_OPTIONS[0]?.name ?? "Pronojiwo");
          } else {
            const regionVillages = NATIONAL_VILLAGES_BY_HOTSPOT[urlHotspot] ?? [];
            setSelectedVillage(
              regionVillages.length > 0 ? `nv:${urlHotspot}:${regionVillages[0].id}` : `hotspot:${urlHotspot}`,
            );
          }
        }
      } else {
        const storedVillage = sessionStorage.getItem("lokasiaga-village");
        if (storedVillage) setSelectedVillage(storedVillage);
      }

      if (urlLat !== null && urlLng !== null) {
        const parsedLat = Number(urlLat);
        const parsedLng = Number(urlLng);
        if (
          Number.isFinite(parsedLat) &&
          Number.isFinite(parsedLng) &&
          parsedLat >= -11 &&
          parsedLat <= 6 &&
          parsedLng >= 95 &&
          parsedLng <= 141
        ) {
          if (urlMode !== "posko") setMode("public");
          pendingDeepLinkRef.current = {
            lat: parsedLat,
            lng: parsedLng,
            label: urlLabel && urlLabel.length <= 60 ? urlLabel : "Lokasi Tautan",
          };
        }
      }
    } catch { /* Defaults remain usable when browser storage or URL params are unavailable. */ }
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
    setBridgeImpact(null);
    setRouteLoading(true);
    try {
      const params = new URLSearchParams({
        from_asset_id: asset.asset_id,
        to_sector: "health_facility",
      });
      const res = await fetch(`/api/route/evacuation?${params.toString()}`, { cache: "no-store", signal });
      if (!res.ok || signal.aborted) return;
      const json = (await res.json()) as {
        data?: { route?: RoutePayload | null; bridge_impact?: BridgeImpactPayload | null };
      };
      if (!signal.aborted) {
        setBridgeImpact(json.data?.bridge_impact ?? null);
        setActiveRoute(selectUsableRoute(json.data?.route, json.data?.bridge_impact?.alternate_route));
      }
    } catch {
      if (!signal.aborted) {
        setActiveRoute(null);
        setBridgeImpact(null);
      }
    } finally {
      if (!signal.aborted) setRouteLoading(false);
    }
  }, []);

  const handleSelectAsset = useCallback(
    (asset: PriorityAssetItem) => {
      setSelectedAssetId(asset.asset_id);
      setShowAssetPvmbgRec(false);
      setSelectedShelterId(null);
      setBridgeImpact(null);
      setHighlightedPoint(null);
      if (mode === "posko") {
        setPoskoTab("priority");
      }
      if (asset.analysis_mode === "hazard_radius" && asset.hotspot_id) {
        setActiveRegionId(asset.hotspot_id);
        if (asset.hotspot_hazard_type) {
          setLogisticsHazardType(mapHazardFilterToLogisticsType(asset.hotspot_hazard_type));
        }
      } else {
        setActiveRegionId(SEMERU_REGION_ID);
        setLogisticsHazardType("volcano");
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

  const handleSelectShelter = useCallback(
    (shelter: ShelterItem | null) => {
      setSelectedShelterId(shelter?.id ?? null);
      if (!shelter) {
        if (mode === "posko") {
          setActiveRoute(null);
        }
        return;
      }
      setSelectedAssetId(null);
      setBridgeImpact(null);
      setHighlightedPoint(null);
      if (shelter.scope === "national" && shelter.hotspot_id) {
        setActiveRegionId(shelter.hotspot_id);
      } else {
        setActiveRegionId(SEMERU_REGION_ID);
      }
      if (mode === "posko") {
        setPoskoTab("shelters");
        routeRequest.current.cancel();
        setRouteLoading(false);
        setActiveRoute(selectUsableRoute(shelter.supply_route?.route));
      }
    },
    [mode],
  );

  const handleShowSupplyRoute = useCallback(
    (shelter: ShelterItem) => {
      const supplyRoute = selectUsableRoute(shelter.supply_route?.route);
      if (!supplyRoute) {
        showAvoidToast(`Rute distribusi menuju ${shelter.name} belum tersedia pada model lokal.`);
        return;
      }
      setSelectedShelterId(shelter.id);
      setActiveRoute(supplyRoute);
      if (shelter.scope === "national" && shelter.hotspot_id) {
        setActiveRegionId(shelter.hotspot_id);
      } else {
        setActiveRegionId(SEMERU_REGION_ID);
      }
      if (isMobileViewport) {
        setSheetSnap("collapsed");
      }
      showAvoidToast(
        `Menampilkan rute distribusi dari ${shelter.supply_route?.hub_name ?? "Simpul Suplai"} ke ${shelter.name} (${supplyRoute.distance_km?.toFixed(1) ?? "--"} km).`,
      );
    },
    [isMobileViewport, showAvoidToast],
  );

  const handleShelterUpdated = useCallback((updated: ShelterItem) => {
    setShelters((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    setNationalShelters((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
  }, []);

  const triggerDynamicAreaHydration = useCallback(
    async (
      lat: number,
      lng: number,
      options?: {
        label?: string;
        hazardType?: "volcano" | "quake" | "tsunami" | "landslide";
        severityLevel?: number;
        statusText?: string;
        officialRecommendation?: string | null;
        selectAsActiveRegion?: boolean;
      },
    ): Promise<{
      hotspotId: string | null;
      facilities: PriorityAssetItem[];
      shelters: ShelterItem[];
      sourceMode: string;
    }> => {
      if (!isOnline) {
        return { hotspotId: null, facilities: [], shelters: [], sourceMode: "offline_fallback" };
      }
      const displayLabel = options?.label?.trim() || `Wilayah (${lat.toFixed(2)}, ${lng.toFixed(2)})`;
      setHydratingAreaLabel(displayLabel);
      try {
        const qs = new URLSearchParams({
          lat: lat.toFixed(5),
          lng: lng.toFixed(5),
          label: displayLabel.slice(0, 110),
        });
        if (options?.hazardType) qs.set("hazard_type", options.hazardType);
        if (options?.severityLevel && options.severityLevel >= 1 && options.severityLevel <= 4) {
          qs.set("severity_level", String(options.severityLevel));
        }
        if (options?.statusText) qs.set("status_text", options.statusText.slice(0, 110));

        const res = await fetch(`/api/area/hydrate?${qs.toString()}`, { cache: "no-store" });
        if (!res.ok) {
          return { hotspotId: null, facilities: [], shelters: [], sourceMode: "offline_fallback" };
        }
        const json = (await res.json()) as {
          hotspot_id?: string;
          matched_hotspot_id?: string | null;
          source_mode?: string;
          facilities?: PriorityAssetItem[];
          shelters?: ShelterItem[];
          label?: string;
        };
        const newFacilities = Array.isArray(json.facilities) ? json.facilities : [];
        const newShelters = Array.isArray(json.shelters) ? json.shelters : [];
        const resolvedHotspotId = json.matched_hotspot_id ?? json.hotspot_id ?? null;

        if (newFacilities.length > 0) {
          setNationalAssets((prev) => {
            const byId = new Map(prev.map((item) => [item.asset_id, item]));
            for (const f of newFacilities) byId.set(f.asset_id, f);
            return [...byId.values()];
          });
        }
        if (newShelters.length > 0) {
          setNationalShelters((prev) => {
            const byId = new Map(prev.map((item) => [item.id, item]));
            for (const s of newShelters) byId.set(s.id, s);
            return [...byId.values()];
          });
        }
        if (resolvedHotspotId && !json.matched_hotspot_id && (newFacilities.length > 0 || newShelters.length > 0)) {
          const p1Count = newFacilities.filter((f) => f.priority === "P1").length;
          const p2Count = newFacilities.filter((f) => f.priority === "P2").length;
          const p3Count = newFacilities.filter((f) => f.priority === "P3").length;
          const dynamicHotspot: NationalHotspotSummary = {
            id: resolvedHotspotId,
            code: null,
            name: json.label || displayLabel,
            hazard_type: options?.hazardType ?? "quake",
            severity_level: options?.severityLevel ?? 2,
            status_text: options?.statusText ?? "Pemantauan Geologi PVMBG",
            lat,
            lng,
            facility_count: newFacilities.length,
            p1_count: p1Count,
            p2_count: p2Count,
            p3_count: p3Count,
            official_recommendation: options?.officialRecommendation ?? null,
          };
          setNationalHotspots((prev) => {
            const idx = prev.findIndex((h) => h.id === resolvedHotspotId);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = dynamicHotspot;
              return next;
            }
            return [...prev, dynamicHotspot];
          });
          if (options?.selectAsActiveRegion) {
            setActiveRegionId(resolvedHotspotId);
          }
        } else if (json.matched_hotspot_id && options?.selectAsActiveRegion) {
          setActiveRegionId(json.matched_hotspot_id);
        }

        return {
          hotspotId: resolvedHotspotId,
          facilities: newFacilities,
          shelters: newShelters,
          sourceMode: json.source_mode ?? "overpass_live",
        };
      } catch {
        return { hotspotId: null, facilities: [], shelters: [], sourceMode: "offline_fallback" };
      } finally {
        setHydratingAreaLabel(null);
      }
    },
    [isOnline],
  );

  const handleSelectMapEvent = useCallback(
    (ev: NationalHotspotSummary) => {
      setSelectedMapEvent(ev);
      setLogisticsHazardType(mapHazardFilterToLogisticsType(ev.hazard_type));
      void triggerDynamicAreaHydration(ev.lat, ev.lng, {
        label: ev.name,
        hazardType: ev.hazard_type,
        severityLevel: ev.severity_level,
        statusText: ev.status_text,
        officialRecommendation: ev.official_recommendation,
        selectAsActiveRegion: true,
      });
    },
    [triggerDynamicAreaHydration],
  );

  const fetchOsrmDynamicRoute = useCallback(
    async (
      from: { lat: number; lng: number; label: string },
      target: { id: string; name: string; lat: number; lng: number },
      signal?: AbortSignal,
    ): Promise<RoutePayload | null> => {
      const osrmParams = new URLSearchParams({
        from_lat: from.lat.toFixed(5),
        from_lng: from.lng.toFixed(5),
        to_lat: target.lat.toFixed(5),
        to_lng: target.lng.toFixed(5),
        target_name: target.name.slice(0, 110),
      });
      const osrmRes = await fetch(`/api/route/national?${osrmParams.toString()}`, { cache: "no-store", signal }).catch(() => null);
      if (!osrmRes?.ok || signal?.aborted) return null;
      const osrmJson = (await osrmRes.json().catch(() => null)) as {
        reachable?: boolean;
        distance_km?: number;
        duration_min?: number;
        steps?: TurnByTurnStep[];
        routing_mode?: "osrm_live" | "haversine_offline_fallback";
        geojson?: { features?: Array<{ geometry?: { type: "LineString"; coordinates: [number, number][] } }> };
        target_name?: string | null;
        notice?: string;
      } | null;
      const geom = osrmJson?.geojson?.features?.[0]?.geometry;
      if (!osrmJson?.reachable || !geom || geom.coordinates.length < 2) return null;
      const straightDist = haversineKmLocal(from.lat, from.lng, target.lat, target.lng);
      return {
        reachable: true,
        distance_km: osrmJson.distance_km ?? Number(straightDist.toFixed(1)),
        duration_min: osrmJson.duration_min ?? null,
        geojson: {
          type: "Feature",
          properties: {
            startNode: "national_check_point",
            targetNode: target.id,
            targetName: osrmJson.target_name ?? target.name,
            distanceKm: osrmJson.distance_km ?? Number(straightDist.toFixed(1)),
            reachable: true,
            avoidedAssets: [],
          },
          geometry: geom,
        },
        origin_node: "national_check_point",
        target_node: target.id,
        target_name: osrmJson.target_name ?? target.name,
        path_names: [from.label, target.name],
        avoided_asset_ids: [],
        steps: Array.isArray(osrmJson.steps) ? osrmJson.steps : [],
        routing_mode: osrmJson.routing_mode ?? "osrm_live",
        notice: osrmJson.notice ?? "Rute nasional OpenStreetMap / OSRM (ODbL 1.0).",
      };
    },
    [],
  );

  const handleSelectRegion = useCallback(
    (regionId: string | null) => {
      setSelectedMapEvent(null);
      setActiveRegionId(regionId);
      setShowHotspotRecommendation(false);
      setSelectedShelterId(null);
      setBridgeImpact(null);
      if (regionId === null) {
        setSelectedAssetId(null);
        setActiveRoute(null);
        return;
      }
      if (regionId === SEMERU_REGION_ID) {
        setSelectedAssetId((cur) => (cur?.startsWith("osm_") ? null : cur));
        setActiveRoute(null);
        setLogisticsHazardType("volcano");
        if (sectorFilter === "evacuation_point") setSectorFilter("all");
        if (mode === "public" && parseCitizenLocationKey(selectedVillage).hotspotId !== null) {
          const nextKey = VILLAGE_OPTIONS[0]?.name ?? "Pronojiwo";
          localAvoidedRef.current = [];
          setLocalAvoidedAssetIds([]);
          setVillageRouteData(null);
          setSelectedVillage(nextKey);
          try { sessionStorage.setItem("lokasiaga-village", nextKey); } catch { /* Optional browser preference. */ }
        }
        return;
      }
      setSelectedAssetId(null);
      setActiveRoute(null);
      setSectorFilter("all");
      setPriorityFilter("all");
      const matched = nationalHotspots.find((h) => h.id === regionId);
      if (matched) {
        setLogisticsHazardType(mapHazardFilterToLogisticsType(matched.hazard_type));
      }
      if (mode === "public" && parseCitizenLocationKey(selectedVillage).hotspotId !== regionId) {
        const regionVillages = NATIONAL_VILLAGES_BY_HOTSPOT[regionId] ?? [];
        const nextKey =
          regionVillages.length > 0
            ? `nv:${regionId}:${regionVillages[0].id}`
            : `hotspot:${regionId}`;
        localAvoidedRef.current = [];
        setLocalAvoidedAssetIds([]);
        setVillageRouteData(null);
        setSelectedVillage(nextKey);
        try { sessionStorage.setItem("lokasiaga-village", nextKey); } catch { /* Optional browser preference. */ }
      }
    },
    [nationalHotspots, sectorFilter, mode, selectedVillage],
  );

  const handleCloseInspector = useCallback(() => {
    routeRequest.current.cancel();
    setSelectedAssetId(null);
    setSelectedShelterId(null);
    setBridgeImpact(null);
    setActiveRoute(null);
    setRouteLoading(false);
  }, []);

  const loadVillageRoute = useCallback(
    async (
      locationKey: string,
      avoidAssetIds?: string[],
      previousRoute?: RoutePayload | null,
      options?: { preserveSelectedPopup?: boolean },
    ) => {
      const { signal } = routeRequest.current.begin();
      const parsedLocation = parseCitizenLocationKey(locationKey);
      const hotspotIdParam = parsedLocation.hotspotId;
      const nationalVillageIdParam = parsedLocation.nationalVillageId;
      const nationalVillageObj = nationalVillageIdParam ? NATIONAL_VILLAGE_BY_ID[nationalVillageIdParam] ?? null : null;
      const avoidList = (avoidAssetIds ?? []).filter(Boolean);
      stopExitSimulation();
      setGpsOwnsMap(false);
      setSimulationActive(false);
      setSimulationLabel(null);
      setZoneCheckData(null);
      setZoneMeta(null);
      if (avoidList.length === 0) setVillageRouteData(null);
      setRouteFromCache(false);
      setOfflineRouteStatus(null);
      setActiveRoute(null);
      setUserPosition(null);
      setHighlightedPoint(null);
      setNavigation3D(false);
      setRouteFeedback(null);
      setNavProgress(null);
      setTraveledCoordinates(null);
      if (!options?.preserveSelectedPopup) {
        setSelectedAssetId(null);
      }
      if (hotspotIdParam) {
        setActiveRegionId(hotspotIdParam);
      } else {
        setActiveRegionId(SEMERU_REGION_ID);
      }
      setRouteLoading(true);
      try {
        const params = new URLSearchParams(
          hotspotIdParam
            ? nationalVillageIdParam
              ? { hotspot_id: hotspotIdParam, national_village_id: nationalVillageIdParam }
              : { hotspot_id: hotspotIdParam }
            : { village_name: locationKey },
        );
        if (avoidList.length > 0) {
          params.set("avoid_asset_id", avoidList[0]);
          params.set("avoid_asset_ids", avoidList.join(","));
        }
        const matchesPayload = (value?: { data?: VillageRouteData } | null) =>
          nationalVillageIdParam
            ? value?.data?.village.id === nationalVillageIdParam
            : hotspotIdParam
              ? value?.data?.village.id === hotspotIdParam
              : value?.data?.village.name === locationKey;

        let result: { payload: { data?: VillageRouteData; meta?: ApiMeta }; cached: boolean } | null = null;
        if (avoidList.length > 0) {
          const res = await fetch("/api/public/village-route?" + params, { cache: "no-store", signal });
          if (res.ok) {
            const payload = (await res.json()) as { data?: VillageRouteData; meta?: ApiMeta };
            if (matchesPayload(payload)) {
              result = { payload, cached: false };
            }
          }
        } else {
          result = await fetchSnapshot<{ data?: VillageRouteData; meta?: ApiMeta }>(
            "village_route:" + locationKey,
            "/api/public/village-route?" + params,
            signal,
            matchesPayload,
          );
        }
        if (signal.aborted) return;
        if (!result) throw new Error("Rute wilayah belum tersedia.");
        const json = result.payload;
        if (json.data) {
          setVillageRouteData(json.data);
          setZoneMeta(json.meta ?? null);
          setRouteFromCache(result.cached);
          setOfflineRouteStatus(
            result.cached ? "Rute tersimpan dipulihkan untuk " + json.data.village.name + "." : null,
          );
          const chosenRoute =
            citizenRouteTargetRef.current === "shelter"
              ? selectUsableRoute(json.data.shelter_route, json.data.alternate_evacuation_route, json.data.primary_route)
              : selectUsableRoute(json.data.alternate_evacuation_route, json.data.primary_route, json.data.shelter_route);
          if (!chosenRoute) {
            setRouteFeedback("Tidak ada rute keluar yang dapat digambar oleh model untuk pilihan ini.");
          } else if (avoidList.length > 0) {
            const changed =
              previousRoute &&
              JSON.stringify(previousRoute.geojson?.geometry) !== JSON.stringify(chosenRoute.geojson?.geometry);
            setRouteFeedback(
              changed
                ? "Rute alternatif berhasil dihitung ulang oleh model Dijkstra."
                : "Rute aman aktif sudah menghindari ruas tersebut.",
            );
          }
          setActiveRoute(chosenRoute);
          const labelPrefix = hotspotIdParam && !nationalVillageIdParam ? "" : "Desa ";
          setHighlightedPoint({
            lat: json.data.village.lat,
            lng: json.data.village.lng,
            label: `${labelPrefix}${json.data.village.name}`,
          });

          const isNationalPointInDanger = nationalVillageObj
            ? nationalVillageObj.hotspot_hazard_type === "quake" || nationalVillageObj.hotspot_hazard_type === "tsunami"
              ? nationalVillageObj.distance_to_hotspot_km <= 18
              : nationalVillageObj.distance_to_hotspot_km <= 8
            : true;

          const coords = chosenRoute?.geojson?.geometry?.coordinates;
          if (chosenRoute?.reachable && coords && coords.length >= 2) {
            const metrics = buildPolylineMetrics(coords);
            const startSample = sampleRouteState(metrics, 0);
            const inZone = hotspotIdParam ? isNationalPointInDanger : isPointInLocalHazardZones(startSample.lat, startSample.lng);
            setUserPosition({
              lat: startSample.lat,
              lng: startSample.lng,
              headingDeg: startSample.headingDeg,
              label: `${labelPrefix}${json.data.village.name}`.toUpperCase(),
              inHazardZone: inZone,
            });
          } else {
            const inZone = hotspotIdParam ? isNationalPointInDanger : isPointInLocalHazardZones(json.data.village.lat, json.data.village.lng);
            setUserPosition({
              lat: json.data.village.lat,
              lng: json.data.village.lng,
              headingDeg: 0,
              label: `${labelPrefix}${json.data.village.name}`.toUpperCase(),
              inHazardZone: inZone,
            });
          }
        }
      } catch {
        if (!signal.aborted) {
          setRouteFeedback("Rute wilayah belum tersedia. Buka lokasi ini saat online untuk menyimpan rute.");
        }
      } finally {
        if (!signal.aborted) setRouteLoading(false);
      }
    },
    [stopExitSimulation, isPointInLocalHazardZones],
  );

  const keepPopupOnPublicSwitchRef = useRef(false);

  useEffect(() => {
    if (mode === "public") {
      const keepPopup = keepPopupOnPublicSwitchRef.current;
      keepPopupOnPublicSwitchRef.current = false;
      if (!keepPopup) {
        setSelectedAssetId(null);
      }
      void loadVillageRoute(selectedVillage, localAvoidedRef.current, null, { preserveSelectedPopup: keepPopup });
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
    setActiveRegionId(SEMERU_REGION_ID);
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
            : citizenRouteTargetRef.current === "shelter"
              ? "JALUR AMAN · MENUJU PENGUNGSIAN"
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
      void loadVillageRoute(selectedVillage, localAvoidedRef.current);
    } else {
      setUserPosition(null);
      setActiveRoute(null);
    }
  };

  const handleGpsStart = () => {
    routeRequest.current.cancel();
    stopExitSimulation();
    lastGpsHydratedGridRef.current = null;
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

  const lastGpsHydratedGridRef = useRef<string | null>(null);

  const handleGpsPosition = (position: UserGpsPosition, data: ZoneCheckData, gpsMeta: ApiMeta | null) => {
    setUserPosition(position);
    setZoneCheckData(data);
    setZoneMeta(gpsMeta);
    const immediateRoute = selectUsableRoute(data.escape_route);
    setActiveRoute(immediateRoute);
    if (data.matched_hotspot_id) {
      setActiveRegionId(data.matched_hotspot_id);
      return;
    }
    if (data.coverage === "semeru_koridor") {
      setActiveRegionId(SEMERU_REGION_ID);
      return;
    }
    // Outside Semeru & 48 pre-built hotspots: auto-hydrate OSM facilities & OSRM route once per ~11 km grid
    if (!immediateRoute && isOnline && position.lat >= -11 && position.lat <= 6 && position.lng >= 95 && position.lng <= 141) {
      const gridKey = `${position.lat.toFixed(1)},${position.lng.toFixed(1)}`;
      if (lastGpsHydratedGridRef.current !== gridKey) {
        lastGpsHydratedGridRef.current = gridKey;
        const inferredHazard: "volcano" | "quake" | "tsunami" | "landslide" =
          data.national_profile?.tsunami
            ? "tsunami"
            : data.national_profile?.volcano || data.national_profile?.nearestVolcano
              ? "volcano"
              : data.national_profile?.groundMovement
                ? "landslide"
                : "quake";
        void triggerDynamicAreaHydration(position.lat, position.lng, {
          label: `Lokasi GPS (${position.lat.toFixed(2)}, ${position.lng.toFixed(2)})`,
          hazardType: inferredHazard,
          severityLevel: data.in_hazard_zone ? 3 : 2,
          statusText: data.in_hazard_zone ? "Waspada Bahaya Geologi PVMBG" : "Pemantauan Geologi PVMBG",
          officialRecommendation: data.official_warning ?? null,
          selectAsActiveRegion: false,
        }).then(async (hydrated) => {
          const targets: Array<{ id: string; name: string; lat: number; lng: number; distKm: number }> = [];
          for (const sh of hydrated.shelters) {
            targets.push({ id: sh.id, name: sh.name, lat: sh.lat, lng: sh.lng, distKm: haversineKmLocal(position.lat, position.lng, sh.lat, sh.lng) });
          }
          for (const fac of hydrated.facilities) {
            if (fac.sector === "health_facility") {
              targets.push({ id: fac.asset_id, name: fac.name, lat: fac.lat, lng: fac.lng, distKm: haversineKmLocal(position.lat, position.lng, fac.lat, fac.lng) });
            }
          }
          targets.sort((a, b) => a.distKm - b.distKm);
          const cleanTargets = targets.slice(0, 6).map(({ id, name, lat: tLat, lng: tLng }) => ({ id, name, lat: tLat, lng: tLng }));
          if (cleanTargets.length === 0) return;
          setDynamicRouteTargets(cleanTargets);
          setDynamicRouteTargetIdx(0);
          dynamicOriginRef.current = { lat: position.lat, lng: position.lng, label: "Posisi GPS Kamu" };
          const osrmRoute = await fetchOsrmDynamicRoute(
            { lat: position.lat, lng: position.lng, label: "Posisi GPS Kamu" },
            cleanTargets[0],
          );
          if (osrmRoute) setActiveRoute(osrmRoute);
        });
      }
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
        if (json.data.matched_hotspot_id) {
          setActiveRegionId(json.data.matched_hotspot_id);
        } else if (json.data.coverage === "semeru_koridor") {
          setActiveRegionId(SEMERU_REGION_ID);
        }
        setFocusTarget({ lat, lng, zoom: 10.6, nonce: Date.now() });
        let escapeRoute = selectUsableRoute(json.data.escape_route);

        // Bila titik cek berada di luar 48 hotspot pre-built:
        // 1. Auto-hydrate fasilitas vital & kandidat titik kumpul aman OSM via /api/area/hydrate (cached 14 hari di Postgres)
        // 2. Hitung rute jalan aman OSRM (steps=true) ke titik kumpul / RS aman terdekat
        if (!escapeRoute) {
          const inferredHazard: "volcano" | "quake" | "tsunami" | "landslide" =
            json.data.national_profile?.tsunami
              ? "tsunami"
              : json.data.national_profile?.volcano || json.data.national_profile?.nearestVolcano
                ? "volcano"
                : json.data.national_profile?.groundMovement
                  ? "landslide"
                  : "quake";
          const hydrated = await triggerDynamicAreaHydration(lat, lng, {
            label,
            hazardType: inferredHazard,
            severityLevel: json.data.in_hazard_zone ? 3 : 2,
            statusText: json.data.in_hazard_zone ? "Waspada Bahaya Geologi PVMBG" : "Pemantauan Geologi PVMBG",
            officialRecommendation: json.data.official_warning ?? null,
            selectAsActiveRegion: false,
          });
          if (signal.aborted) return;

          const candidateTargets: Array<{ id: string; name: string; lat: number; lng: number; distKm: number }> = [];
          for (const sh of hydrated.shelters) {
            candidateTargets.push({
              id: sh.id,
              name: sh.name,
              lat: sh.lat,
              lng: sh.lng,
              distKm: haversineKmLocal(lat, lng, sh.lat, sh.lng),
            });
          }
          for (const fac of hydrated.facilities) {
            if (fac.sector === "health_facility") {
              candidateTargets.push({
                id: fac.asset_id,
                name: fac.name,
                lat: fac.lat,
                lng: fac.lng,
                distKm: haversineKmLocal(lat, lng, fac.lat, fac.lng),
              });
            }
          }
          for (const sh of [...nationalShelters, ...shelters]) {
            const d = haversineKmLocal(lat, lng, sh.lat, sh.lng);
            if (d <= 120 && !candidateTargets.some((c) => c.id === sh.id)) {
              candidateTargets.push({ id: sh.id, name: sh.name, lat: sh.lat, lng: sh.lng, distKm: d });
            }
          }
          candidateTargets.sort((a, b) => a.distKm - b.distKm);
          const cleanTargets = candidateTargets.slice(0, 6).map(({ id, name, lat: tLat, lng: tLng }) => ({
            id,
            name,
            lat: tLat,
            lng: tLng,
          }));
          setDynamicRouteTargets(cleanTargets);
          setDynamicRouteTargetIdx(0);
          dynamicOriginRef.current = { lat, lng, label };

          if (cleanTargets.length > 0) {
            escapeRoute = await fetchOsrmDynamicRoute({ lat, lng, label }, cleanTargets[0], signal);
          }
        } else {
          setDynamicRouteTargets([]);
          setDynamicRouteTargetIdx(0);
          dynamicOriginRef.current = null;
        }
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
    void loadVillageRoute(selectedVillage, localAvoidedRef.current);
  };

  const publicGps = usePublicGps({
    onStart: handleGpsStart,
    onStop: handleGpsStop,
    onPosition: handleGpsPosition,
    onUnavailable: clearGpsResult,
    suspended: mode !== "public" || simulationActive || routeLoading || !isOnline,
  });

  const handleCitizenRouteTargetChange = useCallback(
    (next: "shelter" | "hospital") => {
      if (next === citizenRouteTargetRef.current) return;
      citizenRouteTargetRef.current = next;
      setCitizenRouteTarget(next);
      stopExitSimulation();
      setNavProgress(null);
      setTraveledCoordinates(null);
      if (!villageRouteData) return;
      const nextRoute =
        next === "shelter"
          ? selectUsableRoute(
              villageRouteData.shelter_route,
              villageRouteData.alternate_evacuation_route,
              villageRouteData.primary_route,
            )
          : selectUsableRoute(
              villageRouteData.alternate_evacuation_route,
              villageRouteData.primary_route,
              villageRouteData.shelter_route,
            );
      setActiveRoute(nextRoute);
    },
    [villageRouteData, stopExitSimulation],
  );

  const handleModeChange = (next: AppMode) => {
    if (next === mode) return;
    routeRequest.current.cancel();
    roadReportVersion.current++;
    setRoadReportPending(false);
    setRoadReportStatus(null);
    if (poskoSimActive) {
      setPoskoSimActive(false);
      setSimCutAssetIds([]);
      if (!simulationActive) setSimulationLabel(null);
    }
    // Pertahankan wilayah bencana aktif saat beralih dari Mode Posko ke Mode Warga (langsung pilih desa nyata pertama di wilayah tersebut!)
    if (next === "public" && activeRegionId && activeRegionId !== SEMERU_REGION_ID) {
      const currentParsed = parseCitizenLocationKey(selectedVillage);
      if (currentParsed.hotspotId !== activeRegionId) {
        const regionVillages = NATIONAL_VILLAGES_BY_HOTSPOT[activeRegionId] ?? [];
        const targetKey =
          regionVillages.length > 0
            ? `nv:${activeRegionId}:${regionVillages[0].id}`
            : `hotspot:${activeRegionId}`;
        localAvoidedRef.current = [];
        setLocalAvoidedAssetIds([]);
        setVillageRouteData(null);
        setSelectedVillage(targetKey);
        try { sessionStorage.setItem("lokasiaga-village", targetKey); } catch { /* Optional browser preference. */ }
      }
    }
    setMode(next);
    try { sessionStorage.setItem("lokasiaga-mode", next); } catch { /* Optional browser preference. */ }
  };

  const handleVillageChange = (next: string) => {
    routeRequest.current.cancel();
    roadReportVersion.current++;
    setRoadReportPending(false);
    setRoadReportStatus(null);
    setVillageRouteData(null);
    // Clear previous region's avoided roads when switching between regions
    localAvoidedRef.current = [];
    setLocalAvoidedAssetIds([]);
    setSelectedVillage(next);
    try { sessionStorage.setItem("lokasiaga-village", next); } catch { /* Optional browser preference. */ }
  };

  const handleCitizenRegionChange = (nextRegionId: string) => {
    if (nextRegionId === SEMERU_REGION_ID) {
      handleVillageChange(VILLAGE_OPTIONS[0]?.name ?? "Pronojiwo");
      return;
    }
    const regionVillages = NATIONAL_VILLAGES_BY_HOTSPOT[nextRegionId] ?? [];
    const targetKey =
      regionVillages.length > 0
        ? `nv:${nextRegionId}:${regionVillages[0].id}`
        : `hotspot:${nextRegionId}`;
    handleVillageChange(targetKey);
  };

  const selectedCitizenParsed = useMemo(() => parseCitizenLocationKey(selectedVillage), [selectedVillage]);
  const selectedCitizenHotspotId = selectedCitizenParsed.hotspotId;
  const selectedCitizenNationalVillageId = selectedCitizenParsed.nationalVillageId;
  const selectedCitizenRegionValue = selectedCitizenHotspotId ?? SEMERU_REGION_ID;
  const selectedCitizenNationalVillages = useMemo(
    () => (selectedCitizenHotspotId ? NATIONAL_VILLAGES_BY_HOTSPOT[selectedCitizenHotspotId] ?? [] : []),
    [selectedCitizenHotspotId],
  );
  const selectedCitizenNationalVillage = useMemo(
    () => (selectedCitizenNationalVillageId ? NATIONAL_VILLAGE_BY_ID[selectedCitizenNationalVillageId] ?? null : null),
    [selectedCitizenNationalVillageId],
  );

  const selectedCitizenHotspot = useMemo(
    () =>
      selectedCitizenHotspotId
        ? nationalHotspots.find((h) => h.id === selectedCitizenHotspotId) ?? null
        : null,
    [selectedCitizenHotspotId, nationalHotspots],
  );

  const saveOfflineRoute = async () => {
    const matchesSelected = selectedCitizenNationalVillageId
      ? villageRouteData?.village.id === selectedCitizenNationalVillageId
      : selectedCitizenHotspotId
        ? villageRouteData?.village.id === selectedCitizenHotspotId
        : villageRouteData?.village.name === selectedVillage;
    if (!villageRouteData || !matchesSelected) return;
    setSavingRoute(true);
    try {
      await saveSnapshot("village_route:" + selectedVillage, { data: villageRouteData, meta: zoneMeta ?? undefined });
      setOfflineRouteStatus("Rute " + villageRouteData.village.name + " tersimpan di perangkat ini.");
    } catch {
      setOfflineRouteStatus("Rute gagal disimpan. Periksa penyimpanan browser.");
    } finally {
      setSavingRoute(false);
    }
  };

  const sendCitizenRoadSignal = useCallback(async (targetAssetId: string, displayName: string) => {
    if (!isOnline) return;
    if (reportedRoads.current.has(targetAssetId)) {
      setRoadReportStatus(`Sinyal untuk ${displayName} sudah diterima, belum terverifikasi.`);
      return;
    }
    const version = ++roadReportVersion.current;
    setRoadReportPending(true);
    setRoadReportStatus(`Mengirim sinyal warga untuk ${displayName}…`);
    try {
      await submitRoadSignal(targetAssetId);
      reportedRoads.current.add(targetAssetId);
      if (version === roadReportVersion.current) {
        setRoadReportStatus(`Sinyal ${displayName} diterima (belum terverifikasi). Sinyal ini hanya memengaruhi rute lokal kamu dan tidak menutup jalan global.`);
      }
      void fetchDashboardData();
    } catch (error) {
      if (version === roadReportVersion.current) {
        setRoadReportStatus(`Rute alternatif lokal aktif, tetapi sinyal jaringan untuk ${displayName} gagal dikirim. ${error instanceof Error ? error.message : ""}`);
      }
    } finally {
      if (version === roadReportVersion.current) setRoadReportPending(false);
    }
  }, [isOnline, fetchDashboardData]);

  const handleToggleLocalAvoidAsset = useCallback((asset: PriorityAssetItem) => {
    const isNationalAsset = asset.analysis_mode === "hazard_radius" && Boolean(asset.hotspot_id);
    const currentParsed = parseCitizenLocationKey(selectedVillage);
    let targetLocationKey = selectedVillage;
    if (isNationalAsset && asset.hotspot_id) {
      if (currentParsed.hotspotId === asset.hotspot_id) {
        targetLocationKey = selectedVillage;
      } else {
        const regionVillages = NATIONAL_VILLAGES_BY_HOTSPOT[asset.hotspot_id] ?? [];
        targetLocationKey =
          regionVillages.length > 0
            ? `nv:${asset.hotspot_id}:${regionVillages[0].id}`
            : `hotspot:${asset.hotspot_id}`;
      }
    }
    const switchedRegion = isNationalAsset && targetLocationKey !== selectedVillage;
    const baseIds = switchedRegion ? [] : localAvoidedRef.current;

    const currentlyAvoided = baseIds.includes(asset.asset_id);
    const nextIds = currentlyAvoided
      ? baseIds.filter((id) => id !== asset.asset_id)
      : [...baseIds, asset.asset_id].slice(0, 10);

    localAvoidedRef.current = nextIds;
    setLocalAvoidedAssetIds(nextIds);

    if (currentlyAvoided) {
      showAvoidToast(`Mengembalikan ${asset.name} — rute aman dihitung ulang.`);
    } else {
      showAvoidToast(`Menghindari ${asset.name} — rute alternatif dihitung ulang.`);
      if (!isNationalAsset) {
        void sendCitizenRoadSignal(asset.asset_id, asset.name);
      }
    }

    if (mode !== "public" || switchedRegion) {
      keepPopupOnPublicSwitchRef.current = true;
      setSelectedAssetId(asset.asset_id);
      if (switchedRegion) {
        setSelectedVillage(targetLocationKey);
        try { sessionStorage.setItem("lokasiaga-village", targetLocationKey); } catch { /* Optional browser preference. */ }
      }
      if (mode !== "public") {
        setMode("public");
        try { sessionStorage.setItem("lokasiaga-mode", "public"); } catch { /* Optional browser preference. */ }
      }
      return;
    }

    const before =
      citizenRouteTargetRef.current === "shelter"
        ? selectUsableRoute(villageRouteData?.shelter_route, villageRouteData?.alternate_evacuation_route, villageRouteData?.primary_route)
        : selectUsableRoute(villageRouteData?.alternate_evacuation_route, villageRouteData?.primary_route);
    void loadVillageRoute(targetLocationKey, nextIds, before, { preserveSelectedPopup: true });
  }, [mode, selectedVillage, villageRouteData, loadVillageRoute, sendCitizenRoadSignal, showAvoidToast]);

  const handleClearAllLocalAvoids = useCallback(() => {
    if (localAvoidedRef.current.length === 0) return;
    localAvoidedRef.current = [];
    setLocalAvoidedAssetIds([]);
    showAvoidToast("Penghindaran ruas lokal dibatalkan — rute normal dihitung ulang.");
    if (mode === "public") {
      void loadVillageRoute(selectedVillage, [], null, { preserveSelectedPopup: false });
    }
  }, [mode, selectedVillage, loadVillageRoute, showAvoidToast]);

  const handleRoadReport = async () => {
    // Jika berada di lokasi hasil auto-hydration / pencarian nasional (OSRM), beralih ke titik kumpul / RS alternatif berikutnya!
    if (!villageRouteData && dynamicRouteTargets.length > 1 && dynamicOriginRef.current && !routeLoading) {
      const nextIdx = (dynamicRouteTargetIdx + 1) % dynamicRouteTargets.length;
      const nextTarget = dynamicRouteTargets[nextIdx];
      setDynamicRouteTargetIdx(nextIdx);
      setRouteLoading(true);
      try {
        const alt = await fetchOsrmDynamicRoute(dynamicOriginRef.current, nextTarget);
        if (alt) {
          setActiveRoute(alt);
          showAvoidToast(`Rute dialihkan ke tujuan aman alternatif: ${nextTarget.name} (${alt.distance_km?.toFixed(1) ?? "--"} km).`);
        }
      } finally {
        setRouteLoading(false);
      }
      return;
    }

    const matchesSelected = selectedCitizenNationalVillageId
      ? villageRouteData?.village.id === selectedCitizenNationalVillageId
      : selectedCitizenHotspotId
        ? villageRouteData?.village.id === selectedCitizenHotspotId
        : villageRouteData?.village.name === selectedVillage;
    if (!villageRouteData || !matchesSelected || routeLoading) return;
    const { name, primaryCorridorAssetId } = villageRouteData.village;
    const isNational = Boolean(selectedCitizenHotspotId);
    const targetAsset = (isNational ? nationalAssets : assets).find((a) => a.asset_id === primaryCorridorAssetId);
    if (!targetAsset && isNational) {
      showAvoidToast("Klik jembatan di peta wilayah ini untuk menandainya terputus dan menghitung ulang rute.");
      return;
    }
    if (!localAvoidedRef.current.includes(primaryCorridorAssetId)) {
      const nextIds = [...localAvoidedRef.current, primaryCorridorAssetId].slice(0, 10);
      localAvoidedRef.current = nextIds;
      setLocalAvoidedAssetIds(nextIds);
      const before =
        citizenRouteTargetRef.current === "shelter"
          ? selectUsableRoute(villageRouteData.shelter_route, villageRouteData.alternate_evacuation_route, villageRouteData.primary_route)
          : selectUsableRoute(villageRouteData.alternate_evacuation_route, villageRouteData.primary_route);
      void loadVillageRoute(selectedVillage, nextIds, before, { preserveSelectedPopup: false });
      showAvoidToast(`Rute alternatif dihitung ulang menghindari ${targetAsset?.name ?? `ruas utama ${name}`} & sinyal kondisi jalur diteruskan ke Posko.`);
    }
    if (!isNational && isOnline && !roadReportPending) {
      await sendCitizenRoadSignal(primaryCorridorAssetId, targetAsset?.name ?? `ruas ${name}`);
    }
  };

  const handleOpenPhotoGallery = useCallback((asset: PriorityAssetItem, startIndex = 0) => {
    setPhotoGallery({ assetId: asset.asset_id, index: startIndex });
  }, []);

  const handleFocusMapNavigation = useCallback(() => {
    setSelectedAssetId(null);
    if (isMobileViewport) {
      setSheetSnap("collapsed");
    }
    if (activeRoute?.reachable || publicGps.active) {
      setNavigation3D(true);
      showAvoidToast(
        publicGps.active
          ? "Navigasi GPS real-time aktif — kamera mengikuti posisi kamu."
          : "Pratinjau rute 3D aktif. Nyalakan 'Aktifkan GPS Saya' untuk mengikuti posisi real-time.",
      );
    } else if (selectedCitizenHotspotId) {
      setActiveRegionId(selectedCitizenHotspotId);
    } else {
      setActiveRegionId(SEMERU_REGION_ID);
    }
  }, [isMobileViewport, activeRoute, publicGps.active, selectedCitizenHotspotId, showAvoidToast]);

  const nationalHazards = useMemo(() => extractNationalHazards(overview), [overview]);

  const isSemeruRegion = activeRegionId === SEMERU_REGION_ID;
  const activeHotspotId = activeRegionId && activeRegionId !== SEMERU_REGION_ID ? activeRegionId : null;
  const isNationalAssetContext = !isSemeruRegion;

  const activeHotspotObj = useMemo(
    () => (activeHotspotId ? nationalHotspots.find((h) => h.id === activeHotspotId) ?? null : null),
    [activeHotspotId, nationalHotspots],
  );
  const effectiveObservasiHotspot = selectedMapEvent ?? activeHotspotObj;

  // Konteks Open-Meteo & Peringatan Cuaca BMKG dinamis mengikuti koordinat & provinsi wilayah bencana aktif
  useEffect(() => {
    if (!isOnline) return;
    const targetLat = activeHotspotObj ? activeHotspotObj.lat : -8.108;
    const targetLng = activeHotspotObj ? activeHotspotObj.lng : 112.922;
    const targetProvince = activeHotspotObj
      ? inferProvinceForPoint(activeHotspotObj.name, activeHotspotObj.lat, activeHotspotObj.lng)
      : "Jawa Timur";
    const controller = new AbortController();

    const weatherQs = new URLSearchParams({
      lat: targetLat.toFixed(4),
      lng: targetLng.toFixed(4),
    });
    const bmkgQs = new URLSearchParams({ province: targetProvince });

    void Promise.all([
      fetch(`/api/weather/context?${weatherQs.toString()}`, { cache: "no-store", signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(`/api/weather/bmkg-nowcast?${bmkgQs.toString()}`, { cache: "no-store", signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([weatherRes, bmkgRes]: [
      {
        weather?: {
          rainMm1h: number | null;
          windSpeedKmh: number | null;
          windDirDeg: number | null;
          pm25: number | null;
          pm10: number | null;
          fetchedAt?: string;
        };
        is_fallback?: boolean;
      } | null,
      BmkgNowcastData | null,
    ]) => {
      if (controller.signal.aborted) return;
      if (
        weatherRes?.weather &&
        weatherRes.weather.rainMm1h !== null &&
        weatherRes.weather.windSpeedKmh !== null
      ) {
        setWeather({
          rainMm1h: weatherRes.weather.rainMm1h,
          windSpeedKmh: weatherRes.weather.windSpeedKmh,
          windDirDeg: weatherRes.weather.windDirDeg ?? 0,
          pm25: weatherRes.weather.pm25 ?? 0,
          pm10: weatherRes.weather.pm10 ?? 0,
          fetchedAt: weatherRes.weather.fetchedAt,
          is_stale: Boolean(weatherRes.is_fallback),
        });
      }
      if (bmkgRes && typeof bmkgRes.title === "string") {
        setBmkgNowcast(bmkgRes);
      }
    });

    return () => controller.abort();
  }, [activeHotspotObj, isOnline]);

  const activeContextAssets = useMemo(() => {
    if (isSemeruRegion) return assets;
    if (activeHotspotId) {
      return nationalAssets.filter((a) => a.hotspot_id === activeHotspotId);
    }
    // Seluruh Indonesia: gabungkan seluruh aset vital G. Semeru + seluruh wilayah aktif nasional secara sama rata
    return [...assets, ...nationalAssets].sort(
      (a, b) => b.total_score - a.total_score || a.name.localeCompare(b.name),
    );
  }, [isSemeruRegion, activeHotspotId, assets, nationalAssets]);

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

  // Jalankan pengecekan lokasi Deep-Link (?mode=warga&lat=...&lng=...) tepat setelah mount
  useEffect(() => {
    if (!pendingDeepLinkRef.current) return;
    const { lat, lng, label } = pendingDeepLinkRef.current;
    pendingDeepLinkRef.current = null;
    void handleCheckNationalLocation(lat, lng, label);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ambil petunjuk arah belok-demi-belok (Turn-by-Turn OSRM steps=true) secara non-blocking untuk rute nasional di Mode Warga
  useEffect(() => {
    setShowAllSteps(false);
    if (mode !== "public" || !activeRoute?.reachable) {
      setOsrmSteps([]);
      return;
    }
    if (Array.isArray(activeRoute.steps) && activeRoute.steps.length > 0) {
      setOsrmSteps(activeRoute.steps);
      return;
    }
    // Koridor Semeru memakai graf lokal Dijkstra 100% offline -> tampilkan urutan koridor aman dari path_names
    if (!selectedCitizenHotspotId || !isOnline) {
      setOsrmSteps([]);
      return;
    }
    const coords = activeRoute.geojson?.geometry?.coordinates;
    if (!coords || coords.length < 2) {
      setOsrmSteps([]);
      return;
    }
    const startPt = coords[0];
    const endPt = coords[coords.length - 1];
    const controller = new AbortController();
    const qs = new URLSearchParams({
      from_lat: startPt[1].toFixed(5),
      from_lng: startPt[0].toFixed(5),
      to_lat: endPt[1].toFixed(5),
      to_lng: endPt[0].toFixed(5),
    });
    if (activeRoute.target_name) qs.set("target_name", activeRoute.target_name.slice(0, 100));

    void fetch(`/api/route/national?${qs.toString()}`, { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { steps?: TurnByTurnStep[] } | null) => {
        if (!controller.signal.aborted && Array.isArray(json?.steps)) {
          setOsrmSteps(json.steps);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setOsrmSteps([]);
      });
    return () => controller.abort();
  }, [mode, activeRoute, selectedCitizenHotspotId, isOnline]);

  // Handler saat pengguna memilih lokasi/kecamatan/kota dari Bar Pencarian Nasional di atas peta
  const handleSelectSearchLocation = (item: GeocodeResultItem) => {
    if (item.kind === "semeru_village" && item.village_name) {
      handleSelectRegion(SEMERU_REGION_ID);
      if (mode === "public") {
        handleVillageChange(item.village_name);
      } else {
        showAvoidToast(`Fokus ke Desa ${item.village_name} (Koridor Semeru).`);
      }
      return;
    }
    if (item.kind === "national_village" && item.hotspot_id && item.national_village_id) {
      handleSelectRegion(item.hotspot_id);
      if (mode === "public") {
        handleVillageChange(`nv:${item.hotspot_id}:${item.national_village_id}`);
      } else {
        showAvoidToast(`Fokus ke ${item.label} (${item.subtitle}).`);
      }
      return;
    }
    // Kecamatan / kota mana pun di Indonesia -> langsung cek profil bahaya 4 bencana PVMBG & rute aman di Mode Warga
    if (mode !== "public") {
      setMode("public");
      try { sessionStorage.setItem("lokasiaga-mode", "public"); } catch { /* Optional browser preference. */ }
    }
    void handleCheckNationalLocation(item.lat, item.lng, item.label);
  };

  const buildShareDeepLinkUrl = (overrideMode?: "posko" | "warga") => {
    const origin = typeof window !== "undefined" ? window.location.origin : "https://lokasiaga-tau.vercel.app";
    const targetMode = overrideMode ?? (mode === "public" ? "warga" : "posko");
    const qs = new URLSearchParams({ mode: targetMode });
    if (targetMode === "warga") {
      const pt = userPosition ?? highlightedPoint ?? (villageRouteData ? { lat: villageRouteData.village.lat, lng: villageRouteData.village.lng } : null);
      if (selectedCitizenHotspotId) qs.set("hotspot", selectedCitizenHotspotId);
      if (pt) {
        qs.set("lat", pt.lat.toFixed(5));
        qs.set("lng", pt.lng.toFixed(5));
      }
    } else if (activeRegionId) {
      qs.set("hotspot", activeRegionId);
    }
    return `${origin}/?${qs.toString()}`;
  };

  const handleShareWhatsApp = () => {
    const locName =
      selectedCitizenNationalVillage
        ? `Desa ${selectedCitizenNationalVillage.name} (${selectedCitizenHotspot?.name ?? selectedCitizenNationalVillage.hotspot_name})`
        : selectedCitizenHotspot?.name ?? highlightedPoint?.label ?? `Desa ${selectedVillage}`;
    const targetName = activeRoute?.target_name ?? villageRouteData?.target_shelter?.name ?? "Titik Aman Terdekat";
    const distText = activeRoute?.distance_km != null ? `${activeRoute.distance_km.toFixed(1)} km` : "lihat peta";
    const deepLink = buildShareDeepLinkUrl("warga");
    const lines = [
      `[LokaSiaga · Info Jalur Aman]`,
      `Status Zona: ${publicZoneStatus.label}`,
      `Lokasi: ${locName}`,
      `Tujuan Aman: ${targetName} (${distText})`,
      `Buka peta & rute: ${deepLink}`,
      `Sumber bahaya: MAGMA Indonesia, PVMBG (bukan kanal peringatan resmi PVMBG; rujuk magma.esdm.go.id).`,
    ];
    const waUrl = `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
    window.open(waUrl, "_blank", "noopener,noreferrer");
  };

  const signalAssetsCount = useMemo(
    () => hazardScopedAssets.filter((a) => a.road_signals_count > 0).length,
    [hazardScopedAssets],
  );

  const filteredAssets = useMemo(() => {
    return hazardScopedAssets.filter((a) => {
      if (sectorFilter !== "all" && a.sector !== sectorFilter) return false;
      if (priorityFilter !== "all" && a.priority !== priorityFilter) return false;
      if (signalOnlyFilter && a.road_signals_count <= 0) return false;
      return true;
    });
  }, [hazardScopedAssets, sectorFilter, priorityFilter, signalOnlyFilter]);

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
    for (const id of simCutAssetIds) {
      set.add(id);
    }
    return [...set];
  }, [assets, simCutAssetIds]);

  const mapAssets = useMemo(() => {
    if (mode === "posko") {
      return isNationalAssetContext ? assets : filteredAssets;
    }
    const disrupted = new Set(disruptedAssetIds);
    return assets.filter(
      (a) =>
        a.sector === "pu_bridge" ||
        a.sector === "health_facility" ||
        disrupted.has(a.asset_id) ||
        a.priority === "P1",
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
    const avoided = new Set<string>([
      ...(villageRouteData?.shelter_route?.avoided_asset_ids ?? []),
      ...(villageRouteData?.alternate_evacuation_route?.avoided_asset_ids ?? []),
    ]);
    if (villageRouteData?.avoided_on_request) {
      avoided.add(villageRouteData.avoided_on_request);
    }
    for (const id of villageRouteData?.avoided_on_request_ids ?? []) {
      avoided.add(id);
    }
    for (const id of localAvoidedAssetIds) {
      avoided.add(id);
    }
    return [...assets, ...nationalAssets].filter((a) => a.sector === "pu_bridge" && avoided.has(a.asset_id));
  }, [assets, nationalAssets, villageRouteData, localAvoidedAssetIds]);

  const localAvoidedAssets = useMemo(
    () =>
      localAvoidedAssetIds
        .map((id) => assets.find((a) => a.asset_id === id) ?? nationalAssets.find((a) => a.asset_id === id))
        .filter((a): a is PriorityAssetItem => Boolean(a)),
    [assets, nationalAssets, localAvoidedAssetIds],
  );

  const mapShelters = useMemo(() => {
    if (mode === "public" && selectedCitizenHotspotId) {
      return nationalShelters.filter((s) => s.hotspot_id === selectedCitizenHotspotId);
    }
    // Di Mode Posko & overview, kirim SELURUH shelter (Semeru + seluruh 48 wilayah nasional) agar saat user pan/zoom ke Merapi/daerah lain pil hijau langsung tampil merata (dicull otomatis ke viewport di HazardMap)
    return [...shelters, ...nationalShelters];
  }, [mode, selectedCitizenHotspotId, nationalShelters, shelters]);

  const activeRegionShelters = useMemo(() => {
    if (!isNationalAssetContext) return shelters;
    if (activeHotspotId) return nationalShelters.filter((s) => s.hotspot_id === activeHotspotId);
    return [...shelters, ...nationalShelters];
  }, [isNationalAssetContext, activeHotspotId, shelters, nationalShelters]);

  const nationalHotspotsByHazard = useMemo(() => {
    const volcanoes = nationalHotspots.filter((h) => h.hazard_type === "volcano");
    const quakes = nationalHotspots.filter((h) => h.hazard_type === "quake" || h.hazard_type === "tsunami");
    const landslides = nationalHotspots.filter((h) => h.hazard_type === "landslide");
    return { volcanoes, quakes, landslides };
  }, [nationalHotspots]);

  const selectedAsset = useMemo(
    () =>
      assets.find((a) => a.asset_id === selectedAssetId) ??
      nationalAssets.find((a) => a.asset_id === selectedAssetId) ??
      null,
    [assets, nationalAssets, selectedAssetId],
  );

  const photoGalleryAsset = useMemo(
    () =>
      photoGallery
        ? assets.find((a) => a.asset_id === photoGallery.assetId) ??
          nationalAssets.find((a) => a.asset_id === photoGallery.assetId) ??
          null
        : null,
    [photoGallery, assets, nationalAssets],
  );

  const activeVillageCorridorAsset = useMemo(() => {
    if (selectedCitizenHotspotId) {
      if (selectedAsset && selectedAsset.hotspot_id === selectedCitizenHotspotId) return selectedAsset;
      const primaryId = villageRouteData?.village.primaryCorridorAssetId;
      if (primaryId) {
        const found = nationalAssets.find((a) => a.asset_id === primaryId);
        if (found) return found;
      }
      return (
        nationalAssets.find((a) => a.hotspot_id === selectedCitizenHotspotId && a.sector === "pu_bridge") ??
        nationalAssets.find((a) => a.hotspot_id === selectedCitizenHotspotId) ??
        null
      );
    }
    if (selectedAsset && selectedAsset.analysis_mode !== "hazard_radius") return selectedAsset;
    const primaryId = villageRouteData?.village.primaryCorridorAssetId;
    if (primaryId) {
      const found = assets.find((a) => a.asset_id === primaryId);
      if (found) return found;
    }
    return assets.find((a) => a.priority === "P1") ?? null;
  }, [selectedCitizenHotspotId, selectedAsset, villageRouteData, assets, nationalAssets]);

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
  const isSimulation = surfaceMeta.is_simulation || simulationActive || poskoSimActive;

  const handlePoskoSimulationPreview = useCallback(
    (preview: WhatIfMapPreviewPayload) => {
      setPoskoSimActive(true);
      setSimulationLabel(preview.label);
      setSimCutAssetIds(preview.cutAssetIds);
      setActiveRoute(selectUsableRoute(preview.route));
      if (preview.focusPoint) {
        setFocusTarget({
          lat: preview.focusPoint.lat,
          lng: preview.focusPoint.lng,
          zoom: preview.focusPoint.zoom ?? 11.4,
          nonce: Date.now(),
        });
      }
      if (isMobileViewport && preview.collapseSheet) {
        setSheetSnap("collapsed");
      }
      showAvoidToast(`Simulasi aktif di peta: ${preview.label}`);
    },
    [isMobileViewport, showAvoidToast],
  );

  const handleClearPoskoSimulation = useCallback(() => {
    setPoskoSimActive(false);
    setSimCutAssetIds([]);
    if (!simulationActive) {
      setSimulationLabel(null);
      if (mode === "posko" && poskoTab === "what-if") {
        setActiveRoute(null);
      }
    }
  }, [simulationActive, mode, poskoTab]);

  const handlePoskoTabChange = useCallback(
    (next: PoskoTabKey) => {
      if (poskoTab === "what-if" && next !== "what-if" && poskoSimActive) {
        setPoskoSimActive(false);
        setSimCutAssetIds([]);
        if (!simulationActive) setSimulationLabel(null);
        setActiveRoute(null);
      }
      setPoskoTab(next);
    },
    [poskoTab, poskoSimActive, simulationActive],
  );

  const handleFocusSimAsset = useCallback(
    (asset: PriorityAssetItem) => {
      setSelectedAssetId(asset.asset_id);
      setFocusTarget({ lat: asset.lat, lng: asset.lng, zoom: 13.5, nonce: Date.now() });
      if (isMobileViewport) {
        setSheetSnap("collapsed");
      }
    },
    [isMobileViewport],
  );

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
        void loadVillageRoute(selectedVillage, localAvoidedRef.current);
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

  const canSaveOfflineRoute = Boolean(
    !savingRoute &&
    !routeLoading &&
    villageRouteData &&
    (selectedCitizenNationalVillageId
      ? villageRouteData.village.id === selectedCitizenNationalVillageId
      : selectedCitizenHotspotId
        ? villageRouteData.village.id === selectedCitizenHotspotId
        : villageRouteData.village.name === selectedVillage) &&
    selectUsableRoute(
      villageRouteData.shelter_route,
      villageRouteData.alternate_evacuation_route,
      villageRouteData.primary_route,
    ),
  );

  const publicZoneStatus = useMemo(() => {
    const inDanger = Boolean(zoneCheckData?.in_hazard_zone || userPosition?.inHazardZone);
    const activeDisplayName = selectedCitizenNationalVillage
      ? `Desa ${selectedCitizenNationalVillage.name} (${selectedCitizenHotspot?.name ?? selectedCitizenNationalVillage.hotspot_name})`
      : selectedCitizenHotspot?.name ?? `Desa ${selectedVillage}`;
    if (inDanger) {
      return {
        level: "danger" as const,
        label: "DI DALAM ZONA BAHAYA",
        summary: zoneCheckData?.national_profile
          ? `Terdeteksi ${zoneCheckData.matched_zones.length} bahaya geologi PVMBG di sekitar titik ini.`
          : selectedCitizenNationalVillage && selectedCitizenHotspot
            ? `Desa ${selectedCitizenNationalVillage.name} (${selectedCitizenNationalVillage.distance_to_hotspot_km.toFixed(1)} km dari ${selectedCitizenHotspot.name}) — ikuti rute keluar aman di peta.`
            : selectedCitizenHotspot
              ? `${selectedCitizenHotspot.name} berstatus aktif (${selectedCitizenHotspot.status_text}) — ikuti rute keluar aman di peta.`
              : zoneCheckData?.matched_zones.length
                ? `Posisi masuk ${zoneCheckData.matched_zones.length} zona rawan geofence Koridor Semeru.`
                : `${activeDisplayName} berada dalam jangkauan zona rawan KRB / alur lahar Semeru.`,
        boxClass: "border-slate-200 border-l-2 border-l-red-600 bg-white text-slate-900",
        badgeVariant: "critical" as const,
      };
    }
    if (villageRouteData?.corridor_disrupted || localAvoidedAssetIds.length > 0 || officialSummary.statusText?.includes("Siaga")) {
      return {
        level: "warning" as const,
        label: "WASPADA",
        summary: localAvoidedAssetIds.length > 0
          ? `${localAvoidedAssetIds.length} ruas dihindari di rute lokal kamu — gunakan jalur alternatif biru di peta.`
          : villageRouteData?.corridor_disrupted
            ? `Koridor utama ${activeDisplayName} terdampak gangguan; ikuti rute aman alternatif.`
            : selectedCitizenNationalVillage && selectedCitizenHotspot
              ? `Desa ${selectedCitizenNationalVillage.name} (${selectedCitizenNationalVillage.distance_to_hotspot_km.toFixed(1)} km dari ${selectedCitizenHotspot.name}) — pantau rute pengungsian aman.`
              : selectedCitizenHotspot
                ? `${selectedCitizenHotspot.name} (${selectedCitizenHotspot.status_text}) — pantau rute pengungsian aman.`
                : `${officialSummary.volcanoName} berstatus ${officialSummary.statusText ?? "Siaga"} — pantau rute keluar.`,
        boxClass: "border-slate-200 border-l-2 border-l-amber-600 bg-white text-slate-900",
        badgeVariant: "warning" as const,
      };
    }
    return {
      level: "safe" as const,
      label: "AMAN",
      summary: zoneCheckData?.coverage === "di_luar_cakupan_demo"
        ? "Di luar cakupan geofence demo. Tetap pantau informasi resmi PVMBG & BPBD setempat."
        : `Tidak terdeteksi di dalam zona rawan; akses keluar ${activeDisplayName} terbuka menurut model.`,
      boxClass: "border-slate-200 border-l-2 border-l-emerald-600 bg-white text-slate-900",
      badgeVariant: "safe" as const,
    };
  }, [zoneCheckData, userPosition, villageRouteData, localAvoidedAssetIds.length, selectedVillage, selectedCitizenHotspot, selectedCitizenNationalVillage, officialSummary]);

  const selectedAssetLinkedShelters = useMemo(() => {
    if (!selectedAsset) return [];
    const fromApiIds = new Set((bridgeImpact?.affected_shelters ?? []).map((s) => s.id));
    if (selectedAsset.analysis_mode === "hazard_radius") {
      return nationalShelters.filter(
        (s) => fromApiIds.has(s.id) || (selectedAsset.hotspot_id && s.hotspot_id === selectedAsset.hotspot_id),
      );
    }
    return shelters.filter(
      (s) =>
        fromApiIds.has(s.id) ||
        s.dependent_bridges.includes(selectedAsset.asset_id) ||
        s.linked_villages.some((v) => selectedAsset.dependent_villages.includes(v)),
    );
  }, [selectedAsset, bridgeImpact, shelters, nationalShelters]);

  const selectedAssetAffectedEvacuees = useMemo(() => {
    if (bridgeImpact && bridgeImpact.total_affected_evacuees > 0) {
      return bridgeImpact.total_affected_evacuees;
    }
    return selectedAssetLinkedShelters.reduce((sum, s) => sum + s.current_evacuees, 0);
  }, [bridgeImpact, selectedAssetLinkedShelters]);

  const handleViewBridgeAlternateRoute = useCallback(() => {
    const routeToShow = selectUsableRoute(bridgeImpact?.alternate_route, activeRoute);
    if (!routeToShow) return;
    setActiveRoute(routeToShow);
    if (selectedAsset?.analysis_mode === "hazard_radius" && selectedAsset.hotspot_id) {
      setActiveRegionId(selectedAsset.hotspot_id);
    } else {
      setActiveRegionId(SEMERU_REGION_ID);
    }
    if (isMobileViewport) {
      setSheetSnap("collapsed");
    }
    showAvoidToast(
      `Menampilkan rute pengalihan aman menuju ${routeToShow.target_name ?? "titik aman"} (${routeToShow.distance_km?.toFixed(1) ?? "--"} km).`,
    );
  }, [bridgeImpact, activeRoute, selectedAsset, isMobileViewport, showAvoidToast]);

  const handleOpenLinkedShelter = useCallback(
    (shelter: ShelterItem | null) => {
      setSelectedAssetId(null);
      setBridgeImpact(null);
      setPoskoTab("shelters");
      if (shelter) {
        setSelectedShelterId(shelter.id);
        setActiveRoute(selectUsableRoute(shelter.supply_route?.route));
      }
    },
    [],
  );

  const panelBody = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
      {mode === "posko" ? (
        <PoskoPanel
          overview={overview}
          overviewMeta={overviewMeta}
          assets={assets}
          activeHotspot={effectiveObservasiHotspot}
          isRegionFocused={Boolean(effectiveObservasiHotspot || isSemeruRegion)}
          nationalHotspots={nationalHotspots}
          hotspotAssets={nationalAssets}
          onSelectRegion={handleSelectRegion}
          onJumpToFullGraph={() => handleSelectRegion(SEMERU_REGION_ID)}
          onFocusSimAsset={handleFocusSimAsset}
          onSimulationPreview={handlePoskoSimulationPreview}
          onClearSimulationPreview={handleClearPoskoSimulation}
          activeTab={poskoTab}
          onTabChange={handlePoskoTabChange}
          shelters={
            <ShelterLogisticsPanel
              shelters={shelters}
              nationalShelters={
                activeHotspotId
                  ? nationalShelters.filter((s) => s.hotspot_id === activeHotspotId)
                  : [...shelters, ...nationalShelters]
              }
              selectedShelterId={selectedShelterId}
              onSelectShelter={handleSelectShelter}
              onShowSupplyRoute={handleShowSupplyRoute}
              hazardType={
                isSemeruRegion
                  ? "volcano"
                  : activeHotspotObj
                    ? mapHazardFilterToLogisticsType(activeHotspotObj.hazard_type)
                    : logisticsHazardType
              }
              onHazardTypeChange={setLogisticsHazardType}
              regionHazardLocked={Boolean(isSemeruRegion || activeHotspotObj)}
              activeRegionName={
                isSemeruRegion
                  ? "Gunung Semeru"
                  : activeHotspotObj
                    ? activeHotspotObj.name
                    : "Seluruh Indonesia"
              }
              vonaActive={Boolean(officialSummary.vonaCode && officialSummary.vonaCode !== "GREEN")}
              isNationalContext={isNationalAssetContext}
              officer={officer}
              onRequestOfficerLogin={() => openOfficer(null)}
              onShelterUpdated={handleShelterUpdated}
            />
          }
          priority={selectedAsset ? (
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
              className="ops-scroll min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-16 sm:px-5"
            >
              <div className="space-y-5">
                {/* Identitas Aset & Skor */}
                <section>
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${priorityScorePillClasses(
                            selectedAsset.priority,
                          )}`}
                        >
                          {selectedAsset.priority === "P1" && (
                            <span className="h-1.5 w-1.5 rounded-full bg-red-600" aria-hidden="true" />
                          )}
                          {selectedAsset.priority === "P2" && (
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                          )}
                          <span>{selectedAsset.priority}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          <span>{sectorLabel(selectedAsset.sector)}</span>
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600">
                          {selectedAsset.analysis_mode === "hazard_radius"
                            ? "Radius Bahaya MAGMA"
                            : "Graf Jalan Penuh"}
                        </span>
                        {selectedAsset.analysis_mode !== "hazard_radius" && (
                          <span className="text-[11px] font-medium capitalize text-slate-500">
                            {selectedAsset.inspection_status.replace("_", " ")}
                          </span>
                        )}
                        {selectedAsset.road_signals_count > 0 && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums">
                            {selectedAsset.road_signals_count} sinyal warga
                          </span>
                        )}
                      </div>

                      <h2 className="mt-2.5 text-[16px] font-semibold leading-snug tracking-[-0.02em] text-slate-900">
                        {selectedAsset.name}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">{selectedAsset.priority_label}</p>
                    </div>

                    <div className="flex shrink-0 flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                      <span className="text-[20px] font-bold leading-none text-slate-900 tabular-nums">
                        {selectedAsset.total_score}
                      </span>
                      <span className="mt-1 text-[10px] font-medium text-slate-500 tabular-nums">
                        dari 100
                      </span>
                    </div>
                  </div>

                  {officer && selectedAsset.analysis_mode !== "hazard_radius" && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button type="button" onClick={() => openOfficer(selectedAsset)} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-900 hover:bg-slate-50">
                        Update Status
                      </button>
                    </div>
                  )}

                  {/* Album Foto Kondisi Lapangan (read-only publik; tombol Tambah Foto HANYA untuk petugas login) */}
                  <div className="mt-4">
                    <FieldPhotoStrip
                      asset={selectedAsset}
                      canUpload={Boolean(officer)}
                      onOpenGallery={handleOpenPhotoGallery}
                      onUploadPhoto={openOfficer}
                      compact
                    />
                  </div>

                  {/* Aksi & Dampak Operasional Terpadu (100% setara antara G. Semeru dan seluruh 48 wilayah nasional) */}
                  {selectedAsset.sector === "health_facility" ? (
                    <div className="mt-4 rounded-xl border border-slate-200 border-l-2 border-l-emerald-600 bg-white p-3.5 text-xs">
                      <p className="font-semibold text-slate-900">
                        Fasilitas kesehatan rujukan tujuan evakuasi
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Dipakai sebagai simpul tujuan aman untuk rute evakuasi darurat medis wilayah{" "}
                        {selectedAsset.hotspot_name ?? "Gunung Semeru"}.
                      </p>
                    </div>
                  ) : selectedAsset.sector === "pu_bridge" ? (
                    <div className="mt-4 space-y-2.5 rounded-xl border border-slate-200 border-l-2 border-l-amber-600 bg-white p-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900">Dampak Jalur &amp; Rute Pengalihan</p>
                          <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                            {routeLoading
                              ? "Menghitung dampak jalur dan rute pengalihan..."
                              : (bridgeImpact?.alternate_route?.reachable || activeRoute?.reachable)
                                ? `Jalur pengalihan aman menuju ${(bridgeImpact?.alternate_route ?? activeRoute)?.target_name ?? "titik pengungsian"} tersedia.`
                                : `Pantau pengalihan jalur aman di sekitar ${selectedAsset.hotspot_name ?? "Gunung Semeru"}.`}
                          </p>
                        </div>
                        {(bridgeImpact?.max_detour_km ?? selectedAsset.max_detour_km) !== null &&
                          (bridgeImpact?.max_detour_km ?? selectedAsset.max_detour_km ?? 0) > 0 && (
                            <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200/80 tabular-nums">
                              +{(bridgeImpact?.max_detour_km ?? selectedAsset.max_detour_km ?? 0).toFixed(1)} km
                            </span>
                          )}
                      </div>

                      {((bridgeImpact?.affected_villages.length ?? 0) > 0 ||
                        selectedAsset.dependent_villages.length > 0 ||
                        selectedAssetLinkedShelters.length > 0) && (
                        <div className="space-y-1 border-t border-slate-100 pt-2 text-[11px]">
                          {selectedAssetLinkedShelters.length > 0 && (
                            <p className="text-slate-700">
                              <span className="font-semibold text-slate-900">Posko suplai: </span>
                              {selectedAssetLinkedShelters.slice(0, 4).map((s) => s.name).join(", ")}
                            </p>
                          )}
                          {(bridgeImpact?.affected_villages ?? selectedAsset.dependent_villages).length > 0 && (
                            <p className="text-slate-500">
                              <span className="font-semibold text-slate-700">Wilayah terkait: </span>
                              {(bridgeImpact?.affected_villages ?? selectedAsset.dependent_villages).join(", ")}
                            </p>
                          )}
                        </div>
                      )}

                      {(bridgeImpact?.alternate_route?.reachable || activeRoute?.reachable) && (
                        <button
                          type="button"
                          onClick={handleViewBridgeAlternateRoute}
                          className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
                        >
                          <Route className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                          <span className="tabular-nums">
                            Lihat Rute Alternatif di Peta (
                            {(bridgeImpact?.alternate_route ?? activeRoute)?.distance_km?.toFixed(1) ?? "--"} km)
                          </span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3.5">
                      {routeLoading ? (
                        <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                          <Route className="h-4 w-4 animate-pulse text-slate-500" strokeWidth={2} aria-hidden="true" />
                          <span>Menghitung rute aman ke titik rujukan terdekat...</span>
                        </div>
                      ) : activeRoute?.reachable ? (
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {activeRoute.target_name}
                            </p>
                            <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                              {activeRoute.notice}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-900 tabular-nums">
                            {activeRoute.distance_km?.toFixed(1)} km
                          </span>
                        </div>
                      ) : (
                        <p className="text-xs leading-snug text-slate-600">
                          Akses operasional aset ini dipantau dari simpul aman wilayah{" "}
                          {selectedAsset.hotspot_name ?? "Gunung Semeru"}.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Konteks Bahaya MAGMA & Rekomendasi PVMBG (Collapsible — Verbatim, tidak menenggelamkan aksi utama) */}
                  {selectedAsset.analysis_mode === "hazard_radius" && (
                    <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900">
                            {selectedAsset.hotspot_name ?? "Titik Bahaya MAGMA"}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {selectedAsset.hotspot_status_text ?? "Status aktif PVMBG"} ·{" "}
                            {getGeologicalHazardProfile(selectedAsset.hotspot_hazard_type).operationalFocus}
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-900 ring-1 ring-slate-200 tabular-nums">
                          {selectedAsset.distance_to_hazard_km !== null && selectedAsset.distance_to_hazard_km !== undefined
                            ? `${selectedAsset.distance_to_hazard_km.toFixed(1)} km`
                            : "Radius MAGMA"}
                        </span>
                      </div>

                      <p className="text-[11px] leading-snug text-slate-600">
                        {getGeologicalHazardProfile(selectedAsset.hotspot_hazard_type).criticalSectorsNote}
                      </p>

                      {selectedAsset.official_recommendation && (
                        <CollapsibleCard
                          open={showAssetPvmbgRec}
                          onToggle={() => setShowAssetPvmbgRec((v) => !v)}
                          toggleLabel={showAssetPvmbgRec ? "Tutup" : "Utuh"}
                          className="bg-white ring-slate-200"
                          trigger={
                            <span className="line-clamp-2 text-[11px] leading-snug text-slate-600">
                              <span className="font-semibold text-slate-900">Rekomendasi PVMBG: </span>
                              {firstMeaningfulLine(selectedAsset.official_recommendation)}
                            </span>
                          }
                        >
                          <p className="ops-scroll max-h-40 overflow-y-auto whitespace-pre-line border-t border-slate-100 pt-2 text-[11.5px] leading-[1.55] text-slate-800">
                            {selectedAsset.official_recommendation}
                          </p>
                        </CollapsibleCard>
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

                {/* Dampak Warga & Koridor + Pengungsian & Logistik (100% Terpadu untuk G. Semeru & Seluruh Wilayah Nasional) */}
                <section className="border-t border-slate-100 pt-4">
                  <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-slate-900">
                    Dampak warga &amp; wilayah
                  </h3>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-slate-50 px-3.5 py-2.5 ring-1 ring-slate-200/70">
                      <span className="block text-[11px] font-medium text-slate-500">
                        {selectedAsset.dependent_pop > 0 ? "Warga terkait" : "Pengungsi terdata"}
                      </span>
                      {selectedAsset.dependent_pop > 0 || selectedAssetAffectedEvacuees > 0 ? (
                        <span className="mono-num mt-0.5 block text-lg font-bold tracking-tight text-slate-950">
                          {(selectedAsset.dependent_pop > 0
                            ? selectedAsset.dependent_pop
                            : selectedAssetAffectedEvacuees
                          ).toLocaleString("id-ID")}
                          <span className="ml-1 font-sans text-xs font-normal text-slate-500">jiwa</span>
                        </span>
                      ) : (
                        <span className="mt-1 block text-xs font-semibold text-slate-600">
                          Menunggu data petugas
                        </span>
                      )}
                    </div>
                    <div className="rounded-xl bg-slate-50 px-3.5 py-2.5 ring-1 ring-slate-200/70">
                      <span className="block text-[11px] font-medium text-slate-500">Tambahan pengalihan</span>
                      <span
                        className={`mono-num mt-0.5 block text-lg font-bold tracking-tight ${
                          (bridgeImpact?.max_detour_km ?? selectedAsset.max_detour_km ?? 0) > 0
                            ? "text-p2-fg"
                            : "text-slate-950"
                        }`}
                      >
                        {(bridgeImpact?.max_detour_km ?? selectedAsset.max_detour_km ?? 0) > 0
                          ? `+${(bridgeImpact?.max_detour_km ?? selectedAsset.max_detour_km ?? 0).toFixed(1)} km`
                          : "Normal"}
                      </span>
                    </div>
                  </div>
                  {(bridgeImpact?.affected_villages ?? selectedAsset.dependent_villages).length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {(bridgeImpact?.affected_villages ?? selectedAsset.dependent_villages).map((village) => (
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

                {/* Suplai Logistik & Titik Pengungsian Terkait (Monochrome-first — Sama Rata 49 Wilayah) */}
                <section className="border-t border-slate-100 pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-slate-900">
                      {selectedAsset.sector === "pu_bridge"
                        ? "Jalur Suplai ke Pengungsian"
                        : "Pengungsian & Logistik"}
                    </h3>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600">
                      Pengungsi × Hari
                    </span>
                  </div>

                  <div className="mt-2.5 space-y-2.5 rounded-xl border border-slate-200 border-l-2 border-l-emerald-600 bg-white p-3.5 text-xs">
                    <p className="leading-snug text-slate-700">
                      {selectedAsset.sector === "pu_bridge" ? (
                        selectedAssetLinkedShelters.length > 0 ? (
                          <>
                            Jembatan ini menopang jalur suplai ke{" "}
                            <span className="font-semibold text-slate-900">
                              {selectedAssetLinkedShelters.slice(0, 4).map((s) => s.name).join(", ")}
                            </span>
                            {selectedAssetAffectedEvacuees > 0 ? (
                              <>
                                {" "}—{" "}
                                <span className="font-semibold text-emerald-700 tabular-nums">
                                  {selectedAssetAffectedEvacuees.toLocaleString("id-ID")} pengungsi terdata
                                </span>
                                .
                              </>
                            ) : (
                              <>
                                {" "}—{" "}
                                <span className="font-medium text-slate-600">
                                  belum ada pendataan pengungsi dari petugas logistik
                                </span>
                                .
                              </>
                            )}
                          </>
                        ) : (
                          <>
                            Jembatan ini melayani wilayah{" "}
                            <span className="font-semibold text-slate-900">
                              {selectedAsset.hotspot_name ?? (selectedAsset.dependent_villages.join(", ") || "Semeru")}
                            </span>
                            . Estimasi kebutuhan multi-hari tersedia di tab Pengungsian.
                          </>
                        )
                      ) : (
                        <>
                          Estimasi kebutuhan logistik multi-hari (1/3/7/14 hari) untuk 4 jenis bencana dan permintaan lapangan petugas dihitung per{" "}
                          <span className="font-semibold text-slate-900">Titik Pengungsian</span>.
                        </>
                      )}
                    </p>

                    {selectedAssetLinkedShelters.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedAssetLinkedShelters.slice(0, 4).map((shelter) => (
                          <button
                            key={shelter.id}
                            type="button"
                            onClick={() => handleOpenLinkedShelter(shelter)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-800 transition-colors hover:border-slate-300 hover:bg-white"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
                            <span className="max-w-[160px] truncate">{shelter.name}</span>
                            <span className="text-[10.5px] text-slate-500 tabular-nums">
                              {shelter.current_evacuees > 0 && shelter.capacity > 0
                                ? `${shelter.current_evacuees.toLocaleString("id-ID")}/${shelter.capacity.toLocaleString("id-ID")}`
                                : shelter.current_evacuees > 0
                                  ? `${shelter.current_evacuees.toLocaleString("id-ID")} jiwa`
                                  : shelter.capacity > 0
                                    ? `Kap. ${shelter.capacity.toLocaleString("id-ID")}`
                                    : "Belum didata"}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => handleOpenLinkedShelter(selectedAssetLinkedShelters[0] ?? null)}
                      className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-50"
                    >
                      <Tent className="h-3.5 w-3.5 shrink-0 text-emerald-600" strokeWidth={2} aria-hidden="true" />
                      <span>
                        {selectedAssetLinkedShelters[0]
                          ? `Lihat Detail ${selectedAssetLinkedShelters[0].name}`
                          : "Buka Tab Pengungsian & Logistik"}
                      </span>
                    </button>
                  </div>
                </section>

                {selectedAsset.analysis_mode === "hazard_radius" && (
                  <p className="border-t border-slate-100 pt-3 text-[11px] text-slate-500">
                    Sumber fasilitas: {selectedAsset.osm_source ?? "OpenStreetMap (ODbL 1.0)"} · Sumber bahaya: MAGMA Indonesia, PVMBG.
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* MASTER QUEUE VIEW — Linear / Watch Duty Monochrome-First: Aset P1 langsung terlihat above the fold */
          <div className="ops-scroll min-h-0 flex-1 overflow-y-auto bg-white">
            {/* Header Ringkas Maksimal 2 Baris + Filter Gabungan 1 Baris */}
            <div className="border-b border-slate-200 bg-white px-4 pt-2.5 pb-2.5 sm:px-5">
              {/* Baris 1: Status Koridor Aktif + Toggle Ringkas Nasional (4) & Info */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      isNationalAssetContext
                        ? activeHotspotObj && activeHotspotObj.severity_level >= 3
                          ? "bg-red-600"
                          : "bg-amber-600"
                        : "bg-red-600"
                    }`}
                    aria-hidden="true"
                  />
                  <h1 className="truncate text-[13px] font-semibold tracking-[-0.01em] text-slate-900">
                    {activeHotspotObj
                      ? `${activeHotspotObj.name} · ${activeHotspotObj.status_text}`
                      : isSemeruRegion
                        ? `G. Semeru · ${officialSummary.statusText ?? "Level III Siaga"}`
                        : `Seluruh Indonesia · ${nationalHotspots.length + 1} Wilayah Aktif`}
                  </h1>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={showNationalSummary}
                    onClick={() => setShowNationalSummary((v) => !v)}
                    className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                      showNationalSummary
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span>Ringkasan 4 Bencana</span>
                    <ChevronDown
                      className={`h-3 w-3 shrink-0 transition-transform ${showNationalSummary ? "rotate-180" : ""}`}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </button>

                  <button
                    type="button"
                    aria-expanded={showCorridorInfo}
                    onClick={() => setShowCorridorInfo((v) => !v)}
                    className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                      showCorridorInfo
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Info className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                    <span className="hidden sm:inline">Cuaca &amp; PVMBG</span>
                    <span className="sm:hidden">Info</span>
                    {bmkgNowcast?.has_active_alert && !showCorridorInfo && (
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-600" aria-hidden="true" />
                    )}
                    <ChevronDown
                      className={`h-3 w-3 shrink-0 transition-transform ${showCorridorInfo ? "rotate-180" : ""}`}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => void fetchDashboardData()}
                    disabled={isLoading}
                    aria-label="Segarkan data dari cache server"
                    title="Segarkan dari cache server"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </div>

              {hydratingAreaLabel && (
                <p
                  role="status"
                  className="mt-2 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700"
                >
                  <RefreshCw className="h-3 w-3 shrink-0 animate-spin text-slate-500" strokeWidth={2} aria-hidden="true" />
                  <span className="truncate">
                    Memuat fasilitas vital &amp; titik kumpul aman dari OpenStreetMap ({hydratingAreaLabel})…
                  </span>
                </p>
              )}

              {/* Indikator 1 Baris Peringatan Cuaca BMKG Aktif (hanya jika aktif & Info sedang tertutup) */}
              {bmkgNowcast?.has_active_alert && !showCorridorInfo && (
                <button
                  type="button"
                  onClick={() => setShowCorridorInfo(true)}
                  className="mt-2 flex w-full items-center justify-between gap-2 rounded-md border-l-2 border-amber-600 bg-slate-50 px-2.5 py-1.5 text-left text-[11px] text-slate-700 transition-colors hover:bg-slate-100"
                >
                  <span className="min-w-0 truncate">
                    <span className="font-semibold text-slate-900">Cuaca BMKG ({bmkgNowcast.region}): </span>
                    {bmkgNowcast.title}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2} aria-hidden="true" />
                </button>
              )}

              {/* Collapsible: Pilih Wilayah & Ringkasan 4 Bencana Nasional (Tertutup Default agar Aset P1 langsung terlihat above the fold!) */}
              {showNationalSummary && (
                <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-500">
                      4 Bencana Geologi Nasional (PVMBG)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        handleSelectRegion(null);
                        setHazardFilter("all");
                      }}
                      className="text-[11px] font-semibold text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-slate-950"
                    >
                      Seluruh Indonesia
                    </button>
                  </div>

                  {nationalHazards.dashboardStats.totalVolcanoes > 0 && (
                    <div
                      aria-label="Statistik level aktivitas gunung api nasional PVMBG"
                      className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border border-slate-200/80 bg-slate-50 px-2.5 py-1.5 text-[10.5px] text-slate-600 tabular-nums"
                    >
                      <span className="font-semibold text-slate-800">
                        Gunung Api ({nationalHazards.dashboardStats.totalVolcanoes})
                      </span>
                      <span className="flex items-center gap-2">
                        <span>
                          Awas <strong className="text-slate-900">{nationalHazards.dashboardStats.awas}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Siaga <strong className="text-red-700">{nationalHazards.dashboardStats.siaga}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Waspada <strong className="text-amber-700">{nationalHazards.dashboardStats.waspada}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Normal <strong className="text-slate-700">{nationalHazards.dashboardStats.normal}</strong>
                        </span>
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Ringkasan 4 bencana geologi nasional">
                    {nationalHazards.summaryCards.map((item) => {
                      const active = hazardFilter === item.kind;
                      const dotClass =
                        item.severity === "critical"
                          ? "bg-red-600"
                          : item.severity === "high"
                            ? "bg-amber-600"
                            : "bg-emerald-600";
                      return (
                        <button
                          key={item.kind}
                          type="button"
                          onClick={() => {
                            const next = active ? "all" : item.kind;
                            setHazardFilter(next);
                            setLogisticsHazardType(mapHazardFilterToLogisticsType(next));
                            if (activeHotspotObj && next !== "all" && activeHotspotObj.hazard_type !== next) {
                              setActiveRegionId(null);
                            }
                            if (isSemeruRegion && (next === "quake" || next === "tsunami" || next === "landslide")) {
                              setActiveRegionId(null);
                            }
                          }}
                          aria-pressed={active}
                          className={`flex flex-col rounded-lg border px-2.5 py-2 text-left transition-colors ${
                            active
                              ? "border-slate-900 bg-slate-900 text-white"
                              : "border-slate-200 bg-white text-slate-900 hover:bg-slate-50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-[10.5px] font-semibold">
                              {item.title}
                            </span>
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
                          </div>
                          <span
                            className={`mt-1 line-clamp-2 text-[11.5px] font-semibold leading-snug tabular-nums ${
                              active ? "text-white" : "text-slate-900"
                            }`}
                          >
                            {item.headline}
                          </span>
                          <span
                            className={`mt-0.5 line-clamp-1 text-[10.5px] tabular-nums ${
                              active ? "text-slate-300" : "text-slate-500"
                            }`}
                          >
                            {item.detail}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-2 pt-1">
                    <Select
                      ariaLabel="Pilih wilayah bencana aktif di Indonesia"
                      value={activeRegionId ?? ""}
                      onValueChange={(nextVal) => handleSelectRegion(nextVal === "" ? null : nextVal)}
                      options={[
                        {
                          value: "",
                          label: `Seluruh Indonesia (${nationalHotspots.length + 1} wilayah · ${assets.length + nationalAssets.length} fas)`,
                          description: "Seluruh aset vital & pengungsian lintas 4 bencana geologi",
                        },
                        {
                          value: SEMERU_REGION_ID,
                          label: `G. Semeru (${assets.length} fas · ${shelters.length} posko · Graf Penuh)`,
                          description: `${officialSummary.statusText ?? "Level III Siaga"} · Lumajang–Malang`,
                        },
                        ...nationalHotspots.map((hs) => ({
                          value: hs.id,
                          label: `${hs.name} (${hs.facility_count} fas · Radius MAGMA)`,
                          description: `${hs.p1_count} P1 / ${hs.p2_count} P2 · ${hs.status_text}`,
                        })),
                      ]}
                    />
                    {activeHotspotObj?.official_recommendation && (
                      <CollapsibleCard
                        open={showHotspotRecommendation}
                        onToggle={() => setShowHotspotRecommendation((v) => !v)}
                        toggleLabel={showHotspotRecommendation ? "Tutup" : "Utuh"}
                        className="bg-slate-50 ring-slate-200"
                        trigger={
                          <span className="line-clamp-2 text-[11.5px] leading-snug text-slate-600">
                            <span className="font-semibold text-slate-900">Rekomendasi PVMBG: </span>
                            {firstMeaningfulLine(activeHotspotObj.official_recommendation)}
                          </span>
                        }
                      >
                        <p className="ops-scroll max-h-40 overflow-y-auto whitespace-pre-line border-t border-slate-200 pt-2 text-[12px] leading-[1.6] text-slate-700">
                          {activeHotspotObj.official_recommendation}
                        </p>
                      </CollapsibleCard>
                    )}
                  </div>
                </div>
              )}

              {/* Collapsible: Detail Info (Rekomendasi PVMBG utuh + Cuaca BMKG + Open-Meteo — Tertutup Default) */}
              {showCorridorInfo && (
                <div className="mt-2.5 space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                  {/* Rekomendasi Resmi PVMBG (Verbatim) */}
                  {officialSummary.recommendation && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-900">
                          Rekomendasi Resmi PVMBG
                          {officialSummary.vonaCode ? ` · VONA ${officialSummary.vonaCode}` : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowFullRecommendation((v) => !v)}
                          className="text-[11px] font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900"
                        >
                          {showFullRecommendation ? "Ringkas" : "Utuh"}
                        </button>
                      </div>
                      <p
                        className={`whitespace-pre-line text-[11.5px] leading-[1.55] text-slate-700 ${
                          showFullRecommendation ? "ops-scroll max-h-44 overflow-y-auto" : "line-clamp-3"
                        }`}
                      >
                        {officialSummary.recommendation}
                      </p>
                    </div>
                  )}

                  {/* Peringatan Cuaca BMKG (Sumber Terpisah) */}
                  {bmkgNowcast && (
                    <div className="space-y-1 border-t border-slate-200/80 pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-900">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              bmkgNowcast.has_active_alert ? "bg-amber-600" : "bg-emerald-600"
                            }`}
                            aria-hidden="true"
                          />
                          <span>Peringatan Cuaca BMKG ({bmkgNowcast.region})</span>
                        </span>
                        <span className="text-[10.5px] text-slate-500">Sumber: BMKG</span>
                      </div>
                      <p className="text-[11.5px] font-medium text-slate-800">{bmkgNowcast.title}</p>
                      <p className="text-[11px] leading-relaxed text-slate-600">{bmkgNowcast.description}</p>
                      <p className="text-[10.5px] text-slate-500 tabular-nums">
                        Terbit {formatClockWib(bmkgNowcast.published_at)}
                        {bmkgNowcast.expires_at ? ` · s.d. ${formatClockWib(bmkgNowcast.expires_at)}` : ""}
                        {" · "}Sumber Peringatan Cuaca: BMKG
                      </p>
                    </div>
                  )}

                  {/* Konteks Cuaca & Udara Open-Meteo (Sumber Terpisah) */}
                  {weather && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 text-[11px] text-slate-600 tabular-nums">
                      <span className="text-slate-500">
                        Open-Meteo (CC BY 4.0){weather.is_stale ? " · cache" : ""}
                      </span>
                      <div className="flex items-center gap-2.5 font-medium text-slate-800">
                        <span>Hujan {weather.rainMm1h.toFixed(1)} mm/j</span>
                        <span>Angin {weather.windSpeedKmh.toFixed(1)} km/j</span>
                        <span>PM2.5 {weather.pm25.toFixed(0)} µg/m³</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Baris 2: Filter Gabungan — 1 Baris Horizontal Scroll Bersih (Monochrome) */}
              <div
                role="group"
                aria-label="Filter prioritas dan sektor aset"
                className="no-scrollbar scroll-fade-x mt-2.5 flex items-center gap-1.5 overflow-x-auto pr-6 pb-0.5"
              >
                {hazardFilter !== "all" && (
                  <button
                    type="button"
                    onClick={() => setHazardFilter("all")}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-slate-900 px-2.5 text-[11.5px] font-medium text-white"
                  >
                    <span>{HAZARD_FILTER_OPTIONS.find((h) => h.id === hazardFilter)?.label ?? hazardFilter}</span>
                    <X className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                  </button>
                )}

                <button
                  type="button"
                  aria-pressed={priorityFilter === "all" && sectorFilter === "all" && !signalOnlyFilter}
                  onClick={() => {
                    setPriorityFilter("all");
                    setSectorFilter("all");
                    setSignalOnlyFilter(false);
                  }}
                  className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium tabular-nums transition-colors ${
                    priorityFilter === "all" && sectorFilter === "all" && !signalOnlyFilter
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200/80"
                  }`}
                >
                  <span>Semua ({hazardScopedAssets.length})</span>
                </button>

                <button
                  type="button"
                  aria-pressed={priorityFilter === "P1"}
                  onClick={() => togglePriorityFilter("P1")}
                  className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium tabular-nums transition-colors ${
                    priorityFilter === "P1"
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200/80"
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-red-600" aria-hidden="true" />
                  <span>P1 ({counts.p1})</span>
                </button>

                <button
                  type="button"
                  aria-pressed={priorityFilter === "P2"}
                  onClick={() => togglePriorityFilter("P2")}
                  className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium tabular-nums transition-colors ${
                    priorityFilter === "P2"
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200/80"
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-600" aria-hidden="true" />
                  <span>P2 ({counts.p2})</span>
                </button>

                {visibleSectorOptions
                  .filter((opt) => opt.id !== "all")
                  .map((opt) => {
                    const active = sectorFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSectorFilter(active ? "all" : opt.id)}
                        className={`inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-[11.5px] font-medium tabular-nums transition-colors ${
                          active
                            ? "bg-slate-900 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200/80"
                        }`}
                      >
                        {opt.shortLabel}
                      </button>
                    );
                  })}

                <button
                  type="button"
                  aria-pressed={signalOnlyFilter}
                  onClick={() => setSignalOnlyFilter((v) => !v)}
                  className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium tabular-nums transition-colors ${
                    signalOnlyFilter
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200/80"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${signalAssetsCount > 0 ? "bg-amber-600" : "bg-slate-400"}`}
                    aria-hidden="true"
                  />
                  <span>Sinyal Warga ({signalAssetsCount})</span>
                </button>

                {activeRegionShelters.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPoskoTab("shelters")}
                    className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-slate-100 px-2.5 text-[11.5px] font-medium text-slate-700 tabular-nums transition-colors hover:bg-slate-200/80"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
                    <span>Pengungsian ({activeRegionShelters.length})</span>
                  </button>
                )}
              </div>
            </div>

            {/* Antrean Fasilitas Vital Flat List (divide-y divide-slate-100, nol ikon warna-warni, pb-16 anti terpotong footer) */}
            <div className="bg-white pb-16">
              {loadError && (
                <div
                  role="alert"
                  className="mx-4 my-3 rounded-lg border border-slate-200 border-l-2 border-l-red-600 bg-slate-50 p-3 text-xs text-slate-800"
                >
                  <p className="font-semibold text-slate-900">Gagal memuat data prioritas</p>
                  <p className="mt-0.5 text-[11px] text-slate-600">{loadError}</p>
                </div>
              )}

              {isLoading && assets.length === 0 ? (
                <div className="divide-y divide-slate-100 px-4">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div key={n} className="flex items-center justify-between py-3">
                      <div className="space-y-1.5">
                        <div className="h-3.5 w-48 animate-pulse rounded bg-slate-200" />
                        <div className="h-3 w-32 animate-pulse rounded bg-slate-100" />
                      </div>
                      <div className="h-5 w-12 animate-pulse rounded-full bg-slate-100" />
                    </div>
                  ))}
                </div>
              ) : filteredAssets.length === 0 ? (
                <div className="mx-4 my-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600">
                  <p className="font-semibold text-slate-900">
                    {hazardFilter === "tsunami"
                      ? "Tidak ada aset daratan di wilayah terpilih pada zona KRB Tsunami PVMBG."
                      : "Tidak ada aset yang cocok dengan filter aktif."}
                  </p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
                    {hazardFilter === "tsunami"
                      ? "Tampilkan cakupan Seluruh Indonesia untuk memantau status potensi tsunami rilis gempa PVMBG."
                      : "Ubah atau reset filter untuk menampilkan kembali seluruh antrean aset."}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {hazardFilter === "tsunami" && activeRegionId !== null && (
                      <button
                        type="button"
                        onClick={() => handleSelectRegion(null)}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                      >
                        Tampilkan Seluruh Indonesia
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setHazardFilter("all");
                        setSectorFilter("all");
                        setPriorityFilter("all");
                        setSignalOnlyFilter(false);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Reset Filter
                    </button>
                  </div>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {filteredAssets.map((asset) => {
                    const metaParts: string[] = [sectorLabel(asset.sector)];
                    if (asset.analysis_mode === "hazard_radius") {
                      if (asset.distance_to_hazard_km !== null && asset.distance_to_hazard_km !== undefined) {
                        metaParts.push(`${asset.distance_to_hazard_km.toFixed(1)} km`);
                      }
                      if (!activeHotspotId && asset.hotspot_name) {
                        metaParts.push(asset.hotspot_name);
                      }
                    } else {
                      if (asset.dependent_pop > 0) {
                        metaParts.push(`${asset.dependent_pop.toLocaleString("id-ID")} jiwa`);
                      }
                      if (asset.max_detour_km !== null && asset.max_detour_km > 0) {
                        metaParts.push(`+${asset.max_detour_km.toFixed(0)} km`);
                      }
                    }
                    if (asset.inspection_status === "ditutup") metaParts.push("Ditutup");
                    else if (asset.inspection_status === "aman") metaParts.push("Aman");

                    return (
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
                          className="group flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 sm:px-5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-2 text-[13.5px] font-semibold leading-snug tracking-[-0.01em] text-slate-900">
                              {asset.name}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                              <p className="truncate text-[11.5px] text-slate-500 tabular-nums">
                                {metaParts.join(" · ")}
                              </p>
                              {asset.road_signals_count > 0 && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 tabular-nums ring-1 ring-amber-500/40">
                                  <span className="h-1.5 w-1.5 rounded-full bg-amber-600" aria-hidden="true" />
                                  {asset.road_signals_count} sinyal warga
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <span
                              title={`Skor prioritas inspeksi ${asset.total_score} dari 100 (${asset.priority})`}
                              aria-label={`Prioritas ${asset.priority}, skor ${asset.total_score} dari 100`}
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${priorityScorePillClasses(
                                asset.priority,
                              )}`}
                            >
                              {asset.priority === "P1" && (
                                <span className="h-1.5 w-1.5 rounded-full bg-red-600" aria-hidden="true" />
                              )}
                              {asset.priority === "P2" && (
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-600" aria-hidden="true" />
                              )}
                              <span>
                                {asset.priority} · {asset.total_score}
                              </span>
                            </span>
                            <ChevronRight
                              className="h-4 w-4 text-slate-300 transition-transform duration-150 ease-out group-hover:translate-x-0.5 group-hover:text-slate-600"
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )} />
      ) : (
        /* Mode Publik Tanpa Login: Alur Linear 3 Langkah Warga + Accordion Demo Tertutup (pb-16 anti terpotong footer) */
        <div className="ops-scroll min-h-0 flex-1 overflow-y-auto bg-slate-50/60 p-4 pb-16 sm:p-5 sm:pb-16">
          <div className="space-y-4">
            {hydratingAreaLabel && (
              <p
                role="status"
                className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 shadow-2xs"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-500" strokeWidth={2} aria-hidden="true" />
                <span>Memuat fasilitas vital &amp; titik kumpul aman dari OpenStreetMap…</span>
              </p>
            )}

            {routeFeedback && (
              <p role="status" className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 shadow-2xs">
                {routeFeedback}
              </p>
            )}

            {/* LANGKAH 1 — Cek Posisi & Status Zona Kamu */}
            <section
              aria-label="Langkah 1: Cek Posisi dan Status Zona Kamu"
              className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs"
            >
              <div className="flex items-center gap-2.5">
                <span className="mono-num flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
                  1
                </span>
                <div className="min-w-0">
                  <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-slate-950">
                    Cek Posisi &amp; Status Zona Kamu
                  </h2>
                  <p className="text-[11.5px] text-slate-500">
                    Aktifkan GPS atau pilih wilayah bencana di seluruh Indonesia untuk cek zona &amp; rute pengungsian aman.
                  </p>
                </div>
              </div>

              {/* 2 Cara Langsung: Tombol Utama GPS + Pemilih Seragam 2 Tingkat (Wilayah Bencana → Desa/Kelurahan) untuk SELURUH Indonesia */}
              <div className="mt-3.5 space-y-2.5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
                  <button
                    type="button"
                    onClick={publicGps.active ? () => publicGps.stop() : publicGps.start}
                    disabled={!publicGps.active && (simulationActive || routeLoading || !isOnline)}
                    className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] disabled:bg-slate-200 disabled:text-slate-500 ${
                      publicGps.active
                        ? "bg-red-600 text-white hover:bg-red-700"
                        : "bg-slate-900 text-white hover:bg-slate-800"
                    }`}
                  >
                    <LocateFixed className="h-3.5 w-3.5 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                    <span>{publicGps.active ? "Hentikan GPS" : "Aktifkan GPS Saya"}</span>
                  </button>

                  <label className="block min-w-0">
                    <span className="block text-[11px] font-semibold text-slate-600">
                      1. Wilayah Bencana (Se-Indonesia · {nationalHotspots.length + 1} wilayah)
                    </span>
                    <select
                      aria-label="Pilih wilayah bencana seluruh Indonesia"
                      value={selectedCitizenRegionValue}
                      onChange={(e) => handleCitizenRegionChange(e.target.value)}
                      className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs font-medium text-slate-900 transition-colors focus:border-slate-900 focus:bg-white focus:outline-none"
                    >
                      <optgroup label={`Gunung Api Aktif (${nationalHotspotsByHazard.volcanoes.length + 1})`}>
                        <option value={SEMERU_REGION_ID}>
                          Gunung Semeru · {officialSummary.statusText ?? "Level III (Siaga)"}
                        </option>
                        {nationalHotspotsByHazard.volcanoes.map((hs) => (
                          <option key={hs.id} value={hs.id}>
                            {hs.name} · {hs.status_text}
                          </option>
                        ))}
                      </optgroup>
                      {nationalHotspotsByHazard.quakes.length > 0 && (
                        <optgroup label={`Gempa Bumi & Pesisir Tsunami (${nationalHotspotsByHazard.quakes.length})`}>
                          {nationalHotspotsByHazard.quakes.map((hs) => (
                            <option key={hs.id} value={hs.id}>
                              {hs.name}
                              {hs.hazard_type === "tsunami" ? " · Potensi Tsunami" : ""}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {nationalHotspotsByHazard.landslides.length > 0 && (
                        <optgroup label={`Gerakan Tanah / Longsor (${nationalHotspotsByHazard.landslides.length})`}>
                          {nationalHotspotsByHazard.landslides.map((hs) => (
                            <option key={hs.id} value={hs.id}>
                              {hs.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                </div>

                {/* Tingkat 2: Pilih Desa / Kelurahan nyata pada wilayah bencana aktif (Semeru 10 desa · 48 wilayah nasional 281 desa OSM) */}
                <label className="block min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600">
                      2. Pilih Desa / Kelurahan Terdekat
                    </span>
                    <span className="mono-num text-[10px] text-slate-500">
                      {selectedCitizenHotspotId
                        ? `${selectedCitizenNationalVillages.length} desa · OpenStreetMap`
                        : `${VILLAGE_OPTIONS.length} desa · adm4 Kemendagri`}
                    </span>
                  </div>
                  <select
                    aria-label="Pilih desa atau kelurahan pada wilayah bencana aktif"
                    value={selectedVillage}
                    onChange={(e) => handleVillageChange(e.target.value)}
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs font-medium text-slate-900 transition-colors focus:border-slate-900 focus:bg-white focus:outline-none"
                  >
                    {selectedCitizenHotspotId ? (
                      <>
                        {selectedCitizenNationalVillages.map((nv) => (
                          <option key={nv.id} value={`nv:${selectedCitizenHotspotId}:${nv.id}`}>
                            Desa {nv.name} · {nv.distance_to_hotspot_km.toFixed(1)} km dari titik bahaya
                          </option>
                        ))}
                        <option value={`hotspot:${selectedCitizenHotspotId}`}>
                          Pusat Wilayah ({selectedCitizenHotspot?.name ?? selectedCitizenHotspotId})
                        </option>
                      </>
                    ) : (
                      VILLAGE_OPTIONS.map((v) => (
                        <option key={v.id} value={v.name}>
                          Desa {v.name} · {v.district} ({v.population.toLocaleString("id-ID")} jiwa · adm4 {v.adm4})
                        </option>
                      ))
                    )}
                  </select>
                </label>
              </div>

              <p role="status" className="mt-2 text-[11px] text-slate-500">
                {simulationActive || routeLoading || !isOnline
                  ? "GPS tidak tersedia saat simulasi aktif, memuat rute, atau offline."
                  : publicGps.feedback}
              </p>

              {/* Banner Status Tegas: AMAN / WASPADA / DI DALAM ZONA BAHAYA */}
              <div className={`mt-3.5 space-y-2.5 rounded-xl border p-3.5 text-xs ${publicZoneStatus.boxClass}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {publicZoneStatus.level === "danger" ? (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" strokeWidth={2.2} aria-hidden="true" />
                    ) : publicZoneStatus.level === "warning" ? (
                      <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" strokeWidth={2.2} aria-hidden="true" />
                    )}
                    <Badge variant={publicZoneStatus.badgeVariant} className="px-2.5 py-0.5 text-[11px] font-bold tracking-wide">
                      {publicZoneStatus.label}
                    </Badge>
                  </div>
                  {selectedVillageAdm4 && !zoneCheckData?.national_profile && (
                    <span className="mono-num text-[10px] font-medium opacity-80">
                      adm4 {selectedVillageAdm4.adm4}
                    </span>
                  )}
                </div>

                <p className="text-[12px] font-medium leading-snug">{publicZoneStatus.summary}</p>

                {/* Ringkasan Bahaya MAGMA Terdekat (Nasional atau Semeru) */}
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
                          ? "Cache PVMBG"
                          : "Feed Nasional PVMBG"}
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
                ) : selectedCitizenHotspot ? (
                  <div className="space-y-1 rounded-lg bg-white/85 px-2.5 py-2 text-[11px] text-slate-800 ring-1 ring-slate-900/6">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-950">{selectedCitizenHotspot.name}</span>
                      <Badge
                        variant={selectedCitizenHotspot.severity_level >= 3 ? "critical" : "warning"}
                        className="px-2 py-0 text-[10px]"
                      >
                        {selectedCitizenHotspot.status_text}
                      </Badge>
                    </div>
                    <p className="text-[10.5px] text-slate-600">
                      {getGeologicalHazardProfile(selectedCitizenHotspot.hazard_type).operationalFocus}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-white/85 px-2.5 py-2 text-[11px] text-slate-800 ring-1 ring-slate-900/6">
                    <span className="font-semibold text-slate-950">{officialSummary.volcanoName}</span>
                    <Badge variant="critical" className="px-2 py-0 text-[10px]">
                      {officialSummary.statusText ?? "Menunggu cache PVMBG"}
                    </Badge>
                    {officialSummary.vonaCode && (
                      <Badge variant="vona" className="px-2 py-0 text-[10px]">
                        VONA {officialSummary.vonaCode}
                      </Badge>
                    )}
                  </div>
                )}

                {zoneCheckData && zoneCheckData.matched_zones.length > 0 && (
                  <ul className="space-y-1">
                    {zoneCheckData.matched_zones.map((z) => (
                      <li
                        key={z.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="font-medium text-slate-800">{z.name}</span>
                        <span className="mono-num shrink-0 font-semibold text-red-600">
                          {z.distanceKm.toFixed(1)} km
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Rekomendasi Resmi PVMBG (utuh/verbatim dari cache API — untuk Semeru maupun wilayah nasional terpilih) */}
                {(zoneCheckData?.official_warning ??
                  selectedCitizenHotspot?.official_recommendation ??
                  (!zoneCheckData?.national_profile ? officialSummary.recommendation : null)) && (
                  <CollapsibleCard
                    open={showPublicPvmbgRec}
                    onToggle={() => setShowPublicPvmbgRec((v) => !v)}
                    toggleLabel={showPublicPvmbgRec ? "Tutup" : "Utuh"}
                    className="bg-white ring-slate-200/90"
                    trigger={
                      <span className="line-clamp-2 text-[11px] leading-snug text-slate-700">
                        <span className="font-semibold text-slate-950">Rekomendasi PVMBG: </span>
                        {firstMeaningfulLine(
                          zoneCheckData?.official_warning ??
                            selectedCitizenHotspot?.official_recommendation ??
                            officialSummary.recommendation ??
                            "",
                        )}
                      </span>
                    }
                  >
                    <p className="ops-scroll max-h-44 overflow-y-auto whitespace-pre-line border-t border-slate-200/80 pt-2 text-[11.5px] leading-[1.55] text-slate-800">
                      {zoneCheckData?.official_warning ??
                        selectedCitizenHotspot?.official_recommendation ??
                        officialSummary.recommendation}
                    </p>
                  </CollapsibleCard>
                )}

                {zoneCheckData?.notice && (
                  <p className="text-[11px] leading-snug opacity-80">{zoneCheckData.notice}</p>
                )}
              </div>

              {/* Kartu Peringatan Cuaca BMKG Ringkas (Collapsible — Monochrome-first, Atribusi Terpisah dari PVMBG & Open-Meteo) */}
              {bmkgNowcast && (
                <CollapsibleCard
                  open={showPublicBmkg}
                  onToggle={() => setShowPublicBmkg((v) => !v)}
                  toggleLabel={showPublicBmkg ? "Tutup" : "Detail"}
                  className={`mt-3 bg-white ring-slate-200 ${
                    bmkgNowcast.has_active_alert ? "border-l-2 border-l-amber-600" : ""
                  }`}
                  trigger={
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <CloudLightning
                          className={`h-3.5 w-3.5 shrink-0 ${
                            bmkgNowcast.has_active_alert ? "text-amber-600" : "text-slate-400"
                          }`}
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        <span className="text-[11.5px] font-semibold text-slate-900">
                          Peringatan Cuaca BMKG ({bmkgNowcast.region})
                        </span>
                        <Badge variant={bmkgNowcast.has_active_alert ? "warning" : "safe"} className="text-[10px]">
                          {bmkgNowcast.has_active_alert ? "Aktif" : "Kondusif"}
                        </Badge>
                      </div>
                      <p className="line-clamp-1 text-[10.5px] text-slate-500">
                        {bmkgNowcast.title} · Sumber Peringatan Cuaca: BMKG
                      </p>
                    </div>
                  }
                >
                  <div className="space-y-1.5 border-t border-slate-100 pt-2 text-[11.5px] leading-relaxed text-slate-700">
                    {bmkgNowcast.corridor_areas.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {bmkgNowcast.corridor_areas.map((area) => (
                          <span
                            key={area}
                            className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700"
                          >
                            {area}
                          </span>
                        ))}
                      </div>
                    )}
                    <p>{bmkgNowcast.description}</p>
                    <p className="text-[10.5px] text-slate-500 tabular-nums">
                      Sumber Peringatan Cuaca: BMKG ·{" "}
                      {bmkgNowcast.published_at ? `Terbit ${formatClockWib(bmkgNowcast.published_at)}` : "Mode fallback"}
                      {bmkgNowcast.expires_at ? ` · s.d. ${formatClockWib(bmkgNowcast.expires_at)}` : ""}
                    </p>
                  </div>
                </CollapsibleCard>
              )}
            </section>

            {/* LANGKAH 2 — Rute Keluar Aman & Aksi Peta */}
            <section
              aria-label="Langkah 2: Rute Keluar Aman dan Aksi Peta"
              className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="mono-num flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
                    2
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-slate-950">
                      Rute Keluar Aman &amp; Aksi Peta
                    </h2>
                    <p className="text-[11.5px] text-slate-500">
                      {selectedCitizenHotspot
                        ? getGeologicalHazardProfile(selectedCitizenHotspot.hazard_type).evacuationGuidance
                        : "Menghindari ruas ditutup petugas, alur lahar (indga ≥ 3), dan ruas yang kamu tandai."}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-3.5 space-y-3">
                {routeLoading && (
                  <p role="status" className="rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
                    Menghitung rute keluar aman…
                  </p>
                )}

                {villageRouteData ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                        <MapPin className="h-3.5 w-3.5 text-p3-fg" strokeWidth={2} aria-hidden="true" />
                        <span>
                          {selectedCitizenHotspotId && !selectedCitizenNationalVillageId
                            ? `Dari ${villageRouteData.village.name}`
                            : `Dari Desa ${villageRouteData.village.name}`}
                        </span>
                      </span>
                      <Badge
                        variant={
                          localAvoidedAssetIds.length > 0 || villageRouteData.corridor_disrupted
                            ? "warning"
                            : "safe"
                        }
                        className="text-[10.5px]"
                      >
                        {localAvoidedAssetIds.length > 0
                          ? `Menghindari ${localAvoidedAssetIds.length} ruas lokal`
                          : villageRouteData.corridor_disrupted
                            ? "Koridor terganggu"
                            : "Akses terbuka"}
                      </Badge>
                    </div>

                    {/* Toggle Tujuan Evakuasi: Default Pengungsian Aman vs RS Rujukan (Medis) */}
                    <div
                      role="group"
                      aria-label="Pilih tujuan rute evakuasi"
                      className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1"
                    >
                      <button
                        type="button"
                        onClick={() => handleCitizenRouteTargetChange("shelter")}
                        aria-pressed={citizenRouteTarget === "shelter"}
                        className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-all ${
                          citizenRouteTarget === "shelter"
                            ? "bg-slate-900 text-white shadow-xs"
                            : "text-slate-700 hover:bg-white/70 hover:text-slate-950"
                        }`}
                      >
                        <Tent
                          className={`h-3.5 w-3.5 shrink-0 ${
                            citizenRouteTarget === "shelter" ? "text-emerald-400" : "text-emerald-600"
                          }`}
                          strokeWidth={2.2}
                          aria-hidden="true"
                        />
                        <span>Pengungsian Aman</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCitizenRouteTargetChange("hospital")}
                        aria-pressed={citizenRouteTarget === "hospital"}
                        className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-all ${
                          citizenRouteTarget === "hospital"
                            ? "bg-slate-900 text-white shadow-xs"
                            : "text-slate-700 hover:bg-white/70 hover:text-slate-950"
                        }`}
                      >
                        <Hospital className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                        <span>RS Rujukan (Medis)</span>
                      </button>
                    </div>

                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-slate-50/70">
                      {citizenRouteTarget === "shelter" ? (
                        <>
                          {villageRouteData.shelter_route && (
                            <div className="space-y-2 px-3.5 py-2.5 text-xs">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <span className="block text-[11px] font-semibold text-emerald-700">
                                    Titik pengungsian / kumpul aman terdekat
                                  </span>
                                  <span className="block text-[13px] font-semibold leading-snug text-slate-950">
                                    {villageRouteData.target_shelter?.name ??
                                      villageRouteData.shelter_route.target_name ??
                                      "Belum tersedia"}
                                  </span>
                                </div>
                                <span className="mono-num shrink-0 rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                                  {villageRouteData.shelter_route.distance_km !== null
                                    ? `${villageRouteData.shelter_route.distance_km.toFixed(1)} km`
                                    : "--"}
                                </span>
                              </div>
                              {villageRouteData.target_shelter && (
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 tabular-nums">
                                  <Badge
                                    variant={
                                      villageRouteData.target_shelter.status === "FULL"
                                        ? "critical"
                                        : villageRouteData.target_shelter.status === "NEAR_FULL"
                                          ? "warning"
                                          : "safe"
                                    }
                                    className="px-2 py-0 text-[10px]"
                                  >
                                    {villageRouteData.target_shelter.status === "FULL"
                                      ? "Penuh"
                                      : villageRouteData.target_shelter.status === "NEAR_FULL"
                                        ? "Hampir Penuh"
                                        : "Buka"}
                                  </Badge>
                                  <span>
                                    {villageRouteData.target_shelter.capacity > 0 ? (
                                      <>
                                        Terisi{" "}
                                        <strong className="text-slate-900">
                                          {villageRouteData.target_shelter.current_evacuees.toLocaleString("id-ID")}
                                        </strong>{" "}
                                        / {villageRouteData.target_shelter.capacity.toLocaleString("id-ID")} jiwa
                                      </>
                                    ) : villageRouteData.target_shelter.current_evacuees > 0 ? (
                                      <>
                                        Terdata{" "}
                                        <strong className="text-slate-900">
                                          {villageRouteData.target_shelter.current_evacuees.toLocaleString("id-ID")} jiwa
                                        </strong>
                                      </>
                                    ) : (
                                      <span>Menunggu pendataan petugas posko</span>
                                    )}
                                  </span>
                                  <span className="text-slate-400">· info posko (baca-saja)</span>
                                </div>
                              )}
                            </div>
                          )}

                          {villageRouteData.alternate_evacuation_route && (
                            <div className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs">
                              <span className="truncate text-slate-600">
                                Darurat medis: {villageRouteData.alternate_evacuation_route.target_name ?? "Faskes terdekat"}
                              </span>
                              <span className="mono-num shrink-0 font-semibold text-slate-900">
                                {villageRouteData.alternate_evacuation_route.distance_km !== null
                                  ? `${villageRouteData.alternate_evacuation_route.distance_km.toFixed(1)} km`
                                  : "--"}
                              </span>
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          {villageRouteData.alternate_evacuation_route && (
                            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                              <div className="min-w-0">
                                <span className="block text-[11px] font-semibold text-p3-fg">
                                  Tujuan aman terdekat (RS / Faskes)
                                </span>
                                <span className="block truncate text-[13px] font-semibold text-slate-950">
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

                          {!selectedCitizenHotspotId && villageRouteData.primary_route && (
                            <div className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs">
                              <span className="text-slate-600">Jalur ke RSUD dr. Haryoto Lumajang</span>
                              <span className="mono-num font-semibold text-slate-900">
                                {villageRouteData.primary_route.distance_km !== null
                                  ? `${villageRouteData.primary_route.distance_km.toFixed(1)} km`
                                  : "Terputus"}
                              </span>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {/* Daftar Ruas/Jembatan yang Dihindari beserta Alasannya */}
                    {avoidedCorridorAssets.length > 0 && (
                      <div className="rounded-xl border border-slate-200 border-l-2 border-l-amber-600 bg-slate-50/70 p-3 text-[11.5px] leading-snug text-slate-700">
                        <p className="font-semibold text-slate-900">
                          Ruas / jembatan yang dihindari pada rute ini:
                        </p>
                        <ul className="mt-1.5 space-y-1">
                          {avoidedCorridorAssets.map((a) => {
                            const isLocal = localAvoidedAssetIds.includes(a.asset_id);
                            return (
                              <li key={a.asset_id} className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-slate-900">
                                  {a.name}{" "}
                                  <span className="font-normal text-slate-600">
                                    ({isLocal ? "ditandai terputus di sesi kamu" : a.inspection_status === "ditutup" ? "ditutup petugas" : "alur lahar / KRB III"})
                                  </span>
                                </span>
                                {isLocal && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleLocalAvoidAsset(a)}
                                    className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-100"
                                  >
                                    Pakai lagi
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </>
                ) : activeRoute?.reachable ? (
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <span className="block text-[11px] font-semibold text-emerald-700">
                          Tujuan aman terdekat (Hidrasi OSM + OSRM)
                        </span>
                        <span className="block text-[13px] font-semibold leading-snug text-slate-950">
                          {activeRoute.target_name ?? "Titik Aman Terdekat"}
                        </span>
                        {activeRoute.duration_min ? (
                          <span className="mono-num text-[11px] text-slate-500">
                            Estimasi ~{activeRoute.duration_min} menit berkendara
                          </span>
                        ) : null}
                      </div>
                      <span className="mono-num shrink-0 rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                        {activeRoute.distance_km !== null ? `${activeRoute.distance_km.toFixed(1)} km` : "--"}
                      </span>
                    </div>
                  </div>
                ) : !routeLoading && (
                  <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                    {zoneCheckData?.national_profile
                      ? "Pilih wilayah bencana aktif di Langkah 1 untuk rute evakuasi lokal, atau ikuti arahan evakuasi BPBD setempat."
                      : "Pilih desa atau wilayah bencana di Langkah 1 untuk menampilkan rute keluar aman."}
                  </p>
                )}

                {/* Petunjuk Arah Jalan (Turn-by-Turn OSRM steps=true untuk rute nasional, atau urutan koridor aman Dijkstra Semeru) */}
                {activeRoute?.reachable && (osrmSteps.length > 0 || (activeRoute.path_names?.length ?? 0) > 1) && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-900">
                        {osrmSteps.length > 0
                          ? "Petunjuk Arah Jalan (Turn-by-Turn)"
                          : "Urutan Koridor Aman (Graf Lokal)"}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {osrmSteps.length > 0 ? "OSRM · OpenStreetMap" : "Dijkstra Offline"}
                      </span>
                    </div>
                    {osrmSteps.length > 0 ? (
                      <>
                        <ol className="mt-2 space-y-1.5">
                          {(showAllSteps ? osrmSteps : osrmSteps.slice(0, 4)).map((step, idx) => (
                            <li key={`${idx}-${step.instruction}`} className="flex items-baseline justify-between gap-2 text-[11.5px]">
                              <span className="min-w-0 text-slate-700">
                                <span className="mono-num mr-1.5 font-semibold text-slate-400">{idx + 1}.</span>
                                {step.instruction}
                              </span>
                              {step.distance_m > 0 && (
                                <span className="mono-num shrink-0 text-[10.5px] font-medium text-slate-500">
                                  {step.distance_m >= 1000
                                    ? `${(step.distance_m / 1000).toFixed(1)} km`
                                    : `${step.distance_m} m`}
                                </span>
                              )}
                            </li>
                          ))}
                        </ol>
                        {osrmSteps.length > 4 && (
                          <button
                            type="button"
                            onClick={() => setShowAllSteps((v) => !v)}
                            className="mt-2 text-[11px] font-semibold text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-slate-950"
                          >
                            {showAllSteps ? "Ringkas petunjuk arah" : `Lihat semua ${osrmSteps.length} langkah`}
                          </button>
                        )}
                      </>
                    ) : (
                      <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-700">
                        {activeRoute.path_names.slice(0, 6).join(" → ")}
                      </p>
                    )}
                  </div>
                )}

                {/* 3 Tombol Aksi Nyata: Mulai Navigasi di Peta + Bagikan ke WhatsApp + Simpan Rute Offline */}
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={handleFocusMapNavigation}
                    disabled={!activeRoute?.reachable && !publicGps.active}
                    className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white transition-[background-color,transform] duration-150 ease-out hover:bg-slate-800 active:scale-[0.98] disabled:bg-slate-200 disabled:text-slate-500"
                  >
                    <MapIcon className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                    <span>
                      {publicGps.active ? "Mulai Navigasi GPS Real-Time" : "Mulai Navigasi di Peta"}
                    </span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleShareWhatsApp}
                      className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-50"
                    >
                      <Share2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" strokeWidth={2} aria-hidden="true" />
                      <span>Bagikan WhatsApp</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void saveOfflineRoute()}
                      disabled={!canSaveOfflineRoute}
                      className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-50 disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                      <span>Simpan Offline</span>
                    </button>
                  </div>
                </div>

                {(offlineRouteStatus || !canSaveOfflineRoute) && (
                  <p role="status" className="text-[11px] text-slate-500">
                    {offlineRouteStatus ?? "Muat rute desa saat online sebelum menyimpannya ke perangkat."}
                  </p>
                )}

                {/* Foto Kondisi Lapangan (Read-Only untuk Warga — Pasal 7.1: NOL upload publik) */}
                {activeVillageCorridorAsset && (
                  <div className="border-t border-slate-100 pt-3">
                    <p className="mb-1.5 text-[11px] font-medium text-slate-500">
                      Titik pantau koridor: <span className="font-semibold text-slate-800">{activeVillageCorridorAsset.name}</span>
                    </p>
                    <FieldPhotoStrip
                      asset={activeVillageCorridorAsset}
                      canUpload={false}
                      onOpenGallery={handleOpenPhotoGallery}
                      compact
                    />
                  </div>
                )}

                {villageRouteData?.notice && (
                  <p className="text-[11px] leading-relaxed text-slate-500">{villageRouteData.notice}</p>
                )}
              </div>
            </section>

            {/* LANGKAH 3 — Rute Terputus / Cari Alternatif */}
            <section
              aria-label="Langkah 3: Rute Terputus atau Cari Alternatif"
              className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs"
            >
              <div className="flex items-center gap-2.5">
                <span className="mono-num flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
                  3
                </span>
                <div className="min-w-0">
                  <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-slate-950">
                    Rute Terputus / Cari Alternatif
                  </h2>
                  <p className="text-[11.5px] text-slate-500">
                    Menemukan jalan atau jembatan terputus? Tandai di sini atau klik langsung card jembatan di peta untuk mencari jalur alternatif di sesi lokal kamu.
                  </p>
                </div>
              </div>

              <div className="mt-3 space-y-2.5">
                <button
                  type="button"
                  onClick={() => void handleRoadReport()}
                  disabled={(!villageRouteData && dynamicRouteTargets.length <= 1) || routeLoading || roadReportPending}
                  className="min-h-11 w-full rounded-xl border border-slate-200 border-l-2 border-l-red-600 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60"
                >
                  Jalur Ini Terputus? Cari Rute Lain
                </button>

                {localAvoidedAssets.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-900">
                        Dihindari di Rute Kamu ({localAvoidedAssets.length})
                      </span>
                      <button
                        type="button"
                        onClick={handleClearAllLocalAvoids}
                        className="text-[11px] font-semibold text-slate-600 underline underline-offset-2 hover:text-slate-950"
                      >
                        Reset semua
                      </button>
                    </div>
                    <ul className="space-y-1.5">
                      {localAvoidedAssets.map((a) => (
                        <li
                          key={a.asset_id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px]"
                        >
                          <span className="font-medium text-slate-900">{a.name}</span>
                          <button
                            type="button"
                            onClick={() => handleToggleLocalAvoidAsset(a)}
                            className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10.5px] font-semibold text-slate-800 hover:bg-slate-200"
                          >
                            Batalkan / Pakai Lagi
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {roadReportStatus && (
                  <p role="status" className="text-[11.5px] leading-snug text-slate-700">
                    {roadReportStatus}
                  </p>
                )}
              </div>
            </section>

            {/* ACCORDION TERTUTUP DEFAULT — Mode Simulasi & Uji Lokasi */}
            <CollapsibleCard
              open={demoToolsOpen}
              onToggle={() => setDemoToolsOpen((v) => !v)}
              toggleLabel={demoToolsOpen ? "Tutup" : "Buka"}
              className="border border-slate-200/90 bg-white ring-0 shadow-2xs"
              trigger={
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    <FlaskConical className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <span className="block text-[12.5px] font-semibold text-slate-900">
                      Mode Simulasi &amp; Uji Lokasi
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      Simulasi masuk zona, jalan keluar 3D, preset nasional &amp; uji koordinat manual
                    </span>
                  </div>
                </div>
              }
            >
              <div className="space-y-3 border-t border-slate-100 pt-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSimulateZoneEntry()}
                    disabled={routeLoading || !isOnline}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-200 border-l-2 border-l-amber-600 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-50"
                  >
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-600" strokeWidth={2} aria-hidden="true" />
                    <span>Simulasi masuk zona (G. Semeru)</span>
                  </button>

                  {activeRoute?.reachable && !gpsOwnsMap && (
                    <button
                      type="button"
                      onClick={isNavigatingExit ? stopExitSimulation : handleStartExitSimulation}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition-all ${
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
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white px-3 py-2 text-xs font-medium text-slate-600 ring-1 ring-slate-200 transition-colors hover:bg-slate-50 hover:text-slate-950"
                    >
                      <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                {/* Telemetri Progres Simulasi Jalan Keluar */}
                {(isNavigatingExit || navProgress) && activeRoute?.reachable && (
                  <div
                    className={`rounded-xl border border-slate-200 border-l-2 bg-white p-3 text-xs ${
                      navProgress?.inHazardZone ? "border-l-red-600" : "border-l-emerald-600"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold ${
                          navProgress?.inHazardZone ? "text-red-700" : "text-emerald-700"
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
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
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

                {/* Preset Wilayah Nasional & Uji Koordinat Manual */}
                <div className="border-t border-slate-100 pt-3">
                  <p className="text-[11px] font-semibold text-slate-600">
                    Uji 4 bencana geologi di berbagai wilayah Indonesia:
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {NATIONAL_TEST_LOCATIONS.map((loc) => (
                      <button
                        key={loc.id}
                        type="button"
                        disabled={routeLoading || !isOnline}
                        onClick={() => void handleCheckNationalLocation(loc.lat, loc.lng, `${loc.label} (${loc.region})`)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-900 hover:text-white disabled:opacity-50"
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
                      className="mono-num min-h-10 w-32 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11.5px] text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      value={manualLng}
                      onChange={(e) => setManualLng(e.target.value)}
                      placeholder="Bujur (mis. 110.446)"
                      aria-label="Bujur Indonesia"
                      className="mono-num min-h-10 w-32 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11.5px] text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={routeLoading || !isOnline || !manualLat.trim() || !manualLng.trim()}
                      className="min-h-10 rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
                    >
                      Cek Titik
                    </button>
                  </form>
                </div>
              </div>
            </CollapsibleCard>
          </div>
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
        onExitSimulation={
          simulationActive
            ? handleExitSimulation
            : poskoSimActive
              ? handleClearPoskoSimulation
              : undefined
        }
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
        {/* Toast feedback aksi rute lokal (z-40 di atas peta & drawer) */}
        {avoidToast && (
          <div
            role="status"
            aria-live="polite"
            className="ui-popover-enter pointer-events-auto fixed top-16 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-slate-950/95 px-4 py-2 text-xs font-semibold text-white shadow-xl ring-1 ring-white/15"
          >
            <Route className="h-3.5 w-3.5 shrink-0 text-sky-300" strokeWidth={2.2} aria-hidden="true" />
            <span className="truncate">{avoidToast}</span>
            <button
              type="button"
              onClick={() => setAvoidToast(null)}
              aria-label="Tutup notifikasi rute"
              className="ml-1 rounded-full p-0.5 text-slate-300 hover:bg-white/15 hover:text-white"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        )}

        <section
          aria-label="Peta Bahaya dan Rute LokaSiaga"
          className="relative isolate z-0 h-full w-full overflow-hidden lg:w-[62%]"
        >
          <HazardMap
            assets={mapAssets}
            shelters={mapShelters}
            selectedShelterId={selectedShelterId}
            onSelectShelter={handleSelectShelter}
            nationalAssets={mapNationalAssets}
            nationalHotspots={nationalHotspots}
            activeRegionId={activeRegionId}
            onSelectRegion={handleSelectRegion}
            onSelectMapEvent={handleSelectMapEvent}
            onSelectSearchLocation={handleSelectSearchLocation}
            semeruStatusText={officialSummary.statusText}
            selectedAssetId={selectedAssetId}
            hoveredAssetId={hoveredAssetId}
            onSelectAsset={handleSelectAsset}
            localAvoidedAssetIds={localAvoidedAssetIds}
            onToggleLocalAvoidAsset={handleToggleLocalAvoidAsset}
            onOpenPhotoGallery={handleOpenPhotoGallery}
            canUploadPhoto={Boolean(officer)}
            onOfficerUploadPhoto={openOfficer}
            suppressPopups={isMobileViewport && sheetSnap === "full"}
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
            isLiveGpsActive={publicGps.active}
            traveledCoordinates={traveledCoordinates}
            hazardFilter={hazardFilter}
            nationalHazards={nationalHazards}
            focusTarget={focusTarget}
          />
        </section>

        <aside
          aria-label="Panel Operasional LokaSiaga"
          className={`absolute inset-x-0 bottom-0 z-30 flex min-h-0 flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white shadow-[0_-10px_30px_rgba(15,23,42,0.14)] transition-[height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] lg:static lg:inset-auto lg:z-10 lg:h-full lg:w-[38%] lg:rounded-none lg:border-t-0 lg:border-l lg:border-slate-200/80 lg:shadow-none ${sheetHeightClass}`}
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
                    {activeHotspotObj ? `${activeHotspotObj.name} · ` : isSemeruRegion ? "G. Semeru · " : "Indonesia · "}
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
      <FieldPhotoLightbox
        asset={photoGalleryAsset}
        initialIndex={photoGallery?.index ?? 0}
        canUpload={Boolean(officer)}
        onClose={() => setPhotoGallery(null)}
        onUploadPhoto={openOfficer}
      />
      <div ref={printRoot} className="print-only">
        {brief && <PrintableBrief brief={brief} shareUrl={buildShareDeepLinkUrl("posko")} />}
      </div>
    </div>
  );
}
