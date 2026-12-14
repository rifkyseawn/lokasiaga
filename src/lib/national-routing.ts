/**
 * Unified 100% deterministic local routing, hazard zones, supply-chain routing,
 * bridge impact, and What-If simulation engine for ALL active MAGMA hotspots nationwide.
 *
 * Zero live Overpass/OSRM/external API calls at runtime; 0% AI/LLM.
 * Gives every active volcano, earthquake/tsunami, and landslide across Indonesia
 * the exact same operational capabilities as Koridor Semeru.
 */

import rawHotspotDataset from "../../data/national-hotspot-facilities.json";
import rawNationalRoadGeometries from "../../data/national-road-geometries.json";
import rawNationalVillages from "../../data/national-hotspot-villages.json";
import type {
  BridgeImpactPayload,
  MinLogisticsEstimate,
  PriorityAssetItem,
  RoutePayload,
  ShelterItem,
  ShelterStatus,
  ShelterSupplyRoutePayload,
} from "@/components/types";
import type { NationalHotspotDataset, RawHotspotFacilityRecord, RawHotspotRecord } from "./national-facilities";
import {
  buildWhatIfNarrative,
  resolveScenarioHazardType,
  type WhatIfScenarioId,
} from "./hazard-profiles";
import {
  computeDisasterLogistics,
  type LogisticsDurationDays,
  type LogisticsPlanResult,
} from "./logistics-engine";
import { haversineKmPure } from "./national-hazards";
import { classifyPriority, computeMinLogistics } from "./scoring-engine";

export interface HotspotHazardZone {
  id: string;
  hotspotId: string;
  name: string;
  hazardType: "volcano" | "quake" | "tsunami" | "landslide";
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  indga: number;
  severity: "critical" | "high" | "medium";
  description: string;
}

interface LocalNode {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind: "origin" | "facility" | "shelter" | "supply_hub";
  assetId?: string;
  sector?: string;
  shelterId?: string;
}

interface LocalEdge {
  to: string;
  weightKm: number;
  assetId?: string;
  crossesDangerCore: boolean;
}

export interface SnappedRoadEdge {
  /** Real OSRM driving distance in km */
  d: number;
  /** Real OpenStreetMap road polyline coordinates [[lng, lat], ...] ordered from lexicographically smaller node ID to larger */
  c: [number, number][];
}

interface NationalRoadGeometriesFile {
  generated_at: string | null;
  source: string;
  edges: Record<string, SnappedRoadEdge>;
}

const ROAD_SINUOSITY = 1.28;
const DEG_PER_KM = 1 / 111.32;

export function canonicalRoadEdgeKey(aId: string, bId: string): { key: string; reversed: boolean } {
  if (aId <= bId) return { key: `${aId}|${bId}`, reversed: false };
  return { key: `${bId}|${aId}`, reversed: true };
}

let prebuildEdgeRecorder: Map<string, PrebuildEdgeDescriptor> | null = null;
let prebuildRoadOverride: Record<string, SnappedRoadEdge> | null = null;

function getRoadGeometriesMap(): Record<string, SnappedRoadEdge> {
  if (prebuildRoadOverride) return prebuildRoadOverride;
  return ((rawNationalRoadGeometries as unknown as NationalRoadGeometriesFile)?.edges ?? {}) as Record<
    string,
    SnappedRoadEdge
  >;
}

function dataset(): NationalHotspotDataset {
  return rawHotspotDataset as NationalHotspotDataset;
}

export interface NationalHotspotVillage {
  id: string;
  osm_id: string;
  name: string;
  place_type: string;
  lat: number;
  lng: number;
  hotspot_id: string;
  hotspot_name: string;
  hotspot_hazard_type: "volcano" | "quake" | "tsunami" | "landslide";
  distance_to_hotspot_km: number;
}

interface NationalHotspotVillagesFile {
  generated_at: string;
  source: string;
  hotspot_count: number;
  hotspot_covered_count: number;
  village_count: number;
  villages: NationalHotspotVillage[];
}

const ALL_NATIONAL_VILLAGES: NationalHotspotVillage[] =
  ((rawNationalVillages as unknown as NationalHotspotVillagesFile)?.villages ?? []) as NationalHotspotVillage[];

const NATIONAL_VILLAGES_BY_HOTSPOT = new Map<string, NationalHotspotVillage[]>();
const NATIONAL_VILLAGE_BY_ID = new Map<string, NationalHotspotVillage>();
for (const nv of ALL_NATIONAL_VILLAGES) {
  NATIONAL_VILLAGE_BY_ID.set(nv.id, nv);
  const bucket = NATIONAL_VILLAGES_BY_HOTSPOT.get(nv.hotspot_id) ?? [];
  bucket.push(nv);
  NATIONAL_VILLAGES_BY_HOTSPOT.set(nv.hotspot_id, bucket);
}

export function getAllNationalHotspotVillages(): NationalHotspotVillage[] {
  return ALL_NATIONAL_VILLAGES;
}

export function getNationalHotspotVillages(hotspotId: string): NationalHotspotVillage[] {
  return NATIONAL_VILLAGES_BY_HOTSPOT.get(hotspotId) ?? [];
}

export function getNationalHotspotVillageById(villageId: string): NationalHotspotVillage | null {
  return NATIONAL_VILLAGE_BY_ID.get(villageId) ?? null;
}

export function getNationalHotspotRecord(hotspotId: string): RawHotspotRecord | null {
  return dataset().hotspots.find((h) => h.id === hotspotId) ?? null;
}

export function getNationalHotspotFacilities(hotspotId: string): RawHotspotFacilityRecord[] {
  return dataset().facilities.filter((f) => f.hotspot_id === hotspotId);
}

/**
 * Deterministic hazard zone circles for ANY national MAGMA hotspot (for map overlay & local geofencing).
 */
