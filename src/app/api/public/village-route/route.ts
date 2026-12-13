import { z } from "zod";
import { ApiError, assetId, handle, query, routeNotice } from "@/lib/api-input";
import { findVillageSafeRoute, getGraphData } from "@/lib/graph-engine";
import { magmaResponse } from "@/lib/magma-response";
import { cachedMeta, corridorAssetIds, operationalAssets, routeOutput, routingBlocks, villageShelterRoute } from "@/lib/operations";

const input = z.strictObject({
  village_name: z.string().trim().min(1).max(80),
  avoid_asset_id: assetId.optional(),
  avoid_asset_ids: z.string().max(1100).optional(),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { village_name, avoid_asset_id, avoid_asset_ids } = query(request, input);
    const village = getGraphData().villages.find((entry) => [entry.id, entry.name].some((value) => value.toLowerCase() === village_name.toLowerCase()));
    if (!village) throw new ApiError(404, "Desa tidak terdaftar pada graf koridor.");

    const requestedAvoids = new Set<string>();
    if (avoid_asset_id) requestedAvoids.add(avoid_asset_id);
    if (avoid_asset_ids) {
      const parts = avoid_asset_ids.split(",").map((s) => s.trim()).filter(Boolean);
      if (parts.length > 10) throw new ApiError(400, "Maksimal 10 ruas penghindaran per permintaan.");
      for (const part of parts) {
        requestedAvoids.add(assetId.parse(part));
      }
    }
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
    return magmaResponse({
      village: result.village, corridor_disrupted: result.corridorDisrupted, detour_delta_km: result.detourDeltaKm,
      primary_route: routeOutput(result.primaryRoute), alternate_evacuation_route: routeOutput(result.alternateEvacuationRoute),
      shelter_route: shelterNav.route,
      target_shelter: shelterNav.shelter,
      avoided_on_request: avoid_asset_id ?? avoidedList[0] ?? null,
      avoided_on_request_ids: avoidedList,
      notice: routeNotice,
    }, meta);
  });
}
