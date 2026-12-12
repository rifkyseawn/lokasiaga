import { z } from "zod";
import { ApiError, assetId, handle, query, routeNotice } from "@/lib/api-input";
import { magmaResponse } from "@/lib/magma-response";
import { cachedMeta, facilityRoute, operationalAssets, routingBlocks } from "@/lib/operations";

const input = z.strictObject({ from_asset_id: assetId, to_sector: z.literal("health_facility") });

export async function GET(request: Request) {
  return handle(async () => {
    const { from_asset_id, to_sector } = query(request, input);
    const [rows, meta] = await Promise.all([operationalAssets(), cachedMeta()]);
    if (!rows.some((row) => row.assetId === from_asset_id)) throw new ApiError(404, "Aset tidak ditemukan.");
    return magmaResponse({ from_asset_id, to_sector, route: facilityRoute(from_asset_id, routingBlocks(rows)), notice: routeNotice }, meta);
  });
}