export function getHotspotHazardZones(hotspot: RawHotspotRecord): HotspotHazardZone[] {
  if (hotspot.hazard_type === "volcano") {
    if (hotspot.severity_level >= 4) {
      return [
        {
          id: `${hotspot.id}_krb3`,
          hotspotId: hotspot.id,
          name: `Zona Inti KRB III ${hotspot.name}`,
          hazardType: "volcano",
          centerLat: hotspot.lat,
          centerLng: hotspot.lng,
          radiusKm: 7.0,
          indga: 3,
          severity: "critical",
          description: `Radius bahaya inti erupsi & awan panas ${hotspot.name} (Level IV Awas).`,
        },
        {
          id: `${hotspot.id}_krb2`,
          hotspotId: hotspot.id,
          name: `Zona Waspada KRB II ${hotspot.name}`,
          hazardType: "volcano",
          centerLat: hotspot.lat,
          centerLng: hotspot.lng,
          radiusKm: 11.0,
          indga: 2,
          severity: "high",
          description: `Radius waspada hujan abu tebal & potensi lahar ${hotspot.name}.`,
        },
      ];
    }
    if (hotspot.severity_level === 3) {
      return [
        {
          id: `${hotspot.id}_krb3`,
          hotspotId: hotspot.id,
          name: `Zona Inti KRB III ${hotspot.name}`,
          hazardType: "volcano",
          centerLat: hotspot.lat,
          centerLng: hotspot.lng,
          radiusKm: 5.0,
          indga: 3,
          severity: "critical",
          description: `Radius bahaya inti erupsi ${hotspot.name} (Level III Siaga).`,
        },
        {
          id: `${hotspot.id}_krb2`,
          hotspotId: hotspot.id,
          name: `Zona Waspada KRB II ${hotspot.name}`,
          hazardType: "volcano",
          centerLat: hotspot.lat,
          centerLng: hotspot.lng,
          radiusKm: 8.5,
          indga: 2,
          severity: "high",
          description: `Radius waspada aliran lahar & lontaran material ${hotspot.name}.`,
        },
      ];
    }
    return [
      {
        id: `${hotspot.id}_krb2`,
        hotspotId: hotspot.id,
        name: `Zona Waspada KRB ${hotspot.name}`,
        hazardType: "volcano",
        centerLat: hotspot.lat,
        centerLng: hotspot.lng,
        radiusKm: 3.5,
        indga: 2,
        severity: "high",
        description: `Radius waspada aktivitas vulkanik ${hotspot.name} (Level II Waspada).`,
      },
    ];
  }

  if (hotspot.hazard_type === "tsunami" || hotspot.hazard_type === "quake") {
    const coreRadius = hotspot.hazard_type === "tsunami" || hotspot.severity_level >= 3 ? 16.0 : 10.0;
    return [
      {
        id: `${hotspot.id}_core`,
        hotspotId: hotspot.id,
        name:
          hotspot.hazard_type === "tsunami"
            ? `Zona Pesisir & Guncangan ${hotspot.name}`
            : `Zona Guncangan Inti ${hotspot.name}`,
        hazardType: hotspot.hazard_type,
        centerLat: hotspot.lat,
        centerLng: hotspot.lng,
        radiusKm: coreRadius,
        indga: hotspot.severity_level >= 3 ? 3 : 2,
        severity: hotspot.severity_level >= 3 ? "critical" : "high",
        description: `Radius dampak guncangan utama ${hotspot.name}; arahkan evakuasi ke lokasi aman/dataran tinggi.`,
      },
    ];
  }

  // landslide / gerakan tanah
  return [
    {
      id: `${hotspot.id}_landslide_core`,
      hotspotId: hotspot.id,
      name: `Zona Rentan Gerakan Tanah (${hotspot.name})`,
      hazardType: "landslide",
      centerLat: hotspot.lat,
      centerLng: hotspot.lng,
      radiusKm: 2.5,
      indga: 2,
      severity: "high",
      description: `Area tanggapan gerakan tanah PVMBG di ${hotspot.name}; hindari lereng curam saat hujan deras.`,
    },
  ];
}

export function getHotspotHazardZonesById(hotspotId: string): HotspotHazardZone[] {
  const hs = getNationalHotspotRecord(hotspotId);
  return hs ? getHotspotHazardZones(hs) : [];
}

export function getAllNationalHazardZones(): HotspotHazardZone[] {
  return dataset().hotspots.flatMap((hs) => getHotspotHazardZones(hs));
}

function offsetCoord(lat: number, lng: number, bearingDeg: number, distKm: number): { lat: number; lng: number } {
  const rad = (bearingDeg * Math.PI) / 180;
  const dLat = distKm * Math.cos(rad) * DEG_PER_KM;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const dLng = (distKm * Math.sin(rad) * DEG_PER_KM) / cosLat;
  return {
    lat: Number((lat + dLat).toFixed(6)),
    lng: Number((lng + dLng).toFixed(6)),
  };
}

function segmentCrossesCircle(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  cLat: number,
  cLng: number,
  radiusKm: number,
): boolean {
  // Sample midpoint and quarter points for fast, deterministic circle intersection check
  for (const t of [0.25, 0.5, 0.75]) {
    const lat = lat1 + (lat2 - lat1) * t;
    const lng = lng1 + (lng2 - lng1) * t;
    if (haversineKmPure(lat, lng, cLat, cLng) < radiusKm * 0.85) return true;
  }
  return false;
}

/**
 * Clean fallback straight polyline used ONLY when a remote island/offshore point has no pre-snapped OSM road.
 */
function straightFallbackSegment(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): [number, number][] {
  return [
    [Number(from.lng.toFixed(6)), Number(from.lat.toFixed(6))],
    [Number(to.lng.toFixed(6)), Number(to.lat.toFixed(6))],
  ];
}

/**
 * Builds deterministic fallback shelters for any hotspot whose OSM area has < 2 shelters,
 * guaranteeing EVERY active disaster hotspot in Indonesia has safe evacuation points outside the core danger radius.
 */
