"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Globe2,
  Layers,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Navigation,
  Radar,
  Route,
  Search,
  Tent,
  X,
} from "lucide-react";
import semeruGraphRaw from "../../data/semeru_graph.json";
import hazardZonesRaw from "../../data/hazard_zones_semeru.json";
import nationalRoadGeometriesRaw from "../../data/national-road-geometries.json";
import nationalVillagesRaw from "../../data/national-hotspot-villages.json";
import { getGeologicalHazardProfile } from "@/lib/hazard-profiles";
import type { GeocodeResultItem } from "@/lib/geocode-client";
import { resolveAssetFieldPhotos } from "./FieldPhotoGallery";
import type {
  AppMode,
  AssetSector,
  NationalHazardFilter,
  NationalHazardsSnapshot,
  NationalHotspotSummary,
  PriorityAssetItem,
  RoutePayload,
  ShelterItem,
  UserGpsPosition,
} from "./types";

export const SEMERU_REGION_ID = "volcano_SMR";

export interface HazardMapProps {
  assets: PriorityAssetItem[];
  /** Titik Pengungsian & Titik Kumpul Aman wilayah aktif */
  shelters?: ShelterItem[];
  selectedShelterId?: string | null;
  onSelectShelter?: (shelter: ShelterItem) => void;
  /** Fasilitas vital di sekitar titik bahaya MAGMA seluruh Indonesia (tampil saat zoom >= 9 / wilayah aktif) */
  nationalAssets?: PriorityAssetItem[];
  /** Ringkasan hotspot MAGMA seluruh Indonesia */
  nationalHotspots?: NationalHotspotSummary[];
  /** ID wilayah bencana aktif tunggal: null = Seluruh Indonesia, "volcano_SMR" = G. Semeru, atau ID hotspot MAGMA */
  activeRegionId?: string | null;
  onSelectRegion?: (regionId: string | null) => void;
  /** Dipanggil saat pengguna mengklik titik bencana MAGMA di peta (termasuk gunung Level I / gempa / longsor di luar 48 hotspot pre-build) agar Tab Observasi selalu langsung mengikuti lokasi yang diklik */
  onSelectMapEvent?: (event: NationalHotspotSummary) => void;
  /** Dipanggil saat pengguna memilih lokasi/kecamatan/kota dari bar pencarian nasional peta */
  onSelectSearchLocation?: (item: GeocodeResultItem) => void;
  /** Label status resmi G. Semeru untuk daftar Quick-Jump Wilayah Aktif */
  semeruStatusText?: string | null;
  selectedAssetId: string | null;
  hoveredAssetId?: string | null;
  onSelectAsset: (asset: PriorityAssetItem) => void;
  /** Daftar asset_id ruas jalan/jembatan yang dihindari secara lokal pada sesi warga */
  localAvoidedAssetIds?: string[];
  /** Toggle penghindaran ruas jalan/jembatan di sesi lokal langsung dari card fasilitas peta */
  onToggleLocalAvoidAsset?: (asset: PriorityAssetItem) => void;
  /** Buka modal Lightbox galeri foto lapangan untuk aset tertentu */
  onOpenPhotoGallery?: (asset: PriorityAssetItem, startIndex: number) => void;
  /** HANYA true bila Petugas Posko sudah login (Pasal 7.1: NOL tombol upload publik/warga) */
  canUploadPhoto?: boolean;
  onOfficerUploadPhoto?: (asset: PriorityAssetItem) => void;
  /** Tutup popup aktif bila mobile bottom-sheet dibuka penuh agar nol overlap */
  suppressPopups?: boolean;
  onClearRoute?: () => void;
  activeRoute: RoutePayload | null;
  disruptedAssetIds: string[];
  highlightedPoint?: { lat: number; lng: number; label: string } | null;
  /** "posko" mengunci kamera 2D datar (pitch: 0); "public" mengaktifkan Mode Navigasi 3D & radar GPS */
  mode?: AppMode;
  /** Posisi warga (simulasi Sprint 4 atau live navigator.geolocation.watchPosition Sprint 5) */
  userPosition?: UserGpsPosition | null;
  /** Kendali status Mode Navigasi 3D (khusus mode "public") */
  navigation3D?: boolean;
  onToggleNavigation3D?: (enabled: boolean) => void;
  /** True saat animasi Simulasi Jalan Keluar aktif agar kamera mengikuti mulus tanpa memutar peta liar */
  isNavigatingExit?: boolean;
  /** True saat GPS live (watchPosition) aktif di Mode Warga agar kamera otomatis mengikuti posisi user secara real-time */
  isLiveGpsActive?: boolean;
  /** Koordinat jejak rute yang sudah dilalui (ditampilkan hijau aman di belakang marker radar) */
  traveledCoordinates?: [number, number][] | null;
  /** Filter 4 bencana geologi di peta */
  hazardFilter?: NationalHazardFilter;
  /** Data 4 bencana geologi seluruh Indonesia dari cache /api/magma/overview */
  nationalHazards?: NationalHazardsSnapshot | null;
  /** Fokus kamera ke titik nasional tertentu (mis. cek lokasi warga di luar Semeru) */
  focusTarget?: { lat: number; lng: number; zoom?: number; nonce: number } | null;
}

type BasemapMode = "osm_crisp" | "osm_muted";

interface GraphNodeEntry {
  lat: number;
  lng: number;
  name: string;
  nodeType: string;
}

interface GraphEdgeEntry {
  from: string;
  to: string;
  weightKm: number;
  roadName: string;
  assetId: string | null;
  isLaharPath: boolean;
  indga: number;
  geometry?: number[][];
}

interface VillageEntry {
  id: string;
  name: string;
  lat: number;
  lng: number;
  population: number;
}

interface HazardZoneEntry {
  id: string;
  name: string;
  hazardType: string;
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  indga: number;
  severity: string;
  description?: string;
  polygon?: number[][];
}

interface NationalMapVillage {
  id: string;
  name: string;
  lat: number;
  lng: number;
  hotspot_id: string;
  hotspot_hazard_type: "volcano" | "quake" | "tsunami" | "landslide";
}

const NATIONAL_MAP_VILLAGES: NationalMapVillage[] = (
  (nationalVillagesRaw as unknown as { villages?: NationalMapVillage[] })?.villages ?? []
);

// Frame Nasional Indonesia & Koridor Detail Semeru - Lumajang - Malang
const INDONESIA_BOUNDS: [[number, number], [number, number]] = [
  [94.8, -11.2],
  [141.2, 6.2],
];
const CORRIDOR_BOUNDS: [[number, number], [number, number]] = [
  [112.56, -8.32],
  [113.36, -7.73],
];
const SEMERU_CENTER: [number, number] = [112.96, -8.13];
const SEMERU_SUMMIT: [number, number] = [112.92, -8.108];
const DEFAULT_ZOOM = 9.9;

// Perspektif 3D diorama taktis yang nyaman di mata:
// - pitch 45° memberi kedalaman 3D jelas tanpa mendistorsi label OSM di cakrawala
// - zoom 13.6 menjaga konteks jalan, desa sekitar, dan batas zona bahaya tetap terbaca
// - bearing lembut (maks ±18° dari Utara) menjaga semua nama jalan & desa tetap tegak, anti-pusing
const NAV_3D_PITCH = 45;
const NAV_3D_ZOOM = 13.6;

const OSM_TILES = [
  "https://a.tile.openstreetmap.org/{z}/{x}/{y}.png",
  "https://b.tile.openstreetmap.org/{z}/{x}/{y}.png",
  "https://c.tile.openstreetmap.org/{z}/{x}/{y}.png",
];

const PVMBG_WMS_LAYER = process.env.NEXT_PUBLIC_PVMBG_WMS_LAYER || "stakeholder_pvmbg:Jabar_Zonasi";

// Melalui proxy same-origin /api/media/wms (anti-SSRF allowlist vsi.esdm.go.id + atasi CORS browser
// + pakai format resmi GeoWebCache version=1.1.1 & tiled=true & workspace:layer)
const PVMBG_WMS_TILES = [
  `/api/media/wms?layers=${encodeURIComponent(PVMBG_WMS_LAYER)}&bbox={bbox-epsg-3857}&width=256&height=256`,
];

const graphNodes = semeruGraphRaw.nodes as Record<string, GraphNodeEntry>;
const graphEdges = semeruGraphRaw.edges as GraphEdgeEntry[];
const corridorVillages = semeruGraphRaw.villages as VillageEntry[];
const hazardZones = hazardZonesRaw.zones as HazardZoneEntry[];
const corridorRoutableAssetIds = new Set<string>(
  graphEdges.map((edge) => edge.assetId).filter((id): id is string => Boolean(id)),
);

/**
 * Hitung sudut pandang 3D yang lembut & ramah mata (maks ±18° dari Utara)
 * agar perspektif condong ke arah jalur keluar namun seluruh label peta OSM tetap tegak terbaca.
 */
function computeComfortBearing(coords: [number, number][] | undefined): number {
  if (!coords || coords.length < 2) return 0;
  const start = coords[0];
  const end = coords[Math.min(coords.length - 1, Math.max(1, Math.floor(coords.length * 0.45)))];
  const dx = end[0] - start[0];
  // Condong tipis ke arah tujuan (timur -> +14°, barat -> -14°) tanpa pernah membalik peta
  if (Math.abs(dx) < 0.004) return 0;
  return dx > 0 ? 14 : -14;
}

function buildHazardZonesGeoJson(): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: hazardZones
      .filter((z) => Array.isArray(z.polygon) && z.polygon.length >= 4)
      .map((z) => ({
        type: "Feature",
        properties: {
          id: z.id,
          name: z.name,
          hazardType: z.hazardType,
          severity: z.severity,
          indga: z.indga,
          radiusKm: z.radiusKm,
        },
        geometry: {
          type: "Polygon",
          coordinates: [z.polygon as number[][]],
        },
      })),
  };
}

const nationalRoadEdges = (
  (nationalRoadGeometriesRaw as unknown as {
    edges?: Record<string, { d: number; c: [number, number][] }>;
  })?.edges ?? {}
) as Record<string, { d: number; c: [number, number][] }>;

function buildCorridorGeoJson(
  disruptedSet: Set<string>,
  nationalHotspots: NationalHotspotSummary[] = [],
  nationalAssets: PriorityAssetItem[] = [],
): {
  normal: GeoJSON.FeatureCollection;
  disrupted: GeoJSON.FeatureCollection;
} {
  const normalFeatures: GeoJSON.Feature[] = [];
  const disruptedFeatures: GeoJSON.Feature[] = [];

  // 1. Koridor G. Semeru (graf jalan penuh)
  for (const edge of graphEdges) {
    const fromNode = graphNodes[edge.from];
    const toNode = graphNodes[edge.to];
    if (!fromNode || !toNode) continue;

    const isDisrupted =
      edge.isLaharPath ||
      edge.indga >= 3 ||
      (edge.assetId !== null && disruptedSet.has(edge.assetId));

    const coords =
      Array.isArray(edge.geometry) && edge.geometry.length >= 2
        ? edge.geometry
        : [
            [fromNode.lng, fromNode.lat],
            [toNode.lng, toNode.lat],
          ];

    const feature: GeoJSON.Feature = {
      type: "Feature",
      properties: {
        roadName: edge.roadName,
        assetId: edge.assetId ?? "",
        isLaharPath: edge.isLaharPath,
        weightKm: edge.weightKm,
      },
      geometry: {
        type: "LineString",
        coordinates: coords,
      },
    };

    if (isDisrupted) {
      disruptedFeatures.push(feature);
    } else {
      normalFeatures.push(feature);
    }
  }

  // 2. Koridor jalan asli OpenStreetMap (OSRM pre-snapped) untuk SEMUA wilayah bencana nasional secara merata
  if (nationalHotspots.length > 0) {
    const hotspotById = new Map(nationalHotspots.map((h) => [h.id, h]));
    const hotspotIdByAssetId = new Map<string, string>();
    const p1BridgeOrAvoidedSet = new Set<string>(disruptedSet);
    for (const a of nationalAssets) {
      if (a.hotspot_id) hotspotIdByAssetId.set(a.asset_id, a.hotspot_id);
      if (a.priority === "P1" && a.sector === "pu_bridge") {
        p1BridgeOrAvoidedSet.add(a.asset_id);
      }
    }

    const disruptedCounts = new Map<string, number>();
    const normalCounts = new Map<string, number>();

    for (const [edgeKey, edgeData] of Object.entries(nationalRoadEdges)) {
      if (!Array.isArray(edgeData?.c) || edgeData.c.length < 2) continue;
      const [idA, idB] = edgeKey.split("|");
      let hsId = hotspotIdByAssetId.get(idA) ?? hotspotIdByAssetId.get(idB);
      if (!hsId) {
        const prefixMatch = edgeKey.match(/(?:volcano|quake|landslide|tsunami)_[A-Za-z0-9]+/);
        if (prefixMatch) hsId = prefixMatch[0];
      }
      if (!hsId) continue;
      const hs = hotspotById.get(hsId);
      if (!hs) continue;

      const isHubEdge = idA.startsWith("hub_") || idB.startsWith("hub_");
      const coreRadiusKm =
        hs.hazard_type === "volcano"
          ? hs.severity_level >= 4
            ? 7.0
            : hs.severity_level === 3
              ? 5.0
              : 3.5
          : hs.hazard_type === "landslide"
            ? 3.2
            : 11.0;

      const midPt = edgeData.c[Math.floor(edgeData.c.length / 2)];
      const startPt = edgeData.c[0];
      const endPt = edgeData.c[edgeData.c.length - 1];
      const touchesCore =
        haversineKmMap(midPt[1], midPt[0], hs.lat, hs.lng) <= coreRadiusKm * 1.15 ||
        haversineKmMap(startPt[1], startPt[0], hs.lat, hs.lng) <= coreRadiusKm ||
        haversineKmMap(endPt[1], endPt[0], hs.lat, hs.lng) <= coreRadiusKm;

      const isDisrupted =
        !isHubEdge &&
        (p1BridgeOrAvoidedSet.has(idA) || p1BridgeOrAvoidedSet.has(idB) || touchesCore);

      const feature: GeoJSON.Feature = {
        type: "Feature",
        properties: {
          roadName: hs.name,
          hotspotId: hs.id,
          assetId: idA,
          isLaharPath: isDisrupted,
          weightKm: edgeData.d,
        },
        geometry: {
          type: "LineString",
          coordinates: edgeData.c,
        },
      };

      if (isDisrupted) {
        const cur = disruptedCounts.get(hs.id) ?? 0;
        if (cur < 6) {
          disruptedFeatures.push(feature);
          disruptedCounts.set(hs.id, cur + 1);
        }
      } else {
        const cur = normalCounts.get(hs.id) ?? 0;
        if (cur < 12) {
          normalFeatures.push(feature);
          normalCounts.set(hs.id, cur + 1);
        }
      }
    }
  }

  return {
    normal: { type: "FeatureCollection", features: normalFeatures },
    disrupted: { type: "FeatureCollection", features: disruptedFeatures },
  };
}

function buildRouteGeoJson(route: RoutePayload | null): GeoJSON.FeatureCollection {
  if (!route?.reachable || !route.geojson) {
    return { type: "FeatureCollection", features: [] };
  }
  return {
    type: "FeatureCollection",
    features: [route.geojson as unknown as GeoJSON.Feature],
  };
}

function buildTraveledGeoJson(coords: [number, number][] | null | undefined): GeoJSON.FeatureCollection {
  if (!coords || coords.length < 2) {
    return { type: "FeatureCollection", features: [] };
  }
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: coords,
        },
      },
    ],
  };
}

function buildNationalVolcanoesGeoJson(snapshot: NationalHazardsSnapshot | null | undefined): GeoJSON.FeatureCollection {
  if (!snapshot?.volcanoes.length) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: snapshot.volcanoes.map((v) => ({
      type: "Feature",
      properties: {
        code: v.code,
        name: v.name,
        level: v.level,
        statusText: v.statusText,
        elevation: v.elevation ?? 0,
        releasedAt: v.releasedAt ?? "",
        recommendation: v.recommendation ?? "",
        vonaCode: v.activeVona?.code ?? "",
        vonaDesc: v.activeVona?.description ?? "",
      },
      geometry: { type: "Point", coordinates: [v.lng, v.lat] },
    })),
  };
}

function buildNationalEarthquakesGeoJson(snapshot: NationalHazardsSnapshot | null | undefined): GeoJSON.FeatureCollection {
  if (!snapshot?.earthquakes.length) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: snapshot.earthquakes
      .filter((eq) => eq.lat !== null && eq.lng !== null)
      .map((eq) => ({
        type: "Feature",
        properties: {
          id: eq.id,
          title: eq.title,
          magnitude: eq.magnitude ?? 0,
          depthKm: eq.depthKm ?? 0,
          location: eq.location,
          nearestCity: eq.nearestCity ?? eq.location,
          datetime: eq.datetime ?? "",
          tsunamiPotential: eq.tsunamiPotential,
          recommendation: eq.recommendation ?? "",
        },
        geometry: { type: "Point", coordinates: [eq.lng as number, eq.lat as number] },
      })),
  };
}

