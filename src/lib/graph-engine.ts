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

export interface ShelterRoutingInput {
  id: string;
  name: string;
  lat: number;
  lng: number;
  graph_node_id: string | null;
  status: "OPEN" | "NEAR_FULL" | "FULL";
  capacity: number;
  current_evacuees: number;
  linked_villages?: string[];
  dependent_bridges?: string[];
  supply_hub_preference?: string | null;
}

export interface SupplyRouteResult {
  hubNodeId: string;
  hubName: string;
  corridorStatus: "terbuka" | "pengalihan" | "terputus";
  detourDeltaKm: number | null;
  route: RouteResult;
}

export interface BridgeSupplyImpactResult {
  assetId: string;
  affectedVillages: string[];
  affectedShelters: Array<{
    id: string;
    name: string;
    current_evacuees: number;
    capacity: number;
    status: "OPEN" | "NEAR_FULL" | "FULL";
  }>;
  totalAffectedEvacuees: number;
  maxDetourDeltaKm: number | null;
  alternateRoute: RouteResult | null;
}

const LOGISTICS_SUPPLY_HUBS: ReadonlyArray<{ nodeId: string; name: string }> = [
  { nodeId: "jct_lumajang_center", name: "Pusat Logistik Kota Lumajang" },
  { nodeId: "jct_malang_east", name: "Pusat Logistik Malang Timur" },
  { nodeId: "jct_turen", name: "Simpul Suplai Turen (Malang)" },
];

/**
 * Finds the shortest safe Dijkstra route from a village/start node to the nearest OPEN/NEAR_FULL shelter.
 * Falls back to FULL shelters only if no non-FULL shelter is reachable.
 */
export function findNearestShelterRoute<T extends ShelterRoutingInput>(
  startNode: string,
  shelters: T[],
  blockedAssetIds: Set<string> | string[] = new Set(),
): { shelter: T | null; route: RouteResult } {
  const blocked = toSet(blockedAssetIds);
  const validShelters = shelters.filter((s) => s.graph_node_id && Boolean(graphData.nodes[s.graph_node_id]));
  const nonFull = validShelters.filter((s) => s.status !== "FULL");
  const pool = nonFull.length > 0 ? nonFull : validShelters;

  if (!graphData.nodes[startNode] || pool.length === 0) {
    return { shelter: null, route: findSafeRoute(startNode, [], blocked, true) };
  }

  // If the start village itself hosts an open shelter on the same node, construct a short direct local route
  const sameNodeShelter = pool.find((s) => s.graph_node_id === startNode);
  if (sameNodeShelter) {
    const origin = graphData.nodes[startNode];
    const localDist = Number(Math.max(0.3, haversineKm(origin.lat, origin.lng, sameNodeShelter.lat, sameNodeShelter.lng)).toFixed(2));
    const coords: [number, number][] = [
      [origin.lng, origin.lat],
      [sameNodeShelter.lng, sameNodeShelter.lat],
    ];
    const avoided = [...blocked];
    return {
      shelter: sameNodeShelter,
      route: {
        startNode,
        targetNode: startNode,
        targetName: sameNodeShelter.name,
        pathNodes: [startNode],
        pathNames: [origin.name, sameNodeShelter.name],
        coordinates: coords,
        distanceKm: localDist,
        avoidedAssets: avoided,
        usedLaharPath: false,
        reachable: true,
        geojson: {
          type: "Feature",
          properties: {
            startNode,
            targetNode: startNode,
            targetName: sameNodeShelter.name,
            distanceKm: localDist,
            reachable: true,
            avoidedAssets: avoided,
          },
          geometry: { type: "LineString", coordinates: coords },
        },
      },
    };
  }

  let bestShelter: T | null = null;
  let bestRoute: RouteResult | null = null;

  for (const shelter of pool) {
    const targetNodeId = shelter.graph_node_id!;
    const route = findSafeRoute(startNode, [targetNodeId], blocked, true);
    if (!route.reachable) continue;
    if (!bestRoute || route.distanceKm < bestRoute.distanceKm) {
      bestShelter = shelter;
      bestRoute = {
        ...route,
        targetName: shelter.name,
        geojson: {
          ...route.geojson,
          properties: { ...route.geojson.properties, targetName: shelter.name },
        },
      };
    }
  }

  if (bestShelter && bestRoute) {
    return { shelter: bestShelter, route: bestRoute };
  }

  // If all non-FULL shelters were unreachable, try FULL shelters as last resort
  if (pool !== validShelters) {
    for (const shelter of validShelters) {
      const route = findSafeRoute(startNode, [shelter.graph_node_id!], blocked, true);
      if (route.reachable && (!bestRoute || route.distanceKm < bestRoute.distanceKm)) {
        bestShelter = shelter;
        bestRoute = {
          ...route,
          targetName: shelter.name,
          geojson: {
            ...route.geojson,
            properties: { ...route.geojson.properties, targetName: shelter.name },
          },
        };
      }
    }
  }

  return {
    shelter: bestShelter,
    route: bestRoute ?? findSafeRoute(startNode, [], blocked, true),
  };
}

