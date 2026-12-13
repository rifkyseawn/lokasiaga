import { z } from "zod";
import { handle, query, routeNotice, simulationBanner } from "@/lib/api-input";
import { checkLocalHazardZone, findNearestNode, getHazardZonesData } from "@/lib/graph-engine";
import { magmaResponse } from "@/lib/magma-response";
import { extractNationalHazards } from "@/lib/national-hazards";
import { lookupNationalLocation } from "@/lib/national-location";
import { cachedOfficial, operationalAssets, routeOutput, routingBlocks } from "@/lib/operations";

const decimal = z.string().max(30).regex(/^-?\d+(?:\.\d+)?$/).transform(Number);
const input = z.strictObject({
  lat: decimal.pipe(z.number().min(-11).max(6)), lng: decimal.pipe(z.number().min(95).max(141)),
  simulate: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { lat, lng, simulate } = query(request, input);
    const [official, rows] = await Promise.all([cachedOfficial().catch(() => null), operationalAssets().catch(() => null)]);
    const check = checkLocalHazardZone(lat, lng, rows ? routingBlocks(rows) : []);
    const coveredInSemeru = check.inHazardZone || findNearestNode(lat, lng).distanceKm <= 12;
    const simulation = simulate || Boolean(official?.meta.simulation);

    // Inside Koridor Semeru: 100% local geofence + semeru_graph.json routing (zero upstream calls, full offline parity)
    if (coveredInSemeru) {
      return magmaResponse({
        in_hazard_zone: check.inHazardZone, coverage: "koridor_demo",
        matched_zones: check.matchedZones, zone_source: getHazardZonesData().source, zone_method: "pendekatan_radius_demo",
        official_warning: official?.recommendation ?? null,
        escape_route: rows ? routeOutput(check.escapeRoute) : null,
        national_profile: null,
        notice: `${routeNotice} Batas geofence adalah perkiraan demo, bukan zonasi resmi. Di luar zona tidak berarti aman.`,
        simulation_banner: simulation ? simulationBanner : null,
      }, { ...official?.meta, simulation });
    }

    // Outside Koridor Semeru (anywhere in Indonesia, lat -11..6, lng 95..141):
    // Server-cached 4-geohazard national lookup (0.02 deg grid cache + >= 3.5s upstream gap + rate limit + safe offline fallback)
    const snapshot = official?.nationalHazards ?? extractNationalHazards(null);
    const national = await lookupNationalLocation(request, lat, lng, snapshot, { simulate });
    return magmaResponse({
      in_hazard_zone: national.inHazardZone,
      coverage: national.coverage,
      matched_zones: national.matchedZones,
      zone_source:
        national.coverage === "nasional_pvmbg"
          ? "MAGMA Indonesia, PVMBG (my-location cache server)"
          : "MAGMA Indonesia, PVMBG (cache nasional 4 bencana)",
      zone_method:
        national.coverage === "nasional_pvmbg"
          ? "profil_geohazard_nasional_cache"
          : "proksimitas_feed_nasional_offline",
      official_warning: national.officialWarning,
      escape_route: null,
      national_profile: national.profile,
      notice:
        "Profil 4 bencana geologi mencakup seluruh wilayah Indonesia dari cache PVMBG. Rute graf jalan detail saat ini tersedia untuk Koridor Semeru; di luar koridor ikuti arahan BPBD setempat.",
      simulation_banner: simulation ? simulationBanner : null,
    }, { ...official?.meta, simulation });
  });
}