function buildNationalLandslidesGeoJson(snapshot: NationalHazardsSnapshot | null | undefined): GeoJSON.FeatureCollection {
  if (!snapshot?.groundMovements.length) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: snapshot.groundMovements
      .filter((gm) => gm.lat !== null && gm.lng !== null)
      .map((gm) => ({
        type: "Feature",
        properties: {
          id: gm.id,
          title: gm.title,
          province: gm.province ?? "",
          regency: gm.regency ?? "",
          district: gm.district ?? "",
          datetime: gm.datetime ?? "",
          vulnerability: gm.vulnerability ?? "",
          recommendation: gm.recommendation ?? "",
        },
        geometry: { type: "Point", coordinates: [gm.lng as number, gm.lat as number] },
      })),
  };
}

function buildNationalEventPopupNode(
  badgeLabel: string,
  badgeBg: string,
  badgeFg: string,
  titleText: string,
  subtitleText: string,
  extraBadges: Array<{ text: string; bg: string; fg: string }>,
  verbatimText: string,
): HTMLElement {
  const root = document.createElement("div");
  root.style.minWidth = "235px";
  root.style.maxWidth = "290px";

  const topRow = document.createElement("div");
  topRow.style.display = "flex";
  topRow.style.flexWrap = "wrap";
  topRow.style.alignItems = "center";
  topRow.style.gap = "6px";
  topRow.style.minHeight = "24px";
  topRow.style.paddingRight = "36px";

  const mainBadge = document.createElement("span");
  mainBadge.textContent = badgeLabel;
  mainBadge.style.backgroundColor = badgeBg;
  mainBadge.style.color = badgeFg;
  mainBadge.style.fontSize = "10.5px";
  mainBadge.style.fontWeight = "700";
  mainBadge.style.padding = "2px 8px";
  mainBadge.style.borderRadius = "9999px";
  topRow.appendChild(mainBadge);

  for (const extra of extraBadges) {
    const b = document.createElement("span");
    b.textContent = extra.text;
    b.style.backgroundColor = extra.bg;
    b.style.color = extra.fg;
    b.style.fontSize = "10px";
    b.style.fontWeight = "700";
    b.style.padding = "2px 7px";
    b.style.borderRadius = "9999px";
    topRow.appendChild(b);
  }

  const title = document.createElement("p");
  title.textContent = titleText;
  title.style.margin = "8px 0 3px";
  title.style.fontSize = "13px";
  title.style.fontWeight = "700";
  title.style.lineHeight = "1.35";
  title.style.color = "#0F172A";

  const sub = document.createElement("p");
  sub.textContent = subtitleText;
  sub.style.margin = "0";
  sub.style.fontSize = "11px";
  sub.style.color = "#475569";

  root.append(topRow, title, sub);

  if (verbatimText) {
    const recBox = document.createElement("div");
    recBox.style.marginTop = "8px";
    recBox.style.paddingTop = "6px";
    recBox.style.borderTop = "1px solid #E2E8F0";

    const recLabel = document.createElement("p");
    recLabel.textContent = "Rekomendasi resmi PVMBG (utuh):";
    recLabel.style.margin = "0 0 3px";
    recLabel.style.fontSize = "10px";
    recLabel.style.fontWeight = "700";
    recLabel.style.color = "#64748B";

    const recBody = document.createElement("p");
    recBody.textContent = verbatimText;
    recBody.style.margin = "0";
    recBody.style.maxHeight = "120px";
    recBody.style.overflowY = "auto";
    recBody.style.whiteSpace = "pre-line";
    recBody.style.fontSize = "11px";
    recBody.style.lineHeight = "1.4";
    recBody.style.color = "#1E293B";

    recBox.append(recLabel, recBody);
    root.appendChild(recBox);
  }

  const src = document.createElement("p");
  src.textContent = "Sumber: MAGMA Indonesia, PVMBG";
  src.style.margin = "7px 0 0";
  src.style.fontSize = "10px";
  src.style.color = "#64748B";
  root.appendChild(src);

  return root;
}

function createSectorSvg(sector: AssetSector, assetId: string, facilityType?: string | null, assetName?: string | null): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const lowerName = (assetName ?? "").toLowerCase();
  const paths: string[] = [];
  if (sector === "pu_bridge") {
    paths.push("M3 15h18", "M5 15V9", "M19 15V9", "M5 12c3.5-4 10.5-4 14 0", "M9 15v-3", "M15 15v-3");
  } else if (sector === "health_facility") {
    paths.push("M12 5v14", "M5 12h14");
  } else if (sector === "pln_substation") {
    paths.push("M13 2L4 14h7l-1 8 9-12h-7l1-8z");
  } else if (sector === "evacuation_point") {
    paths.push("M12 3 4 7v5c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V7l-8-4z", "M9.5 12.2 11.2 14l3.5-3.8");
  } else if (facilityType === "airport" || assetId.includes("bandara") || lowerName.includes("bandara")) {
    paths.push(
      "M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z",
    );
  } else if (facilityType === "ferry_port" || lowerName.includes("pelabuhan") || lowerName.includes("dermaga")) {
    paths.push("M12 5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z", "M12 5v16", "M5 12H2a10 10 0 0 0 20 0h-3");
  } else {
    paths.push(
      "M8 3h8a4 4 0 0 1 4 4v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a4 4 0 0 1 4-4z",
      "M4 11h16",
      "M8 17l-2 4",
      "M16 17l2 4",
    );
  }

  for (const d of paths) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

function createRadarMarkerElements(): {
  root: HTMLDivElement;
  arrowSvg: SVGSVGElement;
  labelRoot: HTMLDivElement;
  labelDot: HTMLSpanElement;
  labelText: HTMLSpanElement;
} {
  const root = document.createElement("div");
  root.className = "gps-radar-root";

  const ring1 = document.createElement("span");
  ring1.className = "gps-radar-ring";
  const ring2 = document.createElement("span");
  ring2.className = "gps-radar-ring gps-radar-ring-delayed";

  const core = document.createElement("div");
  core.className = "gps-radar-core";

  const ns = "http://www.w3.org/2000/svg";
  const arrowSvg = document.createElementNS(ns, "svg");
  arrowSvg.setAttribute("viewBox", "0 0 24 24");
  arrowSvg.setAttribute("width", "13");
  arrowSvg.setAttribute("height", "13");
  arrowSvg.setAttribute("fill", "currentColor");
  arrowSvg.setAttribute("aria-hidden", "true");
  arrowSvg.style.transition = "transform 180ms ease-out";
  const arrowPath = document.createElementNS(ns, "path");
  arrowPath.setAttribute("d", "M12 2.5 19.5 19.5 12 16 4.5 19.5 12 2.5Z");
  arrowSvg.appendChild(arrowPath);

  core.appendChild(arrowSvg);
  root.append(ring1, ring2, core);

  const labelRoot = document.createElement("div");
  labelRoot.className =
    "pointer-events-none flex items-center gap-1.5 rounded-xs border border-slate-700 bg-slate-900/94 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white shadow-md whitespace-nowrap";
  const labelDot = document.createElement("span");
  labelDot.className = "h-2 w-2 shrink-0 rounded-full bg-blue-400";
  const labelText = document.createElement("span");
  labelText.textContent = "POSISI WARGA";
  labelRoot.append(labelDot, labelText);

  return { root, arrowSvg, labelRoot, labelDot, labelText };
}

function markerStyle(
  asset: PriorityAssetItem,
  isSelected: boolean,
  isHovered: boolean,
): {
  bg: string;
  fg: string;
  iconColor: string;
  border: string;
  shadow: string;
  showScore: boolean;
  label: string;
} {
  if (isSelected || isHovered) {
    return {
      bg: "#0F172A",
      fg: "#FFFFFF",
      iconColor: asset.priority === "P1" || asset.inspection_status === "ditutup" ? "#F87171" : "#93C5FD",
      border: "2px solid #FFFFFF",
      shadow: "0 8px 22px rgba(15,23,42,0.34), 0 2px 6px rgba(15,23,42,0.2)",
      showScore: true,
      label: asset.inspection_status === "ditutup" ? "DITUTUP" : `${asset.total_score}`,
    };
  }
  if (asset.inspection_status === "ditutup") {
    return {
      bg: "#991B1B",
      fg: "#FFFFFF",
      iconColor: "#FFFFFF",
      border: "2px solid #FFFFFF",
      shadow: "0 4px 12px rgba(153,27,27,0.35)",
      showScore: true,
      label: "TUTUP",
    };
  }
  if (asset.priority === "P1") {
    return {
      bg: "#DC2626",
      fg: "#FFFFFF",
      iconColor: "#FFFFFF",
      border: "2px solid #FFFFFF",
      shadow: "0 4px 14px rgba(220,38,38,0.36)",
      showScore: true,
      label: `P1 · ${asset.total_score}`,
    };
  }
  if (asset.inspection_status === "aman") {
    return {
      bg: "#FFFFFF",
      fg: "#15803D",
      iconColor: "#15803D",
      border: "1.5px solid rgba(21,128,61,0.35)",
      shadow: "0 2px 8px rgba(15,23,42,0.16)",
      showScore: false,
      label: "",
    };
  }
  if (asset.priority === "P2") {
    return {
      bg: "#FFFFFF",
      fg: "#0F172A",
      iconColor: "#D97706",
      border: "1px solid rgba(15,23,42,0.14)",
      shadow: "0 2px 10px rgba(15,23,42,0.16)",
      showScore: true,
      label: `${asset.total_score}`,
    };
  }
  return {
    bg: "#FFFFFF",
    fg: "#1E40AF",
    iconColor: "#2563EB",
    border: "1px solid rgba(15,23,42,0.14)",
    shadow: "0 2px 8px rgba(15,23,42,0.14)",
    showScore: false,
    label: "",
  };
}

interface PopupActions {
  canAvoidLocally: boolean;
  isLocallyAvoided: boolean;
  onToggleAvoid?: (asset: PriorityAssetItem) => void;
  onOpenPhotoGallery?: (asset: PriorityAssetItem, startIndex: number) => void;
  canUploadPhoto: boolean;
  onOfficerUploadPhoto?: (asset: PriorityAssetItem) => void;
}

function buildPopupNode(asset: PriorityAssetItem, actions: PopupActions): HTMLElement {
  const isRadiusMode = asset.analysis_mode === "hazard_radius";
  const root = document.createElement("div");
  root.style.width = "100%";
  root.style.minWidth = "224px";
  root.style.maxWidth = "276px";
  root.style.maxHeight = "min(330px, 48vh)";
  root.style.overflowY = "auto";
  root.style.boxSizing = "border-box";

  // Header bebas overlap: maxWidth popup 312px + paddingRight 32px menjaga skor selalu rapi di kiri tombol tutup X
  const topRow = document.createElement("div");
  topRow.style.display = "flex";
  topRow.style.alignItems = "center";
  topRow.style.justifyContent = "space-between";
  topRow.style.gap = "8px";
  topRow.style.minHeight = "24px";
  topRow.style.paddingRight = "32px";

  const badge = document.createElement("span");
  const isClosed = asset.inspection_status === "ditutup";
  const isSafe = asset.inspection_status === "aman";
  badge.textContent = isClosed
    ? `${asset.priority} · Ditutup`
    : isSafe
      ? `${asset.priority} · Aman`
      : asset.priority === "P1"
        ? "P1 · Prioritas Utama"
        : asset.priority === "P2"
          ? "P2 · Menengah"
          : "P3 · Pantau";
  badge.style.backgroundColor = isClosed || asset.priority === "P1"
    ? "#FEF2F2"
    : isSafe
      ? "#F0FDF4"
      : asset.priority === "P2"
        ? "#FFF7ED"
        : "#F1F5F9";
  badge.style.color = isClosed || asset.priority === "P1"
    ? "#B91C1C"
    : isSafe
      ? "#15803D"
      : asset.priority === "P2"
        ? "#C2410C"
        : "#334155";
  badge.style.fontSize = "10.5px";
  badge.style.fontWeight = "600";
  badge.style.padding = "2px 8px";
  badge.style.borderRadius = "9999px";
  badge.style.whiteSpace = "nowrap";
  topRow.appendChild(badge);

  const score = document.createElement("span");
  score.textContent = `${asset.total_score}/100`;
  score.className = "mono-num";
  score.style.fontSize = "12px";
  score.style.fontWeight = "700";
  score.style.color = "#0F172A";
  score.style.flexShrink = "0";
  score.style.whiteSpace = "nowrap";
  topRow.appendChild(score);

  const title = document.createElement("p");
  title.textContent = asset.name;
  title.style.margin = "6px 0 3px";
  title.style.fontSize = "13.5px";
  title.style.fontWeight = "600";
  title.style.letterSpacing = "-0.01em";
  title.style.lineHeight = "1.35";
  title.style.color = "#0F172A";

  const popLine = document.createElement("p");
  popLine.textContent = isRadiusMode
    ? `Radius Bahaya MAGMA · ${asset.distance_to_hazard_km !== null && asset.distance_to_hazard_km !== undefined ? `${asset.distance_to_hazard_km.toFixed(1)} km` : "≤15 km"} dari ${asset.hotspot_name ?? "titik bahaya"}`
    : `Graf Jalan Penuh · ${asset.dependent_pop.toLocaleString("id-ID")} jiwa · ${asset.dependent_villages.length} desa`;
  popLine.style.margin = "0";
  popLine.style.fontSize = "11px";
  popLine.style.color = "#475569";

  root.append(topRow, title, popLine);

  // Aksi kontekstual langsung di card lokasi (khusus jembatan / ruas koridor Semeru)
  if (actions.canAvoidLocally && actions.onToggleAvoid) {
    const avoidWrap = document.createElement("div");
    avoidWrap.style.marginTop = "8px";
    avoidWrap.style.paddingTop = "8px";
    avoidWrap.style.borderTop = "1px solid #E2E8F0";

    if (actions.isLocallyAvoided) {
      const avoidRow = document.createElement("div");
      avoidRow.style.display = "flex";
      avoidRow.style.alignItems = "center";
      avoidRow.style.justifyContent = "space-between";
      avoidRow.style.gap = "6px";
      avoidRow.style.flexWrap = "wrap";

      const avoidedBadge = document.createElement("span");
      avoidedBadge.textContent = "Dihindari di Rute Kamu";
      avoidedBadge.style.backgroundColor = "#FEF2F2";
      avoidedBadge.style.color = "#B91C1C";
      avoidedBadge.style.border = "1px solid #FECACA";
      avoidedBadge.style.fontSize = "10.5px";
      avoidedBadge.style.fontWeight = "700";
      avoidedBadge.style.padding = "3px 8px";
      avoidedBadge.style.borderRadius = "9999px";

      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.textContent = "Batalkan / Pakai Lagi";
      undoBtn.style.backgroundColor = "#F1F5F9";
      undoBtn.style.color = "#0F172A";
      undoBtn.style.border = "1px solid #CBD5E1";
      undoBtn.style.fontSize = "11px";
      undoBtn.style.fontWeight = "600";
      undoBtn.style.padding = "5px 10px";
      undoBtn.style.borderRadius = "8px";
      undoBtn.style.cursor = "pointer";
      undoBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        actions.onToggleAvoid?.(asset);
      });

      avoidRow.append(avoidedBadge, undoBtn);
      avoidWrap.appendChild(avoidRow);
    } else {
      const avoidBtn = document.createElement("button");
      avoidBtn.type = "button";
      avoidBtn.textContent = "Jalur Ini Terputus? Cari Rute Lain";
      avoidBtn.style.width = "100%";
      avoidBtn.style.backgroundColor = "#FFFFFF";
      avoidBtn.style.color = "#0F172A";
      avoidBtn.style.border = "1px solid #E2E8F0";
      avoidBtn.style.borderLeft = "3px solid #DC2626";
      avoidBtn.style.fontSize = "11.5px";
      avoidBtn.style.fontWeight = "600";
      avoidBtn.style.padding = "7px 10px";
      avoidBtn.style.borderRadius = "8px";
      avoidBtn.style.cursor = "pointer";
      avoidBtn.style.textAlign = "center";
      avoidBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        actions.onToggleAvoid?.(asset);
      });
      avoidWrap.appendChild(avoidBtn);
    }

    root.appendChild(avoidWrap);
  }

  // Album Mini Foto Kondisi Lapangan: tampil di popup HANYA jika ada foto nyata atau petugas login (nol kotak kosong menumpuk di peta)
  const fieldPhotos = resolveAssetFieldPhotos(asset);
  const canOfficerUploadHere = Boolean(actions.canUploadPhoto && !isRadiusMode && actions.onOfficerUploadPhoto);
  if (fieldPhotos.length > 0 || canOfficerUploadHere) {
    const photoBox = document.createElement("div");
    photoBox.style.marginTop = "8px";
    photoBox.style.paddingTop = "7px";
    photoBox.style.borderTop = "1px solid #E2E8F0";

    const photoHeader = document.createElement("div");
    photoHeader.style.display = "flex";
    photoHeader.style.alignItems = "center";
    photoHeader.style.justifyContent = "space-between";
    photoHeader.style.gap = "6px";
    photoHeader.style.marginBottom = fieldPhotos.length > 0 ? "5px" : "0";

    const photoTitle = document.createElement("p");
    photoTitle.textContent =
      fieldPhotos.length > 0 ? `Foto Lapangan (${fieldPhotos.length})` : "Foto Lapangan";
    photoTitle.style.margin = "0";
    photoTitle.style.fontSize = "10.5px";
    photoTitle.style.fontWeight = "600";
    photoTitle.style.color = "#475569";
    photoHeader.appendChild(photoTitle);

    if (canOfficerUploadHere) {
      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.textContent = "+ Tambah Foto";
      upBtn.style.backgroundColor = "#0F172A";
      upBtn.style.color = "#FFFFFF";
      upBtn.style.border = "none";
      upBtn.style.fontSize = "10px";
      upBtn.style.fontWeight = "600";
      upBtn.style.padding = "2px 8px";
      upBtn.style.borderRadius = "9999px";
      upBtn.style.cursor = "pointer";
      upBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        actions.onOfficerUploadPhoto?.(asset);
      });
      photoHeader.appendChild(upBtn);
    }

    photoBox.appendChild(photoHeader);

    if (fieldPhotos.length > 0) {
      const strip = document.createElement("div");
      strip.style.display = "grid";
      strip.style.gridTemplateColumns = "repeat(3, minmax(0, 1fr))";
      strip.style.gap = "5px";
      const maxThumbs = 3;
      const overflow = Math.max(0, fieldPhotos.length - maxThumbs);
      fieldPhotos.slice(0, maxThumbs).forEach((photo, idx) => {
        const thumbBtn = document.createElement("button");
        thumbBtn.type = "button";
        thumbBtn.setAttribute("aria-label", `Buka foto lapangan ${idx + 1} dari ${fieldPhotos.length}`);
        thumbBtn.style.position = "relative";
        thumbBtn.style.aspectRatio = "4 / 3";
        thumbBtn.style.overflow = "hidden";
        thumbBtn.style.borderRadius = "7px";
        thumbBtn.style.border = "1px solid #CBD5E1";
        thumbBtn.style.padding = "0";
        thumbBtn.style.backgroundColor = "#F1F5F9";
        thumbBtn.style.cursor = "pointer";

        const img = document.createElement("img");
        img.src = photo.url;
        img.alt = `Foto lapangan ${asset.name} (${idx + 1})`;
        img.style.width = "100%";
        img.style.height = "100%";
        img.style.objectFit = "cover";
        img.style.display = "block";
        img.onerror = () => {
          thumbBtn.style.display = "none";
        };
        thumbBtn.appendChild(img);

        if (idx === maxThumbs - 1 && overflow > 0) {
          const more = document.createElement("span");
          more.textContent = `+${overflow} foto`;
          more.style.position = "absolute";
          more.style.inset = "0";
          more.style.display = "flex";
          more.style.alignItems = "center";
          more.style.justifyContent = "center";
          more.style.backgroundColor = "rgba(15,23,42,0.68)";
          more.style.color = "#FFFFFF";
          more.style.fontSize = "10.5px";
          more.style.fontWeight = "700";
          thumbBtn.appendChild(more);
        }

        thumbBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          actions.onOpenPhotoGallery?.(asset, idx);
        });
        strip.appendChild(thumbBtn);
      });
      photoBox.appendChild(strip);
    }
    root.appendChild(photoBox);
  }

  if (isRadiusMode) {
    const src = document.createElement("p");
    src.textContent = `OpenStreetMap (ODbL 1.0) · MAGMA Indonesia, PVMBG`;
    src.style.margin = "6px 0 0";
    src.style.fontSize = "9.5px";
    src.style.color = "#64748B";
    root.appendChild(src);
  }

  return root;
}