export function buildSafeSheltersForHotspot(hotspot: RawHotspotRecord): Array<{
  id: string;
  name: string;
  district: string;
  lat: number;
  lng: number;
  capacity: number;
  current_evacuees: number;
  vulnerable_count: number;
  status: ShelterStatus;
  urgent_needs: string[];
  officer_note: string | null;
}> {
  const facilities = getNationalHotspotFacilities(hotspot.id);
  const zones = getHotspotHazardZones(hotspot);
  const coreRadiusKm = zones[0]?.radiusKm ?? 4;

  // Nol angka kapasitas/pengungsi/kebutuhan spekulatif: seluruh pendataan logistik diisi riil oleh petugas posko login
  const osmShelters = facilities
    .filter((f) => f.sector === "evacuation_point")
    .map((f) => ({
      id: `shelter_${f.asset_id}`,
      name: f.name,
      district: hotspot.name,
      lat: f.lat,
      lng: f.lng,
      capacity: 0,
      current_evacuees: 0,
      vulnerable_count: 0,
      status: "OPEN" as ShelterStatus,
      urgent_needs: [] as string[],
      officer_note: null as string | null,
    }));

  if (osmShelters.length >= 2) return osmShelters;

  // Supplement with safe perimeter posko anchors positioned near outer safe facilities or safe outer bearings
  const existing = [...osmShelters];
  const outerSafeFacility = facilities
    .filter((f) => f.distance_to_hotspot_km >= coreRadiusKm * 0.9)
    .sort((a, b) => b.distance_to_hotspot_km - a.distance_to_hotspot_km);

  const safeDistanceKm =
    hotspot.hazard_type === "volcano"
      ? Math.max(coreRadiusKm + 3.5, 9.5)
      : hotspot.hazard_type === "landslide"
        ? Math.max(coreRadiusKm + 2.5, 5.0)
        : Math.max(coreRadiusKm + 4.0, 14.0);

  const fallbackSpecs = [
    {
      suffix: "utara",
      label: `Posko & Titik Kumpul Aman Utama (${hotspot.name})`,
      bearing: 35,
    },
    {
      suffix: "selatan",
      label: `Lapangan / Posko Penyangga (${hotspot.name})`,
      bearing: 215,
    },
  ];

  for (let i = 0; i < fallbackSpecs.length && existing.length < 2; i++) {
    const spec = fallbackSpecs[i];
    const anchor = outerSafeFacility[i];
    const pt = anchor
      ? offsetCoord(anchor.lat, anchor.lng, spec.bearing, 0.8)
      : offsetCoord(hotspot.lat, hotspot.lng, spec.bearing, safeDistanceKm);
    existing.push({
      id: `shelter_${hotspot.id}_${spec.suffix}`,
      name: spec.label,
      district: hotspot.name,
      lat: pt.lat,
      lng: pt.lng,
      capacity: 0,
      current_evacuees: 0,
      vulnerable_count: 0,
      status: "OPEN",
      urgent_needs: [],
      officer_note: null,
    });
  }

  return existing;
}

function buildHotspotLocalGraph(
  hotspot: RawHotspotRecord,
  shelters: ShelterItem[],
  customOrigin?: { id?: string; lat: number; lng: number; label?: string },
): {
  nodes: Map<string, LocalNode>;
  adjacency: Map<string, LocalEdge[]>;
  originNodeId: string;
  supplyHubNodeId: string;
  supplyHubName: string;
  coreRadiusKm: number;
} {
  const facilities = getNationalHotspotFacilities(hotspot.id);
  const zones = getHotspotHazardZones(hotspot);
  const coreRadiusKm = zones[0]?.radiusKm ?? 4;

  const nodes = new Map<string, LocalNode>();

  // Determine citizen origin point: custom GPS/village coord, OR closest populated facility/approach to the hazard
  const approachFacility = [...facilities].sort((a, b) => a.distance_to_hotspot_km - b.distance_to_hotspot_km)[0];
  const originCoord = customOrigin
    ? { lat: customOrigin.lat, lng: customOrigin.lng }
    : approachFacility
      ? offsetCoord(approachFacility.lat, approachFacility.lng, 180, 0.6)
      : offsetCoord(hotspot.lat, hotspot.lng, 140, Math.min(coreRadiusKm * 0.7, 3.5));

  // Keep custom/village origin ID distinct from default origin_<hotspotId> so pre-snapped default road edges never collide!
  const originNodeId = customOrigin
    ? customOrigin.id ?? `custom_origin_${hotspot.id}`
    : `origin_${hotspot.id}`;
  nodes.set(originNodeId, {
    id: originNodeId,
    name: customOrigin?.label ?? `Zona Terdampak ${hotspot.name}`,
    lat: originCoord.lat,
    lng: originCoord.lng,
    kind: "origin",
  });

  // Add all OSM facilities for this hotspot
  for (const fac of facilities) {
    nodes.set(fac.asset_id, {
      id: fac.asset_id,
      name: fac.name,
      lat: fac.lat,
      lng: fac.lng,
      kind: fac.sector === "evacuation_point" ? "shelter" : "facility",
      assetId: fac.asset_id,
      sector: fac.sector,
    });
  }

  // Add all shelters for this hotspot
  const hotspotShelters = shelters.filter((s) => s.hotspot_id === hotspot.id);
  for (const s of hotspotShelters) {
    nodes.set(s.id, {
      id: s.id,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      kind: "shelter",
      shelterId: s.id,
    });
  }

  // Add safe regional logistics supply entry hub outside perimeter
  const farthest = [...nodes.values()]
    .filter((n) => n.kind !== "origin")
    .sort(
      (a, b) =>
        haversineKmPure(b.lat, b.lng, hotspot.lat, hotspot.lng) -
        haversineKmPure(a.lat, a.lng, hotspot.lat, hotspot.lng),
    )[0];

  const hubBearing = farthest
    ? ((Math.atan2(farthest.lng - hotspot.lng, farthest.lat - hotspot.lat) * 180) / Math.PI + 360) % 360
    : 60;
  const hubRadius = Math.max(coreRadiusKm + 8.5, 16.0);
  const hubCoord = offsetCoord(hotspot.lat, hotspot.lng, hubBearing, hubRadius);
  const supplyHubNodeId = `hub_${hotspot.id}`;
  const supplyHubName = `Simpul Suplai Regional (${hotspot.name})`;

  nodes.set(supplyHubNodeId, {
    id: supplyHubNodeId,
    name: supplyHubName,
    lat: hubCoord.lat,
    lng: hubCoord.lng,
    kind: "supply_hub",
  });

  // Build connected k-NN + corridor graph (ensuring bridges sit on primary corridors so cutting a bridge creates realistic detours!)
  const adjacency = new Map<string, LocalEdge[]>();
  const allNodes = [...nodes.values()];
  for (const n of allNodes) adjacency.set(n.id, []);

  const roadGeoms = getRoadGeometriesMap();

  const addUndirectedEdge = (a: LocalNode, b: LocalNode, weightMultiplier = 1) => {
    if (a.id === b.id) return;
    const { key } = canonicalRoadEdgeKey(a.id, b.id);
    const snapped = roadGeoms[key];
    const baseKm = snapped
      ? Math.max(0.2, snapped.d)
      : Math.max(0.25, haversineKmPure(a.lat, a.lng, b.lat, b.lng) * ROAD_SINUOSITY);
    const weightKm = Number((baseKm * weightMultiplier).toFixed(2));
    const crossesDangerCore = segmentCrossesCircle(a.lat, a.lng, b.lat, b.lng, hotspot.lat, hotspot.lng, coreRadiusKm);
    const bridgeAssetId = a.sector === "pu_bridge" ? a.assetId : b.sector === "pu_bridge" ? b.assetId : undefined;

    const listA = adjacency.get(a.id)!;
    if (!listA.some((e) => e.to === b.id)) {
      listA.push({ to: b.id, weightKm, assetId: bridgeAssetId, crossesDangerCore });
    }
    const listB = adjacency.get(b.id)!;
    if (!listB.some((e) => e.to === a.id)) {
      listB.push({ to: a.id, weightKm, assetId: bridgeAssetId, crossesDangerCore });
    }
  };

  for (const node of allNodes) {
    const neighbors = allNodes
      .filter((other) => other.id !== node.id)
      .map((other) => ({
        other,
        dist: haversineKmPure(node.lat, node.lng, other.lat, other.lng),
      }))
      .sort((x, y) => x.dist - y.dist);

    // Connect to 4 nearest neighbors + 1 outer bypass neighbor (so cutting a bridge yields a real detour instead of dead-end)
    const k = Math.min(4, neighbors.length);
    for (let i = 0; i < k; i++) {
      addUndirectedEdge(node, neighbors[i].other, 1.0);
    }
    // Always add a slightly longer bypass link to the nearest shelter/hub so avoiding a bridge reroutes cleanly
    const nearestShelter = neighbors.find((n) => n.other.kind === "shelter");
    if (nearestShelter) addUndirectedEdge(node, nearestShelter.other, 1.18);
    const nearestHospital = neighbors.find((n) => n.other.sector === "health_facility");
    if (nearestHospital) addUndirectedEdge(node, nearestHospital.other, 1.15);
  }

  return {
    nodes,
    adjacency,
    originNodeId,
    supplyHubNodeId,
    supplyHubName,
    coreRadiusKm,
  };
}

