import graphDataRaw from "../../data/semeru_graph.json";
import hazardZonesRaw from "../../data/hazard_zones_semeru.json";

export type AssetSector = "pu_bridge" | "health_facility" | "pln_substation" | "rail_airport";

export interface GraphNode {
  lat: number;
  lng: number;
  name: string;
  nodeType: "village" | "asset" | "junction";
  sector?: AssetSector;
  assetId?: string;
  population?: number;
  district?: string;
  isSafeHub?: boolean;
}

export interface GraphEdge {
  to: string;
  weightKm: number;
  roadName: string;
  assetId?: string;
  isLaharPath?: boolean;
  indga?: number;
  landslideRisk?: string;
  geometry?: [number, number][];
}

export interface VillageMeta {
  id: string;
  nodeId: string;
  name: string;
  district: string;
  lat: number;
  lng: number;
  population: number;
  populationSource: string;
  primaryCorridorAssetId: string;
  baselineLumajangKm: number;
  baselineNearestHealthKm: number;
  nearestHealthNodeId: string;
}

export interface SemeruGraphData {
  generatedAt: string;
  corridor: string;
  primaryHubNode: string;
  primaryHubName: string;
  detourIsolationDeltaKm: number;
  detourIsolationRatio: number;
  nodeCount: number;
  edgeCount: number;
  nodes: Record<string, GraphNode>;
  adjacency: Record<string, GraphEdge[]>;
  villages: VillageMeta[];
}

export interface HazardZone {
  id: string;
  name: string;
  hazardType: string;
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  indga: number;
  severity: "critical" | "high" | "medium" | string;
  nearestSafeNode: string;
  description?: string;
  polygon?: [number, number][];
}

export interface HazardZonesData {
  generatedAt: string;
  corridor: string;
  source: string;
  zones: HazardZone[];
}

export interface RouteGeoJsonFeature {
  type: "Feature";
  properties: {
    startNode: string;
    targetNode: string | null;
    targetName: string | null;
    distanceKm: number;
    reachable: boolean;
    avoidedAssets: string[];
  };
  geometry: {
    type: "LineString";
    coordinates: [number, number][];
  };
}

export interface RouteResult {
  startNode: string;
  targetNode: string | null;
  targetName: string | null;
  pathNodes: string[];
  pathNames: string[];
  coordinates: [number, number][];
  distanceKm: number;
  avoidedAssets: string[];
  usedLaharPath: boolean;
  reachable: boolean;
  geojson: RouteGeoJsonFeature;
}

export interface VillageCutImpact {
  villageId: string;
  villageName: string;
  district: string;
  population: number;
  baselinePrimaryKm: number;
  afterCutPrimaryKm: number | null;
  detourDeltaKm: number | null;
  isolationStatus: "normal" | "detour_minor" | "corridor_isolated" | "strictly_disconnected";
  isIsolated: boolean;
  detourToPrimaryHub: RouteResult;
  nearestHospitalRoute: RouteResult;
}

export interface BridgeCutAnalysis {
  cutAssetIds: string[];
  primaryHubNode: string;
  primaryHubName: string;
  isolatedVillages: string[];
  strictlyDisconnectedVillages: string[];
  totalIsolatedPop: number;
  maxDetourDeltaKm: number;
  villageImpacts: VillageCutImpact[];
}

export interface LocalHazardZoneCheckResult {
  lat: number;
  lng: number;
  inHazardZone: boolean;
  matchedZones: Array<HazardZone & { distanceKm: number }>;
  nearestGraphNode: string;
  nearestGraphNodeName: string;
  escapeRoute: RouteResult | null;
}

const graphData = graphDataRaw as unknown as SemeruGraphData;
const hazardZones = hazardZonesRaw as unknown as HazardZonesData;

const REGIONAL_HOSPITAL_NODES = [
  "asset_rsud_haryoto_lumajang",
  "asset_rs_bhayangkara_lumajang",
  "asset_rsud_pasirian",
  "asset_rs_pindad_turen",
  "asset_rsud_kanjuruhan_kepanjen",
];

const SEVERITY_RANK: Record<string, number> = {
  critical: 3,
  high: 2,
  medium: 1,
  low: 0,
};

function toSet(input?: Set<string> | string[]): Set<string> {
  if (!input) return new Set();
  return input instanceof Set ? input : new Set(input);
}

export function getGraphData(): SemeruGraphData {
  return graphData;
}

export function getHazardZonesData(): HazardZonesData {
  return hazardZones;
}

