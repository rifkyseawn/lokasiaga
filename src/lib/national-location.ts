import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { magmaReleases } from "@/db/schema";
import {
  buildFallbackNationalProfile,
  type NationalHazardsSnapshot,
  type NationalLocationProfile,
} from "./national-hazards";
import { DEFAULT_EXTERNAL_TIMEOUT_MS, MAGMA_HOSTS, safeExternalFetch } from "./external-allowlist";
import { enforceRateLimit } from "./rate-limit";

const MAGMA_MY_LOCATION_URL = "https://vsi.esdm.go.id/data/api/public/geohazard/my-location";
const MEMORY_CACHE_TTL_MS = 30 * 60_000;
const DB_CACHE_TTL_MS = 6 * 60 * 60_000;
const MIN_UPSTREAM_GAP_MS = 3_500;
const MAX_MEMORY_ENTRIES = 200;

interface CachedMyLocationEntry {
  profile: NationalLocationProfile;
  cachedAt: number;
}

const memoryCache = new Map<string, CachedMyLocationEntry>();
let lastUpstreamCallAt = 0;

function gridKeyFor(lat: number, lng: number): { key: string; qLat: number; qLng: number } {
  // Round to 0.02° (~2.2 km grid) so moving GPS / repeated checks hit server cache
  const qLat = Math.round(lat * 50) / 50;
  const qLng = Math.round(lng * 50) / 50;
  return { key: `my_loc:${qLat.toFixed(2)},${qLng.toFixed(2)}`, qLat, qLng };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function parseMyLocationPayload(
  raw: unknown,
  fallback: NationalLocationProfile,
): NationalLocationProfile | null {
  const root = asRecord(raw);
  const data = asRecord(root?.data) ?? root;
  if (!data) return null;

  const volcano = asRecord(data.volcano);
  const advisory = asRecord(data.volcano_advisory);
  const gm = asRecord(data.ground_movement);
  const eq = asRecord(data.earthquake);
  const ts = asRecord(data.tsunami);

  const indgaRaw = volcano?.indga;
  const indga =
    typeof indgaRaw === "number" && Number.isFinite(indgaRaw)
      ? indgaRaw
      : typeof indgaRaw === "string" && /^\d+$/.test(indgaRaw)
        ? Number(indgaRaw)
        : 0;

  return {
    area: {
      province: asText(data.provinsi),
      regency: asText(data.kab_kota),
    },
    volcano: volcano || advisory
      ? {
          name: asText(volcano?.namobj) ?? asText(advisory?.namobj),
          indga,
          remark: asText(volcano?.remark) ?? asText(advisory?.remark),
          laharAdvisory: Boolean(advisory),
        }
      : null,
    earthquake: eq
      ? { kelas: asText(eq.kelas), namobj: asText(eq.namobj) }
      : null,
    tsunami: ts
      ? { kelas: asText(ts.kelas) ?? asText(ts.unsur), namobj: asText(ts.namobj) ?? asText(ts.keterangan) }
      : null,
    groundMovement: gm
      ? { unsur: asText(gm.unsur), keterangan: asText(gm.keterangan), wilayah: asText(gm.wilayah) }
      : null,
    nearestVolcano: fallback.nearestVolcano,
    nearestEarthquake: fallback.nearestEarthquake,
    nearestGroundMovement: fallback.nearestGroundMovement,
    sourceMode: "my_location_cache",
  };
}

function rememberInMemory(key: string, profile: NationalLocationProfile) {
  if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, { profile, cachedAt: Date.now() });
}

export interface NationalZoneMatchedItem {
  id: string;
  name: string;
  hazardType: string;
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  indga: number;
  severity: "critical" | "high" | "moderate";
  nearestSafeNode: string;
  distanceKm: number;
  description?: string;
}

export interface NationalLocationLookupResult {
  profile: NationalLocationProfile;
  inHazardZone: boolean;
  matchedZones: NationalZoneMatchedItem[];
  coverage: "nasional_pvmbg" | "nasional_cache";
  officialWarning: string | null;
}

