import { z } from "zod";
import { ApiError, assetId, handle, query, routeNotice } from "@/lib/api-input";
import { magmaResponse } from "@/lib/magma-response";
import { analyzeNationalFacilityRouteAndImpact } from "@/lib/national-routing";
import { bridgeImpactForAsset, cachedMeta, facilityRoute, operationalAssets, routingBlocks } from "@/lib/operations";
import { listNationalShelters } from "@/lib/shelter-store";

const input = z.strictObject({
  from_asset_id: assetId,
  to_sector: z.enum(["health_facility", "shelter"]).default("health_facility"),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { from_asset_id, to_sector } = query(request, input);
    const [rows, meta] = await Promise.all([operationalAssets().catch(() => []), cachedMeta()]);
    const row = rows.find((item) => item.assetId === from_asset_id);

    if (row) {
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
    }

    // National hotspot facility (`osm_*`): equal evacuation routing + bridge impact nationwide
    const nationalShelters = await listNationalShelters();
    const nationalResult = analyzeNationalFacilityRouteAndImpact(from_asset_id, nationalShelters);
    if (!nationalResult) throw new ApiError(404, "Aset tidak ditemukan.");

    const effectiveNationalRoute = nationalResult.route?.reachable
      ? nationalResult.route
      : nationalResult.bridgeImpact?.alternate_route ?? nationalResult.route;

    return magmaResponse(
      {
        from_asset_id,
        to_sector,
        route: effectiveNationalRoute,
        bridge_impact: nationalResult.bridgeImpact,
        notice: routeNotice,
      },
      meta,
    );
  });
}
