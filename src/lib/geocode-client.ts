import rawSemeruGraph from "../../data/semeru_graph.json";
import rawHotspotDataset from "../../data/national-hotspot-facilities.json";
import rawNationalVillages from "../../data/national-hotspot-villages.json";
import { NOMINATIM_HOSTS, safeExternalFetch } from "./external-allowlist";

const NOMINATIM_SEARCH_BASE = "https://nominatim.openstreetmap.org/search";
const NOMINATIM_TIMEOUT_MS = 4_000;
const GEOCODE_CACHE_TTL_MS = 30 * 60_000;
const MAX_CACHE_ENTRIES = 300;
export const GEOCODE_SOURCE_LABEL = "OpenStreetMap / Nominatim (ODbL 1.0) & emsifa/api-wilayah-indonesia";

export interface GeocodeResultItem {
  id: string;
  label: string;
  subtitle: string;
  lat: number;
  lng: number;
  kind: "hotspot" | "semeru_village" | "national_village" | "indonesia_region" | "nominatim";
  hotspot_id?: string;
  village_name?: string;
  national_village_id?: string;
  adm4?: string;
}

export interface GeocodeSearchResponse {
  query: string;
  results: GeocodeResultItem[];
  source: string;
  source_mode: "local_only" | "local_plus_nominatim" | "local_offline_fallback";
  fetched_at: string;
}

/** Static local Indonesian regency/city fallback directory (works 100% offline/Docker, zero external calls) */
const INDONESIA_LOCAL_REGIONS: Array<{ name: string; province: string; lat: number; lng: number; adm?: string }> = [
  { name: "Lumajang", province: "Jawa Timur", lat: -8.1335, lng: 113.2248, adm: "35.08" },
  { name: "Malang", province: "Jawa Timur", lat: -7.9797, lng: 112.6304, adm: "35.73" },
  { name: "Surabaya", province: "Jawa Timur", lat: -7.2575, lng: 112.7521, adm: "35.78" },
  { name: "Yogyakarta", province: "DI Yogyakarta", lat: -7.7956, lng: 110.3695, adm: "34.71" },
  { name: "Sleman", province: "DI Yogyakarta", lat: -7.716, lng: 110.3556, adm: "34.04" },
  { name: "Boyolali", province: "Jawa Tengah", lat: -7.5326, lng: 110.5955, adm: "33.09" },
  { name: "Magelang", province: "Jawa Tengah", lat: -7.4797, lng: 110.2177, adm: "33.71" },
  { name: "Klaten", province: "Jawa Tengah", lat: -7.7058, lng: 110.6064, adm: "33.10" },
  { name: "Semarang", province: "Jawa Tengah", lat: -6.9667, lng: 110.4167, adm: "33.74" },
  { name: "Bandung", province: "Jawa Barat", lat: -6.9175, lng: 107.6191, adm: "32.73" },
  { name: "Cianjur", province: "Jawa Barat", lat: -6.8225, lng: 107.1425, adm: "32.03" },
  { name: "Garut", province: "Jawa Barat", lat: -7.2279, lng: 107.9087, adm: "32.05" },
  { name: "Tasikmalaya", province: "Jawa Barat", lat: -7.3274, lng: 108.2207, adm: "32.78" },
  { name: "Sukabumi", province: "Jawa Barat", lat: -6.9277, lng: 106.93, adm: "32.72" },
  { name: "Jakarta", province: "DKI Jakarta", lat: -6.2088, lng: 106.8456, adm: "31.71" },
  { name: "Serang", province: "Banten", lat: -6.1104, lng: 106.164, adm: "36.73" },
  { name: "Bandar Lampung", province: "Lampung", lat: -5.3971, lng: 105.2668, adm: "18.71" },
  { name: "Padang", province: "Sumatera Barat", lat: -0.9471, lng: 100.4172, adm: "13.71" },
  { name: "Bukittinggi", province: "Sumatera Barat", lat: -0.3056, lng: 100.3692, adm: "13.75" },
  { name: "Solok", province: "Sumatera Barat", lat: -0.79, lng: 100.657, adm: "13.72" },
  { name: "Medan", province: "Sumatera Utara", lat: 3.5952, lng: 98.6722, adm: "12.71" },
  { name: "Banda Aceh", province: "Aceh", lat: 5.5483, lng: 95.3238, adm: "11.71" },
  { name: "Bengkulu", province: "Bengkulu", lat: -3.7928, lng: 102.2608, adm: "17.71" },
  { name: "Denpasar", province: "Bali", lat: -8.6705, lng: 115.2126, adm: "51.71" },
  { name: "Mataram", province: "Nusa Tenggara Barat", lat: -8.5833, lng: 116.1167, adm: "52.71" },
  { name: "Labuan Bajo", province: "Nusa Tenggara Timur", lat: -8.4964, lng: 119.8877, adm: "53.15" },
  { name: "Larantuka", province: "Flores Timur, NTT", lat: -8.3436, lng: 122.9825, adm: "53.06" },
  { name: "Kupang", province: "Nusa Tenggara Timur", lat: -10.1772, lng: 123.607, adm: "53.71" },
  { name: "Palu", province: "Sulawesi Tengah", lat: -0.8917, lng: 119.8707, adm: "72.71" },
  { name: "Manado", province: "Sulawesi Utara", lat: 1.4748, lng: 124.8421, adm: "71.71" },
  { name: "Gorontalo", province: "Gorontalo", lat: 0.5435, lng: 123.0568, adm: "75.71" },
  { name: "Makassar", province: "Sulawesi Selatan", lat: -5.1477, lng: 119.4327, adm: "73.71" },
  { name: "Ternate", province: "Maluku Utara", lat: 0.7893, lng: 127.3676, adm: "82.71" },
  { name: "Ambon", province: "Maluku", lat: -3.6954, lng: 128.1814, adm: "81.71" },
  { name: "Manokwari", province: "Papua Barat", lat: -0.8615, lng: 134.062, adm: "92.02" },
  { name: "Jayapura", province: "Papua", lat: -2.5916, lng: 140.669, adm: "91.71" },
];