function evaluateProfileHazards(
  lat: number,
  lng: number,
  profile: NationalLocationProfile,
): { inHazardZone: boolean; matchedZones: NationalZoneMatchedItem[]; officialWarning: string | null } {
  const matchedZones: NationalZoneMatchedItem[] = [];

  if (profile.volcano && (profile.volcano.indga >= 2 || profile.volcano.laharAdvisory)) {
    matchedZones.push({
      id: "national_volcano_krb",
      name: `KRB Gunung Api ${profile.volcano.name ?? profile.nearestVolcano?.name ?? "Aktif"} (KRB ${profile.volcano.indga || "Lahar"})`,
      hazardType: "volcano",
      centerLat: lat,
      centerLng: lng,
      radiusKm: 0,
      indga: profile.volcano.indga,
      severity: profile.volcano.indga >= 3 || profile.volcano.laharAdvisory ? "critical" : "high",
      nearestSafeNode: "Rujuk arahan BPBD setempat",
      distanceKm: profile.nearestVolcano?.distanceKm ?? 0,
      description: profile.volcano.remark ?? undefined,
    });
  }

  const gmRisk = (profile.groundMovement?.unsur ?? "").toLowerCase();
  if (gmRisk.includes("tinggi") || gmRisk.includes("menengah") || gmRisk.includes("rombakan")) {
    matchedZones.push({
      id: "national_ground_movement",
      name: `Zona Kerentanan Gerakan Tanah ${profile.groundMovement?.unsur ?? "Tinggi"}`,
      hazardType: "landslide",
      centerLat: lat,
      centerLng: lng,
      radiusKm: 0,
      indga: gmRisk.includes("tinggi") ? 3 : 2,
      severity: gmRisk.includes("tinggi") ? "critical" : "high",
      nearestSafeNode: "Rujuk arahan BPBD setempat",
      distanceKm: 0,
      description: profile.groundMovement?.keterangan ?? undefined,
    });
  }

  const eqRisk = (profile.earthquake?.kelas ?? "").toLowerCase();
  if (eqRisk.includes("tinggi")) {
    matchedZones.push({
      id: "national_earthquake_krb",
      name: profile.earthquake?.kelas ?? "Kawasan Rawan Bencana Gempabumi Tinggi",
      hazardType: "quake",
      centerLat: lat,
      centerLng: lng,
      radiusKm: 0,
      indga: 2,
      severity: "high",
      nearestSafeNode: "Rujuk arahan BPBD setempat",
      distanceKm: profile.nearestEarthquake?.distanceKm ?? 0,
      description: profile.earthquake?.namobj ?? undefined,
    });
  }

  const tsRisk = (profile.tsunami?.kelas ?? "").toLowerCase();
  if (
    tsRisk.includes("tinggi") ||
    tsRisk.includes("menengah") ||
    tsRisk.includes("berpotensi tsunami")
  ) {
    matchedZones.push({
      id: "national_tsunami_krb",
      name: profile.tsunami?.kelas ?? "Kawasan Rawan Bencana Tsunami",
      hazardType: "tsunami",
      centerLat: lat,
      centerLng: lng,
      radiusKm: 0,
      indga: 3,
      severity: "critical",
      nearestSafeNode: "Menuju tempat tinggi / arahan BPBD",
      distanceKm: 0,
      description: profile.tsunami?.namobj ?? undefined,
    });
  }

  const inHazardZone = matchedZones.length > 0;
  const officialWarning =
    profile.nearestVolcano && profile.nearestVolcano.distanceKm <= 45 && profile.nearestVolcano.recommendation
      ? profile.nearestVolcano.recommendation
      : null;

  return { inHazardZone, matchedZones, officialWarning };
}

/**
 * Server-cached national 4-geohazard location lookup for Indonesian coordinates outside Koridor Semeru.
 * Strictly respects MAGMA Pasal 3.4: 0.02° grid cache (memory + PostgreSQL magma_releases),
 * global >= 3.5s upstream gap, per-IP rate limit on cache miss, and zero-crash offline fallback.
 */
