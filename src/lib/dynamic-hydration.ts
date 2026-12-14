/**
 * Zero-Touch On-Demand Lazy-Hydration + PostgreSQL Cache for ANY Indonesian location
 * outside Koridor Semeru & the 48 pre-built national hotspots.
 *
 * - 0% AI/LLM at runtime; 100% deterministic scoring & shelter candidate selection.
 * - Strict anti-SSRF allowlist (only hardcoded overpass-api.de & overpass.kumi.systems).
 * - In-flight deduplication lock (10 concurrent users -> 1 single Overpass call).
 * - Automatic 90s cooldown on HTTP 429/503/504 + 100% graceful offline/Docker fallback.
 */

import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { dynamicHotspotCache } from "@/db/schema";
import type {
  AssetSector,
  PriorityAssetItem,
  ShelterItem,
} from "@/components/types";
import { OVERPASS_HOSTS, safeExternalFetch } from "./external-allowlist";
import { getNationalHotspotDataset, OSM_SOURCE_LABEL } from "./national-facilities";
import { haversineKmPure } from "./national-hazards";
import { classifyPriority, computeMinLogistics } from "./scoring-engine";

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
] as const;

const OVERPASS_TIMEOUT_MS = 6_000;
const HYDRATION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const OVERPASS_COOLDOWN_MS = 90_000;
const MAX_MEM_ENTRIES = 120;
const MAX_FACILITIES_PER_GRID = 25;
const MAX_SHELTERS_PER_GRID = 5;
const USER_AGENT = "LokaSiaga-MAGMA-Hackathon/1.0 (+https://lokasiaga-tau.vercel.app)";

export type DynamicHazardType = "volcano" | "quake" | "tsunami" | "landslide";

export interface DynamicHazardContext {
  label?: string;
  hazardType?: DynamicHazardType;
  severityLevel?: number;
  statusText?: string;
  officialRecommendation?: string | null;
}

export interface StoredDynamicFacility {
  asset_id: string;
  osm_id: string;
  name: string;
  sector: AssetSector;
  facility_type: string;
  lat: number;
  lng: number;
  distance_km: number;
}

export interface StoredDynamicShelter {
  id: string;
  osm_id: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  distance_km: number;
}

interface DynamicCacheRecord {
  gridKey: string;
  centerLat: number;
  centerLng: number;
  label: string;
  facilities: StoredDynamicFacility[];
  shelters: StoredDynamicShelter[];
  source: string;
  fetchedAt: string;
  expiresAt: string;
}

export interface DynamicHydrationResult {
  grid_key: string;
  hotspot_id: string;
  label: string;
  center_lat: number;
  center_lng: number;
  source_mode:
    | "semeru_full_graph"
    | "prebuilt_dataset"
    | "memory_cache"
    | "postgres_cache"
    | "overpass_live"
    | "offline_fallback";
  matched_hotspot_id: string | null;
  facilities: PriorityAssetItem[];
  shelters: ShelterItem[];
  source_attribution: string;
  fetched_at: string;
  expires_at: string | null;
  degraded: boolean;
}

const memoryCache = new Map<string, DynamicCacheRecord>();
const inflightLocks = new Map<string, Promise<DynamicCacheRecord | null>>();
const dynamicShelterRegistry = new Map<string, ShelterItem>();
let overpassCooldownUntilMs = 0;
let dynamicTableEnsured = false;

export function resetDynamicHydrationForTest(): void {
  memoryCache.clear();
  inflightLocks.clear();
  dynamicShelterRegistry.clear();
  overpassCooldownUntilMs = 0;
  dynamicTableEnsured = false;
}

/** Deterministic ~11 km grid key (1 decimal place lat/lng) */
export function computeHydrationGridKey(lat: number, lng: number): string {
  return `${lat.toFixed(1)},${lng.toFixed(1)}`;
}

export function gridKeyToHotspotId(gridKey: string): string {
  return `dyn_${gridKey.replace(/[^0-9a-z]/gi, "_")}`;
}

/** Koridor Semeru–Lumajang–Malang bounding box (NEVER overwrite curated full graph) */
export function isInsideSemeruCorridor(lat: number, lng: number): boolean {
  return lat >= -8.38 && lat <= -7.96 && lng >= 112.74 && lng <= 113.3;
}

