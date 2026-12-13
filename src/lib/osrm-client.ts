import { DEFAULT_EXTERNAL_TIMEOUT_MS, OSRM_HOSTS, safeExternalFetch } from "./external-allowlist";
import { haversineKmPure } from "./national-hazards";

const OSRM_DRIVING_BASE = "https://router.project-osrm.org/route/v1/driving";
export const OSRM_SOURCE_LABEL = "OpenStreetMap / OSRM (ODbL 1.0)";
const OSRM_CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 500;

export interface NationalRouteGeoJson {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry: {
      type: "LineString";
      coordinates: [number, number][];
    };
    properties: {
      routing_mode: "osrm_live" | "haversine_offline_fallback";
      distance_km: number;
      duration_min: number;
      target_name: string | null;
    };
  }>;
}

export interface NationalOsrmRouteResult {
  reachable: true;
  distance_km: number;
  duration_min: number;
  geojson: NationalRouteGeoJson;
  routing_mode: "osrm_live" | "haversine_offline_fallback";
  is_fallback: boolean;
  source: string;
  target_name: string | null;
  notice: string;
  fetched_at: string;
}

interface CacheBox {
  value: NationalOsrmRouteResult;
  expiresAt: number;
}

const routeCache = new Map<string, CacheBox>();

export function resetOsrmCacheForTest(): void {
  routeCache.clear();
}

function cacheKey(fromLat: number, fromLng: number, toLat: number, toLng: number): string {
  return [fromLat, fromLng, toLat, toLng].map((n) => n.toFixed(4)).join(",");
}

function setBounded(key: string, value: NationalOsrmRouteResult, ttlMs: number) {
  if (routeCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = routeCache.keys().next().value;
    if (oldest !== undefined) routeCache.delete(oldest);
  }
  routeCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function buildHaversineFallbackRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  targetName: string | null = null,
): NationalOsrmRouteResult {
  const straightKm = Math.max(0.1, Number(haversineKmPure(fromLat, fromLng, toLat, toLng).toFixed(2)));
  // Conservative road-factor speed estimate (30 km/h) for disaster travel duration guidance
  const durationMin = Math.max(1, Math.round((straightKm / 30) * 60));
  return {
    reachable: true,
    distance_km: straightKm,
    duration_min: durationMin,
    geojson: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: [
              [fromLng, fromLat],
              [toLng, toLat],
            ],
          },
          properties: {
            routing_mode: "haversine_offline_fallback",
            distance_km: straightKm,
            duration_min: durationMin,
            target_name: targetName,
          },
        },
      ],
    },
    routing_mode: "haversine_offline_fallback",
    is_fallback: true,
    source: OSRM_SOURCE_LABEL,
    target_name: targetName,
    notice: "Estimasi jarak lurus (mode offline) — gunakan panduan jalan lokal & arahan BPBD setempat.",
    fetched_at: new Date().toISOString(),
  };
}

/**
 * Computes a real road route across Indonesia via OSRM public server (hardcoded base URL,
 * 4.5s timeout, redirect: "error", 15-min memory cache) with transparent Haversine offline fallback.
 * Koridor Semeru retains local Dijkstra (semeru_graph.json) for offline bridge-cut & What-If support.
 */
export async function computeNationalOsrmRoute(params: {
  fromLat: number;
  fromLng: number;
  toLat: number;
  toLng: number;
  targetName?: string | null;
}): Promise<NationalOsrmRouteResult> {
  const { fromLat, fromLng, toLat, toLng, targetName = null } = params;
  const key = cacheKey(fromLat, fromLng, toLat, toLng);
  const cached = routeCache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    return targetName && cached.value.target_name !== targetName
      ? { ...cached.value, target_name: targetName }
      : cached.value;
  }

  if (process.env.OSRM_OFFLINE_FALLBACK === "true") {
    const fb = buildHaversineFallbackRoute(fromLat, fromLng, toLat, toLng, targetName);
    setBounded(key, fb, 2 * 60_000);
    return fb;
  }

  const coords = `${fromLng.toFixed(5)},${fromLat.toFixed(5)};${toLng.toFixed(5)},${toLat.toFixed(5)}`;
  const url = `${OSRM_DRIVING_BASE}/${coords}?overview=full&geometries=geojson&steps=false`;

  try {
    const response = await safeExternalFetch(
      url,
      { headers: { Accept: "application/json", "User-Agent": "LokaSiaga-Routing/1.0" } },
      { allowedHosts: OSRM_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS },
    );

    if (response.ok) {
      const body = (await response.json()) as {
        code?: string;
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { type?: string; coordinates?: unknown };
        }>;
      };
      const primary = body.routes?.[0];
      const rawCoords = primary?.geometry?.coordinates;
      if (
        body.code === "Ok" &&
        primary &&
        Array.isArray(rawCoords) &&
        rawCoords.length >= 2 &&
        typeof primary.distance === "number" &&
        typeof primary.duration === "number"
      ) {
        const cleanCoords: [number, number][] = [];
        for (const pt of rawCoords) {
          if (
            Array.isArray(pt) &&
            pt.length >= 2 &&
            typeof pt[0] === "number" &&
            typeof pt[1] === "number" &&
            Number.isFinite(pt[0]) &&
            Number.isFinite(pt[1])
          ) {
            cleanCoords.push([pt[0], pt[1]]);
          }
        }
        if (cleanCoords.length >= 2) {
          const distanceKm = Math.max(0.1, Number((primary.distance / 1000).toFixed(2)));
          const durationMin = Math.max(1, Math.round(primary.duration / 60));
          const result: NationalOsrmRouteResult = {
            reachable: true,
            distance_km: distanceKm,
            duration_min: durationMin,
            geojson: {
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  geometry: { type: "LineString", coordinates: cleanCoords },
                  properties: {
                    routing_mode: "osrm_live",
                    distance_km: distanceKm,
                    duration_min: durationMin,
                    target_name: targetName,
                  },
                },
              ],
            },
            routing_mode: "osrm_live",
            is_fallback: false,
            source: OSRM_SOURCE_LABEL,
            target_name: targetName,
            notice: "Rute jalan nasional dihitung via OpenStreetMap / OSRM (ODbL 1.0). Tetap ikuti arahan petugas BPBD di lapangan.",
            fetched_at: new Date().toISOString(),
          };
          setBounded(key, result, OSRM_CACHE_TTL_MS);
          return result;
        }
      }
    } else {
      await response.body?.cancel();
    }
  } catch {
    // Timeout / offline / invalid JSON -> clean Haversine fallback below
  }

  const fallback = buildHaversineFallbackRoute(fromLat, fromLng, toLat, toLng, targetName);
  setBounded(key, fallback, 2 * 60_000);
  return fallback;
}
