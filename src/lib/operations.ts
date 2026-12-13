import { count, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { assets, assetHazardProfiles, inspectionLogs, roadSignals } from "@/db/schema";
import { ApiError, routeNotice, sector, status } from "./api-input";
import {
  analyzeBridgeCut,
  analyzeBridgeSupplyImpact,
  findNearestNode,
  findNearestShelterRoute,
  findSafeRoute,
  findSupplyRouteToShelter,
  getGraphData,
  getSectorTargetNodes,
  type RouteResult,
} from "./graph-engine";
import { magmaOverview } from "./magma-client";
import { extractNationalHazards } from "./national-hazards";
import { computeMinLogistics, extractHazardContextFromMagma, isVonaActive, scoreAllAssets, type LiveHazardContext } from "./scoring-engine";
import { listSemeruShelters, type ShelterRecord } from "./shelter-store";
import { evidencePhotoUrl } from "./upload-security";
import { readWeather } from "./weather-client";

const graph = getGraphData();
const graphNodes = new Map(Object.entries(graph.nodes).flatMap(([nodeId, node]) => node.assetId ? [[node.assetId, nodeId] as const] : []));
export const corridorAssetIds = new Set(Object.values(graph.adjacency).flatMap((edges) => edges.flatMap((edge) => edge.assetId ? [edge.assetId] : [])));
const villagesSchema = z.array(z.string());
const record = (value: unknown) => value !== null && typeof value === "object" ? value as Record<string, unknown> : undefined;

export async function cachedOfficial() {
  const { rows, deltas, simulation } = await magmaOverview();
  const row = (feed: string) => rows.find((entry) => entry.hazardType === feed);
  const statusRow = row("status");
  const varRow = row("var");
  const reports = Array.isArray(varRow?.raw) ? varRow.raw : record(varRow?.raw)?.data;
  const report = Array.isArray(reports) ? reports.map(record).find((entry) => record(entry?.gunung_api)?.code === "SMR") : undefined;
  const groups = record(statusRow?.raw)?.latest;
  const semeruStatus = Array.isArray(groups) ? groups.map(record).find((group) =>
    Array.isArray(group?.daftar_gunungapi) && group.daftar_gunungapi.some((entry) => record(entry)?.name === "Semeru")) : undefined;
  const semeruDate = Array.isArray(semeruStatus?.daftar_gunungapi)
    ? semeruStatus.daftar_gunungapi.map(record).find((entry) => entry?.name === "Semeru")?.date : undefined;
  const recommendation = record(report?.laporan_terakhir)?.rekomendasi ?? null;
  const core = [report ? varRow : undefined, semeruStatus ? statusRow : undefined].filter((value) => value !== undefined);
  // Report the oldest relevant fetch, not the latest unrelated feed (e.g. CCTV).
  const oldest = core.reduce<typeof varRow>((previous, entry) => !previous || entry.fetchedAt < previous.fetchedAt ? entry : previous, undefined);
  const reportDate = record(report?.laporan_terakhir)?.tanggal;
  const releasedAt = typeof reportDate === "string" ? reportDate : (typeof semeruDate === "string" ? semeruDate : undefined);
  const rawByFeed = Object.fromEntries(rows.map((entry) => [
    entry.hazardType,
    { payload: entry.raw, released_at: entry.releasedAt || null, fetched_at: entry.fetchedAt.toISOString() },
  ]));
  const nationalHazards = extractNationalHazards(rawByFeed);
  return {
    meta: { fetchedAt: oldest?.fetchedAt, releasedAt, simulation },
    status: semeruStatus?.status ?? record(report?.gunung_api)?.status ?? null,
    recommendation, report: report ?? null, deltas,
    rektek: row("rektek")?.raw ?? null,
    nationalHazards,
    feeds: {
      varRaw: report ? [report] : undefined, statusRaw: statusRow?.raw, venRaw: row("ven")?.raw,
      vonaRaw: row("vona")?.raw, earthquakeRaw: row("earthquake_tsunami")?.raw, groundMovementRaw: row("ground_movement")?.raw,
    },
  };
}

export async function cachedMeta() {
  return (await cachedOfficial().catch(() => null))?.meta;
}

export async function operationalAssets() {
  const [rows, signals, photoLogs] = await Promise.all([
    db.select({ asset: assets, profile: assetHazardProfiles }).from(assets)
      .leftJoin(assetHazardProfiles, eq(assets.assetId, assetHazardProfiles.assetId)).orderBy(assets.assetId),
    db.select({ assetId: roadSignals.assetId, count: count() }).from(roadSignals).groupBy(roadSignals.assetId),
    db.select({
      assetId: inspectionLogs.assetId,
      uuid: inspectionLogs.evidencePhotoUuid,
      status: inspectionLogs.newStatus,
      note: inspectionLogs.note,
      updatedBy: inspectionLogs.updatedBy,
      updatedAt: inspectionLogs.updatedAt,
    }).from(inspectionLogs)
      .where(isNotNull(inspectionLogs.evidencePhotoUuid))
      .orderBy(desc(inspectionLogs.updatedAt), desc(inspectionLogs.id)),
  ]);
  if (!rows.length) throw new ApiError(503, "Data aset belum di-seed.");
  const counts = new Map(signals.map((row) => [row.assetId, row.count]));
  const photosByAsset = new Map<string, Array<{
    uuid: string;
    url: string;
    created_at: string | null;
    status: "perlu_inspeksi" | "aman" | "ditutup";
    note: string | null;
    updated_by: string | null;
  }>>();
  for (const log of photoLogs) {
    const url = evidencePhotoUrl(log.uuid);
    if (!log.uuid || !url) continue;
    const list = photosByAsset.get(log.assetId) ?? [];
    if (list.some((item) => item.uuid === log.uuid)) continue;
    const parsedStatus = status.safeParse(log.status);
    list.push({
      uuid: log.uuid,
      url,
      created_at: log.updatedAt instanceof Date ? log.updatedAt.toISOString() : null,
      status: parsedStatus.success ? parsedStatus.data : "perlu_inspeksi",
      note: log.note ?? null,
      updated_by: log.updatedBy ?? null,
    });
    photosByAsset.set(log.assetId, list);
  }
  return rows.map(({ asset, profile }) => {
    const parsedStatus = status.parse(asset.inspectionStatus);
    const fieldPhotos = [...(photosByAsset.get(asset.assetId) ?? [])];
    const currentUrl = evidencePhotoUrl(asset.evidencePhotoUuid);
    if (asset.evidencePhotoUuid && currentUrl && !fieldPhotos.some((p) => p.uuid === asset.evidencePhotoUuid)) {
      fieldPhotos.unshift({
        uuid: asset.evidencePhotoUuid,
        url: currentUrl,
        created_at: asset.statusUpdatedAt instanceof Date ? asset.statusUpdatedAt.toISOString() : null,
        status: parsedStatus,
        note: asset.inspectionNote ?? null,
        updated_by: asset.statusUpdatedBy ?? null,
      });
    }
    return {
      ...asset, sector: sector.parse(asset.sector), inspectionStatus: parsedStatus,
      dependentVillages: villagesSchema.parse(JSON.parse(asset.dependentVillages)), roadSignalsCount: counts.get(asset.assetId) ?? 0,
      fieldPhotos,
      hazardProfile: profile ?? { volcanoIndga: 0, hasLaharAdvisory: 0, groundMovementRisk: "", earthquakeRisk: "", tsunamiRisk: "" },
      hazardProfileAvailable: profile !== null,
    };
  });
}

export type OperationalAsset = Awaited<ReturnType<typeof operationalAssets>>[number];
export function routingBlocks(rows: { assetId: string; inspectionStatus: string;
  hazardProfile: { volcanoIndga: number; hasLaharAdvisory: number } }[]) {
  return new Set(rows.filter((row) => row.inspectionStatus === "ditutup" ||
    row.hazardProfile.volcanoIndga >= 3 || row.hazardProfile.hasLaharAdvisory > 0).map((row) => row.assetId));
}

export function routeOutput(route: RouteResult | null) {
  if (!route) return null;
  return {
    reachable: route.reachable, distance_km: route.reachable ? route.distanceKm : null,
    geojson: route.reachable && route.coordinates.length >= 2 ? route.geojson : null,
    origin_node: route.startNode, target_node: route.targetNode, target_name: route.targetName,
    path_names: route.pathNames, avoided_asset_ids: route.avoidedAssets, notice: routeNotice,
  };
}

export function facilityRoute(assetId: string, blocked: Set<string>) {
  const node = graphNodes.get(assetId);
  if (!node) throw new ApiError(404, "Aset tidak ada pada graf koridor.");
  const targets = getSectorTargetNodes("health_facility", new Set([node]));
  const direct = findSafeRoute(node, targets, blocked);
  if (direct.reachable) return routeOutput(direct);
  // Fallback: bila simpul aset berada di ruas terblokir/KRB III, hitung dari desa terdekat yang dapat dilalui
  const origin = graph.nodes[node];
  if (origin) {
    const nearestVillage = findNearestNode(origin.lat, origin.lng, "village").nodeId;
    const fromVillage = findSafeRoute(nearestVillage, targets, blocked);
    if (fromVillage.reachable) return routeOutput(fromVillage);
  }
  return routeOutput(direct);
}

export async function enrichSemeruSheltersWithSupply(blocked: Set<string>, shelters?: ShelterRecord[]) {
  const list = shelters ?? (await listSemeruShelters());
  return list.map((shelter) => {
    const supply = findSupplyRouteToShelter(shelter, blocked);
    return {
      ...shelter,
      supply_route: supply
        ? {
            hub_node_id: supply.hubNodeId,
            hub_name: supply.hubName,
            corridor_status: supply.corridorStatus,
            detour_delta_km: supply.detourDeltaKm,
            route: routeOutput(supply.route),
          }
        : null,
    };
  });
}

export async function bridgeImpactForAsset(
  assetId: string,
  blocked: Set<string>,
  dependentVillages: string[],
) {
  const shelters = await listSemeruShelters();
  const impact = analyzeBridgeSupplyImpact(assetId, blocked, shelters, dependentVillages);
  return {
    asset_id: impact.assetId,
    affected_villages: impact.affectedVillages,
    affected_shelters: impact.affectedShelters,
    total_affected_evacuees: impact.totalAffectedEvacuees,
    max_detour_km: impact.maxDetourDeltaKm,
    alternate_route: routeOutput(impact.alternateRoute),
  };
}

export async function villageShelterRoute(villageNodeId: string, blocked: Set<string>) {
  const shelters = await enrichSemeruSheltersWithSupply(blocked);
  const result = findNearestShelterRoute(villageNodeId, shelters, blocked);
  return {
    shelter: result.shelter,
    route: routeOutput(result.route),
  };
}

export function impactOutput(analysis: ReturnType<typeof analyzeBridgeCut>) {
  return {
    affected_villages: analysis.isolatedVillages, strictly_disconnected_villages: analysis.strictlyDisconnectedVillages,
    isolated_population_estimate: analysis.totalIsolatedPop, max_detour_km: analysis.maxDetourDeltaKm,
    villages: analysis.villageImpacts.map((v) => ({
      name: v.villageName, estimated_population: v.population, status: v.isolationStatus, detour_km: v.detourDeltaKm,
      primary_route: routeOutput(v.detourToPrimaryHub), evacuation_route: routeOutput(v.nearestHospitalRoute),
    })),
  };
}

export async function operationsContext() {
  const [official, weather, rows] = await Promise.all([cachedOfficial(), readWeather().catch(() => null), operationalAssets()]);
  const weatherFresh = weather !== null && Date.now() - weather.fetchedAt.getTime() <= 900_000;
  const context = extractHazardContextFromMagma(official.feeds, weatherFresh ? weather : null);
  // The engine's baseline is for demo scoring, never an inferred official status.
  if (official.status === null) context.volcanoStatusLevel = 0;
  return { official, context, weather: weather && { ...weather, source: "Open-Meteo (CC BY 4.0)", is_stale: !weatherFresh }, rows };
}

export function priorityAssets(rows: OperationalAsset[], context: LiveHazardContext) {
  const byId = new Map(rows.map((row) => [row.assetId, row]));
  const blocked = routingBlocks(rows);
  const baseline = analyzeBridgeCut(blocked);
  return scoreAllAssets(rows, context).map((item) => {
    const row = byId.get(item.assetId)!;
    const impact = corridorAssetIds.has(item.assetId) && !blocked.has(item.assetId)
      ? analyzeBridgeCut(new Set([...blocked, item.assetId])) : baseline;
    const affected = impact.villageImpacts.filter((v) => row.dependentVillages.includes(v.villageName));
    return {
      asset_id: item.assetId, name: item.name, sector: item.sector, lat: row.lat, lng: row.lng,
      inspection_status: item.inspectionStatus, priority: item.priority, priority_label: item.priorityLabel,
      total_score: item.totalScore, score_breakdown: item.scoreBreakdown,
      hazard_profile_available: row.hazardProfileAvailable, structural_vulnerability: row.structuralVulnerability,
      dependent_villages: item.dependentVillages, dependent_pop: item.dependentPop,
      max_detour_km: affected.length ? Math.max(0, ...affected.map((v) => v.detourDeltaKm ?? 0)) : null,
      disconnected_villages: affected.filter((v) => v.isolationStatus === "strictly_disconnected").map((v) => v.villageName),
      min_logistics: item.minLogistics, road_signals_count: item.roadSignalsCount,
      evidence_photo_url: evidencePhotoUrl(row.evidencePhotoUuid),
      field_photos: row.fieldPhotos,
      analysis_mode: "full_graph" as const,
    };
  });
}

export function logisticsForImpact(analysis: ReturnType<typeof analyzeBridgeCut>, hazard: LiveHazardContext) {
  // Bridge catchments overlap; count each isolated village once, not each ranked asset.
  return computeMinLogistics(analysis.totalIsolatedPop, isVonaActive(hazard.vonaColor));
}

export async function latestEvidence() {
  const [row] = await db.select({ uuid: inspectionLogs.evidencePhotoUuid }).from(inspectionLogs)
    .where(isNotNull(inspectionLogs.evidencePhotoUuid)).orderBy(desc(inspectionLogs.updatedAt), desc(inspectionLogs.id)).limit(1);
  return evidencePhotoUrl(row?.uuid);
}