const SEMERU_ADM4_BY_ID: Record<string, { district: string; adm4: string }> = {
  village_pronojiwo: { district: "Kec. Pronojiwo, Kab. Lumajang", adm4: "35.08.02.2002" },
  village_supiturang: { district: "Kec. Pronojiwo, Kab. Lumajang", adm4: "35.08.02.2006" },
  village_orooro_ombo: { district: "Kec. Pronojiwo, Kab. Lumajang", adm4: "35.08.02.2005" },
  village_tempursari: { district: "Kec. Tempursari, Kab. Lumajang", adm4: "35.08.01.2005" },
  village_sumberwuluh: { district: "Kec. Candipuro, Kab. Lumajang", adm4: "35.08.03.2005" },
  village_jugosari: { district: "Kec. Candipuro, Kab. Lumajang", adm4: "35.08.03.2001" },
  village_penanggal: { district: "Kec. Candipuro, Kab. Lumajang", adm4: "35.08.03.2007" },
  village_candipuro: { district: "Kec. Candipuro, Kab. Lumajang", adm4: "35.08.03.2003" },
  village_pasirian: { district: "Kec. Pasirian, Kab. Lumajang", adm4: "35.08.04.2008" },
  village_pasrujambe: { district: "Kec. Pasrujambe, Kab. Lumajang", adm4: "35.08.15.2001" },
};

interface CacheBox {
  value: GeocodeSearchResponse;
  expiresAt: number;
}

const geocodeCache = new Map<string, CacheBox>();

export function resetGeocodeCacheForTest(): void {
  geocodeCache.clear();
}