export function getRegisteredDynamicShelter(shelterId: string): ShelterItem | null {
  return dynamicShelterRegistry.get(shelterId) ?? null;
}

export function registerDynamicShelters(items: ShelterItem[]): void {
  for (const item of items) {
    dynamicShelterRegistry.set(item.id, item);
  }
}

function setMemoryCacheBounded(key: string, record: DynamicCacheRecord): void {
  if (memoryCache.size >= MAX_MEM_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(key, record);
}

async function ensureDynamicTable(): Promise<boolean> {
  if (dynamicTableEnsured) return true;
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS dynamic_hotspot_cache (
        grid_key TEXT PRIMARY KEY,
        center_lat REAL NOT NULL,
        center_lng REAL NOT NULL,
        label TEXT NOT NULL,
        facilities_json TEXT NOT NULL DEFAULT '[]',
        shelters_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'overpass_osm',
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL
      )
    `);
    await db.execute(sql`
      CREATE INDEX IF NOT EXISTS idx_dynamic_hotspot_expires
      ON dynamic_hotspot_cache (expires_at)
    `);
    dynamicTableEnsured = true;
    return true;
  } catch {
    return false;
  }
}

async function readPostgresCache(gridKey: string): Promise<DynamicCacheRecord | null> {
  try {
    const rows = await db
      .select()
      .from(dynamicHotspotCache)
      .where(eq(dynamicHotspotCache.gridKey, gridKey))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    dynamicTableEnsured = true;
    const expiresMs = row.expiresAt instanceof Date ? row.expiresAt.getTime() : new Date(row.expiresAt).getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) return null;

    const facilities = JSON.parse(row.facilitiesJson) as StoredDynamicFacility[];
    const shelters = JSON.parse(row.sheltersJson) as StoredDynamicShelter[];
    return {
      gridKey: row.gridKey,
      centerLat: row.centerLat,
      centerLng: row.centerLng,
      label: row.label,
      facilities: Array.isArray(facilities) ? facilities : [],
      shelters: Array.isArray(shelters) ? shelters : [],
      source: row.source || "overpass_osm",
      fetchedAt: row.fetchedAt instanceof Date ? row.fetchedAt.toISOString() : String(row.fetchedAt),
      expiresAt: row.expiresAt instanceof Date ? row.expiresAt.toISOString() : String(row.expiresAt),
    };
  } catch (err) {
    const code = (err as { code?: string; cause?: { code?: string } } | null)?.code
      ?? (err as { cause?: { code?: string } } | null)?.cause?.code;
    if (code === "42P01") {
      await ensureDynamicTable();
    }
    return null;
  }
}

async function writePostgresCache(record: DynamicCacheRecord): Promise<void> {
  const ready = await ensureDynamicTable();
  if (!ready) return;
  try {
    await db
      .insert(dynamicHotspotCache)
      .values({
        gridKey: record.gridKey,
        centerLat: record.centerLat,
        centerLng: record.centerLng,
        label: record.label,
        facilitiesJson: JSON.stringify(record.facilities),
        sheltersJson: JSON.stringify(record.shelters),
        source: record.source,
        fetchedAt: new Date(record.fetchedAt),
        expiresAt: new Date(record.expiresAt),
      })
      .onConflictDoUpdate({
        target: dynamicHotspotCache.gridKey,
        set: {
          centerLat: record.centerLat,
          centerLng: record.centerLng,
          label: record.label,
          facilitiesJson: JSON.stringify(record.facilities),
          sheltersJson: JSON.stringify(record.shelters),
          source: record.source,
          fetchedAt: new Date(record.fetchedAt),
          expiresAt: new Date(record.expiresAt),
        },
      });
  } catch {
    // Keep memory cache intact when DB is unavailable (offline Docker / unit tests)
  }
}

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

function safeOsmIdSlug(type: string, id: number): string {
  return `${type.replace(/[^a-z]/gi, "").slice(0, 6)}_${String(id).replace(/[^0-9]/g, "")}`;
}

function classifyOverpassElement(
  el: OverpassElement,
  centerLat: number,
  centerLng: number,
): {
  kind: "facility" | "shelter" | null;
  sector?: AssetSector;
  facilityType?: string;
  shelterCategory?: string;
  name?: string;
  lat?: number;
  lng?: number;
  distanceKm?: number;
  rank?: number;
} {
  const lat = typeof el.lat === "number" ? el.lat : el.center?.lat;
  const lng = typeof el.lon === "number" ? el.lon : el.center?.lon;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { kind: null };
  }
  const tags = el.tags ?? {};
  const distKm = Number(haversineKmPure(centerLat, centerLng, lat, lng).toFixed(2));
  const rawName = (tags.name ?? tags["name:id"] ?? "").trim();

  if (tags.amenity === "hospital") {
    return {
      kind: "facility",
      sector: "health_facility",
      facilityType: "hospital",
      name: rawName || "Rumah Sakit (OSM)",
      lat,
      lng,
      distanceKm: distKm,
      rank: 100 - distKm,
    };
  }
  if (tags.amenity === "clinic") {
    return {
      kind: "facility",
      sector: "health_facility",
      facilityType: "clinic",
      name: rawName || "Puskesmas / Klinik (OSM)",
      lat,
      lng,
      distanceKm: distKm,
      rank: 85 - distKm,
    };
  }
  if (tags.bridge === "yes" && tags.highway && /^(trunk|primary|secondary)$/.test(tags.highway)) {
    const isMajor = tags.highway === "trunk" || tags.highway === "primary";
    return {
      kind: "facility",
      sector: "pu_bridge",
      facilityType: isMajor ? "major_bridge" : "secondary_bridge",
      name: rawName || (tags.ref ? `Jembatan ${tags.ref}` : `Jembatan Jalur ${tags.highway} (OSM)`),
      lat,
      lng,
      distanceKm: distKm,
      rank: (isMajor ? 95 : 80) - distKm,
    };
  }
  if (tags.power === "substation") {
    return {
      kind: "facility",
      sector: "pln_substation",
      facilityType: "substation",
      name: rawName || "Gardu Induk Listrik (OSM)",
      lat,
      lng,
      distanceKm: distKm,
      rank: 78 - distKm,
    };
  }

  // Candidate Safe Assembly Points / Shelters
  if (tags.emergency === "assembly_point") {
    return {
      kind: "shelter",
      shelterCategory: "Titik Kumpul Darurat",
      name: rawName || "Titik Kumpul Darurat (OSM)",
      lat,
      lng,
      distanceKm: distKm,
      rank: 100,
    };
  }
  if (tags.amenity === "community_centre" || tags.amenity === "townhall") {
    if (!rawName) return { kind: null };
    return {
      kind: "shelter",
      shelterCategory: tags.amenity === "townhall" ? "Balai / Kantor Wilayah" : "Balai Warga",
      name: rawName,
      lat,
      lng,
      distanceKm: distKm,
      rank: 85,
    };
  }
  if (tags.leisure === "pitch" || tags.leisure === "park") {
    if (!rawName) return { kind: null };
    return {
      kind: "shelter",
      shelterCategory: "Lapangan Terbuka",
      name: rawName,
      lat,
      lng,
      distanceKm: distKm,
      rank: 78,
    };
  }
  if (tags.amenity === "school") {
    if (!rawName) return { kind: null };
    return {
      kind: "shelter",
      shelterCategory: "Sekolah / Titik Evakuasi",
      name: rawName,
      lat,
      lng,
      distanceKm: distKm,
      rank: 72,
    };
  }

  return { kind: null };
}

function minSafeShelterRadiusKm(hazardType: DynamicHazardType): number {
  switch (hazardType) {
    case "volcano":
      return 3.5;
    case "tsunami":
      return 3.0;
    case "quake":
      return 2.0;
    case "landslide":
      return 1.8;
  }
}

async function fetchOverpassArea(
  gridKey: string,
  lat: number,
  lng: number,
  label: string,
  hazardType: DynamicHazardType,
): Promise<DynamicCacheRecord | null> {
  if (process.env.OVERPASS_OFFLINE_FALLBACK === "true") {
    return null;
  }
  if (Date.now() < overpassCooldownUntilMs) {
    return null;
  }

  const latFixed = lat.toFixed(5);
  const lngFixed = lng.toFixed(5);
  const query = `[out:json][timeout:6];(nwr["amenity"~"^(hospital|clinic)$"](around:15000,${latFixed},${lngFixed});way["bridge"="yes"]["highway"~"^(trunk|primary|secondary)$"](around:15000,${latFixed},${lngFixed});nwr["power"="substation"](around:15000,${latFixed},${lngFixed});nwr["emergency"="assembly_point"](around:15000,${latFixed},${lngFixed});nwr["leisure"~"^(pitch|park)$"]["name"](around:15000,${latFixed},${lngFixed});nwr["amenity"~"^(school|community_centre|townhall)$"]["name"](around:15000,${latFixed},${lngFixed}););out center tags 120;`;
  const body = new URLSearchParams({ data: query }).toString();

  let sawRateLimitOrOverload = false;
  let elements: OverpassElement[] | null = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await safeExternalFetch(
        endpoint,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
            "User-Agent": USER_AGENT,
          },
          body,
        },
        { allowedHosts: OVERPASS_HOSTS, timeoutMs: OVERPASS_TIMEOUT_MS },
      );

      if (response.status === 429 || response.status === 503 || response.status === 504) {
        sawRateLimitOrOverload = true;
        continue;
      }
      if (!response.ok) continue;

      const json = (await response.json()) as { elements?: OverpassElement[] };
      if (Array.isArray(json?.elements)) {
        elements = json.elements;
        break;
      }
    } catch {
      sawRateLimitOrOverload = true;
    }
  }

  if (!elements) {
    if (sawRateLimitOrOverload) {
      overpassCooldownUntilMs = Date.now() + OVERPASS_COOLDOWN_MS;
    }
    return null;
  }

  const seenOsm = new Set<string>();
  const facilityCandidates: Array<StoredDynamicFacility & { _rank: number }> = [];
  const shelterCandidates: Array<StoredDynamicShelter & { _rank: number }> = [];

  for (const el of elements) {
    if (!el.type || typeof el.id !== "number") continue;
    const osmId = `${el.type}/${el.id}`;
    if (seenOsm.has(osmId)) continue;
    seenOsm.add(osmId);

    const parsed = classifyOverpassElement(el, lat, lng);
    if (!parsed.kind || parsed.lat === undefined || parsed.lng === undefined || parsed.distanceKm === undefined) {
      continue;
    }
    const slug = safeOsmIdSlug(el.type, el.id);

    if (parsed.kind === "facility" && parsed.sector && parsed.facilityType && parsed.name) {
      facilityCandidates.push({
        asset_id: `osm_dyn_${slug}`,
        osm_id: osmId,
        name: parsed.name,
        sector: parsed.sector,
        facility_type: parsed.facilityType,
        lat: Number(parsed.lat.toFixed(6)),
        lng: Number(parsed.lng.toFixed(6)),
        distance_km: parsed.distanceKm,
        _rank: parsed.rank ?? 50,
      });
    } else if (parsed.kind === "shelter" && parsed.name && parsed.shelterCategory) {
      shelterCandidates.push({
        id: `shelter_dyn_${slug}`,
        osm_id: osmId,
        name: parsed.name,
        category: parsed.shelterCategory,
        lat: Number(parsed.lat.toFixed(6)),
        lng: Number(parsed.lng.toFixed(6)),
        distance_km: parsed.distanceKm,
        _rank: parsed.rank ?? 50,
      });
    }
  }

  // Deduplicate similar names within 400m & keep top 25 most relevant vital facilities
  facilityCandidates.sort((a, b) => b._rank - a._rank || a.distance_km - b.distance_km);
  const facilities: StoredDynamicFacility[] = [];
  for (const item of facilityCandidates) {
    const duplicate = facilities.some(
      (f) => f.name.toLowerCase() === item.name.toLowerCase() && haversineKmPure(f.lat, f.lng, item.lat, item.lng) < 0.4,
    );
    if (duplicate) continue;
    const { _rank: _ignored, ...clean } = item;
    void _ignored;
    facilities.push(clean);
    if (facilities.length >= MAX_FACILITIES_PER_GRID) break;
  }

  // Prefer candidate shelters OUTSIDE the core hazard radius (fallback to farthest if none outside)
  const minSafeKm = minSafeShelterRadiusKm(hazardType);
  const outsideCore = shelterCandidates.filter((s) => s.distance_km >= minSafeKm);
  const shelterPool = outsideCore.length >= 2 ? outsideCore : shelterCandidates;
  shelterPool.sort((a, b) => b._rank - a._rank || a.distance_km - b.distance_km);
  const shelters: StoredDynamicShelter[] = [];
  for (const item of shelterPool) {
    const duplicate = shelters.some(
      (s) => s.name.toLowerCase() === item.name.toLowerCase() && haversineKmPure(s.lat, s.lng, item.lat, item.lng) < 0.5,
    );
    if (duplicate) continue;
    const { _rank: _ignored, ...clean } = item;
    void _ignored;
    shelters.push(clean);
    if (shelters.length >= MAX_SHELTERS_PER_GRID) break;
  }

  const now = new Date();
  const expires = new Date(now.getTime() + HYDRATION_TTL_MS);
  const record: DynamicCacheRecord = {
    gridKey,
    centerLat: Number(lat.toFixed(5)),
    centerLng: Number(lng.toFixed(5)),
    label,
    facilities,
    shelters,
    source: "overpass_osm",
    fetchedAt: now.toISOString(),
    expiresAt: expires.toISOString(),
  };

  setMemoryCacheBounded(gridKey, record);
  await writePostgresCache(record);
  return record;
}

/**
 * Deterministic 0%-LLM scoring for dynamically hydrated OSM facilities (same 3-pillar contract as national-facilities.ts).
 */
export function scoreDynamicHydratedFacilities(
  rawFacilities: StoredDynamicFacility[],
  hotspotId: string,
  context: DynamicHazardContext,
): PriorityAssetItem[] {
  const hazardType: DynamicHazardType = context.hazardType ?? "quake";
  const severityLevel = context.severityLevel ?? 2;
  const hotspotLabel = context.label ?? "Wilayah Indonesia";
  const statusText = context.statusText ?? "Pemantauan Geologi PVMBG";

  const p1Severity =
    hazardType === "tsunami" || severityLevel >= 4 ? 28 : severityLevel === 3 ? 23 : 18;

  const scored: PriorityAssetItem[] = rawFacilities.map((fac) => {
    const proxPts =
      fac.distance_km <= 3 ? 28 : fac.distance_km <= 6 ? 24 : fac.distance_km <= 10 ? 19 : 14;
    const critPts =
      fac.facility_type === "hospital"
        ? 34
        : fac.facility_type === "major_bridge"
          ? 33
          : fac.facility_type === "secondary_bridge"
            ? 26
            : fac.facility_type === "clinic"
              ? 25
              : 24;
    const total = Math.max(0, Math.min(100, p1Severity + proxPts + critPts));
    const tier = classifyPriority(total);

    return {
      asset_id: fac.asset_id,
      name: fac.name,
      sector: fac.sector,
      lat: fac.lat,
      lng: fac.lng,
      inspection_status: "perlu_inspeksi",
      priority: tier.priority,
      priority_label: tier.priorityLabel,
      total_score: total,
      score_breakdown: {
        profile_my_location_max30: p1Severity,
        profile_detail: {
          volcano_indga: hazardType === "volcano" ? p1Severity : 0,
          lahar_advisory: 0,
          ground_movement: hazardType === "landslide" ? p1Severity : 0,
          earthquake_zone: hazardType === "quake" ? p1Severity : 0,
          tsunami_zone: hazardType === "tsunami" ? p1Severity : 0,
        },
        exposure_magma_weather_max35: proxPts,
        exposure_detail: {
          volcano_activity_proximity: hazardType === "volcano" ? proxPts : 0,
          vona_ash_exposure: 0,
          earthquake_tsunami_release: hazardType === "quake" || hazardType === "tsunami" ? proxPts : 0,
          weather_context_open_meteo: 0,
        },
        criticality_network_max35: critPts,
        criticality_detail: {
          betweenness_networkx: Math.round(critPts * 0.6),
          dependent_population: Math.round(critPts * 0.4),
          citizen_road_signals: 0,
          disruption_status_bonus: 0,
        },
      },
      hazard_profile_available: true,
      structural_vulnerability: `Fasilitas dinamis OSM · ${fac.distance_km.toFixed(1)} km dari ${hotspotLabel}`,
      dependent_villages: [hotspotLabel],
      dependent_pop: 0,
      max_detour_km: null,
      disconnected_villages: [],
      min_logistics: computeMinLogistics(0, hazardType === "volcano"),
      road_signals_count: 0,
      evidence_photo_url: null,
      field_photos: [],
      analysis_mode: "hazard_radius",
      facility_type: fac.facility_type,
      hotspot_id: hotspotId,
      hotspot_name: hotspotLabel,
      hotspot_hazard_type: hazardType,
      hotspot_status_text: statusText,
      distance_to_hazard_km: fac.distance_km,
      official_recommendation: context.officialRecommendation ?? null,
      osm_source: OSM_SOURCE_LABEL,
    };
  });

  scored.sort((a, b) => b.total_score - a.total_score || (a.distance_to_hazard_km ?? 99) - (b.distance_to_hazard_km ?? 99));
  return scored;
}

export function buildDynamicShelterItems(
  rawShelters: StoredDynamicShelter[],
  hotspotId: string,
  label: string,
): ShelterItem[] {
  const items: ShelterItem[] = rawShelters.map((s) => ({
    id: s.id,
    name: s.name,
    district: `${s.category} · ${label}`,
    lat: s.lat,
    lng: s.lng,
    graph_node_id: null,
    capacity: 0,
    current_evacuees: 0,
    vulnerable_count: 0,
    status: "OPEN",
    linked_villages: [label],
    dependent_bridges: [],
    urgent_needs: [],
    officer_note: "Kandidat Titik Kumpul OSM — Siap Diaktivasi Petugas",
    supply_hub_preference: null,
    scope: "national",
    hotspot_id: hotspotId,
    hotspot_name: label,
    updated_by: null,
    updated_at: null,
    supply_route: null,
    is_dynamic_candidate: true,
  }));
  registerDynamicShelters(items);
  return items;
}

/**
 * Ensures any Indonesian coordinate (lat -11..6, lng 95..141) has vital facilities & safe assembly candidates.
 * Fast path (<50ms): Semeru full graph -> Pre-built 48-hotspot dataset -> Memory cache -> PostgreSQL cache.
 * Cold path: 1 deduplicated lightweight Overpass query (6s timeout, 2 allowlisted mirrors) persisted for 14 days.
 */
export async function ensureAreaHydrated(
  lat: number,
  lng: number,
  hazardContext: DynamicHazardContext = {},
): Promise<DynamicHydrationResult> {
  const gridKey = computeHydrationGridKey(lat, lng);
  const dynamicHotspotId = gridKeyToHotspotId(gridKey);
  const label = hazardContext.label?.trim() || `Wilayah (${lat.toFixed(2)}, ${lng.toFixed(2)})`;
  const hazardType: DynamicHazardType = hazardContext.hazardType ?? "quake";
  const nowIso = new Date().toISOString();

  // 1. Koridor Semeru Guard — NEVER overwrite curated full graph
  if (isInsideSemeruCorridor(lat, lng)) {
    return {
      grid_key: gridKey,
      hotspot_id: "volcano_SMR",
      label: "Koridor Gunung Semeru",
      center_lat: lat,
      center_lng: lng,
      source_mode: "semeru_full_graph",
      matched_hotspot_id: "volcano_SMR",
      facilities: [],
      shelters: [],
      source_attribution: OSM_SOURCE_LABEL,
      fetched_at: nowIso,
      expires_at: null,
      degraded: false,
    };
  }

  // 2. Pre-built 48-hotspot dataset check (within 15 km -> zero network calls!)
  const prebuilt = getNationalHotspotDataset();
  let nearestPrebuilt: { id: string; name: string; distKm: number } | null = null;
  for (const hs of prebuilt.hotspots) {
    const d = haversineKmPure(lat, lng, hs.lat, hs.lng);
    if (d <= 15 && (!nearestPrebuilt || d < nearestPrebuilt.distKm)) {
      nearestPrebuilt = { id: hs.id, name: hs.name, distKm: d };
    }
  }
  if (nearestPrebuilt) {
    return {
      grid_key: gridKey,
      hotspot_id: nearestPrebuilt.id,
      label: nearestPrebuilt.name,
      center_lat: lat,
      center_lng: lng,
      source_mode: "prebuilt_dataset",
      matched_hotspot_id: nearestPrebuilt.id,
      facilities: [],
      shelters: [],
      source_attribution: OSM_SOURCE_LABEL,
      fetched_at: prebuilt.generated_at || nowIso,
      expires_at: null,
      degraded: false,
    };
  }

  // 3. In-memory cache check (< 1 ms)
  const mem = memoryCache.get(gridKey);
  if (mem && new Date(mem.expiresAt).getTime() > Date.now()) {
    return {
      grid_key: gridKey,
      hotspot_id: dynamicHotspotId,
      label: hazardContext.label?.trim() || mem.label,
      center_lat: mem.centerLat,
      center_lng: mem.centerLng,
      source_mode: "memory_cache",
      matched_hotspot_id: null,
      facilities: scoreDynamicHydratedFacilities(mem.facilities, dynamicHotspotId, { ...hazardContext, label: hazardContext.label || mem.label }),
      shelters: buildDynamicShelterItems(mem.shelters, dynamicHotspotId, hazardContext.label || mem.label),
      source_attribution: OSM_SOURCE_LABEL,
      fetched_at: mem.fetchedAt,
      expires_at: mem.expiresAt,
      degraded: false,
    };
  }

  // 4. PostgreSQL cache check (< 50 ms)
  const pgRow = await readPostgresCache(gridKey);
  if (pgRow) {
    setMemoryCacheBounded(gridKey, pgRow);
    return {
      grid_key: gridKey,
      hotspot_id: dynamicHotspotId,
      label: hazardContext.label?.trim() || pgRow.label,
      center_lat: pgRow.centerLat,
      center_lng: pgRow.centerLng,
      source_mode: "postgres_cache",
      matched_hotspot_id: null,
      facilities: scoreDynamicHydratedFacilities(pgRow.facilities, dynamicHotspotId, { ...hazardContext, label: hazardContext.label || pgRow.label }),
      shelters: buildDynamicShelterItems(pgRow.shelters, dynamicHotspotId, hazardContext.label || pgRow.label),
      source_attribution: OSM_SOURCE_LABEL,
      fetched_at: pgRow.fetchedAt,
      expires_at: pgRow.expiresAt,
      degraded: false,
    };
  }

  // 5. Cold path: In-flight deduplication lock so N concurrent users fire ONLY 1 Overpass request
  let inflight = inflightLocks.get(gridKey);
  if (!inflight) {
    inflight = fetchOverpassArea(gridKey, lat, lng, label, hazardType).finally(() => {
      inflightLocks.delete(gridKey);
    });
    inflightLocks.set(gridKey, inflight);
  }

  const fresh = await inflight;
  if (!fresh) {
    return {
      grid_key: gridKey,
      hotspot_id: dynamicHotspotId,
      label,
      center_lat: lat,
      center_lng: lng,
      source_mode: "offline_fallback",
      matched_hotspot_id: null,
      facilities: [],
      shelters: [],
      source_attribution: OSM_SOURCE_LABEL,
      fetched_at: nowIso,
      expires_at: null,
      degraded: true,
    };
  }

  return {
    grid_key: gridKey,
    hotspot_id: dynamicHotspotId,
    label: hazardContext.label?.trim() || fresh.label,
    center_lat: fresh.centerLat,
    center_lng: fresh.centerLng,
    source_mode: "overpass_live",
    matched_hotspot_id: null,
    facilities: scoreDynamicHydratedFacilities(fresh.facilities, dynamicHotspotId, { ...hazardContext, label }),
    shelters: buildDynamicShelterItems(fresh.shelters, dynamicHotspotId, label),
    source_attribution: OSM_SOURCE_LABEL,
    fetched_at: fresh.fetchedAt,
    expires_at: fresh.expiresAt,
    degraded: false,
  };
}

/**
 * Looks up a dynamic shelter by ID from memory registry OR PostgreSQL `dynamic_hotspot_cache`
 * (used when a logged-in Posko officer activates/updates a newly hydrated OSM candidate shelter).
 */
export async function findDynamicShelterById(shelterId: string): Promise<ShelterItem | null> {
  const fromMem = dynamicShelterRegistry.get(shelterId);
  if (fromMem) return fromMem;
  try {
    const rows = await db.select().from(dynamicHotspotCache).limit(100);
    for (const row of rows) {
      const shelters = JSON.parse(row.sheltersJson) as StoredDynamicShelter[];
      if (!Array.isArray(shelters)) continue;
      const hotspotId = gridKeyToHotspotId(row.gridKey);
      const built = buildDynamicShelterItems(shelters, hotspotId, row.label);
      const found = built.find((s) => s.id === shelterId);
      if (found) return found;
    }
  } catch {
    // Ignore when DB is offline
  }
  return null;
}

export async function findDynamicCachedAreaByHotspotId(hotspotId: string): Promise<{
  gridKey: string;
  centerLat: number;
  centerLng: number;
  label: string;
  facilities: StoredDynamicFacility[];
  shelters: StoredDynamicShelter[];
} | null> {
  for (const record of memoryCache.values()) {
    if (gridKeyToHotspotId(record.gridKey) === hotspotId) {
      return {
        gridKey: record.gridKey,
        centerLat: record.centerLat,
        centerLng: record.centerLng,
        label: record.label,
        facilities: record.facilities,
        shelters: record.shelters,
      };
    }
  }
  try {
    const rows = await db.select().from(dynamicHotspotCache).limit(100);
    for (const row of rows) {
      if (gridKeyToHotspotId(row.gridKey) === hotspotId) {
        return {
          gridKey: row.gridKey,
          centerLat: row.centerLat,
          centerLng: row.centerLng,
          label: row.label,
          facilities: JSON.parse(row.facilitiesJson) as StoredDynamicFacility[],
          shelters: JSON.parse(row.sheltersJson) as StoredDynamicShelter[],
        };
      }
    }
  } catch {
    // Ignore when DB offline
  }
  return null;
}

export interface CronHydrationCandidate {
  lat: number;
  lng: number;
  label: string;
  hazardType: DynamicHazardType;
  severityLevel: number;
  statusText: string;
}

/**
 * Gentle background helper called by /api/cron/sync-magma to pre-hydrate at most `maxCount`
 * brand-new high-severity MAGMA events outside Semeru & the 48 pre-built hotspots.
 * Respects Overpass etiquette (max 2 per cron cycle, 1.2s pause, zero-throw on error/offline).
 */
export async function hydrateTopNewMagmaHotspots(
  candidates: CronHydrationCandidate[],
  maxCount = 2,
): Promise<number> {
  if (process.env.OVERPASS_OFFLINE_FALLBACK === "true") return 0;
  if (Date.now() < overpassCooldownUntilMs) return 0;

  let liveHydrated = 0;
  const seenGrids = new Set<string>();

  for (const cand of candidates) {
    if (liveHydrated >= maxCount) break;
    if (!Number.isFinite(cand.lat) || !Number.isFinite(cand.lng)) continue;
    if (cand.lat < -11 || cand.lat > 6 || cand.lng < 95 || cand.lng > 141) continue;
    if (isInsideSemeruCorridor(cand.lat, cand.lng)) continue;

    const gridKey = computeHydrationGridKey(cand.lat, cand.lng);
    if (seenGrids.has(gridKey)) continue;
    seenGrids.add(gridKey);

    try {
      const res = await ensureAreaHydrated(cand.lat, cand.lng, {
        label: cand.label,
        hazardType: cand.hazardType,
        severityLevel: cand.severityLevel,
        statusText: cand.statusText,
      });
      if (res.source_mode === "overpass_live") {
        liveHydrated++;
        if (liveHydrated < maxCount) {
          await new Promise((resolve) => setTimeout(resolve, 1_200));
        }
      }
      if (res.degraded) break;
    } catch {
      break;
    }
  }

  return liveHydrated;
}
