import { z } from "zod";
import { ApiError, assetId, empty, handle, json, query, simulationBanner } from "@/lib/api-input";
import { analyzeBridgeCut, checkLocalHazardZone, getHazardZonesData } from "@/lib/graph-engine";
import { magmaResponse } from "@/lib/magma-response";
import { corridorAssetIds, impactOutput, logisticsForImpact, operationsContext, priorityAssets, routeOutput, routingBlocks } from "@/lib/operations";

const input = z.strictObject({
  scenario: z.enum(["bridge_cut", "vona_red_west", "quake_m65", "landslide_piket_nol", "zone_entry_semeru"]),
  cut_asset_ids: z.array(assetId).max(10).default([]),
});

export async function POST(request: Request) {
  return handle(async () => {
    query(request, empty);
    const { scenario, cut_asset_ids } = await json(request, input);
    if (new Set(cut_asset_ids).size !== cut_asset_ids.length) throw new ApiError(400, "Aset simulasi tidak boleh ganda.");
    if (cut_asset_ids.some((id) => !corridorAssetIds.has(id))) throw new ApiError(404, "Ruas simulasi tidak ada pada graf koridor.");
    const { official, context, rows } = await operationsContext();
    const defaultCuts =
      scenario === "bridge_cut" && !cut_asset_ids.length
        ? ["bridge_gladak_perak"]
        : scenario === "landslide_piket_nol" && !cut_asset_ids.length
          ? ["road_piket_nol"]
          : cut_asset_ids;
    const cuts = new Set(defaultCuts);
    const edited = rows.map((row) => cuts.has(row.assetId) ? { ...row, inspectionStatus: "ditutup" as const } : row);
    const blocked = new Set([...routingBlocks(edited), ...cuts]);
    if (scenario === "vona_red_west") Object.assign(context, { vonaColor: "RED", vonaAshDirection: "west" });
    if (scenario === "quake_m65") Object.assign(context, { earthquakeMagnitude: 6.5, earthquakeLat: -8.45, earthquakeLng: 112.95, tsunamiPotential: true });
    if (scenario === "landslide_piket_nol") {
      Object.assign(context, {
        groundMovementAlertActive: true,
        weather: {
          rainMm1h: Math.max(context.weather?.rainMm1h ?? 0, 22),
          windSpeedKmh: context.weather?.windSpeedKmh ?? 18,
          windDirDeg: context.weather?.windDirDeg ?? 180,
          pm25: context.weather?.pm25 ?? 25,
          pm10: context.weather?.pm10 ?? 40,
        },
      });
    }
    const zone = getHazardZonesData().zones.find((entry) => entry.id === "zone_besuk_kobokan_lower_gladak")!;
    const check = scenario === "zone_entry_semeru" ? checkLocalHazardZone(zone.centerLat, zone.centerLng, blocked) : null;
    const impact = analyzeBridgeCut(blocked);
    return magmaResponse({
      scenario, simulation_banner: simulationBanner, cut_asset_ids: [...cuts], assets: priorityAssets(edited, context),
      human_impact: impactOutput(impact), min_logistics: logisticsForImpact(impact, context),
      zone_entry: check && { in_hazard_zone: check.inHazardZone, matched_zones: check.matchedZones, escape_route: routeOutput(check.escapeRoute) },
    }, { ...official.meta, simulation: true });
  }, { simulation: true });
}