function setBounded(key: string, value: GeocodeSearchResponse, ttlMs: number) {
  if (geocodeCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = geocodeCache.keys().next().value;
    if (oldest !== undefined) geocodeCache.delete(oldest);
  }
  geocodeCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function searchLocalIndex(queryRaw: string): GeocodeResultItem[] {
  const q = queryRaw.trim().toLowerCase();
  if (q.length < 2) return [];
  const results: GeocodeResultItem[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: GeocodeResultItem) => {
    const dedupeKey = `${item.label.toLowerCase()}|${item.lat.toFixed(2)}|${item.lng.toFixed(2)}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    results.push(item);
  };

  // 1. Gunung Semeru + 10 desa Koridor (emsifa adm4)
  if ("gunung semeru lumajang".includes(q) || q.includes("semeru")) {
    pushUnique({
      id: "volcano_SMR",
      label: "Gunung Semeru (Koridor Graf Penuh)",
      subtitle: "Kab. Lumajang–Malang, Jawa Timur · 40 aset vital & 10 desa",
      lat: -8.108,
      lng: 112.922,
      kind: "hotspot",
      hotspot_id: "volcano_SMR",
    });
  }

  const semeruVillages = (rawSemeruGraph as { villages?: Array<{ id: string; name: string; lat: number; lng: number }> }).villages ?? [];
  for (const v of semeruVillages) {
    const meta = SEMERU_ADM4_BY_ID[v.id];
    const haystack = `${v.name} ${meta?.district ?? ""} ${meta?.adm4 ?? ""} semeru lumajang`.toLowerCase();
    if (haystack.includes(q)) {
      pushUnique({
        id: v.id,
        label: `Desa ${v.name}`,
        subtitle: `${meta?.district ?? "Koridor Semeru"}${meta?.adm4 ? ` · adm4 ${meta.adm4}` : ""}`,
        lat: v.lat,
        lng: v.lng,
        kind: "semeru_village",
        hotspot_id: "volcano_SMR",
        village_name: v.name,
        adm4: meta?.adm4,
      });
    }
  }

  // 2. All 48 national MAGMA hotspots
  const hotspots = (rawHotspotDataset as {
    hotspots?: Array<{ id: string; name: string; hazard_type: string; status_text: string; lat: number; lng: number }>;
  }).hotspots ?? [];
  for (const hs of hotspots) {
    const haystack = `${hs.name} ${hs.status_text} ${hs.id}`.toLowerCase();
    if (haystack.includes(q)) {
      pushUnique({
        id: hs.id,
        label: hs.name,
        subtitle: `Wilayah Bencana PVMBG · ${hs.status_text}`,
        lat: hs.lat,
        lng: hs.lng,
        kind: "hotspot",
        hotspot_id: hs.id,
      });
    }
  }

  // 3. All 281 real OSM villages around the 48 national hotspots
  const nationalVillages = (rawNationalVillages as {
    villages?: Array<{ id: string; name: string; lat: number; lng: number; hotspot_id: string; hotspot_name: string }>;
  }).villages ?? [];
  for (const nv of nationalVillages) {
    const haystack = `${nv.name} ${nv.hotspot_name}`.toLowerCase();
    if (haystack.includes(q)) {
      pushUnique({
        id: nv.id,
        label: `Desa ${nv.name}`,
        subtitle: `Sekitar ${nv.hotspot_name}`,
        lat: nv.lat,
        lng: nv.lng,
        kind: "national_village",
        hotspot_id: nv.hotspot_id,
        national_village_id: nv.id,
      });
    }
  }

  // 4. Static Indonesian cities / regencies (emsifa reference)
  for (const reg of INDONESIA_LOCAL_REGIONS) {
    const haystack = `${reg.name} ${reg.province} ${reg.adm ?? ""}`.toLowerCase();
    if (haystack.includes(q)) {
      pushUnique({
        id: `region_${reg.name.toLowerCase().replace(/\s+/g, "_")}`,
        label: reg.name,
        subtitle: `${reg.province}${reg.adm ? ` · Kemendagri ${reg.adm}` : ""}`,
        lat: reg.lat,
        lng: reg.lng,
        kind: "indonesia_region",
        adm4: reg.adm,
      });
    }
  }

  return results.slice(0, 8);
}

/**
 * Searches Indonesian locations: fast local MAGMA+emsifa index first,
 * with server-side Nominatim OpenStreetMap fallback (hardcoded HTTPS URL,
 * anti-SSRF allowlist, 4s timeout, redirect: "error", 30-min cache).
 */
export async function searchIndonesianLocations(rawQuery: string): Promise<GeocodeSearchResponse> {
  const cleaned = rawQuery.trim().replace(/\s+/g, " ");
  const cacheKey = cleaned.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const localResults = searchLocalIndex(cleaned);
  const nowIso = new Date().toISOString();

  // If local index already gives strong exact matches (>= 4) or offline mode is enabled, return immediately
  if (localResults.length >= 4 || process.env.NOMINATIM_OFFLINE_FALLBACK === "true") {
    const res: GeocodeSearchResponse = {
      query: cleaned,
      results: localResults.slice(0, 8),
      source: GEOCODE_SOURCE_LABEL,
      source_mode: process.env.NOMINATIM_OFFLINE_FALLBACK === "true" ? "local_offline_fallback" : "local_only",
      fetched_at: nowIso,
    };
    setBounded(cacheKey, res, GEOCODE_CACHE_TTL_MS);
    return res;
  }

  const params = new URLSearchParams({
    q: cleaned,
    format: "jsonv2",
    countrycodes: "id",
    limit: "5",
    addressdetails: "1",
  });
  const url = `${NOMINATIM_SEARCH_BASE}?${params.toString()}`;

  try {
    const response = await safeExternalFetch(
      url,
      {
        headers: {
          Accept: "application/json",
          "Accept-Language": "id,en",
          "User-Agent": "LokaSiaga-MAGMA-Hackathon/1.0 (+https://lokasiaga-tau.vercel.app)",
        },
      },
      { allowedHosts: NOMINATIM_HOSTS, timeoutMs: NOMINATIM_TIMEOUT_MS },
    );

    if (response.ok) {
      const payload = (await response.json()) as Array<{
        place_id?: number | string;
        display_name?: string;
        name?: string;
        lat?: string;
        lon?: string;
        type?: string;
        address?: Record<string, string>;
      }>;
      if (Array.isArray(payload)) {
        const merged = [...localResults];
        const seen = new Set(merged.map((m) => `${m.lat.toFixed(2)}|${m.lng.toFixed(2)}`));
        for (const item of payload) {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          if (lat < -11 || lat > 6 || lng < 95 || lng > 141) continue;
          const key = `${lat.toFixed(2)}|${lng.toFixed(2)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const display = typeof item.display_name === "string" ? item.display_name : "";
          const parts = display.split(",").map((s) => s.trim()).filter(Boolean);
          const label = (typeof item.name === "string" && item.name.trim()) || parts[0] || cleaned;
          const subtitle = parts.slice(1, 4).join(", ") || "Indonesia (OpenStreetMap)";
          merged.push({
            id: `nom_${String(item.place_id ?? merged.length)}`,
            label,
            subtitle,
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            kind: "nominatim",
          });
          if (merged.length >= 8) break;
        }
        const res: GeocodeSearchResponse = {
          query: cleaned,
          results: merged,
          source: GEOCODE_SOURCE_LABEL,
          source_mode: "local_plus_nominatim",
          fetched_at: nowIso,
        };
        setBounded(cacheKey, res, GEOCODE_CACHE_TTL_MS);
        return res;
      }
    }
  } catch {
    // Graceful timeout/offline fallback to local index without throwing
  }

  const fallback: GeocodeSearchResponse = {
    query: cleaned,
    results: localResults,
    source: GEOCODE_SOURCE_LABEL,
    source_mode: "local_offline_fallback",
    fetched_at: nowIso,
  };
  setBounded(cacheKey, fallback, 5 * 60_000);
  return fallback;
}
