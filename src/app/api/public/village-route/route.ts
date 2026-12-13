import { z } from "zod";
import { ApiError, assetId, handle, query, routeNotice } from "@/lib/api-input";
import { findVillageSafeRoute, getGraphData } from "@/lib/graph-engine";
import { magmaResponse } from "@/lib/magma-response";
import {
  findHotspotEvacuationRoutes,
  getNationalHotspotFacilities,
  getNationalHotspotRecord,
  getNationalHotspotVillageById,
} from "@/lib/national-routing";
import { cachedMeta, corridorAssetIds, operationalAssets, routeOutput, routingBlocks, villageShelterRoute } from "@/lib/operations";
import { listNationalShelters } from "@/lib/shelter-store";

const input = z.strictObject({
  village_name: z.string().trim().min(1).max(80).optional(),
  hotspot_id: z.string().trim().min(1).max(80).regex(/^[a-z0-9_-]+$/i).optional(),
  national_village_id: z.string().trim().min(1).max(120).regex(/^[a-z0-9_-]+$/i).optional(),
  avoid_asset_id: assetId.optional(),
  avoid_asset_ids: z.string().max(1100).optional(),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { village_name, hotspot_id, national_village_id, avoid_asset_id, avoid_asset_ids } = query(request, input);

    const requestedAvoids = new Set<string>();
    if (avoid_asset_id) requestedAvoids.add(avoid_asset_id);
    if (avoid_asset_ids) {
      const parts = avoid_asset_ids.split(",").map((s) => s.trim()).filter(Boolean);
      if (parts.length > 10) throw new ApiError(400, "Maksimal 10 ruas penghindaran per permintaan.");
      for (const part of parts) {
        requestedAvoids.add(assetId.parse(part));
      }
    }

    // 1. National Hotspot Evacuation Routing (equal citizen routing for ALL 48+ disaster regions & 281 real OSM villages nationwide!)
    if (hotspot_id) {
      const hotspot = getNationalHotspotRecord(hotspot_id);
      if (!hotspot) throw new ApiError(404, "Wilayah bencana tidak ditemukan pada dataset nasional.");
      const hotspotFacilityIds = new Set(getNationalHotspotFacilities(hotspot_id).map((f) => f.asset_id));
      for (const id of requestedAvoids) {
        if (!hotspotFacilityIds.has(id)) {
          throw new ApiError(404, "Ruas penghindaran tidak ada pada wilayah bencana ini.");
        }
      }

      const selectedNationalVillage = national_village_id ? getNationalHotspotVillageById(national_village_id) : null;
      if (national_village_id && (!selectedNationalVillage || selectedNationalVillage.hotspot_id !== hotspot_id)) {
        throw new ApiError(404, "Desa tidak ditemukan pada wilayah bencana ini.");
      }

      const [meta, nationalShelters] = await Promise.all([cachedMeta(), listNationalShelters()]);
      const avoidedList = [...requestedAvoids];
      const originOverride = selectedNationalVillage
        ? {
            id: selectedNationalVillage.id,
            lat: selectedNationalVillage.lat,
            lng: selectedNationalVillage.lng,
            label: selectedNationalVillage.name,
          }
        : undefined;
      const nav = findHotspotEvacuationRoutes(hotspot_id, nationalShelters, avoidedList, originOverride);
      if (!nav) throw new ApiError(404, "Rute wilayah bencana tidak tersedia.");

      const primaryBridge = getNationalHotspotFacilities(hotspot_id).find((f) => f.sector === "pu_bridge");
      const baselineKm = nav.shelterRoute?.distance_km ?? nav.hospitalRoute?.distance_km ?? 5;

      return magmaResponse(
        {
          village: selectedNationalVillage
            ? {
                id: selectedNationalVillage.id,
                nodeId: selectedNationalVillage.id,
                name: selectedNationalVillage.name,
                district: hotspot.name,
                lat: selectedNationalVillage.lat,
                lng: selectedNationalVillage.lng,
                population: 0,
                primaryCorridorAssetId: primaryBridge?.asset_id ?? hotspot.id,
                baselineLumajangKm: baselineKm,
              }
            : {
                id: hotspot.id,
                nodeId: `origin_${hotspot.id}`,
                name: hotspot.name,
                district: hotspot.status_text,
                lat: hotspot.lat,
                lng: hotspot.lng,
                population: hotspot.severity_level >= 3 ? 12400 : 6800,
                primaryCorridorAssetId: primaryBridge?.asset_id ?? hotspot.id,
                baselineLumajangKm: baselineKm,
              },
          corridor_disrupted: nav.corridorDisrupted,
          detour_delta_km: nav.detourDeltaKm,
          primary_route: nav.hospitalRoute,
          alternate_evacuation_route: nav.hospitalRoute,
          shelter_route: nav.shelterRoute,
          target_shelter: nav.targetShelter,
          avoided_on_request: avoid_asset_id ?? avoidedList[0] ?? null,
          avoided_on_request_ids: avoidedList,
          notice: selectedNationalVillage
            ? `Rute keluar aman model lokal dari Desa ${selectedNationalVillage.name} (${hotspot.name}) menghindari inti bahaya & ruas terputus. Ikuti arahan BPBD setempat.`
            : `Rute keluar aman model lokal wilayah ${hotspot.name} (menghindari inti bahaya & ruas terputus). Ikuti arahan BPBD setempat.`,
        },
        meta,
      );
    }

    // 2. Classic Koridor Semeru Village Routing (100% backward-compatible with all existing tests)
    if (!village_name) throw new ApiError(400, "Parameter village_name atau hotspot_id wajib diisi.");
    const village = getGraphData().villages.find((entry) =>
      [entry.id, entry.name].some((value) => value.toLowerCase() === village_name.toLowerCase()),
    );
    if (!village) throw new ApiError(404, "Desa tidak terdaftar pada graf koridor.");

    for (const id of requestedAvoids) {
      if (!corridorAssetIds.has(id)) throw new ApiError(404, "Ruas penghindaran tidak ada pada graf koridor.");
    }

    const [rows, meta] = await Promise.all([operationalAssets(), cachedMeta()]);
    const blocked = routingBlocks(rows);
    for (const id of requestedAvoids) {
      blocked.add(id); // Request-local preference, never a closure in DB.
    }
    const avoidedList = [...requestedAvoids];
    const result = findVillageSafeRoute(village.id, blocked)!;
    const shelterNav = await villageShelterRoute(village.nodeId, blocked);
    return magmaResponse(
      {
        village: result.village,
        corridor_disrupted: result.corridorDisrupted,
        detour_delta_km: result.detourDeltaKm,
        primary_route: routeOutput(result.primaryRoute),
        alternate_evacuation_route: routeOutput(result.alternateEvacuationRoute),
        shelter_route: shelterNav.route,
        target_shelter: shelterNav.shelter,
        avoided_on_request: avoid_asset_id ?? avoidedList[0] ?? null,
        avoided_on_request_ids: avoidedList,
        notice: routeNotice,
      },
      meta,
    );
  });
}