export function getSectorTargetNodes(sector: AssetSector, excludeNodeIds?: Set<string>): string[] {
  const excluded = excludeNodeIds ?? new Set<string>();
  return Object.entries(graphData.nodes)
    .filter(([nodeId, node]) => node.nodeType === "asset" && node.sector === sector && !excluded.has(nodeId))
    .map(([nodeId]) => nodeId);
}

/**
 * Deterministic Dijkstra shortest safe route over pre-built NetworkX corridor JSON.
 * Never makes network calls; strictly avoids blocked assets and (by default) lahar/KRB-3 edges.
 */
export function findSafeRoute(
  startNode: string,
  targetNodes: string[],
  blockedAssetIds: Set<string> | string[] = new Set(),
  avoidLahar = true,
): RouteResult {
  const blocked = toSet(blockedAssetIds);
  const nodes = graphData.nodes;
  const adj = graphData.adjacency;
  const avoidedList = [...blocked];

  const emptyResult = (): RouteResult => ({
    startNode,
    targetNode: null,
    targetName: null,
    pathNodes: [],
    pathNames: [],
    coordinates: [],
    distanceKm: 0,
    avoidedAssets: avoidedList,
    usedLaharPath: false,
    reachable: false,
    geojson: {
      type: "Feature",
      properties: {
        startNode,
        targetNode: null,
        targetName: null,
        distanceKm: 0,
        reachable: false,
        avoidedAssets: avoidedList,
      },
      geometry: {
        type: "LineString",
        coordinates: [],
      },
    },
  });

  if (!nodes[startNode] || targetNodes.length === 0) {
    return emptyResult();
  }

  const nodeBlocked = (id: string) => {
    const assetId = nodes[id]?.assetId;
    return assetId !== undefined && blocked.has(assetId);
  };
  const validTargets = new Set(targetNodes.filter((t) => Boolean(nodes[t]) && !nodeBlocked(t)));
  if (validTargets.size === 0) {
    return emptyResult();
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const prevEdge = new Map<string, GraphEdge | null>();
  const visited = new Set<string>();

  for (const id of Object.keys(nodes)) {
    dist.set(id, Infinity);
    prev.set(id, null);
    prevEdge.set(id, null);
  }
  dist.set(startNode, 0);

  const nodeCount = Object.keys(nodes).length;
  while (visited.size < nodeCount) {
    let u: string | null = null;
    let best = Infinity;
    for (const [k, d] of dist.entries()) {
      if (!visited.has(k) && d < best) {
        best = d;
        u = k;
      }
    }
    if (!u || best === Infinity) break;
    visited.add(u);
    if (validTargets.has(u)) break;

    for (const edge of adj[u] ?? []) {
      const leavingOriginSelfAsset =
        u === startNode && edge.assetId !== undefined && edge.assetId === nodes[startNode]?.assetId;
      if (edge.assetId && blocked.has(edge.assetId) && !leavingOriginSelfAsset) continue;
      if (nodeBlocked(edge.to)) continue;
      if (avoidLahar && (edge.isLaharPath || (edge.indga ?? 0) >= 3)) continue;
      const alt = best + edge.weightKm;
      if (alt < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, u);
        prevEdge.set(edge.to, edge);
      }
    }
  }

  let bestTarget: string | null = null;
  let bestDist = Infinity;
  for (const t of validTargets) {
    const d = dist.get(t) ?? Infinity;
    if (d < bestDist) {
      bestDist = d;
      bestTarget = t;
    }
  }

  if (!bestTarget || bestDist === Infinity) {
    return emptyResult();
  }

  const pathNodes: string[] = [];
  const traversedEdges: Array<GraphEdge | null> = [];
  let usedLaharPath = false;
  let cur: string | null = bestTarget;
  while (cur) {
    pathNodes.unshift(cur);
    const e = prevEdge.get(cur) ?? null;
    traversedEdges.unshift(e);
    if (e && (e.isLaharPath || (e.indga ?? 0) >= 3)) {
      usedLaharPath = true;
    }
    cur = prev.get(cur) ?? null;
  }

  // Stitch real pre-built OpenStreetMap road polylines along each traversed edge (100% local)
  const coordinates: [number, number][] = [];
  for (let i = 0; i < pathNodes.length; i++) {
    const id = pathNodes[i];
    const edge = traversedEdges[i];
    if (i > 0 && edge?.geometry && edge.geometry.length >= 2) {
      for (const pt of edge.geometry) {
        const last = coordinates[coordinates.length - 1];
        if (!last || last[0] !== pt[0] || last[1] !== pt[1]) {
          coordinates.push([pt[0], pt[1]]);
        }
      }
    } else {
      const pt: [number, number] = [nodes[id].lng, nodes[id].lat];
      const last = coordinates[coordinates.length - 1];
      if (!last || last[0] !== pt[0] || last[1] !== pt[1]) {
        coordinates.push(pt);
      }
    }
  }
  const pathNames = pathNodes.map((id) => nodes[id].name);
  const distanceKm = Number(bestDist.toFixed(2));
  const targetName = nodes[bestTarget]?.name ?? null;

  return {
    startNode,
    targetNode: bestTarget,
    targetName,
    pathNodes,
    pathNames,
    coordinates,
    distanceKm,
    avoidedAssets: avoidedList,
    usedLaharPath,
    reachable: true,
    geojson: {
      type: "Feature",
      properties: {
        startNode,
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
  };
}

/**
 * Evaluates systemic village isolation and detour penalties when one or more bridges/corridors are cut.
 */
export function analyzeBridgeCut(
  cutAssetIds: Set<string> | string[],
  options: {
    avoidLahar?: boolean;
    targetHubNode?: string;
    hospitalTargets?: string[];
  } = {},
): BridgeCutAnalysis {
  const blocked = toSet(cutAssetIds);
  const avoidLahar = options.avoidLahar ?? true;
  const primaryHubNode = options.targetHubNode ?? graphData.primaryHubNode;
  const primaryHubName = graphData.nodes[primaryHubNode]?.name ?? graphData.primaryHubName;
  const hospitalTargets = options.hospitalTargets ?? REGIONAL_HOSPITAL_NODES;

  const deltaThreshold = graphData.detourIsolationDeltaKm ?? 35;
  const ratioThreshold = graphData.detourIsolationRatio ?? 1.8;

  const isolatedVillages: string[] = [];
  const strictlyDisconnectedVillages: string[] = [];
  let totalIsolatedPop = 0;
  let maxDetourDeltaKm = 0;

  const villageImpacts: VillageCutImpact[] = graphData.villages.map((village) => {
    const baseline = findSafeRoute(village.nodeId, [primaryHubNode], new Set(), avoidLahar);
    const afterCut = findSafeRoute(village.nodeId, [primaryHubNode], blocked, avoidLahar);
    const nearestHospitalRoute = findSafeRoute(village.nodeId, hospitalTargets, blocked, avoidLahar);

    const baselinePrimaryKm = baseline.reachable ? baseline.distanceKm : village.baselineLumajangKm;
    const afterCutPrimaryKm = afterCut.reachable ? afterCut.distanceKm : null;
    const detourDeltaKm =
      afterCutPrimaryKm !== null ? Number((afterCutPrimaryKm - baselinePrimaryKm).toFixed(2)) : null;

    let isolationStatus: VillageCutImpact["isolationStatus"] = "normal";
    if (!afterCut.reachable) {
      isolationStatus = "strictly_disconnected";
    } else if (
      detourDeltaKm !== null &&
      (detourDeltaKm >= deltaThreshold ||
        (baselinePrimaryKm > 0 && afterCutPrimaryKm !== null && afterCutPrimaryKm / baselinePrimaryKm >= ratioThreshold))
    ) {
      isolationStatus = "corridor_isolated";
    } else if (detourDeltaKm !== null && detourDeltaKm > 0.5) {
      isolationStatus = "detour_minor";
    }

    const isIsolated = isolationStatus === "strictly_disconnected" || isolationStatus === "corridor_isolated";
    if (isIsolated) {
      isolatedVillages.push(village.name);
      totalIsolatedPop += village.population;
    }
    if (isolationStatus === "strictly_disconnected") {
      strictlyDisconnectedVillages.push(village.name);
    }
    if (detourDeltaKm !== null && detourDeltaKm > maxDetourDeltaKm) {
      maxDetourDeltaKm = detourDeltaKm;
    }

    return {
      villageId: village.id,
      villageName: village.name,
      district: village.district,
      population: village.population,
      baselinePrimaryKm,
      afterCutPrimaryKm,
      detourDeltaKm,
      isolationStatus,
      isIsolated,
      detourToPrimaryHub: afterCut,
      nearestHospitalRoute,
    };
  });

  return {
    cutAssetIds: [...blocked],
    primaryHubNode,
    primaryHubName,
    isolatedVillages,
    strictlyDisconnectedVillages,
    totalIsolatedPop,
    maxDetourDeltaKm: Number(maxDetourDeltaKm.toFixed(2)),
    villageImpacts,
  };
}

/**
 * Great-circle Haversine distance in kilometers (100% local, zero external API calls).
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestNode(
  lat: number,
  lng: number,
  filterType?: GraphNode["nodeType"],
): { nodeId: string; node: GraphNode; distanceKm: number } {
  let bestId = graphData.primaryHubNode;
  let bestNode = graphData.nodes[bestId];
  let bestDist = Infinity;

  for (const [nodeId, node] of Object.entries(graphData.nodes)) {
    if (filterType && node.nodeType !== filterType) continue;
    const d = haversineKm(lat, lng, node.lat, node.lng);
    if (d < bestDist) {
      bestDist = d;
      bestId = nodeId;
      bestNode = node;
    }
  }

  return {
    nodeId: bestId,
    node: bestNode,
    distanceKm: Number(bestDist.toFixed(2)),
  };
}

export function findVillageByName(villageName: string): VillageMeta | null {
  const normalized = villageName.trim().toLowerCase();
  if (!normalized) return null;
  return (
    graphData.villages.find(
      (v) => v.name.toLowerCase() === normalized || v.id.toLowerCase() === normalized,
    ) ??
    graphData.villages.find((v) => v.name.toLowerCase().includes(normalized)) ??
    null
  );
}

/**
 * Convenience helper for public village routing & "Jalur Ini Terputus? Cari Rute Lain".
 */
export function findVillageSafeRoute(
  villageName: string,
  avoidAssetIds: Set<string> | string[] = new Set(),
): {
  village: VillageMeta;
  primaryRoute: RouteResult;
  alternateEvacuationRoute: RouteResult;
  detourDeltaKm: number | null;
  corridorDisrupted: boolean;
} | null {
  const village = findVillageByName(villageName);
  if (!village) return null;

  const blocked = toSet(avoidAssetIds);
  const primaryRoute = findSafeRoute(village.nodeId, [graphData.primaryHubNode], blocked, true);
  const alternateEvacuationRoute = findSafeRoute(village.nodeId, REGIONAL_HOSPITAL_NODES, blocked, true);
  const detourDeltaKm = primaryRoute.reachable
    ? Number((primaryRoute.distanceKm - village.baselineLumajangKm).toFixed(2))
    : null;
  const corridorDisrupted =
    !primaryRoute.reachable ||
    (detourDeltaKm !== null && detourDeltaKm >= 10) ||
    blocked.has(village.primaryCorridorAssetId);

  return {
    village,
    primaryRoute,
    alternateEvacuationRoute,
    detourDeltaKm,
    corridorDisrupted,
  };
}

/**
 * 100% local geofence check against pre-cached KRB III, lahar, and landslide polygons/radii.
 * Strictly zero calls to MAGMA API (AGENTS.md A.4).
 */
export function checkLocalHazardZone(
  lat: number,
  lng: number,
  blockedAssetIds: Set<string> | string[] = new Set(),
): LocalHazardZoneCheckResult {
  const matched = hazardZones.zones
    .map((z) => ({
      ...z,
      distanceKm: Number(haversineKm(lat, lng, z.centerLat, z.centerLng).toFixed(2)),
    }))
    .filter((z) => z.distanceKm <= z.radiusKm)
    .sort((a, b) => {
      const sevDiff = (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0);
      return sevDiff !== 0 ? sevDiff : a.distanceKm - b.distanceKm;
    });

  const nearest = findNearestNode(lat, lng);
  let escapeRoute: RouteResult | null = null;

  if (matched.length > 0) {
    const preferredSafeTargets = Array.from(
      new Set([
        ...matched.map((z) => z.nearestSafeNode).filter((id) => Boolean(graphData.nodes[id])),
        ...REGIONAL_HOSPITAL_NODES,
      ]),
    );
    const blocked = toSet(blockedAssetIds);
    // Try escaping directly from the nearest node (including stepping off a flagged origin bridge),
    // falling back to the nearest non-blocked village only if unreachable.
    escapeRoute = findSafeRoute(nearest.nodeId, preferredSafeTargets, blocked, true);
    if (!escapeRoute.reachable) {
      const fallbackVillageId = findNearestNode(lat, lng, "village").nodeId;
      if (fallbackVillageId !== nearest.nodeId) {
        escapeRoute = findSafeRoute(fallbackVillageId, preferredSafeTargets, blocked, true);
      }
    }
  }

  return {
    lat,
    lng,
    inHazardZone: matched.length > 0,
    matchedZones: matched,
    nearestGraphNode: nearest.nodeId,
    nearestGraphNodeName: nearest.node.name,
    escapeRoute,
  };
}