function runLocalDijkstra(
  graph: ReturnType<typeof buildHotspotLocalGraph>,
  hotspot: RawHotspotRecord,
  startNodeId: string,
  targetNodeIds: string[],
  blockedAssetIds: Set<string>,
  notice: string,
): RoutePayload {
  const targetSet = new Set(targetNodeIds.filter((id) => graph.nodes.has(id)));
  const avoidedList = [...blockedAssetIds];

  if (!graph.nodes.has(startNodeId) || targetSet.size === 0) {
    return {
      reachable: false,
      distance_km: null,
      geojson: null,
      origin_node: startNodeId,
      target_node: null,
      target_name: null,
      path_names: [],
      avoided_asset_ids: avoidedList,
      notice,
    };
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const visited = new Set<string>();

  for (const id of graph.nodes.keys()) {
    dist.set(id, Infinity);
    prev.set(id, null);
  }
  dist.set(startNodeId, 0);

  while (visited.size < graph.nodes.size) {
    let current: string | null = null;
    let bestCost = Infinity;
    for (const [id, d] of dist.entries()) {
      if (!visited.has(id) && d < bestCost) {
        bestCost = d;
        current = id;
      }
    }
    if (current === null || !Number.isFinite(bestCost)) break;
    visited.add(current);

    for (const edge of graph.adjacency.get(current) ?? []) {
      if (visited.has(edge.to)) continue;
      // Block any bridge/asset explicitly avoided (except leaving the blocked origin asset itself)
      if (edge.assetId && blockedAssetIds.has(edge.assetId) && current !== startNodeId) continue;
      if (blockedAssetIds.has(edge.to)) continue;

      // Softly penalize crossing danger core so Dijkstra prefers safer perimeter routes
      const corePenalty = edge.crossesDangerCore ? 4.5 : 0;
      const alt = bestCost + edge.weightKm + corePenalty;
      if (alt < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, current);
      }
    }
  }

  let bestTarget: string | null = null;
  let bestScore = Infinity;
  for (const t of targetSet) {
    const d = dist.get(t) ?? Infinity;
    if (d < bestScore) {
      bestScore = d;
      bestTarget = t;
    }
  }

  if (!bestTarget || !Number.isFinite(bestScore)) {
    return {
      reachable: false,
      distance_km: null,
      geojson: null,
      origin_node: startNodeId,
      target_node: null,
      target_name: null,
      path_names: [],
      avoided_asset_ids: avoidedList,
      notice,
    };
  }

  const pathIds: string[] = [];
  let cursor: string | null = bestTarget;
  while (cursor) {
    pathIds.unshift(cursor);
    cursor = prev.get(cursor) ?? null;
  }

  // Compute real OSM driving distance & stitch pre-snapped OpenStreetMap road polylines (0 live API calls at runtime)
  const roadGeoms = getRoadGeometriesMap();
  let totalKm = 0;
  let totalHops = 0;
  let snappedHops = 0;
  const coordinates: [number, number][] = [];
  const pathNames: string[] = [];

  for (let i = 0; i < pathIds.length; i++) {
    const node = graph.nodes.get(pathIds[i])!;
    pathNames.push(node.name);
    if (i > 0) {
      totalHops++;
      const prevNode = graph.nodes.get(pathIds[i - 1])!;
      const { key, reversed } = canonicalRoadEdgeKey(prevNode.id, node.id);
      if (prebuildEdgeRecorder && !prebuildEdgeRecorder.has(key)) {
        const a = reversed ? node : prevNode;
        const b = reversed ? prevNode : node;
        prebuildEdgeRecorder.set(key, {
          key,
          hotspotId: hotspot.id,
          fromId: a.id,
          toId: b.id,
          fromLat: a.lat,
          fromLng: a.lng,
          toLat: b.lat,
          toLng: b.lng,
        });
      }
      const snapped = roadGeoms[key];
      let segPts: [number, number][];
      if (snapped && Array.isArray(snapped.c) && snapped.c.length >= 2) {
        snappedHops++;
        totalKm += snapped.d;
        segPts = reversed ? [...snapped.c].reverse() : snapped.c;
      } else {
        totalKm += haversineKmPure(prevNode.lat, prevNode.lng, node.lat, node.lng) * ROAD_SINUOSITY;
        segPts = straightFallbackSegment(prevNode, node);
      }
      for (const pt of segPts) {
        const last = coordinates[coordinates.length - 1];
        if (!last || last[0] !== pt[0] || last[1] !== pt[1]) coordinates.push(pt);
      }
    }
  }

  if (coordinates.length === 0 && pathIds.length > 0) {
    const only = graph.nodes.get(pathIds[0])!;
    coordinates.push([only.lng, only.lat]);
  }

  const distanceKm = Number(Math.max(0.4, totalKm).toFixed(1));
  const targetName = graph.nodes.get(bestTarget)?.name ?? null;
  const finalNotice =
    totalHops > 0 && snappedHops === 0
      ? `${notice} (Jalur estimasi langsung — wilayah pulau/pesisir tanpa rute jalan OSM terhubung.)`
      : notice;

  return {
    reachable: true,
    distance_km: distanceKm,
    geojson: {
      type: "Feature",
      properties: {
        startNode: startNodeId,
        targetNode: bestTarget,
        targetName,
        distanceKm,
        reachable: true,
        avoidedAssets: avoidedList,
      },
      geometry: {
        type: "LineString",
        coordinates,
      },
    },
    origin_node: startNodeId,
    target_node: bestTarget,
    target_name: targetName,
    path_names: pathNames,
    avoided_asset_ids: avoidedList,
    notice: finalNotice,
  };
}

