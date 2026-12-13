import { z } from "zod";
import { handle, query, simulationBanner } from "@/lib/api-input";
import { checkLocalHazardZone, findNearestNode } from "@/lib/graph-engine";
import { magmaResponse } from "@/lib/magma-response";
import { extractNationalHazards } from "@/lib/national-hazards";
import { lookupNationalLocation } from "@/lib/national-location";
import { cachedOfficial, operationalAssets, routingBlocks } from "@/lib/operations";

const decimal = z.string().max(30).regex(/^-?\d+(?:\.\d+)?$/).transform(Number);

const checkLocationSchema = z.strictObject({
  lat: decimal.pipe(z.number().min(-11).max(6)),
  lng: decimal.pipe(z.number().min(95).max(141)),
  simulate: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

/**
 * Server-side nationwide PVMBG geohazard location check (/api/public/geohazard/my-location)
 * with 0.02° grid cache (memory + PostgreSQL), rate-limit guard, and automatic local/offline fallback.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const { lat, lng, simulate } = query(request, checkLocationSchema);
    const [official, rows] = await Promise.all([
      cachedOfficial().catch(() => null),
      operationalAssets().catch(() => null),
    ]);

    const localCheck = checkLocalHazardZone(lat, lng, rows ? routingBlocks(rows) : []);
    const inSemeruCorridor = localCheck.inHazardZone || findNearestNode(lat, lng).distanceKm <= 12;
    const snapshot = official?.nationalHazards ?? extractNationalHazards(null);
    const simulation = simulate || Boolean(official?.meta.simulation);

    // Inside Koridor Semeru: prefer zero-latency local geofence + cached official profile
    if (inSemeruCorridor) {
      return magmaResponse(
        {
          lat,
          lng,
          in_hazard_zone: localCheck.inHazardZone,
          coverage: "koridor_semeru_lokal",
          matched_zones: localCheck.matchedZones,
          official_warning: official?.recommendation ?? null,
          profile: null,
          simulation_banner: simulation ? simulationBanner : null,
        },
        { ...official?.meta, simulation },
      );
    }

    const result = await lookupNationalLocation(request, lat, lng, snapshot, { simulate });
    return magmaResponse(
      {
        lat,
        lng,
        in_hazard_zone: result.inHazardZone,
        coverage: result.coverage,
        matched_zones: result.matchedZones,
        official_warning: result.officialWarning,
        profile: result.profile,
        simulation_banner: simulation ? simulationBanner : null,
      },
      { ...official?.meta, simulation },
    );
  });
}