/**
 * Computes logistics distribution route from safe regional supply hubs (Kota Lumajang / Malang / Turen)
 * to a Semeru shelter, avoiding blocked bridges & lahar paths.
 */
export function findSupplyRouteToShelter(
  shelter: ShelterRoutingInput,
  blockedAssetIds: Set<string> | string[] = new Set(),
): SupplyRouteResult | null {
  const targetNode = shelter.graph_node_id;
  if (!targetNode || !graphData.nodes[targetNode]) return null;
  const blocked = toSet(blockedAssetIds);

  // If the shelter IS located at the Turen supply hub, route from Malang East hub
  const candidateHubs = LOGISTICS_SUPPLY_HUBS.filter((h) => h.nodeId !== targetNode && Boolean(graphData.nodes[h.nodeId]));
  if (candidateHubs.length === 0) return null;

  let best: SupplyRouteResult | null = null;
  for (const hub of candidateHubs) {
    const baseline = findSafeRoute(hub.nodeId, [targetNode], new Set(), true);
    const live = findSafeRoute(hub.nodeId, [targetNode], blocked, true);
    if (!live.reachable) continue;
    const delta = baseline.reachable ? Number(Math.max(0, live.distanceKm - baseline.distanceKm).toFixed(2)) : null;
    const status: SupplyRouteResult["corridorStatus"] =
      delta !== null && delta >= 5 ? "pengalihan" : "terbuka";
    const namedRoute: RouteResult = {
      ...live,
      targetName: shelter.name,
      geojson: {
        ...live.geojson,
        properties: { ...live.geojson.properties, targetName: shelter.name },
      },
    };
    if (!best || live.distanceKm < best.route.distanceKm) {
      best = {
        hubNodeId: hub.nodeId,
        hubName: hub.name,
        corridorStatus: status,
        detourDeltaKm: delta,
        route: namedRoute,
      };
    }
  }

  if (best) return best;

  const fallbackHub = candidateHubs[0];
  return {
    hubNodeId: fallbackHub.nodeId,
    hubName: fallbackHub.name,
    corridorStatus: "terputus",
    detourDeltaKm: null,
    route: findSafeRoute(fallbackHub.nodeId, [targetNode], blocked, true),
  };
}

/**
 * Evaluates corridor & supply-chain impact of a bridge/road asset: which villages and shelters depend on it,
 * detour penalty when cut, and a concrete alternate safe route avoiding the bridge.
 */
export function analyzeBridgeSupplyImpact<T extends ShelterRoutingInput>(
  assetId: string,
  blockedAssetIds: Set<string> | string[],
  shelters: T[],
  dependentVillageNames: string[] = [],
): BridgeSupplyImpactResult {
  const blocked = toSet(blockedAssetIds);
  const blockedWithAsset = new Set([...blocked, assetId]);
  const impact = analyzeBridgeCut(blockedWithAsset);

  const affectedVillageSet = new Set<string>(dependentVillageNames);
  for (const v of impact.villageImpacts) {
    if (v.isIsolated || (v.detourDeltaKm !== null && v.detourDeltaKm >= 3)) {
      affectedVillageSet.add(v.villageName);
    }
  }
  const affectedVillages = [...affectedVillageSet];

  const affectedShelters = shelters
    .filter(
      (s) =>
        (s.dependent_bridges ?? []).includes(assetId) ||
        (s.linked_villages ?? []).some((vName) => affectedVillageSet.has(vName)),
    )
    .map((s) => ({
      id: s.id,
      name: s.name,
      current_evacuees: s.current_evacuees,
      capacity: s.capacity,
      status: s.status,
    }));

  const totalAffectedEvacuees = affectedShelters.reduce((sum, s) => sum + s.current_evacuees, 0);

  const matchingImpacts = impact.villageImpacts.filter((v) => affectedVillageSet.has(v.villageName));
  const detourDeltas = matchingImpacts
    .map((v) => v.detourDeltaKm)
    .filter((d): d is number => d !== null && d > 0);
  const maxDetourDeltaKm = detourDeltas.length > 0 ? Number(Math.max(...detourDeltas).toFixed(1)) : null;

  // Compute concrete alternate safe route from primary dependent village avoiding this bridge
  let alternateRoute: RouteResult | null = null;
  const candidateVillages = matchingImpacts.length > 0 ? matchingImpacts : impact.villageImpacts;
  for (const vImpact of candidateVillages) {
    const village = graphData.villages.find((entry) => entry.id === vImpact.villageId);
    if (!village) continue;
    const shelterResult = findNearestShelterRoute(village.nodeId, shelters, blockedWithAsset);
    if (shelterResult.route.reachable && shelterResult.route.coordinates.length >= 2) {
      alternateRoute = shelterResult.route;
      break;
    }
    if (vImpact.nearestHospitalRoute.reachable && vImpact.nearestHospitalRoute.coordinates.length >= 2) {
      alternateRoute = vImpact.nearestHospitalRoute;
      break;
    }
  }

  return {
    assetId,
    affectedVillages,
    affectedShelters,
    totalAffectedEvacuees,
    maxDetourDeltaKm,
    alternateRoute,
  };
}