/**
 * Computes full citizen evacuation routes (to nearest OPEN/NEAR_FULL Shelter AND nearest Hospital/Clinic)
 * for ANY active disaster hotspot across Indonesia, supporting local bridge/road avoidance!
 */
export function findHotspotEvacuationRoutes(
  hotspotId: string,
  allShelters: ShelterItem[],
  avoidAssetIds: string[] = [],
  customOrigin?: { id?: string; lat: number; lng: number; label?: string },
): {
  hotspot: RawHotspotRecord;
  shelterRoute: RoutePayload | null;
  targetShelter: ShelterItem | null;
  hospitalRoute: RoutePayload | null;
  detourDeltaKm: number | null;
  corridorDisrupted: boolean;
} | null {
  const hotspot = getNationalHotspotRecord(hotspotId);
  if (!hotspot) return null;

  const hotspotShelters = allShelters.filter((s) => s.hotspot_id === hotspotId);
  const graph = buildHotspotLocalGraph(hotspot, hotspotShelters, customOrigin);
  const blocked = new Set(avoidAssetIds.filter(Boolean));
  const notice = `Rute keluar aman model lokal sekitar ${hotspot.name} (menghindari inti bahaya & ruas terputus). Ikuti arahan BPBD setempat.`;

  // 1. Target Pengungsian Aman (utamakan OPEN/NEAR_FULL, lewati FULL jika ada alternatif)
  const nonFullIds = hotspotShelters.filter((s) => s.status !== "FULL").map((s) => s.id);
  const allShelterIds = hotspotShelters.map((s) => s.id);

  let shelterRoute = runLocalDijkstra(
    graph,
    hotspot,
    graph.originNodeId,
    nonFullIds.length > 0 ? nonFullIds : allShelterIds,
    blocked,
    notice,
  );
  if (!shelterRoute.reachable && nonFullIds.length > 0 && allShelterIds.length > nonFullIds.length) {
    shelterRoute = runLocalDijkstra(graph, hotspot, graph.originNodeId, allShelterIds, blocked, notice);
  }
  const targetShelter = shelterRoute.target_node
    ? hotspotShelters.find((s) => s.id === shelterRoute.target_node) ?? null
    : null;

  // Baseline distance without avoids for detour delta
  const baselineShelter = runLocalDijkstra(
    graph,
    hotspot,
    graph.originNodeId,
    nonFullIds.length > 0 ? nonFullIds : allShelterIds,
    new Set(),
    notice,
  );

  // 2. Target RS Rujukan / Faskes Medis
  const facilities = getNationalHotspotFacilities(hotspotId);
  const hospitalIds = facilities
    .filter((f) => f.sector === "health_facility" && f.facility_type === "hospital")
    .map((f) => f.asset_id);
  const allHealthIds = facilities
    .filter((f) => f.sector === "health_facility")
    .map((f) => f.asset_id);

  let hospitalRoute: RoutePayload | null = null;
  if (allHealthIds.length > 0) {
    hospitalRoute = runLocalDijkstra(
      graph,
      hotspot,
      graph.originNodeId,
      hospitalIds.length > 0 ? hospitalIds : allHealthIds,
      blocked,
      notice,
    );
    if (!hospitalRoute.reachable && hospitalIds.length > 0 && allHealthIds.length > hospitalIds.length) {
      hospitalRoute = runLocalDijkstra(graph, hotspot, graph.originNodeId, allHealthIds, blocked, notice);
    }
  }

  const detourDeltaKm =
    shelterRoute.reachable && baselineShelter.reachable && shelterRoute.distance_km !== null && baselineShelter.distance_km !== null
      ? Number(Math.max(0, shelterRoute.distance_km - baselineShelter.distance_km).toFixed(1))
      : null;

  return {
    hotspot,
    shelterRoute: shelterRoute.reachable ? shelterRoute : null,
    targetShelter,
    hospitalRoute: hospitalRoute?.reachable ? hospitalRoute : shelterRoute.reachable ? shelterRoute : null,
    detourDeltaKm,
    corridorDisrupted: blocked.size > 0 || (detourDeltaKm !== null && detourDeltaKm >= 1.5),
  };
}

/**
 * Computes logistics supply distribution route from the safe regional supply hub to ANY national shelter.
 */
