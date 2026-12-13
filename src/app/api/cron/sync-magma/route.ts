import { z } from "zod";
import { hydrateTopNewMagmaHotspots, type CronHydrationCandidate } from "@/lib/dynamic-hydration";
import { magmaOverview, syncMagma } from "@/lib/magma-client";
import { authorizeCron, magmaResponse } from "@/lib/magma-response";
import { extractNationalHazards } from "@/lib/national-hazards";
import { syncWeather } from "@/lib/weather-client";

export const maxDuration = 300;

async function preHydrateNewHighSeverityEvents(): Promise<number> {
  if (process.env.OVERPASS_OFFLINE_FALLBACK === "true" || process.env.NODE_ENV === "test") {
    return 0;
  }
  const overview = await magmaOverview().catch(() => null);
  if (!overview?.rows?.length) return 0;
  const snapshots = Object.fromEntries(
    overview.rows.map((row) => [row.hazardType, { payload: row.raw }]),
  );
  const national = extractNationalHazards(snapshots);
  const candidates: CronHydrationCandidate[] = [];

  for (const eq of national.earthquakes) {
    if (typeof eq.lat === "number" && typeof eq.lng === "number" && ((eq.magnitude ?? 0) >= 5.5 || eq.tsunamiPotential)) {
      candidates.push({
        lat: eq.lat,
        lng: eq.lng,
        label: eq.title,
        hazardType: eq.tsunamiPotential ? "tsunami" : "quake",
        severityLevel: eq.tsunamiPotential || (eq.magnitude ?? 0) >= 6.5 ? 4 : 3,
        statusText: eq.tsunamiPotential ? "Potensi Tsunami PVMBG" : `Gempa M ${eq.magnitude ?? "-"}`,
      });
    }
  }
  for (const gm of national.groundMovements.slice(0, 4)) {
    if (typeof gm.lat === "number" && typeof gm.lng === "number") {
      candidates.push({
        lat: gm.lat,
        lng: gm.lng,
        label: gm.title,
        hazardType: "landslide",
        severityLevel: 3,
        statusText: "Tanggapan Gerakan Tanah PVMBG",
      });
    }
  }
  for (const v of national.volcanoes) {
    if (v.level >= 3) {
      candidates.push({
        lat: v.lat,
        lng: v.lng,
        label: v.name,
        hazardType: "volcano",
        severityLevel: v.level,
        statusText: v.statusText,
      });
    }
  }

  return hydrateTopNewMagmaHotspots(candidates, 2);
}

export async function POST(request: Request) {
  if (!authorizeCron(request.headers.get("authorization"))) {
    return magmaResponse({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.text();
  if (body && !z.strictObject({}).safeParse(parseBody(body)).success) {
    return magmaResponse({ error: "Expected an empty JSON object." }, { status: 400 });
  }
  const [magma, weather] = await Promise.allSettled([syncMagma(), syncWeather()]);
  const result = magma.status === "fulfilled" ? magma.value : null;
  const ok = !!result && !result.failed.length && weather.status === "fulfilled";
  const dynamicHydrated = result?.synced
    ? await preHydrateNewHighSeverityEvents().catch(() => 0)
    : 0;
  return magmaResponse(
    {
      magma: result,
      weather_synced: weather.status === "fulfilled",
      dynamic_hydrated: dynamicHydrated,
    },
    {
      status: ok ? 200 : 502,
      fetchedAt: result?.synced ? new Date() : undefined,
    },
  );
}

function parseBody(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}
