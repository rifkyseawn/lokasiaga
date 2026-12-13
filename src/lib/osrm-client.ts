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

export interface TurnByTurnStep {
  instruction: string;
  road_name: string | null;
  distance_m: number;
  duration_s: number;
  maneuver_type: string;
  maneuver_modifier: string | null;
}

export interface NationalOsrmRouteResult {
  reachable: true;
  distance_km: number;
  duration_min: number;
  geojson: NationalRouteGeoJson;
  steps: TurnByTurnStep[];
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

function formatIndonesianStepInstruction(
  maneuverType: string,
  modifier: string | null,
  roadName: string | null,
  targetName: string | null,
): string {
  const roadSuffix = roadName ? ` ke ${roadName}` : "";
  const onRoad = roadName ? ` menyusuri ${roadName}` : "";
  switch (maneuverType) {
    case "depart":
      return roadName ? `Mulai perjalanan menyusuri ${roadName}` : "Mulai bergerak mengikuti jalur aman";
    case "arrive":
      return targetName ? `Tiba di tujuan aman (${targetName})` : "Tiba di titik tujuan aman";
    case "roundabout":
    case "rotary":
      return roadName ? `Masuk bundaran lalu keluar menuju ${roadName}` : "Masuk bundaran lalu ikuti jalur keluar";
    case "fork":
      return modifier?.includes("left")
        ? `Ambil percabangan kiri${roadSuffix}`
        : modifier?.includes("right")
          ? `Ambil percabangan kanan${roadSuffix}`
          : `Ikuti percabangan jalan${roadSuffix}`;
    case "merge":
      return `Bergabung ke jalur utama${roadSuffix}`;
    case "new name":
    case "continue":
      return roadName ? `Lurus terus mengikuti ${roadName}` : "Lurus terus mengikuti jalur aman";
    case "turn":
    case "end of road":
    case "on ramp":
    case "off ramp": {
      if (modifier === "uturn") return `Putar balik${onRoad}`;
      if (modifier === "sharp left") return `Belok tajam ke kiri${roadSuffix}`;
      if (modifier === "slight left") return `Serong kiri${roadSuffix}`;
      if (modifier === "left") return `Belok kiri${roadSuffix}`;
      if (modifier === "sharp right") return `Belok tajam ke kanan${roadSuffix}`;
      if (modifier === "slight right") return `Serong kanan${roadSuffix}`;
      if (modifier === "right") return `Belok kanan${roadSuffix}`;
      return roadName ? `Lanjutkan ke ${roadName}` : "Lanjutkan perjalanan mengikuti jalur";
    }
    default:
      return roadName ? `Ikuti ${roadName}` : "Lanjutkan perjalanan mengikuti rute aman";
  }
}

interface RawOsrmStep {
  name?: string;
  ref?: string;
  distance?: number;
  duration?: number;
  maneuver?: { type?: string; modifier?: string };
}

function parseOsrmSteps(
  legs: Array<{ steps?: RawOsrmStep[] }> | undefined,
  targetName: string | null,
): TurnByTurnStep[] {
  if (!Array.isArray(legs)) return [];
  const steps: TurnByTurnStep[] = [];
  for (const leg of legs) {
    if (!Array.isArray(leg.steps)) continue;
    for (const raw of leg.steps) {
      const mType = typeof raw.maneuver?.type === "string" ? raw.maneuver.type : "continue";
      const modifier = typeof raw.maneuver?.modifier === "string" ? raw.maneuver.modifier : null;
      const rawName = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : null;
      const rawRef = typeof raw.ref === "string" && raw.ref.trim() ? raw.ref.trim() : null;
      const roadName = rawName ?? rawRef;
      const distanceM = typeof raw.distance === "number" && Number.isFinite(raw.distance) ? Math.round(raw.distance) : 0;
      const durationS = typeof raw.duration === "number" && Number.isFinite(raw.duration) ? Math.round(raw.duration) : 0;
      // Skip zero-distance intermediate noise except depart/arrive
      if (distanceM < 15 && mType !== "depart" && mType !== "arrive") continue;
      steps.push({
        instruction: formatIndonesianStepInstruction(mType, modifier, roadName, targetName),
        road_name: roadName,
        distance_m: distanceM,
        duration_s: durationS,
        maneuver_type: mType,
        maneuver_modifier: modifier,
      });
    }
  }
  return steps.slice(0, 24);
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
    steps: [
      {
        instruction: targetName
          ? `Bergerak menuju ${targetName} mengikuti jalur darat aman & arahan BPBD setempat`
          : "Bergerak menuju titik aman mengikuti jalur darat & arahan BPBD setempat",
        road_name: null,
        distance_m: Math.round(straightKm * 1000),
        duration_s: durationMin * 60,
        maneuver_type: "depart",
        maneuver_modifier: null,
      },
    ],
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
  const url = `${OSRM_DRIVING_BASE}/${coords}?overview=full&geometries=geojson&steps=true`;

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
          legs?: Array<{ steps?: RawOsrmStep[] }>;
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
          const parsedSteps = parseOsrmSteps(primary.legs, targetName);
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
            steps: parsedSteps,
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