function createShelterTentSvg(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ["M3.5 21 14 3", "M20.5 21 10 3", "M15.5 21 12 15l-3.5 6", "M2 21h20"]) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

function buildShelterPopupNode(
  shelter: ShelterItem,
  onInspect?: (s: ShelterItem) => void,
): HTMLElement {
  const root = document.createElement("div");
  root.style.width = "100%";
  root.style.minWidth = "224px";
  root.style.maxWidth = "276px";
  root.style.boxSizing = "border-box";

  const topRow = document.createElement("div");
  topRow.style.display = "flex";
  topRow.style.alignItems = "center";
  topRow.style.justifyContent = "space-between";
  topRow.style.gap = "8px";
  topRow.style.minHeight = "24px";
  topRow.style.paddingRight = "32px";

  const statusBadge = document.createElement("span");
  statusBadge.textContent =
    shelter.status === "FULL" ? "Penuh" : shelter.status === "NEAR_FULL" ? "Hampir Penuh" : "Pengungsian · Buka";
  statusBadge.style.backgroundColor =
    shelter.status === "FULL" ? "#FEF2F2" : shelter.status === "NEAR_FULL" ? "#FFFBEB" : "#F0FDF4";
  statusBadge.style.color =
    shelter.status === "FULL" ? "#B91C1C" : shelter.status === "NEAR_FULL" ? "#B45309" : "#15803D";
  statusBadge.style.fontSize = "10.5px";
  statusBadge.style.fontWeight = "700";
  statusBadge.style.padding = "2px 8px";
  statusBadge.style.borderRadius = "9999px";

  const occ = document.createElement("span");
  occ.className = "mono-num";
  occ.textContent =
    shelter.current_evacuees > 0 && shelter.capacity > 0
      ? `${shelter.current_evacuees.toLocaleString("id-ID")} / ${shelter.capacity.toLocaleString("id-ID")}`
      : shelter.current_evacuees > 0
        ? `${shelter.current_evacuees.toLocaleString("id-ID")} jiwa`
        : shelter.capacity > 0
          ? `Kap. ${shelter.capacity.toLocaleString("id-ID")}`
          : "Belum didata";
  occ.style.fontSize = "11px";
  occ.style.fontWeight = "700";
  occ.style.color = "#0F172A";
  occ.style.whiteSpace = "nowrap";

  topRow.append(statusBadge, occ);

  const title = document.createElement("p");
  title.textContent = shelter.name;
  title.style.margin = "7px 0 3px";
  title.style.fontSize = "13.5px";
  title.style.fontWeight = "600";
  title.style.lineHeight = "1.35";
  title.style.color = "#0F172A";

  const sub = document.createElement("p");
  sub.textContent = `${shelter.district}${shelter.supply_route?.route?.distance_km ? ` · Suplai ${shelter.supply_route.route.distance_km.toFixed(1)} km` : ""}`;
  sub.style.margin = "0";
  sub.style.fontSize = "11px";
  sub.style.color = "#475569";

  root.append(topRow, title, sub);

  if (shelter.urgent_needs.length > 0) {
    const needsRow = document.createElement("div");
    needsRow.style.display = "flex";
    needsRow.style.flexWrap = "wrap";
    needsRow.style.gap = "4px";
    needsRow.style.marginTop = "7px";
    for (const need of shelter.urgent_needs.slice(0, 4)) {
      const chip = document.createElement("span");
      chip.textContent = need;
      chip.style.fontSize = "10px";
      chip.style.fontWeight = "600";
      chip.style.padding = "2px 7px";
      chip.style.borderRadius = "9999px";
      chip.style.backgroundColor = "#F1F5F9";
      chip.style.color = "#334155";
      chip.style.border = "1px solid #E2E8F0";
      needsRow.appendChild(chip);
    }
    root.appendChild(needsRow);
  }

  if (onInspect) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Detail Pengungsian & Logistik";
    btn.style.marginTop = "8px";
    btn.style.width = "100%";
    btn.style.backgroundColor = "#0F172A";
    btn.style.color = "#FFFFFF";
    btn.style.border = "none";
    btn.style.fontSize = "11px";
    btn.style.fontWeight = "700";
    btn.style.padding = "6px 10px";
    btn.style.borderRadius = "9px";
    btn.style.cursor = "pointer";
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      onInspect(shelter);
    });
    root.appendChild(btn);
  }

  return root;
}

function makeCirclePolygon(lat: number, lng: number, radiusKm: number, steps = 48): [number, number][] {
  const ring: [number, number][] = [];
  const dLat = radiusKm / 111.32;
  const dLng = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * 2 * Math.PI;
    ring.push([
      Number((lng + Math.cos(theta) * dLng).toFixed(5)),
      Number((lat + Math.sin(theta) * dLat).toFixed(5)),
    ]);
  }
  return ring;
}

function buildAllHotspotZonesGeoJson(
  hotspots: NationalHotspotSummary[],
  hazardFilter: NationalHazardFilter,
): GeoJSON.FeatureCollection {
  if (!hotspots.length) return { type: "FeatureCollection", features: [] };
  const features: GeoJSON.Feature[] = [];
  for (const hotspot of hotspots) {
    if (hazardFilter !== "all") {
      if (hazardFilter === "quake" && hotspot.hazard_type !== "quake" && hotspot.hazard_type !== "tsunami") continue;
      if (hazardFilter !== "quake" && hotspot.hazard_type !== hazardFilter) continue;
    }
    const coreRadiusKm =
      hotspot.hazard_type === "volcano"
        ? hotspot.severity_level >= 4
          ? 7.0
          : hotspot.severity_level === 3
            ? 5.0
            : 3.5
        : hotspot.hazard_type === "tsunami" || (hotspot.hazard_type === "quake" && hotspot.severity_level >= 3)
          ? 14.0
          : hotspot.hazard_type === "quake"
            ? 9.0
            : 3.0;
    const outerRadiusKm =
      hotspot.hazard_type === "volcano"
        ? Math.max(11.0, coreRadiusKm + 4.0)
        : hotspot.hazard_type === "landslide"
          ? 8.5
          : Math.max(18.0, coreRadiusKm + 6.0);
    const profile = getGeologicalHazardProfile(hotspot.hazard_type);
    features.push(
      {
        type: "Feature",
        properties: {
          id: `${hotspot.id}_outer`,
          name: hotspot.name,
          hazardType: hotspot.hazard_type,
          ringType: "outer",
          color: profile.zoneOuterColor,
        },
        geometry: { type: "Polygon", coordinates: [makeCirclePolygon(hotspot.lat, hotspot.lng, outerRadiusKm, 36)] },
      },
      {
        type: "Feature",
        properties: {
          id: `${hotspot.id}_core`,
          name: hotspot.name,
          hazardType: hotspot.hazard_type,
          ringType: "core",
          color: profile.zoneCoreColor,
        },
        geometry: { type: "Polygon", coordinates: [makeCirclePolygon(hotspot.lat, hotspot.lng, coreRadiusKm, 36)] },
      },
    );
  }
  return { type: "FeatureCollection", features };
}

