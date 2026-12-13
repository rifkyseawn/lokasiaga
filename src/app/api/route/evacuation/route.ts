import { z } from "zod";
import { ApiError, assetId, handle, query, routeNotice } from "@/lib/api-input";
import { magmaResponse } from "@/lib/magma-response";
import { bridgeImpactForAsset, cachedMeta, facilityRoute, operationalAssets, routingBlocks } from "@/lib/operations";

const input = z.strictObject({
  from_asset_id: assetId,
  to_sector: z.enum(["health_facility", "shelter"]).default("health_facility"),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { from_asset_id, to_sector } = query(request, input);
    const [rows, meta] = await Promise.all([operationalAssets(), cachedMeta()]);
    const row = rows.find((item) => item.assetId === from_asset_id);
    if (!row) throw new ApiError(404, "Aset tidak ditemukan.");
    const blocked = routingBlocks(rows);
    const route = facilityRoute(from_asset_id, blocked);
    const bridgeImpact =
      row.sector === "pu_bridge"
        ? await bridgeImpactForAsset(from_asset_id, blocked, row.dependentVillages)
        : null;
    const effectiveRoute = route?.reachable ? route : bridgeImpact?.alternate_route ?? route;
    return magmaResponse(
      {
        from_asset_id,
        to_sector,
        route: effectiveRoute,
        bridge_impact: bridgeImpact,
        notice: routeNotice,
      },
      meta,
    );
  });
}