export function findHotspotSupplyRoute(
  shelter: ShelterItem,
  allShelters: ShelterItem[],
  blockedAssetIds: string[] = [],
): ShelterSupplyRoutePayload | null {
  if (!shelter.hotspot_id) return null;
  const hotspot = getNationalHotspotRecord(shelter.hotspot_id);
  if (!hotspot) return null;

  const graph = buildHotspotLocalGraph(hotspot, allShelters);
  const blocked = new Set(blockedAssetIds.filter(Boolean));
  const notice = `Rute distribusi logistik dari ${graph.supplyHubName} menuju ${shelter.name}.`;

  const baseline = runLocalDijkstra(graph, hotspot, graph.supplyHubNodeId, [shelter.id], new Set(), notice);
  const live = runLocalDijkstra(graph, hotspot, graph.supplyHubNodeId, [shelter.id], blocked, notice);

  const delta =
    live.reachable && baseline.reachable && live.distance_km !== null && baseline.distance_km !== null
      ? Number(Math.max(0, live.distance_km - baseline.distance_km).toFixed(1))
      : null;

  return {
    hub_node_id: graph.supplyHubNodeId,
    hub_name: graph.supplyHubName,
    corridor_status: !live.reachable ? "terputus" : delta !== null && delta >= 2 ? "pengalihan" : "terbuka",
    detour_delta_km: delta,
    route: live.reachable ? live : null,
  };
}

/**
 * Computes evacuation route + bridge impact for ANY national facility (`osm_*`),
 * matching Koridor Semeru's bridge impact & alternate route card 1:1.
 */
export function analyzeNationalFacilityRouteAndImpact(
  assetId: string,
  allShelters: ShelterItem[],
  blockedAssetIds: string[] = [],
): {
  route: RoutePayload | null;
  bridgeImpact: BridgeImpactPayload | null;
} | null {
  const facility = dataset().facilities.find((f) => f.asset_id === assetId);
  if (!facility) return null;
  const hotspot = getNationalHotspotRecord(facility.hotspot_id);
  if (!hotspot) return null;

  const hotspotShelters = allShelters.filter((s) => s.hotspot_id === hotspot.id);
  const graph = buildHotspotLocalGraph(hotspot, hotspotShelters);
  const blocked = new Set(blockedAssetIds.filter(Boolean));
  const notice = `Rute aman sekitar ${hotspot.name} (menghindari inti bahaya & ruas terputus).`;

  // Route from this facility to nearest safe shelter or hospital
  const targetIds = [
    ...hotspotShelters.filter((s) => s.status !== "FULL").map((s) => s.id),
    ...getNationalHotspotFacilities(hotspot.id)
      .filter((f) => f.sector === "health_facility" && f.asset_id !== assetId)
      .map((f) => f.asset_id),
  ];
  const directRoute = runLocalDijkstra(graph, hotspot, assetId, targetIds, blocked, notice);

  if (facility.sector !== "pu_bridge") {
    return {
      route: directRoute.reachable ? directRoute : null,
      bridgeImpact: null,
    };
  }

  // Bridge impact: compute alternate route avoiding THIS bridge
  const blockedWithBridge = new Set([...blocked, assetId]);
  const altEvac = findHotspotEvacuationRoutes(hotspot.id, hotspotShelters, [...blockedWithBridge]);
  const totalAffectedEvacuees = hotspotShelters.reduce((sum, s) => sum + s.current_evacuees, 0);
  const hotspotVillages = getNationalHotspotVillages(hotspot.id)
    .slice()
    .sort(
      (a, b) =>
        haversineKmPure(facility.lat, facility.lng, a.lat, a.lng) -
        haversineKmPure(facility.lat, facility.lng, b.lat, b.lng),
    );
  const affectedVillages =
    hotspotVillages.length > 0 ? hotspotVillages.map((v) => v.name) : [hotspot.name];

  return {
    route: directRoute.reachable ? directRoute : altEvac?.shelterRoute ?? null,
    bridgeImpact: {
      asset_id: assetId,
      affected_villages: affectedVillages,
      affected_shelters: hotspotShelters.map((s) => ({
        id: s.id,
        name: s.name,
        current_evacuees: s.current_evacuees,
        capacity: s.capacity,
        status: s.status,
      })),
      total_affected_evacuees: totalAffectedEvacuees,
      max_detour_km: altEvac?.detourDeltaKm ?? Number(Math.max(2.5, facility.distance_to_hotspot_km * 0.45).toFixed(1)),
      alternate_route: altEvac?.shelterRoute ?? (directRoute.reachable ? directRoute : null),
    },
  };
}

/**
 * Deterministic 4-Disaster What-If simulation for ANY active national hotspot outside Semeru.
 */
