import { z } from "zod";
import { ApiError, assetId, handle, query, routeNotice } from "@/lib/api-input";
import { findVillageSafeRoute, getGraphData } from "@/lib/graph-engine";
import { magmaResponse } from "@/lib/magma-response";
import { cachedMeta, corridorAssetIds, operationalAssets, routeOutput, routingBlocks } from "@/lib/operations";

const input = z.strictObject({ village_name: z.string().trim().min(1).max(80), avoid_asset_id: assetId.optional() });

export async function GET(request: Request) {
  return handle(async () => {
    const { village_name, avoid_asset_id } = query(request, input);
    const village = getGraphData().villages.find((entry) => [entry.id, entry.name].some((value) => value.toLowerCase() === village_name.toLowerCase()));
    if (!village) throw new ApiError(404, "Desa tidak terdaftar pada graf koridor.");
    if (avoid_asset_id && !corridorAssetIds.has(avoid_asset_id)) throw new ApiError(404, "Ruas penghindaran tidak ada pada graf koridor.");
    const [rows, meta] = await Promise.all([operationalAssets(), cachedMeta()]);
    const blocked = routingBlocks(rows);
    if (avoid_asset_id) blocked.add(avoid_asset_id); // Request-local preference, never a closure in DB.
    const result = findVillageSafeRoute(village.id, blocked)!;
    return magmaResponse({
      village: result.village, corridor_disrupted: result.corridorDisrupted, detour_delta_km: result.detourDeltaKm,
      primary_route: routeOutput(result.primaryRoute), alternate_evacuation_route: routeOutput(result.alternateEvacuationRoute),
      avoided_on_request: avoid_asset_id ?? null, notice: routeNotice,
    }, meta);
  });
}