function haversineKmMap(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function HazardMap({
  assets,
  shelters = [],
  selectedShelterId = null,
  onSelectShelter,
  nationalAssets = [],
  nationalHotspots = [],
  activeRegionId,
  onSelectRegion,
  onSelectMapEvent,
  onSelectSearchLocation,
  semeruStatusText = null,
  selectedAssetId,
  hoveredAssetId = null,
  onSelectAsset,
  localAvoidedAssetIds = [],
  onToggleLocalAvoidAsset,
  onOpenPhotoGallery,
  canUploadPhoto = false,
  onOfficerUploadPhoto,
  suppressPopups = false,
  onClearRoute,
  activeRoute,
  disruptedAssetIds,
  highlightedPoint = null,
  mode = "posko",
  userPosition = null,
  navigation3D,
  onToggleNavigation3D,
  isNavigatingExit = false,
  isLiveGpsActive = false,
  traveledCoordinates = null,
  hazardFilter = "all",
  nationalHazards = null,
  focusTarget = null,
}: HazardMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const shelterMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const nationalMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const villageMarkersRef = useRef<maplibregl.Marker[]>([]);
  const nationalVillageMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const summitMarkerRef = useRef<maplibregl.Marker | null>(null);
  const hotspotSummitMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const pointMarkerRef = useRef<maplibregl.Marker | null>(null);
  const radarMarkerRef = useRef<maplibregl.Marker | null>(null);
  const radarLabelMarkerRef = useRef<maplibregl.Marker | null>(null);
  const radarElsRef = useRef<ReturnType<typeof createRadarMarkerElements> | null>(null);
  const activePopupRef = useRef<maplibregl.Popup | null>(null);
  const onSelectAssetRef = useRef(onSelectAsset);
  onSelectAssetRef.current = onSelectAsset;
  const onSelectShelterRef = useRef(onSelectShelter);
  onSelectShelterRef.current = onSelectShelter;
  const onSelectRegionRef = useRef(onSelectRegion);
  onSelectRegionRef.current = onSelectRegion;
  const onSelectMapEventRef = useRef(onSelectMapEvent);
  onSelectMapEventRef.current = onSelectMapEvent;
  const onToggleLocalAvoidRef = useRef(onToggleLocalAvoidAsset);
  onToggleLocalAvoidRef.current = onToggleLocalAvoidAsset;
  const onOpenPhotoGalleryRef = useRef(onOpenPhotoGallery);
  onOpenPhotoGalleryRef.current = onOpenPhotoGallery;
  const onOfficerUploadPhotoRef = useRef(onOfficerUploadPhoto);
  onOfficerUploadPhotoRef.current = onOfficerUploadPhoto;
  const nationalHotspotsRef = useRef<NationalHotspotSummary[]>(nationalHotspots);
  nationalHotspotsRef.current = nationalHotspots;

  const [mapReady, setMapReady] = useState(false);
  const [basemapMode, setBasemapMode] = useState<BasemapMode>("osm_crisp");
  const [showWms, setShowWms] = useState(false);
  const showWmsRef = useRef(false);
  showWmsRef.current = showWms;
  const [wmsUnavailable, setWmsUnavailable] = useState(false);
  const [wmsLegendHidden, setWmsLegendHidden] = useState(false);
  const [wmsFeatureInfo, setWmsFeatureInfo] = useState<{
    lat: number;
    lng: number;
    layers: string;
    entries: Array<[string, string]>;
  } | null>(null);
  const [showZones, setShowZones] = useState(true);
  const [showShelters, setShowShelters] = useState(true);
  const [showCorridors, setShowCorridors] = useState(false);
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<GeocodeResultItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const layerBoxRef = useRef<HTMLDivElement | null>(null);
  const [internal3D, setInternal3D] = useState(false);
  const isRegionControlled = activeRegionId !== undefined;
  const [internalRegionId, setInternalRegionId] = useState<string | null>(activeRegionId ?? null);
  const effectiveRegionId: string | null = isRegionControlled ? activeRegionId : internalRegionId;
  const activeHotspotId: string | null =
    effectiveRegionId && effectiveRegionId !== SEMERU_REGION_ID ? effectiveRegionId : null;
  const initialNational = effectiveRegionId === null;
  const [isNationalZoom, setIsNationalZoom] = useState(initialNational);
  const isNationalZoomRef = useRef(initialNational);
  const [isFacilityZoom, setIsFacilityZoom] = useState(false);
  const isFacilityZoomRef = useRef(false);
  const [viewportRev, setViewportRev] = useState(0);
  // Lepas kunci kamera otomatis bila pengguna menggeser/zoom peta secara manual
  const [followPaused, setFollowPaused] = useState(false);
  const followPausedRef = useRef(false);
  followPausedRef.current = followPaused;

  const setEffectiveRegion = useCallback(
    (next: string | null) => {
      if (!isRegionControlled) setInternalRegionId(next);
      onSelectRegionRef.current?.(next);
    },
    [isRegionControlled],
  );
  const setEffectiveRegionRef = useRef(setEffectiveRegion);
  setEffectiveRegionRef.current = setEffectiveRegion;
  const prevRegionIdRef = useRef<string | null>(effectiveRegionId);

  const groupedHotspots = useMemo(() => {
    const volcanoes = nationalHotspots.filter((h) => h.hazard_type === "volcano");
    const quakes = nationalHotspots.filter((h) => h.hazard_type === "quake" || h.hazard_type === "tsunami");
    const landslides = nationalHotspots.filter((h) => h.hazard_type === "landslide");
    return { volcanoes, quakes, landslides };
  }, [nationalHotspots]);

  const is3DControlled = navigation3D !== undefined;
  const effective3D = mode === "public" && (is3DControlled ? navigation3D : internal3D);

  const setNavigation3D = useCallback(
    (next: boolean) => {
      const allowed = mode === "public" ? next : false;
      if (allowed) setFollowPaused(false);
      if (!is3DControlled) {
        setInternal3D(allowed);
      }
      onToggleNavigation3D?.(allowed);
    },
    [mode, is3DControlled, onToggleNavigation3D],
  );

  const zonesGeoJson = useMemo(() => buildHazardZonesGeoJson(), []);
  const localAvoidedKey = useMemo(() => [...localAvoidedAssetIds].sort().join(","), [localAvoidedAssetIds]);
  const disruptedKey = useMemo(
    () => [...new Set([...disruptedAssetIds, ...localAvoidedAssetIds])].sort().join(","),
    [disruptedAssetIds, localAvoidedAssetIds],
  );
  const activeHotspot = useMemo(
    () => (activeHotspotId ? nationalHotspots.find((h) => h.id === activeHotspotId) : undefined),
    [activeHotspotId, nationalHotspots],
  );
  const corridorsGeoJson = useMemo(
    () => buildCorridorGeoJson(new Set([...disruptedAssetIds, ...localAvoidedAssetIds]), nationalHotspots, nationalAssets),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disruptedKey, nationalHotspots, nationalAssets],
  );
  const routeGeoJson = useMemo(() => buildRouteGeoJson(activeRoute), [activeRoute]);
  const traveledGeoJson = useMemo(
    () => buildTraveledGeoJson(traveledCoordinates),
    [traveledCoordinates],
  );
  const nationalVolcanoesGeoJson = useMemo(
    () => buildNationalVolcanoesGeoJson(nationalHazards),
    [nationalHazards],
  );
  const nationalEarthquakesGeoJson = useMemo(
    () => buildNationalEarthquakesGeoJson(nationalHazards),
    [nationalHazards],
  );
  const nationalLandslidesGeoJson = useMemo(
    () => buildNationalLandslidesGeoJson(nationalHazards),
    [nationalHazards],
  );
  const activeHotspotRadiusGeoJson = useMemo(
    () => buildAllHotspotZonesGeoJson(nationalHotspots, hazardFilter),
    [nationalHotspots, hazardFilter],
  );

  const userPositionRef = useRef<UserGpsPosition | null>(userPosition);
  userPositionRef.current = userPosition;
  const highlightedPointRef = useRef(highlightedPoint);
  highlightedPointRef.current = highlightedPoint;
  const isNavigatingExitRef = useRef(isNavigatingExit);
  isNavigatingExitRef.current = isNavigatingExit;
  const isLiveGpsActiveRef = useRef(isLiveGpsActive);
  isLiveGpsActiveRef.current = isLiveGpsActive;

  // Reset jeda kamera setiap kali simulasi jalan keluar atau GPS real-time baru dimulai
  useEffect(() => {
    if (isNavigatingExit || isLiveGpsActive) {
      setFollowPaused(false);
    }
  }, [isNavigatingExit, isLiveGpsActive]);

  // 1. Initialize MapLibre GL once (100% open source, crisp GeoJSON fallback even when raster tiles offline)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    maplibregl.setWorkerUrl("/maplibre-gl-worker.js");

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: initialNational ? [117.5, -2.5] : SEMERU_CENTER,
      zoom: initialNational ? 4.35 : DEFAULT_ZOOM,
      minZoom: 3.4,
      maxZoom: 17,
      pitch: 0,
      maxPitch: 55,
      bearing: 0,
      attributionControl: false,
      style: {
        version: 8,
        sources: {
          "basemap-osm": {
            type: "raster",
            tiles: OSM_TILES,
            tileSize: 256,
            attribution: "© OpenStreetMap contributors",
          },
          "pvmbg-wms": {
            type: "raster",
            tiles: PVMBG_WMS_TILES,
            tileSize: 256,
            bounds: [94.8, -11.2, 141.2, 6.2],
            attribution: "WMS MAGMA Indonesia, PVMBG",
          },
          "hazard-zones": {
            type: "geojson",
            data: zonesGeoJson,
          },
          "corridors-normal": {
            type: "geojson",
            data: corridorsGeoJson.normal,
          },
          "corridors-disrupted": {
            type: "geojson",
            data: corridorsGeoJson.disrupted,
          },
          "safe-route": {
            type: "geojson",
            data: routeGeoJson,
          },
          "traveled-route": {
            type: "geojson",
            data: traveledGeoJson,
          },
          "national-volcanoes": {
            type: "geojson",
            data: nationalVolcanoesGeoJson,
          },
          "national-earthquakes": {
            type: "geojson",
            data: nationalEarthquakesGeoJson,
          },
          "national-landslides": {
            type: "geojson",
            data: nationalLandslidesGeoJson,
          },
          "active-hotspot-radius": {
            type: "geojson",
            data: activeHotspotRadiusGeoJson,
          },
        },
        layers: [
          {
            id: "layer-offline-canvas",
            type: "background",
            paint: {
              "background-color": "#E2E8F0",
            },
          },
          {
            id: "layer-basemap-osm",
            type: "raster",
            source: "basemap-osm",
            paint: {
              "raster-saturation": -0.18,
              "raster-contrast": 0.06,
              "raster-brightness-min": 0,
              "raster-brightness-max": 1,
            },
            layout: { visibility: "visible" },
          },
          {
            id: "layer-pvmbg-wms",
            type: "raster",
            source: "pvmbg-wms",
            paint: { "raster-opacity": 0.58 },
            layout: { visibility: "none" },
          },
          {
            id: "layer-zones-fill",
            type: "fill",
            source: "hazard-zones",
            paint: {
              "fill-color": [
                "match",
                ["get", "severity"],
                "critical",
                "#DC2626",
                "high",
                "#EA580C",
                "#EAB308",
              ],
              "fill-opacity": [
                "match",
                ["get", "severity"],
                "critical",
                0.09,
                "high",
                0.055,
                0.03,
              ],
            },
          },
          {
            id: "layer-zones-outline",
            type: "line",
            source: "hazard-zones",
            paint: {
              "line-color": [
                "match",
                ["get", "severity"],
                "critical",
                "#B91C1C",
                "high",
                "#C2410C",
                "#A16207",
              ],
              "line-width": [
                "match",
                ["get", "severity"],
                "critical",
                1.5,
                "high",
                1.25,
                1.0,
              ],
              "line-dasharray": [3, 2],
              "line-opacity": [
                "match",
                ["get", "severity"],
                "critical",
                0.78,
                "high",
                0.68,
                0.52,
              ],
            },
          },
          {
            id: "layer-corridors-normal",
            type: "line",
            source: "corridors-normal",
            layout: { "line-join": "round", "line-cap": "round", visibility: "none" },
            paint: {
              "line-color": "#334155",
              "line-width": 2.2,
              "line-opacity": 0.52,
            },
          },
          {
            id: "layer-corridors-disrupted-casing",
            type: "line",
            source: "corridors-disrupted",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 5.5,
              "line-opacity": 0.9,
            },
          },
          {
            id: "layer-corridors-disrupted",
            type: "line",
            source: "corridors-disrupted",
            layout: { "line-join": "round", "line-cap": "butt" },
            paint: {
              "line-color": "#DC2626",
              "line-width": 3.4,
              "line-dasharray": [2.2, 1.8],
              "line-opacity": 0.95,
            },
          },
          {
            id: "layer-safe-route-shadow",
            type: "line",
            source: "safe-route",
            layout: { "line-join": "round", "line-cap": "round", visibility: "none" },
            paint: {
              "line-color": "#0F172A",
              "line-width": 11,
              "line-opacity": 0.18,
              "line-translate": [0, 3],
            },
          },
          {
            id: "layer-safe-route-casing",
            type: "line",
            source: "safe-route",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 8,
              "line-opacity": 0.96,
            },
          },
          {
            id: "layer-safe-route",
            type: "line",
            source: "safe-route",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": "#1D4ED8",
              "line-width": 4.4,
              "line-opacity": 0.98,
            },
          },
          {
            id: "layer-traveled-route",
            type: "line",
            source: "traveled-route",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": "#15803D",
              "line-width": 5.2,
              "line-opacity": 0.95,
            },
          },
          {
            id: "layer-national-volcanoes-halo",
            type: "circle",
            source: "national-volcanoes",
            filter: [">=", ["get", "level"], 3],
            paint: {
              "circle-radius": ["case", [">=", ["get", "level"], 4], 16, 13],
              "circle-color": "#DC2626",
              "circle-opacity": 0.2,
            },
          },
          {
            id: "layer-national-volcanoes",
            type: "circle",
            source: "national-volcanoes",
            paint: {
              "circle-radius": [
                "match",
                ["get", "level"],
                4,
                8.5,
                3,
                7.2,
                2,
                5.6,
                3.8,
              ],
              "circle-color": [
                "match",
                ["get", "level"],
                4,
                "#991B1B",
                3,
                "#DC2626",
                2,
                "#D97706",
                "#64748B",
              ],
              "circle-opacity": [
                "match",
                ["get", "level"],
                4,
                0.98,
                3,
                0.96,
                2,
                0.92,
                0.72,
              ],
              "circle-stroke-color": "#FFFFFF",
              "circle-stroke-width": ["case", [">=", ["get", "level"], 2], 1.8, 1.1],
            },
          },
          {
            id: "layer-national-tsunami-ring",
            type: "circle",
            source: "national-earthquakes",
            filter: ["==", ["get", "tsunamiPotential"], true],
            paint: {
              "circle-radius": 16,
              "circle-color": "rgba(2,132,199,0.14)",
              "circle-stroke-color": "#0284C7",
              "circle-stroke-width": 2.4,
            },
          },
          {
            id: "layer-national-earthquakes-ring",
            type: "circle",
            source: "national-earthquakes",
            paint: {
              "circle-radius": ["case", [">=", ["get", "magnitude"], 6], 14, 10.5],
              "circle-color": "#EA580C",
              "circle-opacity": 0.2,
            },
          },
          {
            id: "layer-national-earthquakes",
            type: "circle",
            source: "national-earthquakes",
            paint: {
              "circle-radius": ["case", [">=", ["get", "magnitude"], 6], 7.8, 6],
              "circle-color": "#EA580C",
              "circle-stroke-color": "#FFFFFF",
              "circle-stroke-width": 1.8,
            },
          },
          {
            id: "layer-active-hotspot-radius-fill",
            type: "fill",
            source: "active-hotspot-radius",
            minzoom: 7.4,
            paint: {
              "fill-color": ["coalesce", ["get", "color"], "#DC2626"],
              "fill-opacity": ["case", ["==", ["get", "ringType"], "core"], 0.13, 0.045],
            },
          },
          {
            id: "layer-active-hotspot-radius-outline",
            type: "line",
            source: "active-hotspot-radius",
            minzoom: 7.4,
            paint: {
              "line-color": ["coalesce", ["get", "color"], "#B91C1C"],
              "line-width": ["case", ["==", ["get", "ringType"], "core"], 1.9, 1.3],
              "line-dasharray": [3, 2],
              "line-opacity": ["case", ["==", ["get", "ringType"], "core"], 0.85, 0.55],
            },
          },
          {
            id: "layer-national-landslides",
            type: "circle",
            source: "national-landslides",
            paint: {
              "circle-radius": 5.8,
              "circle-color": "#92400E",
              "circle-stroke-color": "#FEF3C7",
              "circle-stroke-width": 2,
            },
          },
        ],
      },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }), "bottom-right");
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");

    // Hormati kendali manual pengguna: begitu peta digeser manual saat simulasi / GPS live, hentikan auto-follow
    map.on("dragstart", () => {
      if (isNavigatingExitRef.current || isLiveGpsActiveRef.current) {
        setFollowPaused(true);
      }
    });

    map.on("zoom", () => {
      const z = map.getZoom();
      const national = z < 7.6;
      if (national !== isNationalZoomRef.current) {
        isNationalZoomRef.current = national;
        setIsNationalZoom(national);
      }
      const facZoom = z >= 9.0;
      if (facZoom !== isFacilityZoomRef.current) {
        isFacilityZoomRef.current = facZoom;
        setIsFacilityZoom(facZoom);
      }
    });

    map.on("moveend", () => {
      if (map.getZoom() >= 8.0) {
        setViewportRev((rev) => rev + 1);
      }
    });

    const matchHotspotForEvent = (
      kind: "volcano" | "quake" | "landslide",
      lat: number,
      lng: number,
      code?: string,
      eventId?: string,
    ): NationalHotspotSummary | undefined => {
      const list = nationalHotspotsRef.current;
      if (!list.length) return undefined;
      if (kind === "volcano" && code) {
        const byCode = list.find((h) => h.code === code);
        if (byCode) return byCode;
      }
      if (eventId) {
        const prefix = `${kind}_${eventId.slice(0, 8)}`;
        const byId = list.find((h) => h.id === prefix);
        if (byId) return byId;
      }
      let best: { hs: NationalHotspotSummary; dist: number } | undefined;
      for (const hs of list) {
        const d = haversineKmMap(lat, lng, hs.lat, hs.lng);
        if (d <= 22 && (!best || d < best.dist)) best = { hs, dist: d };
      }
      return best?.hs;
    };

    // Interaksi klik popup utuh PVMBG + otomatis flyTo & buka fasilitas vital OSM untuk titik nasional
    const interactiveNationalLayers = [
      "layer-national-volcanoes",
      "layer-national-earthquakes",
      "layer-national-landslides",
    ] as const;

    for (const layerId of interactiveNationalLayers) {
      map.on("mouseenter", layerId, () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", layerId, () => {
        map.getCanvas().style.cursor = "";
      });
    }

    map.on("click", "layer-national-volcanoes", (e) => {
      const feat = e.features?.[0];
      if (!feat || feat.geometry.type !== "Point") return;
      const p = feat.properties ?? {};
      const code = String(p.code ?? "");
      const coords = feat.geometry.coordinates as [number, number];

      if (code === "SMR") {
        prevRegionIdRef.current = SEMERU_REGION_ID;
        setEffectiveRegionRef.current(SEMERU_REGION_ID);
        map.fitBounds(CORRIDOR_BOUNDS, { padding: 48, maxZoom: 10.2, pitch: 0, bearing: 0, duration: 650 });
        return;
      }

      const matchedHs = matchHotspotForEvent("volcano", coords[1], coords[0], code);
      if (matchedHs) {
        prevRegionIdRef.current = matchedHs.id;
        setEffectiveRegionRef.current(matchedHs.id);
      } else {
        const levelNum = Number(p.level ?? 1);
        onSelectMapEventRef.current?.({
          id: `volcano_${code || "EVENT"}`,
          code: code || null,
          name: `Gunung ${String(p.name ?? code)}`,
          hazard_type: "volcano",
          severity_level: Number.isFinite(levelNum) ? levelNum : 1,
          status_text: String(p.statusText ?? `Level ${levelNum}`),
          lat: coords[1],
          lng: coords[0],
          facility_count: 0,
          p1_count: 0,
          p2_count: 0,
          p3_count: 0,
          official_recommendation: String(p.recommendation ?? "") || null,
        });
      }
      map.easeTo({ center: coords, zoom: Math.max(map.getZoom(), 11.0), pitch: 0, bearing: 0, duration: 700 });

      const level = Number(p.level ?? 1);
      const badgeBg = level >= 3 ? "#FEF2F2" : level === 2 ? "#FFFBEB" : "#F1F5F9";
      const badgeFg = level >= 3 ? "#B91C1C" : level === 2 ? "#B45309" : "#334155";
      const extras: Array<{ text: string; bg: string; fg: string }> = [];
      if (p.vonaCode) {
        extras.push({ text: `VONA ${String(p.vonaCode)}`, bg: "#FFF7ED", fg: "#9A3412" });
      }
      if (matchedHs) {
        extras.push({ text: `${matchedHs.facility_count} fasilitas OSM (15 km)`, bg: "#EFF6FF", fg: "#1D4ED8" });
      }
      const elev = Number(p.elevation ?? 0);
      const sub = [
        elev > 0 ? `${elev.toLocaleString("id-ID")} mdpl` : null,
        p.releasedAt ? `Rilis ${String(p.releasedAt)}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      activePopupRef.current?.remove();
      activePopupRef.current = new maplibregl.Popup({ offset: 12, closeButton: true, closeOnClick: true, maxWidth: "312px" })
        .setLngLat(coords)
        .setDOMContent(
          buildNationalEventPopupNode(
            String(p.statusText ?? `Level ${level}`),
            badgeBg,
            badgeFg,
            `Gunung ${String(p.name ?? "")} (${code})`,
            sub || "Gunung Api Aktif Indonesia",
            extras,
            String(p.recommendation ?? ""),
          ),
        )
        .addTo(map);
    });

    map.on("click", "layer-national-earthquakes", (e) => {
      const feat = e.features?.[0];
      if (!feat || feat.geometry.type !== "Point") return;
      const p = feat.properties ?? {};
      const coords = feat.geometry.coordinates as [number, number];
      const matchedHs = matchHotspotForEvent("quake", coords[1], coords[0], undefined, String(p.id ?? ""));
      const mag = Number(p.magnitude ?? 0);
      const depth = Number(p.depthKm ?? 0);
      const hasTsunami = p.tsunamiPotential === true || p.tsunamiPotential === "true";
      if (matchedHs) {
        prevRegionIdRef.current = matchedHs.id;
        setEffectiveRegionRef.current(matchedHs.id);
      } else {
        onSelectMapEventRef.current?.({
          id: String(p.id ?? `quake_${coords[1].toFixed(3)}_${coords[0].toFixed(3)}`),
          code: null,
          name: String(p.title ?? `Gempa M ${mag > 0 ? mag.toFixed(1) : "—"}`),
          hazard_type: hasTsunami ? "tsunami" : "quake",
          severity_level: hasTsunami || mag >= 6.5 ? 3 : 2,
          status_text: hasTsunami
            ? "Berpotensi Tsunami"
            : depth > 0
              ? `Kedalaman ${depth} km · Tidak berpotensi tsunami`
              : "Tidak berpotensi tsunami",
          lat: coords[1],
          lng: coords[0],
          facility_count: 0,
          p1_count: 0,
          p2_count: 0,
          p3_count: 0,
          official_recommendation: String(p.recommendation ?? "") || null,
        });
      }
      map.easeTo({ center: coords, zoom: Math.max(map.getZoom(), 10.6), pitch: 0, bearing: 0, duration: 700 });
      const extras = [
        hasTsunami
          ? { text: "BERPOTENSI TSUNAMI", bg: "#E0F2FE", fg: "#0369A1" }
          : { text: "Tidak berpotensi tsunami", bg: "#F0FDF4", fg: "#15803D" },
      ];
      if (matchedHs) {
        extras.push({ text: `${matchedHs.facility_count} fasilitas OSM`, bg: "#EFF6FF", fg: "#1D4ED8" });
      }
      const sub = [
        p.nearestCity ? String(p.nearestCity) : String(p.location ?? "Indonesia"),
        depth > 0 ? `Kedalaman ${depth} km` : null,
        p.datetime ? String(p.datetime) : null,
      ]
        .filter(Boolean)
        .join(" · ");
      activePopupRef.current?.remove();
      activePopupRef.current = new maplibregl.Popup({ offset: 12, closeButton: true, closeOnClick: true, maxWidth: "312px" })
        .setLngLat(coords)
        .setDOMContent(
          buildNationalEventPopupNode(
            `Gempa Bumi · M ${mag > 0 ? mag.toFixed(1) : "—"}`,
            "#FFF7ED",
            "#C2410C",
            String(p.title ?? "Kajian Gempa Bumi PVMBG"),
            sub,
            extras,
            String(p.recommendation ?? ""),
          ),
        )
        .addTo(map);
    });

    map.on("click", "layer-national-landslides", (e) => {
      const feat = e.features?.[0];
      if (!feat || feat.geometry.type !== "Point") return;
      const p = feat.properties ?? {};
      const coords = feat.geometry.coordinates as [number, number];
      const matchedHs = matchHotspotForEvent("landslide", coords[1], coords[0], undefined, String(p.id ?? ""));
      const area = [p.district, p.regency, p.province].map(String).filter(Boolean).join(", ");
      if (matchedHs) {
        prevRegionIdRef.current = matchedHs.id;
        setEffectiveRegionRef.current(matchedHs.id);
      } else {
        onSelectMapEventRef.current?.({
          id: String(p.id ?? `landslide_${coords[1].toFixed(3)}_${coords[0].toFixed(3)}`),
          code: null,
          name: String(p.title ?? `Gerakan Tanah ${area || "Indonesia"}`),
          hazard_type: "landslide",
          severity_level: 2,
          status_text: `Gerakan Tanah · ${area || "PVMBG"}`,
          lat: coords[1],
          lng: coords[0],
          facility_count: 0,
          p1_count: 0,
          p2_count: 0,
          p3_count: 0,
          official_recommendation: String(p.recommendation || p.vulnerability || "") || null,
        });
      }
      map.easeTo({ center: coords, zoom: Math.max(map.getZoom(), 11.0), pitch: 0, bearing: 0, duration: 700 });

      const extras: Array<{ text: string; bg: string; fg: string }> = [];
      if (matchedHs) {
        extras.push({ text: `${matchedHs.facility_count} fasilitas OSM (15 km)`, bg: "#EFF6FF", fg: "#1D4ED8" });
      }
      const sub = [area || "Indonesia", p.datetime ? String(p.datetime) : null].filter(Boolean).join(" · ");
      activePopupRef.current?.remove();
      activePopupRef.current = new maplibregl.Popup({ offset: 12, closeButton: true, closeOnClick: true, maxWidth: "312px" })
        .setLngLat(coords)
        .setDOMContent(
          buildNationalEventPopupNode(
            "Gerakan Tanah / Longsor",
            "#FEF3C7",
            "#92400E",
            String(p.title ?? "Tanggapan Gerakan Tanah PVMBG"),
            sub,
            extras,
            String(p.recommendation || p.vulnerability || ""),
          ),
        )
        .addTo(map);
    });

    // WMS GetFeatureInfo on-demand saat layer WMS PVMBG aktif & pengguna klik titik di peta
    map.on("click", (e) => {
      if (!showWmsRef.current) return;
      const hit = map.queryRenderedFeatures(e.point, {
        layers: ["layer-national-volcanoes", "layer-national-earthquakes", "layer-national-landslides"],
      });
      if (hit.length > 0) return;

      const bounds = map.getBounds();
      const canvas = map.getCanvas();
      const width = Math.max(64, Math.min(4096, Math.round(canvas.clientWidth || 512)));
      const height = Math.max(64, Math.min(4096, Math.round(canvas.clientHeight || 512)));
      const x = Math.max(0, Math.min(width, Math.round(e.point.x)));
      const y = Math.max(0, Math.min(height, Math.round(e.point.y)));
      const bbox = `${bounds.getWest().toFixed(5)},${bounds.getSouth().toFixed(5)},${bounds.getEast().toFixed(5)},${bounds.getNorth().toFixed(5)}`;
      const params = new URLSearchParams({
        request: "GetFeatureInfo",
        layers: PVMBG_WMS_LAYER,
        bbox,
        width: String(width),
        height: String(height),
        x: String(x),
        y: String(y),
      });

      void fetch(`/api/media/wms?${params.toString()}`, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { data?: { features?: Array<{ properties?: Record<string, unknown> }>; layers?: string } } | null) => {
          const props = json?.data?.features?.[0]?.properties;
          if (!props) {
            setWmsFeatureInfo(null);
            return;
          }
          const entries = Object.entries(props)
            .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
            .slice(0, 6)
            .map(([k, v]): [string, string] => [k, String(v)]);
          if (entries.length === 0) {
            setWmsFeatureInfo(null);
            return;
          }
          setWmsFeatureInfo({
            lat: e.lngLat.lat,
            lng: e.lngLat.lng,
            layers: json?.data?.layers ?? PVMBG_WMS_LAYER,
            entries,
          });
        })
        .catch(() => {
          setWmsFeatureInfo(null);
        });
    });

    // Anchor puncak Gunung Semeru (floating pill bersih)
    const summitEl = document.createElement("div");
    summitEl.className =
      "pointer-events-none flex items-center gap-1.5 rounded-full bg-slate-950/90 px-2.5 py-1 text-[10.5px] font-semibold tracking-tight text-white shadow-md ring-1 ring-white/15";
    const tri = document.createElement("span");
    tri.style.display = "inline-block";
    tri.style.width = "0";
    tri.style.height = "0";
    tri.style.borderLeft = "4px solid transparent";
    tri.style.borderRight = "4px solid transparent";
    tri.style.borderBottom = "7px solid #EF4444";
    const summitLabel = document.createElement("span");
    summitLabel.textContent = "G. Semeru · 3.676 m";
    summitEl.append(tri, summitLabel);

    summitMarkerRef.current = new maplibregl.Marker({
      element: summitEl,
      anchor: "center",
      subpixelPositioning: true,
    })
      .setLngLat(SEMERU_SUMMIT)
      .addTo(map);

    // Label simpul desa koridor yang bersih & halus ala Apple Maps / Felt
    for (const v of corridorVillages) {
      const vEl = document.createElement("div");
      vEl.className = "pointer-events-none flex items-center gap-1";
      const dot = document.createElement("span");
      dot.style.width = "5px";
      dot.style.height = "5px";
      dot.style.borderRadius = "9999px";
      dot.style.backgroundColor = "#334155";
      dot.style.border = "1.5px solid #FFFFFF";
      dot.style.boxShadow = "0 1px 2px rgba(15,23,42,0.28)";

      const lbl = document.createElement("span");
      lbl.textContent = v.name;
      lbl.style.fontSize = "10px";
      lbl.style.fontWeight = "600";
      lbl.style.color = "#1E293B";
      lbl.style.backgroundColor = "rgba(255,255,255,0.88)";
      lbl.style.padding = "1px 6px";
      lbl.style.borderRadius = "9999px";
      lbl.style.lineHeight = "1.35";
      lbl.style.whiteSpace = "nowrap";
      lbl.style.boxShadow = "0 1px 3px rgba(15,23,42,0.12)";

      vEl.append(dot, lbl);
      const vm = new maplibregl.Marker({
        element: vEl,
        anchor: "left",
        subpixelPositioning: true,
      })
        .setLngLat([v.lng, v.lat])
        .addTo(map);
      villageMarkersRef.current.push(vm);
    }

    map.on("style.load", () => {
      setMapReady(true);
      map.fitBounds(CORRIDOR_BOUNDS, { padding: 48, maxZoom: 10.2, duration: 0 });
    });

    map.on("load", () => {
      setMapReady(true);
    });

    map.on("error", (event) => {
      const sourceId = (event as unknown as { sourceId?: string }).sourceId;
      if (sourceId === "pvmbg-wms") {
        setWmsUnavailable(true);
      }
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      activePopupRef.current?.remove();
      summitMarkerRef.current?.remove();
      pointMarkerRef.current?.remove();
      radarMarkerRef.current?.remove();
      radarLabelMarkerRef.current?.remove();
      radarMarkerRef.current = null;
      radarLabelMarkerRef.current = null;
      radarElsRef.current = null;
      for (const vm of villageMarkersRef.current) {
        vm.remove();
      }
      villageMarkersRef.current = [];
      for (const nvm of nationalVillageMarkersRef.current.values()) {
        nvm.remove();
      }
      nationalVillageMarkersRef.current.clear();
      for (const marker of markersRef.current.values()) {
        marker.remove();
      }
      markersRef.current.clear();
      for (const marker of shelterMarkersRef.current.values()) {
        marker.remove();
      }
      shelterMarkersRef.current.clear();
      for (const marker of nationalMarkersRef.current.values()) {
        marker.remove();
      }
      nationalMarkersRef.current.clear();
      for (const marker of hotspotSummitMarkersRef.current.values()) {
        marker.remove();
      }
      hotspotSummitMarkersRef.current.clear();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Sync Basemap cartographic contrast
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (basemapMode === "osm_crisp") {
      map.setPaintProperty("layer-basemap-osm", "raster-saturation", -0.18);
      map.setPaintProperty("layer-basemap-osm", "raster-contrast", 0.06);
      map.setPaintProperty("layer-basemap-osm", "raster-brightness-min", 0);
    } else {
      map.setPaintProperty("layer-basemap-osm", "raster-saturation", -0.58);
      map.setPaintProperty("layer-basemap-osm", "raster-contrast", 0.04);
      map.setPaintProperty("layer-basemap-osm", "raster-brightness-min", 0.03);
    }
  }, [basemapMode, mapReady]);

  // 3. Sync PVMBG WMS visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (!showWms) {
      setWmsUnavailable(false);
    }
    map.setLayoutProperty("layer-pvmbg-wms", "visibility", showWms ? "visible" : "none");
  }, [showWms, mapReady]);

  // 4. Sync Geofence Hazard Zones visibility (Semeru + seluruh zona 4 bencana nasional)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const vis = showZones ? "visible" : "none";
    map.setLayoutProperty("layer-zones-fill", "visibility", vis);
    map.setLayoutProperty("layer-zones-outline", "visibility", vis);
    map.setLayoutProperty("layer-active-hotspot-radius-fill", "visibility", vis);
    map.setLayoutProperty("layer-active-hotspot-radius-outline", "visibility", vis);
  }, [showZones, mapReady]);

  // 5. Sync Corridor network visibility & disrupted data
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setLayoutProperty("layer-corridors-normal", "visibility", showCorridors ? "visible" : "none");
    const normalSrc = map.getSource("corridors-normal") as maplibregl.GeoJSONSource | undefined;
    const disruptedSrc = map.getSource("corridors-disrupted") as maplibregl.GeoJSONSource | undefined;
    normalSrc?.setData(corridorsGeoJson.normal);
    disruptedSrc?.setData(corridorsGeoJson.disrupted);
  }, [corridorsGeoJson, showCorridors, mapReady]);

  // 6. Enforce flat 2D (pitch: 0, bearing: 0) in Mode Posko & gentle anti-vertigo 3D diorama in Mode Warga
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    map.setLayoutProperty("layer-safe-route-shadow", "visibility", effective3D ? "visible" : "none");
    map.setPaintProperty("layer-safe-route-casing", "line-width", effective3D ? 9.5 : 8);
    map.setPaintProperty("layer-safe-route", "line-width", effective3D ? 5.2 : 4.4);

    if (mode === "posko") {
      if (map.getPitch() !== 0 || map.getBearing() !== 0) {
        map.easeTo({ pitch: 0, bearing: 0, duration: 500 });
      }
      return;
    }

    const coords = activeRoute?.geojson?.geometry?.coordinates;
    if (effective3D) {
      if (isNavigatingExitRef.current) return;
      const pos = userPositionRef.current;
      const fallbackPt = highlightedPointRef.current;
      const anchorLng = pos?.lng ?? coords?.[0]?.[0] ?? fallbackPt?.lng ?? activeHotspot?.lng ?? SEMERU_CENTER[0];
      const anchorLat = pos?.lat ?? coords?.[0]?.[1] ?? fallbackPt?.lat ?? activeHotspot?.lat ?? SEMERU_CENTER[1];
      const comfortBearing = computeComfortBearing(coords);

      map.easeTo({
        center: [anchorLng, anchorLat],
        zoom: NAV_3D_ZOOM,
        pitch: NAV_3D_PITCH,
        bearing: comfortBearing,
        duration: 800,
      });
    } else {
      if (activeRoute?.reachable && coords && coords.length >= 2) {
        const bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
        for (const pt of coords) {
          bounds.extend(pt);
        }
        map.fitBounds(bounds, {
          padding: { top: 88, right: 68, bottom: 118, left: 68 },
          maxZoom: 13.4,
          pitch: 0,
          bearing: 0,
          duration: 600,
        });
      } else {
        map.easeTo({
          pitch: 0,
          bearing: 0,
          zoom: Math.min(map.getZoom(), 11.8),
          duration: 500,
        });
      }
    }
  }, [mode, effective3D, activeRoute, activeHotspot, mapReady]);

  // 7. Sync Active Safe Route & Traveled Progress GeoJSON
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource("safe-route") as maplibregl.GeoJSONSource | undefined;
    src?.setData(routeGeoJson);

    if (effective3D) return;

    const coords = activeRoute?.geojson?.geometry?.coordinates;
    if (activeRoute?.reachable && coords && coords.length >= 2) {
      const bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
      for (const pt of coords) {
        bounds.extend(pt);
      }
      map.fitBounds(bounds, {
        padding: { top: 88, right: 68, bottom: 118, left: 68 },
        maxZoom: 13.4,
        pitch: 0,
        bearing: 0,
        duration: 550,
      });
    }
  }, [routeGeoJson, activeRoute, effective3D, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource("traveled-route") as maplibregl.GeoJSONSource | undefined;
    src?.setData(traveledGeoJson);
  }, [traveledGeoJson, mapReady]);

  // 7b. Sync National 4-Geohazard GeoJSON layers & hazardFilter visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    (map.getSource("national-volcanoes") as maplibregl.GeoJSONSource | undefined)?.setData(nationalVolcanoesGeoJson);
    (map.getSource("national-earthquakes") as maplibregl.GeoJSONSource | undefined)?.setData(nationalEarthquakesGeoJson);
    (map.getSource("national-landslides") as maplibregl.GeoJSONSource | undefined)?.setData(nationalLandslidesGeoJson);
  }, [nationalVolcanoesGeoJson, nationalEarthquakesGeoJson, nationalLandslidesGeoJson, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const showVolcano = hazardFilter === "all" || hazardFilter === "volcano";
    const showQuake = hazardFilter === "all" || hazardFilter === "quake" || hazardFilter === "tsunami";
    const showLandslide = hazardFilter === "all" || hazardFilter === "landslide";
    map.setLayoutProperty("layer-national-volcanoes-halo", "visibility", showVolcano ? "visible" : "none");
    map.setLayoutProperty("layer-national-volcanoes", "visibility", showVolcano ? "visible" : "none");
    map.setLayoutProperty("layer-national-tsunami-ring", "visibility", showQuake ? "visible" : "none");
    map.setLayoutProperty("layer-national-earthquakes-ring", "visibility", showQuake ? "visible" : "none");
    map.setLayoutProperty("layer-national-earthquakes", "visibility", showQuake ? "visible" : "none");
    map.setLayoutProperty("layer-national-landslides", "visibility", showLandslide ? "visible" : "none");
  }, [hazardFilter, mapReady]);

  // 7c. De-clutter dense Semeru corridor DOM pins & village pills when zoomed out to Indonesia national scale
  useEffect(() => {
    const hidden = isNationalZoom;
    if (summitMarkerRef.current) {
      summitMarkerRef.current.getElement().style.display = hidden ? "none" : "";
    }
    for (const vm of villageMarkersRef.current) {
      vm.getElement().style.display = hidden ? "none" : "";
    }
    for (const m of markersRef.current.values()) {
      m.getElement().style.display = hidden ? "none" : "";
    }
    const hideShelters = isNationalZoom && !effectiveRegionId;
    for (const sm of shelterMarkersRef.current.values()) {
      sm.getElement().style.display = hideShelters ? "none" : "";
    }
  }, [isNationalZoom, effectiveRegionId, assets, shelters, mapReady]);

  // 7d. Unified single-system camera sync whenever activeRegionId changes (Seluruh Indonesia | G. Semeru | Hotspot MAGMA)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (prevRegionIdRef.current === effectiveRegionId) return;

    if (effectiveRegionId === null) {
      prevRegionIdRef.current = null;
      if (effective3D) setNavigation3D(false);
      setFollowPaused(false);
      map.fitBounds(INDONESIA_BOUNDS, { padding: 36, maxZoom: 5.2, pitch: 0, bearing: 0, duration: 700 });
      return;
    }

    if (effectiveRegionId === SEMERU_REGION_ID) {
      prevRegionIdRef.current = SEMERU_REGION_ID;
      if (effective3D) setNavigation3D(false);
      setFollowPaused(false);
      map.fitBounds(CORRIDOR_BOUNDS, { padding: 48, maxZoom: 10.2, pitch: 0, bearing: 0, duration: 650 });
      return;
    }

    if (activeHotspot) {
      prevRegionIdRef.current = activeHotspot.id;
      if (effective3D) setNavigation3D(false);
      setFollowPaused(false);
      map.easeTo({
        center: [activeHotspot.lng, activeHotspot.lat],
        zoom: Math.max(map.getZoom(), 11.0),
        pitch: 0,
        bearing: 0,
        duration: 750,
      });
    }
  }, [effectiveRegionId, activeHotspot, effective3D, setNavigation3D, mapReady]);

  // 7e. Pan smoothly to any Indonesian focusTarget (e.g. citizen national check for Merapi/Lewotobi/Cianjur/Palu)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusTarget) return;
    if (effective3D) setNavigation3D(false);
    setFollowPaused(false);
    map.easeTo({
      center: [focusTarget.lng, focusTarget.lat],
      zoom: focusTarget.zoom ?? 9.2,
      pitch: 0,
      bearing: 0,
      duration: 700,
    });
  }, [focusTarget, effective3D, setNavigation3D, mapReady]);

  // 8. Sync Tactical Pulsing GPS Radar Marker + silky non-spinning pan during Simulasi Jalan Keluar
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!userPosition || mode !== "public") {
      radarMarkerRef.current?.remove();
      radarLabelMarkerRef.current?.remove();
      radarMarkerRef.current = null;
      radarLabelMarkerRef.current = null;
      radarElsRef.current = null;
      return;
    }

    if (!radarElsRef.current) {
      radarElsRef.current = createRadarMarkerElements();
      radarMarkerRef.current = new maplibregl.Marker({
        element: radarElsRef.current.root,
        anchor: "center",
        pitchAlignment: "map",
        rotationAlignment: "map",
        subpixelPositioning: true,
      })
        .setLngLat([userPosition.lng, userPosition.lat])
        .addTo(map);

      radarLabelMarkerRef.current = new maplibregl.Marker({
        element: radarElsRef.current.labelRoot,
        anchor: "bottom",
        offset: [0, -34],
        subpixelPositioning: true,
      })
        .setLngLat([userPosition.lng, userPosition.lat])
        .addTo(map);
    } else {
      radarMarkerRef.current?.setLngLat([userPosition.lng, userPosition.lat]);
      radarLabelMarkerRef.current?.setLngLat([userPosition.lng, userPosition.lat]);
    }

    const els = radarElsRef.current;
    const danger = Boolean(userPosition.inHazardZone);
    els.root.style.setProperty("--radar-color", danger ? "#DC2626" : "#1D4ED8");
    els.root.style.setProperty(
      "--radar-fill",
      danger ? "rgba(220, 38, 38, 0.24)" : "rgba(29, 78, 216, 0.2)",
    );
    els.labelDot.style.backgroundColor = danger ? "#EF4444" : "#3B82F6";
    els.labelText.textContent = userPosition.label ?? (danger ? "DALAM ZONA RAWAN" : "POSISI WARGA");

    // Panah pada puck radar berputar mulus mengikuti tikungan jalan; kamera peta tetap stabil & tegak!
    const heading =
      typeof userPosition.headingDeg === "number" && Number.isFinite(userPosition.headingDeg)
        ? userPosition.headingDeg
        : 0;
    els.arrowSvg.style.transform = `rotate(${Math.round(heading)}deg)`;

    // Auto-follow kamera: lerp 60fps saat Simulasi Jalan Keluar, atau easeTo halus saat GPS real-time (watchPosition) aktif
    if (isNavigatingExit && effective3D && !followPausedRef.current) {
      const cur = map.getCenter();
      const nextLng = cur.lng + (userPosition.lng - cur.lng) * 0.14;
      const nextLat = cur.lat + (userPosition.lat - cur.lat) * 0.14;
      map.jumpTo({ center: [nextLng, nextLat] });
    } else if (isLiveGpsActive && !followPausedRef.current) {
      map.easeTo({
        center: [userPosition.lng, userPosition.lat],
        zoom: effective3D ? Math.max(map.getZoom(), NAV_3D_ZOOM) : Math.max(map.getZoom(), 13.5),
        duration: 450,
      });
    }
  }, [userPosition, mode, isNavigatingExit, isLiveGpsActive, effective3D, mapReady]);

  // 9. Sync highlighted point (suppressed when tactical radar marker is active in Mode Warga)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    pointMarkerRef.current?.remove();
    pointMarkerRef.current = null;

    if (!highlightedPoint || (mode === "public" && userPosition)) return;
    const el = document.createElement("div");
    el.className =
      "flex items-center gap-1.5 rounded-xs border-2 border-amber-500 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-950 shadow-md";
    const dot = document.createElement("span");
    dot.className = "h-2 w-2 rounded-full bg-red-600";
    const txt = document.createElement("span");
    txt.textContent = highlightedPoint.label;
    el.append(dot, txt);

    pointMarkerRef.current = new maplibregl.Marker({
      element: el,
      anchor: "bottom",
      subpixelPositioning: true,
    })
      .setLngLat([highlightedPoint.lng, highlightedPoint.lat])
      .addTo(map);
  }, [highlightedPoint, mode, userPosition, mapReady]);

  // 10. Sync Asset Markers (wrapper polos milik MapLibre tanpa transition agar NOL goyang saat pan/zoom!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    for (const marker of markersRef.current.values()) {
      marker.remove();
    }
    markersRef.current.clear();

    const ordered = [...assets].sort((a, b) => {
      if (a.asset_id === selectedAssetId) return 1;
      if (b.asset_id === selectedAssetId) return -1;
      if (a.asset_id === hoveredAssetId) return 1;
      if (b.asset_id === hoveredAssetId) return -1;
      const rank = { P3: 0, P2: 1, P1: 2 };
      return rank[a.priority] - rank[b.priority];
    });

    for (const asset of ordered) {
      const isSelected = asset.asset_id === selectedAssetId;
      const isHovered = asset.asset_id === hoveredAssetId;
      const st = markerStyle(asset, isSelected, isHovered);

      // Wrapper root KHUSUS untuk koordinat transform MapLibre: DILARANG menaruh transition/transform di sini!
      const wrapper = document.createElement("div");
      wrapper.style.lineHeight = "0";
      wrapper.style.zIndex = isSelected ? "30" : isHovered ? "25" : asset.priority === "P1" ? "20" : "10";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-label", `${asset.priority} ${asset.name} skor ${asset.total_score}`);
      const isCompactP2 = asset.priority === "P2" && !isSelected && !isHovered;
      btn.style.display = "inline-flex";
      btn.style.alignItems = "center";
      btn.style.justifyContent = "center";
      btn.style.gap = isCompactP2 ? "3px" : "4px";
      btn.style.height = isCompactP2 ? "22px" : st.showScore ? "26px" : "24px";
      btn.style.minWidth = st.showScore ? "auto" : "24px";
      btn.style.padding = isCompactP2 ? "0 6px" : st.showScore ? "0 8px" : "0 5px";
      btn.style.borderRadius = "9999px";
      btn.style.backgroundColor = st.bg;
      btn.style.color = st.fg;
      btn.style.border = st.border;
      btn.style.boxShadow = st.shadow;
      btn.style.cursor = "pointer";
      btn.style.fontSize = isCompactP2 ? "10px" : "10.5px";
      btn.style.fontWeight = "700";
      btn.style.lineHeight = "1";
      btn.style.transform = isSelected ? "scale(1.12)" : isHovered ? "scale(1.06)" : "scale(1)";

      const svg = createSectorSvg(asset.sector, asset.asset_id, asset.facility_type, asset.name);
      svg.style.color = st.iconColor;
      btn.appendChild(svg);

      if (st.showScore && st.label) {
        const tag = document.createElement("span");
        tag.className = "mono-num";
        tag.textContent = st.label;
        btn.appendChild(tag);
      }

      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        onSelectAssetRef.current(asset);
      });

      wrapper.appendChild(btn);

      const marker = new maplibregl.Marker({
        element: wrapper,
        anchor: "center",
        subpixelPositioning: true,
      })
        .setLngLat([asset.lng, asset.lat])
        .addTo(map);
      if (isNationalZoomRef.current) {
        marker.getElement().style.display = "none";
      }
      markersRef.current.set(asset.asset_id, marker);
    }
  }, [assets, selectedAssetId, hoveredAssetId, mapReady]);

  // 10b. Sync All National 4-Hazard Zones GeoJSON + Clickable Viewport Summit/Epicenter Label Pills (sama merata seperti G. Semeru)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    (map.getSource("active-hotspot-radius") as maplibregl.GeoJSONSource | undefined)?.setData(
      activeHotspotRadiusGeoJson,
    );

    for (const m of hotspotSummitMarkersRef.current.values()) {
      m.remove();
    }
    hotspotSummitMarkersRef.current.clear();

    if (isNationalZoom && !activeHotspot) return;

    const bounds = map.getBounds();
    const padLat = 0.25;
    const padLng = 0.25;
    const south = bounds.getSouth() - padLat;
    const north = bounds.getNorth() + padLat;
    const west = bounds.getWest() - padLng;
    const east = bounds.getEast() + padLng;

    const visibleHotspots = nationalHotspots
      .filter((hs) => {
        if (hazardFilter !== "all") {
          if (hazardFilter === "quake" && hs.hazard_type !== "quake" && hs.hazard_type !== "tsunami") return false;
          if (hazardFilter !== "quake" && hs.hazard_type !== hazardFilter) return false;
        }
        if (activeHotspot && hs.id === activeHotspot.id) return true;
        return hs.lat >= south && hs.lat <= north && hs.lng >= west && hs.lng <= east;
      })
      .slice(0, 14);

    for (const hs of visibleHotspots) {
      const isSelectedHs = activeHotspot?.id === hs.id;
      const el = document.createElement("button");
      el.type = "button";
      el.style.zIndex = isSelectedHs ? "22" : "15";
      el.className = `pointer-events-auto flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-semibold tracking-tight text-white shadow-md ring-1 transition-colors ${
        isSelectedHs
          ? "bg-slate-950 ring-white/40"
          : "bg-slate-900/88 ring-white/15 hover:bg-slate-950"
      }`;
      const indicator = document.createElement("span");
      if (hs.hazard_type === "volcano") {
        indicator.style.display = "inline-block";
        indicator.style.width = "0";
        indicator.style.height = "0";
        indicator.style.borderLeft = "4px solid transparent";
        indicator.style.borderRight = "4px solid transparent";
        indicator.style.borderBottom =
          hs.severity_level >= 3 ? "7px solid #EF4444" : "7px solid #F59E0B";
      } else {
        indicator.style.display = "inline-block";
        indicator.style.width = "6px";
        indicator.style.height = "6px";
        indicator.style.borderRadius = "9999px";
        indicator.style.backgroundColor =
          hs.hazard_type === "tsunami"
            ? "#38BDF8"
            : hs.hazard_type === "quake"
              ? "#FB923C"
              : "#F59E0B";
      }
      const txt = document.createElement("span");
      txt.textContent = hs.name.length > 26 ? `${hs.name.slice(0, 24)}…` : hs.name;
      el.append(indicator, txt);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        setEffectiveRegionRef.current(hs.id);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: "bottom",
        offset: [0, -10],
        subpixelPositioning: true,
      })
        .setLngLat([hs.lng, hs.lat])
        .addTo(map);
      hotspotSummitMarkersRef.current.set(hs.id, marker);
    }
  }, [activeHotspot, activeHotspotRadiusGeoJson, nationalHotspots, hazardFilter, isNationalZoom, viewportRev, mapReady]);

  // 10c. Render National MAGMA Hotspot Vital Facilities strictly when zoom >= 9.0 (NEVER flood national zoom < 9)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    for (const marker of nationalMarkersRef.current.values()) {
      marker.remove();
    }
    nationalMarkersRef.current.clear();

    if (!isFacilityZoom || !nationalAssets.length) return;

    const bounds = map.getBounds();
    const padLat = 0.08;
    const padLng = 0.08;
    const south = bounds.getSouth() - padLat;
    const north = bounds.getNorth() + padLat;
    const west = bounds.getWest() - padLng;
    const east = bounds.getEast() + padLng;

    const visible = nationalAssets
      .filter((a) => {
        if (activeHotspotId) return a.hotspot_id === activeHotspotId;
        return a.lat >= south && a.lat <= north && a.lng >= west && a.lng <= east;
      })
      .sort((a, b) => {
        if (a.asset_id === selectedAssetId) return 1;
        if (b.asset_id === selectedAssetId) return -1;
        if (a.asset_id === hoveredAssetId) return 1;
        if (b.asset_id === hoveredAssetId) return -1;
        const rank = { P3: 0, P2: 1, P1: 2 };
        return rank[a.priority] - rank[b.priority];
      })
      .slice(-40);

    for (const asset of visible) {
      const isSelected = asset.asset_id === selectedAssetId;
      const isHovered = asset.asset_id === hoveredAssetId;
      const st = markerStyle(asset, isSelected, isHovered);

      const wrapper = document.createElement("div");
      wrapper.style.lineHeight = "0";
      wrapper.style.zIndex = isSelected ? "30" : isHovered ? "25" : asset.priority === "P1" ? "20" : "10";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-label", `${asset.priority} ${asset.name} skor ${asset.total_score}`);
      const isCompactP2 = asset.priority === "P2" && !isSelected && !isHovered;
      btn.style.display = "inline-flex";
      btn.style.alignItems = "center";
      btn.style.justifyContent = "center";
      btn.style.gap = isCompactP2 ? "3px" : "4px";
      btn.style.height = isCompactP2 ? "22px" : st.showScore ? "26px" : "24px";
      btn.style.minWidth = st.showScore ? "auto" : "24px";
      btn.style.padding = isCompactP2 ? "0 6px" : st.showScore ? "0 8px" : "0 5px";
      btn.style.borderRadius = "9999px";
      btn.style.backgroundColor = st.bg;
      btn.style.color = st.fg;
      btn.style.border = st.border;
      btn.style.boxShadow = st.shadow;
      btn.style.cursor = "pointer";
      btn.style.fontSize = isCompactP2 ? "10px" : "10.5px";
      btn.style.fontWeight = "700";
      btn.style.lineHeight = "1";
      btn.style.transform = isSelected ? "scale(1.12)" : isHovered ? "scale(1.06)" : "scale(1)";

      const svg = createSectorSvg(asset.sector, asset.asset_id, asset.facility_type, asset.name);
      svg.style.color = st.iconColor;
      btn.appendChild(svg);

      if (st.showScore && st.label) {
        const tag = document.createElement("span");
        tag.className = "mono-num";
        tag.textContent = st.label;
        btn.appendChild(tag);
      }

      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        onSelectAssetRef.current(asset);
      });

      wrapper.appendChild(btn);

      const marker = new maplibregl.Marker({
        element: wrapper,
        anchor: "center",
        subpixelPositioning: true,
      })
        .setLngLat([asset.lng, asset.lat])
        .addTo(map);
      nationalMarkersRef.current.set(asset.asset_id, marker);
    }
  }, [nationalAssets, activeHotspotId, isFacilityZoom, viewportRev, selectedAssetId, hoveredAssetId, mapReady]);

  // 11. Popup & contextual camera framing (Semeru & National MAGMA hotspots; tutup saat drawer mobile penuh)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    activePopupRef.current?.remove();
    activePopupRef.current = null;

    if (!selectedAssetId || suppressPopups) return;
    const asset =
      assets.find((a) => a.asset_id === selectedAssetId) ??
      nationalAssets.find((a) => a.asset_id === selectedAssetId);
    if (!asset) return;

    const isLocallyAvoided = localAvoidedAssetIds.includes(asset.asset_id);
    const canAvoidLocally =
      Boolean(onToggleLocalAvoidRef.current) &&
      (asset.analysis_mode === "hazard_radius"
        ? asset.sector === "pu_bridge"
        : corridorRoutableAssetIds.has(asset.asset_id));

    const popup = new maplibregl.Popup({ offset: 16, closeButton: true, closeOnClick: false, maxWidth: "312px" })
      .setLngLat([asset.lng, asset.lat])
      .setDOMContent(
        buildPopupNode(asset, {
          canAvoidLocally,
          isLocallyAvoided,
          onToggleAvoid: onToggleLocalAvoidRef.current
            ? (target) => onToggleLocalAvoidRef.current?.(target)
            : undefined,
          onOpenPhotoGallery: onOpenPhotoGalleryRef.current
            ? (target, startIdx) => onOpenPhotoGalleryRef.current?.(target, startIdx)
            : undefined,
          canUploadPhoto,
          onOfficerUploadPhoto: onOfficerUploadPhotoRef.current
            ? (target) => onOfficerUploadPhotoRef.current?.(target)
            : undefined,
        }),
      )
      .addTo(map);
    activePopupRef.current = popup;

    if (!activeRoute?.reachable && !effective3D) {
      map.easeTo({
        center: [asset.lng, asset.lat],
        zoom: asset.analysis_mode === "hazard_radius" ? Math.max(map.getZoom(), 11.4) : Math.min(Math.max(map.getZoom(), 10.6), 11.2),
        pitch: 0,
        bearing: 0,
        duration: 500,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAssetId, assets, nationalAssets, localAvoidedKey, canUploadPhoto, suppressPopups, activeRoute, effective3D, mapReady]);

  // 10d. Render Safe Evacuation Shelters / Titik Pengungsian (merata untuk Semeru & seluruh wilayah nasional di viewport)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    for (const marker of shelterMarkersRef.current.values()) {
      marker.remove();
    }
    shelterMarkersRef.current.clear();

    if (!showShelters || !shelters.length) return;
    if (isNationalZoom && !effectiveRegionId) return;

    const bounds = map.getBounds();
    const padLat = 0.14;
    const padLng = 0.14;
    const south = bounds.getSouth() - padLat;
    const north = bounds.getNorth() + padLat;
    const west = bounds.getWest() - padLng;
    const east = bounds.getEast() + padLng;

    const hotspotTypeById = new Map(nationalHotspots.map((h) => [h.id, h.hazard_type]));
    const visibleShelters = shelters
      .filter((s) => {
        if (s.id === selectedShelterId) return true;
        if (activeHotspotId && s.hotspot_id === activeHotspotId) return true;
        return s.lat >= south && s.lat <= north && s.lng >= west && s.lng <= east;
      })
      .slice(0, 36);

    for (const shelter of visibleShelters) {
      const isSelected = shelter.id === selectedShelterId;
      const isFull = shelter.status === "FULL";
      const isNearFull = shelter.status === "NEAR_FULL";
      const shelterHazard = shelter.hotspot_id ? hotspotTypeById.get(shelter.hotspot_id) : "volcano";
      const hazardProfile = getGeologicalHazardProfile(shelterHazard);

      const wrapper = document.createElement("div");
      wrapper.style.lineHeight = "0";
      wrapper.style.zIndex = isSelected ? "32" : "24";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute(
        "aria-label",
        `${hazardProfile.shelterRole} ${shelter.name} (${shelter.current_evacuees} dari ${shelter.capacity} jiwa)`,
      );
      btn.style.display = "inline-flex";
      btn.style.alignItems = "center";
      btn.style.gap = "4px";
      btn.style.height = "26px";
      btn.style.padding = "0 8px";
      btn.style.borderRadius = "9999px";
      btn.style.backgroundColor = isSelected
        ? "#0F172A"
        : isFull
          ? "#991B1B"
          : isNearFull
            ? "#B45309"
            : "#15803D";
      btn.style.color = "#FFFFFF";
      btn.style.border = "2px solid #FFFFFF";
      btn.style.boxShadow = isSelected
        ? "0 8px 22px rgba(15,23,42,0.36)"
        : "0 4px 12px rgba(21,128,61,0.32)";
      btn.style.cursor = "pointer";
      btn.style.fontSize = "10px";
      btn.style.fontWeight = "700";
      btn.style.lineHeight = "1";
      btn.style.whiteSpace = "nowrap";
      btn.style.transform = isSelected ? "scale(1.1)" : "scale(1)";

      const svg = createShelterTentSvg();
      btn.appendChild(svg);

      const label = document.createElement("span");
      label.className = "mono-num";
      label.textContent =
        shelter.current_evacuees > 0 && shelter.capacity > 0
          ? `${shelter.current_evacuees.toLocaleString("id-ID")}/${shelter.capacity.toLocaleString("id-ID")}`
          : shelter.current_evacuees > 0
            ? `${shelter.current_evacuees.toLocaleString("id-ID")} jiwa`
            : shelter.capacity > 0
              ? `Kap. ${shelter.capacity.toLocaleString("id-ID")}`
              : hazardProfile.shelterShortBadge;
      btn.appendChild(label);

      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectShelterRef.current?.(shelter);
      });

      wrapper.appendChild(btn);

      const marker = new maplibregl.Marker({
        element: wrapper,
        anchor: "center",
        subpixelPositioning: true,
      })
        .setLngLat([shelter.lng, shelter.lat])
        .addTo(map);
      shelterMarkersRef.current.set(shelter.id, marker);
    }
  }, [shelters, nationalHotspots, selectedShelterId, showShelters, effectiveRegionId, activeHotspotId, isNationalZoom, viewportRev, mapReady]);

  // 10e. Render National Real OSM Village Labels across ALL 48 regions when zoomed in (matching Semeru village labels 1:1)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    for (const marker of nationalVillageMarkersRef.current.values()) {
      marker.remove();
    }
    nationalVillageMarkersRef.current.clear();

    if (!isFacilityZoom || map.getZoom() < 9.5 || !NATIONAL_MAP_VILLAGES.length) return;

    const bounds = map.getBounds();
    const padLat = 0.08;
    const padLng = 0.08;
    const south = bounds.getSouth() - padLat;
    const north = bounds.getNorth() + padLat;
    const west = bounds.getWest() - padLng;
    const east = bounds.getEast() + padLng;

    const visibleVillages = NATIONAL_MAP_VILLAGES.filter((nv) => {
      if (hazardFilter !== "all") {
        if (hazardFilter === "quake" && nv.hotspot_hazard_type !== "quake" && nv.hotspot_hazard_type !== "tsunami") {
          return false;
        }
        if (hazardFilter !== "quake" && nv.hotspot_hazard_type !== hazardFilter) return false;
      }
      return nv.lat >= south && nv.lat <= north && nv.lng >= west && nv.lng <= east;
    })
      .sort((a, b) => {
        const aActive = a.hotspot_id === activeHotspotId ? 0 : 1;
        const bActive = b.hotspot_id === activeHotspotId ? 0 : 1;
        return aActive - bActive;
      })
      .slice(0, 28);

    for (const nv of visibleVillages) {
      const vEl = document.createElement("div");
      vEl.className = "pointer-events-none flex items-center gap-1";
      vEl.style.zIndex = "8";

      const dot = document.createElement("span");
      dot.style.width = "5px";
      dot.style.height = "5px";
      dot.style.borderRadius = "9999px";
      dot.style.backgroundColor = "#334155";
      dot.style.border = "1.5px solid #FFFFFF";
      dot.style.boxShadow = "0 1px 2px rgba(15,23,42,0.28)";

      const lbl = document.createElement("span");
      lbl.textContent = nv.name;
      lbl.style.fontSize = "10px";
      lbl.style.fontWeight = "600";
      lbl.style.color = "#1E293B";
      lbl.style.backgroundColor = "rgba(255,255,255,0.88)";
      lbl.style.padding = "1px 6px";
      lbl.style.borderRadius = "9999px";
      lbl.style.lineHeight = "1.35";
      lbl.style.whiteSpace = "nowrap";
      lbl.style.boxShadow = "0 1px 3px rgba(15,23,42,0.12)";

      vEl.append(dot, lbl);
      const marker = new maplibregl.Marker({
        element: vEl,
        anchor: "left",
        subpixelPositioning: true,
      })
        .setLngLat([nv.lng, nv.lat])
        .addTo(map);
      nationalVillageMarkersRef.current.set(nv.id, marker);
    }
  }, [isFacilityZoom, viewportRev, hazardFilter, activeHotspotId, mapReady]);

  // 11b. Popup & framing for selected Shelter
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !selectedShelterId || suppressPopups) return;
    const shelter = shelters.find((s) => s.id === selectedShelterId);
    if (!shelter) return;

    activePopupRef.current?.remove();
    activePopupRef.current = new maplibregl.Popup({ offset: 16, closeButton: true, closeOnClick: false, maxWidth: "312px" })
      .setLngLat([shelter.lng, shelter.lat])
      .setDOMContent(
        buildShelterPopupNode(shelter, (target) => onSelectShelterRef.current?.(target)),
      )
      .addTo(map);

    if (!activeRoute?.reachable && !effective3D) {
      map.easeTo({
        center: [shelter.lng, shelter.lat],
        zoom: Math.min(Math.max(map.getZoom(), 10.8), 11.6),
        pitch: 0,
        bearing: 0,
        duration: 500,
      });
    }
  }, [selectedShelterId, shelters, suppressPopups, activeRoute, effective3D, mapReady]);

  // Tutup popup aktif segera bila bottom-sheet mobile dibuka penuh
  useEffect(() => {
    if (suppressPopups) {
      activePopupRef.current?.remove();
      activePopupRef.current = null;
    }
  }, [suppressPopups]);

  const handleRegionDropdownChange = (nextValue: string) => {
    const nextRegionId = nextValue === "" ? null : nextValue;
    if (effective3D) setNavigation3D(false);
    setFollowPaused(false);
    activePopupRef.current?.remove();
    activePopupRef.current = null;
    prevRegionIdRef.current = nextRegionId;
    setEffectiveRegion(nextRegionId);

    const map = mapRef.current;
    if (!map) return;

    if (nextRegionId === null) {
      map.fitBounds(INDONESIA_BOUNDS, {
        padding: 36,
        maxZoom: 5.2,
        pitch: 0,
        bearing: 0,
        duration: 700,
      });
      return;
    }

    if (nextRegionId === SEMERU_REGION_ID) {
      map.fitBounds(CORRIDOR_BOUNDS, {
        padding: 48,
        maxZoom: 10.2,
        pitch: 0,
        bearing: 0,
        duration: 650,
      });
      return;
    }

    const matched = nationalHotspots.find((h) => h.id === nextRegionId);
    if (matched) {
      map.easeTo({
        center: [matched.lng, matched.lat],
        zoom: Math.max(map.getZoom(), 11.0),
        pitch: 0,
        bearing: 0,
        duration: 750,
      });
    }
  };

  const handleRecenterOnUser = () => {
    setFollowPaused(false);
    const pos = userPositionRef.current;
    if (!pos || !mapRef.current) return;
    mapRef.current.easeTo({
      center: [pos.lng, pos.lat],
      zoom: effective3D ? NAV_3D_ZOOM : Math.max(mapRef.current.getZoom(), 12),
      pitch: effective3D ? NAV_3D_PITCH : 0,
      duration: 450,
    });
  };

  const shortSemeruStatus = semeruStatusText
    ? semeruStatusText.replace(/^Level\s+/i, "Lv.")
    : "Lv. III Siaga";

  const activeRegionDisplayLabel =
    effectiveRegionId === SEMERU_REGION_ID
      ? `G. Semeru · ${shortSemeruStatus}`
      : activeHotspot
        ? activeHotspot.name
        : `Seluruh Indonesia (${nationalHotspots.length + 1} wilayah)`;

  // Debounced server-side geocode search (emsifa + MAGMA + Nominatim OpenStreetMap)
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    const controller = new AbortController();
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      void fetch(`/api/geocode?q=${encodeURIComponent(q)}`, { cache: "no-store", signal: controller.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { results?: GeocodeResultItem[] } | null) => {
          if (!controller.signal.aborted && Array.isArray(json?.results)) {
            setSearchResults(json.results);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearchResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearchLoading(false);
        });
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  // Tutup popover pencarian / layer saat klik di luar
  useEffect(() => {
    if (!searchOpen && !layersMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (searchOpen && searchBoxRef.current && target && !searchBoxRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (layersMenuOpen && layerBoxRef.current && target && !layerBoxRef.current.contains(target)) {
        setLayersMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [searchOpen, layersMenuOpen]);

  const handlePickGeocodeItem = (item: GeocodeResultItem) => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults([]);
    if (effective3D) setNavigation3D(false);
    setFollowPaused(false);
    activePopupRef.current?.remove();
    activePopupRef.current = null;

    if (item.kind === "hotspot" && item.hotspot_id) {
      handleRegionDropdownChange(item.hotspot_id);
      return;
    }

    const map = mapRef.current;
    if (map) {
      map.easeTo({
        center: [item.lng, item.lat],
        zoom: Math.max(map.getZoom(), 11.4),
        pitch: 0,
        bearing: 0,
        duration: 750,
      });
    }
    onSelectSearchLocation?.(item);
  };

  return (
    <div className="relative isolate z-0 h-full w-full overflow-hidden bg-slate-200">
      <div ref={containerRef} className="h-full w-full" aria-label="Peta Operasional LokaSiaga 4 Bencana Geologi Indonesia" />

      {/* Kiri Atas Peta: 1 Bar Pencarian & Pilih Wilayah Nasional Terpadu (MAGMA + emsifa + Nominatim) */}
      <div
        ref={searchBoxRef}
        className="no-print pointer-events-none absolute top-3 left-3 z-20 w-[min(calc(100%-156px),320px)] sm:w-[320px]"
      >
        <div className="pointer-events-auto relative flex items-center rounded-full bg-white/96 px-3 py-1.5 shadow-[0_4px_16px_rgba(15,23,42,0.12)] ring-1 ring-slate-900/10 backdrop-blur-xs focus-within:ring-slate-900/35">
          {searchQuery ? (
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-500" strokeWidth={2} aria-hidden="true" />
          ) : effectiveRegionId ? (
            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-900" strokeWidth={2} aria-hidden="true" />
          ) : (
            <Globe2 className="h-3.5 w-3.5 shrink-0 text-slate-900" strokeWidth={1.9} aria-hidden="true" />
          )}
          <input
            type="search"
            value={searchQuery}
            onFocus={() => {
              setSearchOpen(true);
              setLayersMenuOpen(false);
            }}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
            }}
            aria-label="Pilih wilayah bencana aktif Indonesia"
            placeholder={searchOpen ? "Cari kecamatan, kota, atau titik bencana..." : activeRegionDisplayLabel}
            className="h-7 min-w-0 flex-1 bg-transparent px-2 text-xs font-medium text-slate-900 placeholder:text-slate-700 focus:outline-none focus:placeholder:text-slate-400"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setSearchResults([]);
              }}
              aria-label="Hapus pencarian"
              className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearchOpen((v) => !v);
                setLayersMenuOpen(false);
              }}
              aria-expanded={searchOpen}
              aria-label="Buka daftar wilayah bencana Indonesia"
              className="rounded-full p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-150 ${searchOpen ? "rotate-180" : ""}`}
                strokeWidth={2}
              />
            </button>
          )}
        </div>

        {/* Popover Hasil Pencarian / Quick-Jump Wilayah Nasional */}
        {searchOpen && (
          <div className="ui-popover-enter ops-scroll pointer-events-auto mt-1.5 max-h-[60vh] overflow-y-auto rounded-2xl bg-white/98 p-1.5 text-xs shadow-[0_12px_32px_rgba(15,23,42,0.18)] ring-1 ring-slate-900/10 backdrop-blur-xs">
            {searchQuery.trim().length >= 2 ? (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between px-2.5 py-1 text-[10.5px] font-semibold text-slate-500">
                  <span>Hasil Pencarian Indonesia</span>
                  {searchLoading && <span className="font-normal text-slate-400">Mencari…</span>}
                </div>
                {searchResults.length > 0 ? (
                  searchResults.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handlePickGeocodeItem(item)}
                      className="flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-slate-100"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">{item.label}</p>
                        <p className="truncate text-[11px] text-slate-500">{item.subtitle}</p>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                        {item.kind === "hotspot"
                          ? "MAGMA"
                          : item.kind === "semeru_village" || item.kind === "national_village"
                            ? "Desa"
                            : "Indonesia"}
                      </span>
                    </button>
                  ))
                ) : !searchLoading ? (
                  <p className="px-2.5 py-3 text-[11.5px] text-slate-500">
                    Lokasi tidak ditemukan. Coba nama kecamatan, kota, gunung api, atau desa lain di Indonesia.
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    handleRegionDropdownChange("");
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
                    effectiveRegionId === null
                      ? "bg-slate-900 text-white"
                      : "text-slate-900 hover:bg-slate-100"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Globe2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    <span>Seluruh Indonesia ({nationalHotspots.length + 1} wilayah)</span>
                  </span>
                </button>

                <div className="px-2.5 pt-1.5 pb-0.5 text-[10.5px] font-semibold text-slate-400">
                  Gunung Api Aktif ({groupedHotspots.volcanoes.length + 1})
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    handleRegionDropdownChange(SEMERU_REGION_ID);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                    effectiveRegionId === SEMERU_REGION_ID
                      ? "bg-slate-900 text-white"
                      : "text-slate-800 hover:bg-slate-100"
                  }`}
                >
                  <span className="truncate font-semibold">Gunung Semeru · {shortSemeruStatus}</span>
                  <span className="shrink-0 text-[10px] opacity-75">Graf Penuh</span>
                </button>
                {groupedHotspots.volcanoes.map((hs) => (
                  <button
                    key={hs.id}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      handleRegionDropdownChange(hs.id);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                      effectiveRegionId === hs.id
                        ? "bg-slate-900 text-white"
                        : "text-slate-800 hover:bg-slate-100"
                    }`}
                  >
                    <span className="truncate font-medium">{hs.name}</span>
                    <span className="shrink-0 text-[10px] opacity-70">{hs.status_text}</span>
                  </button>
                ))}

                {groupedHotspots.quakes.length > 0 && (
                  <>
                    <div className="px-2.5 pt-2 pb-0.5 text-[10.5px] font-semibold text-slate-400">
                      Gempa Bumi &amp; Tsunami ({groupedHotspots.quakes.length})
                    </div>
                    {groupedHotspots.quakes.map((hs) => (
                      <button
                        key={hs.id}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          handleRegionDropdownChange(hs.id);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                          effectiveRegionId === hs.id
                            ? "bg-slate-900 text-white"
                            : "text-slate-800 hover:bg-slate-100"
                        }`}
                      >
                        <span className="truncate font-medium">{hs.name}</span>
                        {hs.hazard_type === "tsunami" && (
                          <span className="shrink-0 text-[10px] font-semibold text-red-600">Tsunami</span>
                        )}
                      </button>
                    ))}
                  </>
                )}

                {groupedHotspots.landslides.length > 0 && (
                  <>
                    <div className="px-2.5 pt-2 pb-0.5 text-[10.5px] font-semibold text-slate-400">
                      Gerakan Tanah / Longsor ({groupedHotspots.landslides.length})
                    </div>
                    {groupedHotspots.landslides.map((hs) => (
                      <button
                        key={hs.id}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          handleRegionDropdownChange(hs.id);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                          effectiveRegionId === hs.id
                            ? "bg-slate-900 text-white"
                            : "text-slate-800 hover:bg-slate-100"
                        }`}
                      >
                        <span className="truncate font-medium">{hs.name}</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Kanan Atas Peta (kiri dari tombol zoom MapLibre): 1 Tombol Konsolidasi "Layer & Peta" (3D, WMS, Zona KRB, Graf, Pengungsian, Legenda KRB Resmi) */}
      <div ref={layerBoxRef} className="no-print pointer-events-none absolute top-3 right-12 z-20 flex flex-col items-end">
        <button
          type="button"
          onClick={() => {
            setLayersMenuOpen((v) => !v);
            setSearchOpen(false);
          }}
          aria-expanded={layersMenuOpen}
          aria-label="Pengaturan layer dan tampilan peta"
          className={`pointer-events-auto inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-semibold shadow-[0_4px_16px_rgba(15,23,42,0.12)] ring-1 backdrop-blur-xs transition-all ${
            layersMenuOpen
              ? "bg-slate-900 text-white ring-slate-900"
              : "bg-white/96 text-slate-800 ring-slate-900/10 hover:bg-white hover:text-slate-950"
          }`}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span className="hidden sm:inline">Layer &amp; Peta</span>
          <span className="sm:hidden">Layer</span>
          {(showWms || showCorridors || effective3D) && !layersMenuOpen && (
            <span className="h-1.5 w-1.5 rounded-full bg-slate-900" aria-hidden="true" />
          )}
        </button>

        {/* Popover Terpadu Layer, Tampilan 3D & Legenda KRB Resmi PVMBG (Tertutup Default) */}
        {layersMenuOpen && (
          <div className="ui-popover-enter ops-scroll pointer-events-auto mt-1.5 max-h-[70vh] w-68 overflow-y-auto rounded-2xl bg-white/98 p-3 text-xs shadow-[0_12px_32px_rgba(15,23,42,0.18)] ring-1 ring-slate-900/10 backdrop-blur-xs">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-500">Layer &amp; Tampilan Peta</span>
              <button
                type="button"
                onClick={() => setLayersMenuOpen(false)}
                aria-label="Tutup menu layer"
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>

            <div className="space-y-1.5">
              {mode === "public" && (
                <button
                  type="button"
                  onClick={() => setNavigation3D(!effective3D)}
                  aria-pressed={effective3D}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[11.5px] font-medium transition-colors ${
                    effective3D ? "bg-slate-900 text-white" : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Navigation className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                    <span>Navigasi 3D Stabil (45°)</span>
                  </span>
                  <span className="text-[10px] font-semibold">{effective3D ? "Aktif" : "2D"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowWms((prev) => !prev)}
                aria-pressed={showWms}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[11.5px] font-medium transition-colors ${
                  showWms ? "bg-slate-900 text-white" : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Layers className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                  <span>WMS Resmi PVMBG</span>
                </span>
                <span className="text-[10px] font-semibold">{showWms ? "Aktif" : "Mati"}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowShelters((prev) => !prev)}
                aria-pressed={showShelters}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[11.5px] font-medium transition-colors ${
                  showShelters
                    ? "bg-slate-900 text-white"
                    : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Tent className={`h-3.5 w-3.5 ${showShelters ? "text-emerald-400" : "text-slate-500"}`} strokeWidth={1.9} aria-hidden="true" />
                  <span>Pengungsian Aman</span>
                </span>
                <span className="text-[10px] font-semibold">{showShelters ? "Aktif" : "Mati"}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowZones((prev) => !prev)}
                aria-pressed={showZones}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[11.5px] font-medium transition-colors ${
                  showZones
                    ? "bg-slate-900 text-white"
                    : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Radar className={`h-3.5 w-3.5 ${showZones ? "text-amber-400" : "text-slate-500"}`} strokeWidth={1.9} aria-hidden="true" />
                  <span>Zona KRB / Geofence</span>
                </span>
                <span className="text-[10px] font-semibold">{showZones ? "Aktif" : "Mati"}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowCorridors((prev) => !prev)}
                aria-pressed={showCorridors}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[11.5px] font-medium transition-colors ${
                  showCorridors
                    ? "bg-slate-200/80 text-slate-950"
                    : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Route className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                  <span>Graf Jalan Koridor</span>
                </span>
                <span className="text-[10px] font-semibold">{showCorridors ? "Aktif" : "Mati"}</span>
              </button>

              <button
                type="button"
                onClick={() => setBasemapMode((prev) => (prev === "osm_crisp" ? "osm_muted" : "osm_crisp"))}
                className="flex w-full items-center justify-between rounded-xl bg-slate-50 px-2.5 py-2 text-left text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-100"
              >
                <span className="inline-flex items-center gap-2">
                  <MapIcon className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                  <span>Peta Dasar</span>
                </span>
                <span className="text-[10px] font-semibold text-slate-500">
                  {basemapMode === "osm_crisp" ? "OSM Tajam" : "OSM Redup"}
                </span>
              </button>

              {/* Legenda Peta & KRB Resmi PVMBG (tergabung rapi di dalam popover Layer & Peta) */}
              <div className="border-t border-slate-100 pt-1.5">
                <button
                  type="button"
                  onClick={() => setLegendOpen((v) => !v)}
                  aria-expanded={legendOpen}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[11.5px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-950"
                >
                  <span>Legenda &amp; KRB Resmi PVMBG</span>
                  {legendOpen ? (
                    <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                  )}
                </button>
                {legendOpen && (
                  <div className="mt-1 space-y-2 rounded-xl border border-slate-100 bg-slate-50/70 px-2.5 py-2 text-[11px] text-slate-600">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-slate-800">
                        <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#DC2626]" />
                        P1 Utama
                      </span>
                      <span className="mono-num text-[10.5px] font-semibold text-p1-fg">&ge;70</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-slate-800">
                        <span className="inline-block h-2.5 w-2.5 rounded-full border border-amber-500 bg-white" />
                        P2 Menengah
                      </span>
                      <span className="mono-num text-[10.5px] font-semibold text-p2-fg">40-69</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-slate-800">
                        <span className="inline-block h-2.5 w-2.5 rounded-full border border-blue-600 bg-white" />
                        P3 Pantau
                      </span>
                      <span className="mono-num text-[10.5px] font-semibold text-p3-fg">&lt;40</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-slate-800">
                        <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#15803D]" />
                        Pengungsian Aman
                      </span>
                      <span className="mono-num text-[10px] font-semibold text-safe-fg">Shelter</span>
                    </div>
                    <div className="my-1 border-t border-slate-200/70" />
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-[3px] w-4 rounded-full bg-[#1D4ED8]" />
                      <span>Rute keluar aman</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-[3px] w-4 rounded-full bg-[#15803D]" />
                      <span>Jalur sudah dilalui</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-0 w-4 border-t-2 border-dashed border-[#DC2626]" />
                      <span>Putus / alur lahar</span>
                    </div>
                    <div className="my-1 border-t border-slate-200/70" />
                    <p className="text-[10px] font-semibold text-slate-400">4 Bencana Nasional (PVMBG)</p>
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#DC2626] ring-2 ring-red-200" />
                      <span>Gunung Api Siaga/Awas</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#D97706]" />
                      <span>Gunung Api Waspada</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#EA580C] ring-2 ring-sky-500/70" />
                      <span>Gempa / Potensi Tsunami</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#92400E]" />
                      <span>Gerakan Tanah / Longsor</span>
                    </div>
                    {!wmsLegendHidden && (
                      <div className="mt-1.5 border-t border-slate-200/70 pt-2">
                        <p className="mb-1 text-[10px] font-semibold text-slate-400">Legenda KRB WMS PVMBG</p>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/media/wms?request=GetLegendGraphic&layers=${encodeURIComponent(PVMBG_WMS_LAYER)}`}
                          alt={`Legenda WMS ${PVMBG_WMS_LAYER}`}
                          loading="lazy"
                          onError={() => setWmsLegendHidden(true)}
                          className="max-h-24 w-auto rounded border border-slate-200 bg-white p-1"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* HUD Status Navigasi 3D / GPS Real-Time + Tombol Pusatkan / Kembali ke 2D */}
      {(effective3D || (mode === "public" && isLiveGpsActive)) && (
        <div className="no-print absolute top-16 left-3.5 z-10 flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-full bg-slate-950/90 px-3 py-1 text-[11px] font-medium text-white shadow-md ring-1 ring-white/15">
            <span
              className={`h-2 w-2 rounded-full ${
                userPosition?.inHazardZone
                  ? "bg-red-500"
                  : isLiveGpsActive
                    ? "bg-emerald-400"
                    : "bg-blue-400"
              }`}
              aria-hidden="true"
            />
            <span className="mono-num">
              {isLiveGpsActive
                ? `GPS Real-Time${effective3D ? " · 3D" : ""}${!followPaused ? " · Mengikuti" : " · Dijeda"}`
                : `3D Stabil · 45°${isNavigatingExit && !followPaused ? " · Mengikuti" : ""}`}
            </span>
            {effective3D ? (
              <button
                type="button"
                onClick={() => setNavigation3D(false)}
                className="ml-1 rounded-full bg-white/12 px-2 py-0.5 text-[10.5px] font-medium text-white transition-colors hover:bg-white/22"
              >
                2D Datar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setNavigation3D(true)}
                className="ml-1 rounded-full bg-white/12 px-2 py-0.5 text-[10.5px] font-medium text-white transition-colors hover:bg-white/22"
              >
                3D
              </button>
            )}
          </div>

          {followPaused && (isNavigatingExit || isLiveGpsActive) && (
            <button
              type="button"
              onClick={handleRecenterOnUser}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1 text-[11px] font-semibold text-slate-900 shadow-md ring-1 ring-slate-900/10 hover:bg-slate-50"
            >
              <LocateFixed className="h-3 w-3 text-p3-fg" strokeWidth={2} aria-hidden="true" />
              <span>Pusatkan ke posisi</span>
            </button>
          )}
        </div>
      )}

      {/* Status Layer WMS PVMBG Aktif (proxy same-origin, bebas CORS/403) atau Fallback */}
      {showWms && wmsUnavailable && (
        <div
          className={`no-print absolute left-3.5 z-10 flex max-w-xs items-start gap-2 rounded-xl bg-warn-bg/96 px-3 py-2 text-[11px] font-medium text-warn-fg shadow-md ring-1 ring-amber-300 ${
            effective3D ? "top-26" : "top-16"
          }`}
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" strokeWidth={2} aria-hidden="true" />
          <span>
            Layer WMS resmi PVMBG saat ini tidak dapat dijangkau; peta tetap memakai poligon geofence lokal.
          </span>
        </div>
      )}

      {showWms && !wmsUnavailable && (
        <div
          className={`no-print absolute left-3.5 z-10 flex max-w-sm items-center gap-2 rounded-full bg-slate-900/92 px-3 py-1.5 text-[11px] font-medium text-white shadow-md ring-1 ring-white/15 ${
            effective3D ? "top-26" : "top-16"
          }`}
        >
          <Layers className="h-3.5 w-3.5 shrink-0 text-sky-300" strokeWidth={2} aria-hidden="true" />
          <span className="truncate">WMS PVMBG · {PVMBG_WMS_LAYER}</span>
          <button
            type="button"
            onClick={() => {
              if (effective3D) setNavigation3D(false);
              mapRef.current?.easeTo({ center: [107.14, -6.822], zoom: 11.2, pitch: 0, bearing: 0, duration: 700 });
            }}
            className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[10.5px] font-semibold text-white transition-colors hover:bg-white/25"
          >
            Lihat Jabar
          </button>
        </div>
      )}

      {/* Legenda kini menyatu di dalam popover "Layer & Peta" agar sisi kiri peta tetap bersih luas */}

      {/* Info Zonasi WMS PVMBG (GetFeatureInfo saat WMS aktif dan pengguna klik titik peta) */}
      {showWms && wmsFeatureInfo && (
        <div className="no-print absolute bottom-12 left-3.5 z-10 w-64 rounded-xl bg-white/96 p-3 text-[11px] shadow-[0_8px_24px_rgba(15,23,42,0.14)] ring-1 ring-slate-900/10 backdrop-blur-xs sm:bottom-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-semibold text-slate-900">Info Zonasi WMS PVMBG</span>
            <button
              type="button"
              onClick={() => setWmsFeatureInfo(null)}
              aria-label="Tutup info zonasi WMS"
              className="rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>
          <p className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
            {wmsFeatureInfo.lat.toFixed(4)}, {wmsFeatureInfo.lng.toFixed(4)} · {wmsFeatureInfo.layers}
          </p>
          <dl className="mt-2 space-y-1 border-t border-slate-100 pt-1.5">
            {wmsFeatureInfo.entries.map(([key, value]) => (
              <div key={key} className="flex items-baseline justify-between gap-2">
                <dt className="truncate text-[10.5px] text-slate-500">{key}</dt>
                <dd className="max-w-[140px] truncate text-right font-medium text-slate-800">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* Ringkasan Rute Aktif (Floating Card ala Airbnb / Apple Maps) */}
      {activeRoute && (
        <div className="no-print absolute right-3 bottom-12 left-3 z-10 hidden max-w-md rounded-2xl bg-white/96 px-4 py-3 text-xs shadow-[0_8px_24px_rgba(15,23,42,0.14)] ring-1 ring-slate-900/8 backdrop-blur-xs sm:bottom-3.5 sm:left-auto sm:right-28 lg:block">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 font-semibold text-slate-900">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-p3-bg text-p3-fg">
                <Route className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              </span>
              <span className="truncate">
                {activeRoute.reachable
                  ? `Menuju ${activeRoute.target_name ?? "Titik Aman"}`
                  : "Rute aman tidak tersedia"}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {activeRoute.reachable && activeRoute.distance_km !== null && (
                <span className="mono-num rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                  {activeRoute.distance_km.toFixed(1)} km
                </span>
              )}
              {onClearRoute && (
                <button
                  type="button"
                  onClick={onClearRoute}
                  aria-label="Tutup ringkasan rute"
                  className="rounded-full p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              )}
            </div>
          </div>
          <p className="mt-1.5 text-[11px] leading-snug text-slate-500">{activeRoute.notice}</p>
        </div>
      )}
    </div>
  );
}