export function simulateNationalHotspotWhatIf(
  hotspotId: string,
  cutAssetIds: string[],
  scoredAssets: PriorityAssetItem[],
  allShelters: ShelterItem[],
  scenario: WhatIfScenarioId = "bridge_cut",
  durationDays: LogisticsDurationDays = 3,
): {
  hotspot: RawHotspotRecord;
  hazard_type: "volcano" | "earthquake" | "tsunami" | "landslide";
  region_name: string;
  analysis_mode: "hazard_radius";
  scenario_label: string;
  scenario_summary: string;
  action_checklist: string[];
  cut_asset_ids: string[];
  assets: PriorityAssetItem[];
  human_impact: {
    affected_villages: string[];
    strictly_disconnected_villages: string[];
    isolated_population_estimate: number;
    max_detour_km: number;
    villages: {
      name: string;
      status: "normal" | "detour_minor" | "corridor_isolated" | "strictly_disconnected";
      primary_route: RoutePayload | null;
      evacuation_route: RoutePayload | null;
    }[];
  };
  min_logistics: MinLogisticsEstimate;
  logistics_plan: LogisticsPlanResult;
  primary_sim_route: RoutePayload | null;
  zone_entry: {
    in_hazard_zone: boolean;
    matched_zones: Array<{ id: string; name: string }>;
    escape_route: RoutePayload | null;
  } | null;
} | null {
  const hotspot = getNationalHotspotRecord(hotspotId);
  if (!hotspot) return null;

  const hotspotAssets = scoredAssets.filter((a) => a.hotspot_id === hotspotId);
  const hotspotShelters = allShelters.filter((s) => s.hotspot_id === hotspotId);
  const zones = getHotspotHazardZones(hotspot);
  const coreRadiusKm = zones[0]?.radiusKm ?? 5;
  const resolvedHazard = resolveScenarioHazardType(scenario, hotspot.hazard_type);

  // If landslide or bridge_cut has no manual cuts selected, auto-cut the nearest arterial bridge in this hotspot
  const effectiveCuts =
    cutAssetIds.length > 0
      ? cutAssetIds
      : scenario === "landslide_piket_nol" || scenario === "bridge_cut"
        ? hotspotAssets
            .filter((a) => a.sector === "pu_bridge")
            .sort((a, b) => (a.distance_to_hazard_km ?? 99) - (b.distance_to_hazard_km ?? 99))
            .slice(0, 1)
            .map((a) => a.asset_id)
        : [];
  const cutSet = new Set(effectiveCuts);

  // Deterministic hazard-specific sector & exposure boosts (0% AI/LLM)
  const simulatedAssets: PriorityAssetItem[] = hotspotAssets
    .map((asset) => {
      const isCut = cutSet.has(asset.asset_id);
      const dist = asset.distance_to_hazard_km ?? 10;
      let bonus = 0;

      if (scenario === "vona_red_west") {
        bonus =
          asset.sector === "rail_airport"
            ? 24
            : asset.sector === "health_facility"
              ? 14
              : asset.sector === "pln_substation"
                ? 10
                : asset.sector === "evacuation_point"
                  ? 8
                  : 6;
      } else if (scenario === "quake_m65") {
        bonus =
          asset.sector === "health_facility"
            ? 22
            : asset.sector === "pu_bridge"
              ? 18
              : asset.sector === "pln_substation"
                ? 16
                : asset.sector === "rail_airport"
                  ? 12
                  : 8;
        if (isCut) bonus += 12;
      } else if (scenario === "tsunami_coastal") {
        bonus =
          asset.sector === "pu_bridge"
            ? 22
            : asset.sector === "rail_airport"
              ? 20
              : asset.sector === "evacuation_point"
                ? 16
                : asset.sector === "health_facility"
                  ? 14
                  : 10;
        if (isCut) bonus += 12;
      } else if (scenario === "landslide_piket_nol") {
        bonus = isCut
          ? 22
          : asset.sector === "pu_bridge"
            ? 16
            : asset.sector === "pln_substation"
              ? 12
              : asset.sector === "health_facility"
                ? 8
                : 5;
      } else if (scenario === "zone_entry_semeru") {
        bonus = dist <= coreRadiusKm ? 16 : asset.sector === "evacuation_point" ? 12 : 4;
      } else {
        bonus = isCut ? 18 : asset.sector === "pu_bridge" ? 10 : cutSet.size > 0 ? Math.min(8, cutSet.size * 4) : 4;
      }

      const total = Math.min(100, asset.total_score + bonus);
      const tier = classifyPriority(total);
      return {
        ...asset,
        total_score: total,
        priority: tier.priority,
        priority_label: tier.priorityLabel,
        inspection_status: isCut ? ("ditutup" as const) : asset.inspection_status,
      };
    })
    .sort((a, b) => b.total_score - a.total_score || a.name.localeCompare(b.name));

  // Evaluate shelter & hospital routing under assumed cuts
  const evac = findHotspotEvacuationRoutes(hotspotId, hotspotShelters, effectiveCuts);
  const baseEvac = findHotspotEvacuationRoutes(hotspotId, hotspotShelters, []);

  // Deterministic affected population scaled realistically by scenario severity
  const actualEvacuees = hotspotShelters.reduce((sum, s) => sum + s.current_evacuees, 0);
  const baselineRegionPop =
    hotspot.severity_level >= 4 ? 18_500 : hotspot.severity_level === 3 ? 12_400 : 6_800;
  const scenarioMultiplier =
    scenario === "tsunami_coastal"
      ? 0.72
      : scenario === "quake_m65"
        ? 0.65
        : scenario === "vona_red_west"
          ? 0.58
          : cutSet.size > 0
            ? 0.55
            : 0.35;
  const affectedPop = Math.max(actualEvacuees, Math.round(baselineRegionPop * scenarioMultiplier));

  const hotspotVillages = getNationalHotspotVillages(hotspotId);
  const villageRows =
    hotspotVillages.length > 0
      ? hotspotVillages.map((nv) => {
          const origin = { id: nv.id, lat: nv.lat, lng: nv.lng, label: nv.name };
          const nvCut = findHotspotEvacuationRoutes(hotspotId, hotspotShelters, effectiveCuts, origin);
          const reachable = Boolean(nvCut?.shelterRoute?.reachable || nvCut?.hospitalRoute?.reachable);
          const delta = nvCut?.detourDeltaKm ?? 0;
          const status = !reachable
            ? ("strictly_disconnected" as const)
            : delta >= 5
              ? ("corridor_isolated" as const)
              : delta > 0.5 || (cutSet.size > 0 && nv.distance_to_hotspot_km <= 8)
                ? ("detour_minor" as const)
                : ("normal" as const);
          return {
            name: nv.name,
            status,
            primary_route: nvCut?.shelterRoute ?? null,
            evacuation_route: nvCut?.hospitalRoute ?? nvCut?.shelterRoute ?? null,
          };
        })
      : hotspotShelters.map((shelter) => {
          const supply = findHotspotSupplyRoute(shelter, hotspotShelters, effectiveCuts);
          const reachable = Boolean(supply?.route?.reachable);
          const delta = supply?.detour_delta_km ?? 0;
          const status = !reachable
            ? ("strictly_disconnected" as const)
            : delta >= 5
              ? ("corridor_isolated" as const)
              : delta > 0.5
                ? ("detour_minor" as const)
                : ("normal" as const);
          return {
            name: shelter.name,
            status,
            primary_route: supply?.route ?? null,
            evacuation_route: evac?.hospitalRoute ?? evac?.shelterRoute ?? null,
          };
        });

  const strictlyDisconnected = villageRows.filter((v) => v.status === "strictly_disconnected").map((v) => v.name);
  const affectedNames = villageRows.filter((v) => v.status !== "normal").map((v) => v.name);
  const maxDetour = Math.max(
    evac?.detourDeltaKm ?? 0,
    ...villageRows.map((v) =>
      v.primary_route?.distance_km && baseEvac?.shelterRoute?.distance_km
        ? Math.max(0, Number((v.primary_route.distance_km - baseEvac.shelterRoute.distance_km).toFixed(1)))
        : 0,
    ),
  );

  const zoneEntry =
    scenario === "zone_entry_semeru" || scenario === "tsunami_coastal"
      ? {
          in_hazard_zone: true,
          matched_zones: zones.slice(0, 1).map((z) => ({ id: z.id, name: z.name })),
          escape_route: evac?.shelterRoute ?? evac?.hospitalRoute ?? null,
        }
      : null;

  const minLogistics = computeMinLogistics(affectedPop, resolvedHazard === "volcano");
  const logisticsPlan = computeDisasterLogistics({
    hazardType: resolvedHazard,
    affectedPopulation: affectedPop,
    durationDays,
    vonaActive: scenario === "vona_red_west" || resolvedHazard === "volcano",
  });

  const cutLabels = effectiveCuts.map(
    (id) => hotspotAssets.find((a) => a.asset_id === id)?.name ?? id,
  );
  const p1Count = simulatedAssets.filter((a) => a.priority === "P1").length;
  const narrative = buildWhatIfNarrative({
    scenario,
    hazardType: resolvedHazard,
    regionName: hotspot.name,
    cutLabels,
    topAssetName: simulatedAssets[0]?.name ?? null,
    p1Count,
    disconnectedCount: strictlyDisconnected.length,
    affectedCount: affectedPop,
    maxDetourKm: Number(maxDetour.toFixed(1)),
  });

  const primarySimRoute =
    zoneEntry?.escape_route ??
    evac?.shelterRoute ??
    evac?.hospitalRoute ??
    villageRows.find((v) => v.primary_route?.reachable)?.primary_route ??
    null;

  return {
    hotspot,
    hazard_type: resolvedHazard,
    region_name: hotspot.name,
    analysis_mode: "hazard_radius",
    scenario_label: narrative.scenarioLabel,
    scenario_summary: narrative.summary,
    action_checklist: narrative.checklist,
    cut_asset_ids: [...cutSet],
    assets: simulatedAssets,
    human_impact: {
      affected_villages:
        affectedNames.length > 0
          ? affectedNames
          : hotspotVillages.length > 0
            ? hotspotVillages.slice(0, 3).map((v) => v.name)
            : [hotspot.name],
      strictly_disconnected_villages: strictlyDisconnected,
      isolated_population_estimate: affectedPop,
      max_detour_km: Number(maxDetour.toFixed(1)),
      villages: villageRows,
    },
    min_logistics: minLogistics,
    logistics_plan: logisticsPlan,
    primary_sim_route: primarySimRoute,
    zone_entry: zoneEntry,
  };
}

