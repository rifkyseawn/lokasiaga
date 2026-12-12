import { z } from "zod";
import { handle, query, routeNotice, simulationBanner } from "@/lib/api-input";
import { checkLocalHazardZone, findNearestNode, getHazardZonesData } from "@/lib/graph-engine";
import { magmaResponse } from "@/lib/magma-response";
import { cachedOfficial, operationalAssets, routeOutput, routingBlocks } from "@/lib/operations";

const decimal = z.string().max(30).regex(/^-?\d+(?:\.\d+)?$/).transform(Number);
const input = z.strictObject({
  lat: decimal.pipe(z.number().min(-11).max(6)), lng: decimal.pipe(z.number().min(95).max(141)),
  simulate: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { lat, lng, simulate } = query(request, input);
    // Static demo geometry and DB cache only. Never calls MAGMA my-location.
    const [official, rows] = await Promise.all([cachedOfficial().catch(() => null), operationalAssets().catch(() => null)]);
    const check = checkLocalHazardZone(lat, lng, rows ? routingBlocks(rows) : []);
    const covered = check.inHazardZone || findNearestNode(lat, lng).distanceKm <= 10;
    const simulation = simulate || Boolean(official?.meta.simulation);
    return magmaResponse({
      in_hazard_zone: check.inHazardZone, coverage: covered ? "koridor_demo" : "di_luar_cakupan_demo",
      matched_zones: check.matchedZones, zone_source: getHazardZonesData().source, zone_method: "pendekatan_radius_demo",
      official_warning: official?.recommendation ?? null,
      escape_route: rows ? routeOutput(check.escapeRoute) : null,
      notice: `${routeNotice} Batas geofence adalah perkiraan demo, bukan zonasi resmi. Di luar zona tidak berarti aman.`,
      simulation_banner: simulation ? simulationBanner : null,
    }, { ...official?.meta, simulation });
  });
}