export async function lookupNationalLocation(
  request: Request,
  lat: number,
  lng: number,
  snapshot: NationalHazardsSnapshot,
  options: { simulate: boolean },
): Promise<NationalLocationLookupResult> {
  const fallback = buildFallbackNationalProfile(lat, lng, snapshot);
  const { key, qLat, qLng } = gridKeyFor(lat, lng);
  const now = Date.now();

  // 1. Fast in-memory server cache hit
  const memHit = memoryCache.get(key);
  if (memHit && now - memHit.cachedAt < MEMORY_CACHE_TTL_MS) {
    const hydrated: NationalLocationProfile = {
      ...memHit.profile,
      nearestVolcano: fallback.nearestVolcano,
      nearestEarthquake: fallback.nearestEarthquake,
      nearestGroundMovement: fallback.nearestGroundMovement,
    };
    const evaluated = evaluateProfileHazards(lat, lng, hydrated);
    return { profile: hydrated, ...evaluated, coverage: "nasional_pvmbg" };
  }

  // 2. PostgreSQL server cache hit (reusing existing magma_releases table — zero schema change)
  try {
    const [dbRow] = await db
      .select()
      .from(magmaReleases)
      .where(and(eq(magmaReleases.hazardType, "my_location_cache"), eq(magmaReleases.externalId, key)))
      .orderBy(desc(magmaReleases.fetchedAt))
      .limit(1);

    if (dbRow && now - dbRow.fetchedAt.getTime() < DB_CACHE_TTL_MS) {
      const parsed = parseMyLocationPayload(JSON.parse(dbRow.rawJson), fallback);
      if (parsed) {
        rememberInMemory(key, parsed);
        const evaluated = evaluateProfileHazards(lat, lng, parsed);
        return { profile: parsed, ...evaluated, coverage: "nasional_pvmbg" };
      }
    }
  } catch {
    // Database unavailable (e.g. unit test / offline mode) -> proceed cleanly to safe check/fallback
  }

  // 3. Controlled upstream lookup on cache miss (only when not offline-disabled, not rapid-polled, and within rate limit)
  const allowUpstream =
    !options.simulate &&
    process.env.DISABLE_LIVE_MY_LOCATION !== "true" &&
    now - lastUpstreamCallAt >= MIN_UPSTREAM_GAP_MS;

  if (allowUpstream) {
    let rateAllowed = true;
    try {
      await enforceRateLimit(request, "zone-lookup");
    } catch {
      // Rate-limited or DB unavailable in test/offline -> gracefully fall back without throwing 429/500
      rateAllowed = false;
    }

    if (rateAllowed) {
      lastUpstreamCallAt = Date.now();
      try {
        const query = new URLSearchParams({ lat: qLat.toFixed(4), lng: qLng.toFixed(4) });
        const response = await safeExternalFetch(
          `${MAGMA_MY_LOCATION_URL}?${query}`,
          {},
          { allowedHosts: MAGMA_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS },
        );
        if (response.ok) {
          const rawJson = (await response.json()) as unknown;
          const parsed = parseMyLocationPayload(rawJson, fallback);
          if (parsed) {
            rememberInMemory(key, parsed);
            const fetchedAt = new Date();
            // Persist cache asynchronously in existing magma_releases table
            await db
              .insert(magmaReleases)
              .values({
                hazardType: "my_location_cache",
                externalId: key,
                volcanoCode: null,
                title: [parsed.area.regency, parsed.area.province].filter(Boolean).join(", ") || key,
                statusLevel: parsed.volcano?.indga ? `KRB ${parsed.volcano.indga}` : null,
                releasedAt: fetchedAt.toISOString(),
                fetchedAt,
                rawJson: JSON.stringify(rawJson),
              })
              .onConflictDoUpdate({
                target: [magmaReleases.hazardType, magmaReleases.externalId],
                set: {
                  title: [parsed.area.regency, parsed.area.province].filter(Boolean).join(", ") || key,
                  statusLevel: parsed.volcano?.indga ? `KRB ${parsed.volcano.indga}` : null,
                  releasedAt: fetchedAt.toISOString(),
                  fetchedAt,
                  rawJson: JSON.stringify(rawJson),
                },
              })
              .catch(() => {});

            const evaluated = evaluateProfileHazards(lat, lng, parsed);
            return { profile: parsed, ...evaluated, coverage: "nasional_pvmbg" };
          }
        }
      } catch {
        // Network offline or upstream timeout -> safe fallback below
      }
    }
  }

  // 4. Safe offline / fixture / throttled fallback from cached national 4-hazard feeds
  const evaluated = evaluateProfileHazards(lat, lng, fallback);
  return { profile: fallback, ...evaluated, coverage: "nasional_cache" };
}