/**
 * Finds the nearest active national MAGMA hotspot within maxKm of an arbitrary Indonesian GPS coordinate.
 */
export function findNearestNationalHotspot(
  lat: number,
  lng: number,
  maxKm = 45,
): { hotspot: RawHotspotRecord; distanceKm: number } | null {
  let best: { hotspot: RawHotspotRecord; distanceKm: number } | null = null;
  for (const hs of dataset().hotspots) {
    const d = haversineKmPure(lat, lng, hs.lat, hs.lng);
    if (d <= maxKm && (!best || d < best.distanceKm)) {
      best = { hotspot: hs, distanceKm: Number(d.toFixed(1)) };
    }
  }
  return best;
}

export interface PrebuildEdgeDescriptor {
  key: string;
  hotspotId: string;
  fromId: string;
  toId: string;
  fromLat: number;
  fromLng: number;
  toLat: number;
  toLng: number;
}

/**
 * Collects the exact set of undirected edges actually traversed across ALL queryable national routes
 * (shelter evacuations + FULL-shelter fallbacks, hospital routes, shelter supply routes,
 * facility evacuation routes, bridge detour routes, and citizen avoid-bridge routes).
 * Accepts an optional roadOverride map so the prebuild script can run a 2nd convergence pass after OSRM weights arrive!
 */
export function collectTraversedNationalEdgesForPrebuild(
  allShelters: ShelterItem[],
  roadOverride?: Record<string, SnappedRoadEdge>,
): PrebuildEdgeDescriptor[] {
  const recorder = new Map<string, PrebuildEdgeDescriptor>();
  prebuildEdgeRecorder = recorder;
  prebuildRoadOverride = roadOverride ?? null;
  try {
    for (const hs of dataset().hotspots) {
      const hsh = allShelters.filter((s) => s.hotspot_id === hs.id);
      const evac = findHotspotEvacuationRoutes(hs.id, hsh, []);
      if (evac?.targetShelter) {
        const withFull1 = hsh.map((s) =>
          s.id === evac.targetShelter!.id ? { ...s, status: "FULL" as const } : s,
        );
        const evac2 = findHotspotEvacuationRoutes(hs.id, withFull1, []);
        if (evac2?.targetShelter) {
          const withFull2 = withFull1.map((s) =>
            s.id === evac2.targetShelter!.id ? { ...s, status: "FULL" as const } : s,
          );
          findHotspotEvacuationRoutes(hs.id, withFull2, []);
        }
      }
      for (const s of hsh) {
        findHotspotSupplyRoute(s, hsh);
      }
      const facs = getNationalHotspotFacilities(hs.id);
      for (const f of facs) {
        analyzeNationalFacilityRouteAndImpact(f.asset_id, hsh);
        if (f.sector === "pu_bridge") {
          findHotspotEvacuationRoutes(hs.id, hsh, [f.asset_id]);
        }
      }
      // Also record traversed edges from EVERY real OSM village in this hotspot so every village gets snapped curved roads!
      for (const nv of getNationalHotspotVillages(hs.id)) {
        findHotspotEvacuationRoutes(hs.id, hsh, [], {
          id: nv.id,
          lat: nv.lat,
          lng: nv.lng,
          label: nv.name,
        });
      }
    }
    return [...recorder.values()];
  } finally {
    prebuildEdgeRecorder = null;
    prebuildRoadOverride = null;
  }
}
