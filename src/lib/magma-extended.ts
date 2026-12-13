import { createHash } from "node:crypto";
import {
  DEFAULT_EXTERNAL_TIMEOUT_MS,
  MAGMA_HOSTS,
  isAllowedExternalUrl,
  safeExternalFetch,
} from "./external-allowlist";
import {
  fixtureEnabled,
  getValidMagmaToken,
  latestReleases,
  parseMagmaXml,
  readFixture,
} from "./magma-client";
import { extractNationalHazards } from "./national-hazards";

const MAGMA_BASE_URL = "https://vsi.esdm.go.id/data";
const AREA_CACHE_TTL_MS = 24 * 60 * 60_000; // Minimum 24 hours for /area/* (strict quota lock)
const FILTER_CACHE_TTL_MS = 10 * 60_000; // 10 min for on-demand filtered queries
const DETAIL_CACHE_TTL_MS = 15 * 60_000; // 15 min for on-demand visual/helicorder/CAP detail
const MAX_CACHE_ENTRIES = 250;

export interface MagmaAreaItem {
  code: string;
  name: string;
}

export interface MagmaAreaResult {
  level: "provinces" | "cities" | "districts";
  parent_code: string | null;
  items: MagmaAreaItem[];
  source_mode: "live_cache" | "offline_fallback";
  fetched_at: string;
  cache_ttl_seconds: number;
}

export interface MagmaMediaDetailResult {
  kind: "visual" | "helicorder";
  id: string;
  volcano_code: string | null;
  volcano_name: string | null;
  station: string | null;
  sensor: string | null;
  captured_at: string | null;
  image_urls: string[]; // Always proxied /api/media/visual/<id> — never raw upstream URLs or tokens
  source_mode: "live_detail_cache" | "cached_feed_fallback";
  fetched_at: string;
}

export interface MagmaCapDetailResult {
  kind: "vona_latest" | "vona_notice" | "ven_uuid";
  query_id: string;
  identifier: string | null;
  sent: string | null;
  event: string | null;
  severity: string | null;
  urgency: string | null;
  certainty: string | null;
  headline: string | null;
  description: string | null;
  instruction: string | null;
  areas: string[];
  source_mode: "live_cap_xml" | "cached_feed_fallback";
  fetched_at: string;
}

interface CacheBox<T> {
  value: T;
  expiresAt: number;
}

const areaCache = new Map<string, CacheBox<MagmaAreaResult>>();
const filterCache = new Map<string, CacheBox<unknown>>();
const mediaDetailCache = new Map<string, CacheBox<MagmaMediaDetailResult>>();
const capDetailCache = new Map<string, CacheBox<MagmaCapDetailResult>>();
const detailMediaUrlRegistry = new Map<string, string>(); // proxyId -> allowlisted upstream https URL

const FALLBACK_PROVINCES: MagmaAreaItem[] = [
  { code: "11", name: "Aceh" },
  { code: "12", name: "Sumatera Utara" },
  { code: "13", name: "Sumatera Barat" },
  { code: "15", name: "Jambi" },
  { code: "16", name: "Sumatera Selatan" },
  { code: "17", name: "Bengkulu" },
  { code: "18", name: "Lampung" },
  { code: "32", name: "Jawa Barat" },
  { code: "33", name: "Jawa Tengah" },
  { code: "34", name: "DI Yogyakarta" },
  { code: "35", name: "Jawa Timur" },
  { code: "36", name: "Banten" },
  { code: "51", name: "Bali" },
  { code: "52", name: "Nusa Tenggara Barat" },
  { code: "53", name: "Nusa Tenggara Timur" },
  { code: "71", name: "Sulawesi Utara" },
  { code: "72", name: "Sulawesi Tengah" },
  { code: "73", name: "Sulawesi Selatan" },
  { code: "81", name: "Maluku" },
  { code: "82", name: "Maluku Utara" },
];

function setBounded<T>(map: Map<string, T>, key: string, value: T) {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord).filter((v): v is Record<string, unknown> => v !== undefined) : [];
}

function asText(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export function registerDetailMediaUrl(prefix: "visual_detail" | "heli_detail", upstreamUrl: string): string | null {
  if (!isAllowedExternalUrl(upstreamUrl, MAGMA_HOSTS)) return null;
  const hash = createHash("sha256").update(upstreamUrl).digest("hex").slice(0, 24);
  const proxyId = `${prefix}_${hash}`;
  setBounded(detailMediaUrlRegistry, proxyId, upstreamUrl);
  return proxyId;
}

export function lookupDetailMediaUrl(proxyId: string): string | null {
  return detailMediaUrlRegistry.get(proxyId) ?? null;
}

export function resetMagmaExtendedCacheForTest(): void {
  areaCache.clear();
  filterCache.clear();
  mediaDetailCache.clear();
  capDetailCache.clear();
  detailMediaUrlRegistry.clear();
}

async function fetchMagmaJsonAuthorized(pathWithQuery: string): Promise<unknown | null> {
  const token = await getValidMagmaToken().catch(() => null);
  if (!token) return null;
  try {
    const response = await safeExternalFetch(
      `${MAGMA_BASE_URL}${pathWithQuery}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } },
      { allowedHosts: MAGMA_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

async function loadCachedFeedRaw(feed: "visual" | "helicorder" | "ground_movement_list" | "earthquake_tsunami_list" | "vona" | "ven" | "cap") {
  try {
    const rows = await latestReleases([feed]);
    if (rows[0]?.rawJson) return JSON.parse(rows[0].rawJson) as unknown;
  } catch {
    // DB unavailable -> try fixture below
  }
  if (fixtureEnabled()) {
    const fixture = await readFixture(feed).catch(() => null);
    if (fixture) return fixture.raw;
  }
  return null;
}

/**
 * Fetches /api/v2/area/{provinces|cities|districts} on-demand with >=24h cache.
 * Never called in 5-minute cron sync to preserve the 5,000 req/day quota.
 */
export async function fetchMagmaArea(
  level: "provinces" | "cities" | "districts",
  parentCode?: string,
): Promise<MagmaAreaResult> {
  const cleanParent = parentCode?.trim() || null;
  const cacheKey = `${level}:${cleanParent ?? "root"}`;
  const cached = areaCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const query = new URLSearchParams();
  if (level === "cities" && cleanParent) query.set("province_id", cleanParent);
  if (level === "districts" && cleanParent) query.set("city_id", cleanParent);
  const path = `/api/v2/area/${level}${query.size ? `?${query.toString()}` : ""}`;

  const raw = await fetchMagmaJsonAuthorized(path);
  const root = asRecord(raw);
  const list = Array.isArray(raw) ? raw : Array.isArray(root?.data) ? root.data : [];
  const items: MagmaAreaItem[] = asRecords(list)
    .map((entry) => ({
      code: asText(entry.id) ?? asText(entry.code) ?? asText(entry.kode) ?? "",
      name: asText(entry.name) ?? asText(entry.nama) ?? asText(entry.provinsi) ?? asText(entry.kabupaten) ?? "",
    }))
    .filter((item) => item.code && item.name);

  const nowIso = new Date().toISOString();
  const result: MagmaAreaResult =
    items.length > 0
      ? {
          level,
          parent_code: cleanParent,
          items,
          source_mode: "live_cache",
          fetched_at: nowIso,
          cache_ttl_seconds: Math.round(AREA_CACHE_TTL_MS / 1000),
        }
      : {
          level,
          parent_code: cleanParent,
          items: level === "provinces" ? FALLBACK_PROVINCES : [],
          source_mode: "offline_fallback",
          fetched_at: nowIso,
          cache_ttl_seconds: Math.round(AREA_CACHE_TTL_MS / 1000),
        };

  setBounded(areaCache, cacheKey, { value: result, expiresAt: Date.now() + AREA_CACHE_TTL_MS });
  return result;
}

/**
 * Fetches filtered ground-movement reports via /api/v2/ground-movement/filter
 * with automatic fallback to cached ground_movement_list filtered by province/city.
 */
export async function fetchFilteredGroundMovements(params: {
  province?: string;
  city?: string;
  page?: number;
}) {
  const province = params.province?.trim() || "";
  const city = params.city?.trim() || "";
  const page = params.page ?? 1;
  const cacheKey = `gm:${province.toLowerCase()}:${city.toLowerCase()}:${page}`;
  const cached = filterCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const qs = new URLSearchParams({ page: String(page) });
  if (province) qs.set("province", province);
  if (city) qs.set("city", city);

  const liveRaw = await fetchMagmaJsonAuthorized(`/api/v2/ground-movement/filter?${qs.toString()}`);
  if (liveRaw) {
    const extracted = extractNationalHazards({ ground_movement_list: { payload: liveRaw } });
    const result = {
      items: extracted.groundMovements,
      total: extracted.groundMovements.length,
      filters: { province: province || null, city: city || null, page },
      source_mode: "live_filter_cache" as const,
      fetched_at: new Date().toISOString(),
    };
    setBounded(filterCache, cacheKey, { value: result, expiresAt: Date.now() + FILTER_CACHE_TTL_MS });
    return result;
  }

  const cachedRaw = await loadCachedFeedRaw("ground_movement_list");
  const extracted = extractNationalHazards({ ground_movement_list: { payload: cachedRaw } });
  const filtered = extracted.groundMovements.filter((item) => {
    const provMatch = !province || (item.province ?? "").toLowerCase().includes(province.toLowerCase()) || item.title.toLowerCase().includes(province.toLowerCase());
    const cityMatch = !city || (item.regency ?? "").toLowerCase().includes(city.toLowerCase()) || item.title.toLowerCase().includes(city.toLowerCase());
    return provMatch && cityMatch;
  });

  const fallbackResult = {
    items: filtered,
    total: filtered.length,
    filters: { province: province || null, city: city || null, page },
    source_mode: "cached_feed_fallback" as const,
    fetched_at: new Date().toISOString(),
  };
  setBounded(filterCache, cacheKey, { value: fallbackResult, expiresAt: Date.now() + 2 * 60_000 });
  return fallbackResult;
}

/**
 * Fetches filtered earthquake & tsunami reports via /api/v2/earthquake-tsunami/filter
 * with automatic fallback to cached earthquake_tsunami_list.
 */
export async function fetchFilteredEarthquakes(params: {
  minMagnitude?: number;
  tsunamiOnly?: boolean;
  page?: number;
}) {
  const minMag = params.minMagnitude ?? 0;
  const tsunamiOnly = Boolean(params.tsunamiOnly);
  const page = params.page ?? 1;
  const cacheKey = `eq:${minMag}:${tsunamiOnly}:${page}`;
  const cached = filterCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const qs = new URLSearchParams({ page: String(page) });
  if (minMag > 0) qs.set("magnitude", String(minMag));
  if (tsunamiOnly) qs.set("tsunami", "1");

  const liveRaw = await fetchMagmaJsonAuthorized(`/api/v2/earthquake-tsunami/filter?${qs.toString()}`);
  if (liveRaw) {
    const extracted = extractNationalHazards({ earthquake_tsunami_list: { payload: liveRaw } });
    const filtered = extracted.earthquakes.filter((eq) => {
      if (minMag > 0 && (eq.magnitude === null || eq.magnitude < minMag)) return false;
      if (tsunamiOnly && !eq.tsunamiPotential) return false;
      return true;
    });
    const result = {
      items: filtered,
      total: filtered.length,
      tsunami_active_count: filtered.filter((eq) => eq.tsunamiPotential).length,
      filters: { min_magnitude: minMag || null, tsunami_only: tsunamiOnly, page },
      source_mode: "live_filter_cache" as const,
      fetched_at: new Date().toISOString(),
    };
    setBounded(filterCache, cacheKey, { value: result, expiresAt: Date.now() + FILTER_CACHE_TTL_MS });
    return result;
  }

  const cachedRaw = await loadCachedFeedRaw("earthquake_tsunami_list");
  const extracted = extractNationalHazards({ earthquake_tsunami_list: { payload: cachedRaw } });
  const filtered = extracted.earthquakes.filter((eq) => {
    if (minMag > 0 && (eq.magnitude === null || eq.magnitude < minMag)) return false;
    if (tsunamiOnly && !eq.tsunamiPotential) return false;
    return true;
  });
  const fallbackResult = {
    items: filtered,
    total: filtered.length,
    tsunami_active_count: filtered.filter((eq) => eq.tsunamiPotential).length,
    filters: { min_magnitude: minMag || null, tsunami_only: tsunamiOnly, page },
    source_mode: "cached_feed_fallback" as const,
    fetched_at: new Date().toISOString(),
  };
  setBounded(filterCache, cacheKey, { value: fallbackResult, expiresAt: Date.now() + 2 * 60_000 });
  return fallbackResult;
}

function collectCandidateUrls(rec: Record<string, unknown>): string[] {
  const candidates: string[] = [];
  const push = (val: unknown) => {
    if (typeof val === "string" && isAllowedExternalUrl(val, MAGMA_HOSTS)) {
      candidates.push(val);
    }
  };
  if (Array.isArray(rec.urls)) {
    for (const u of rec.urls) push(u);
  }
  push(asRecord(rec.preview)?.url);
  push(asRecord(rec.full)?.url);
  push(rec.url);
  push(rec.image_url);
  push(rec.image);
  push(rec.visual);
  push(rec.helicorder);
  return Array.from(new Set(candidates));
}

/**
 * On-demand detail for /api/v2/volcano/visual/:id/detail (15-min cache, NEVER polled in cron).
 * All image URLs are registered server-side and exposed only as proxied /api/media/visual/<id>.
 */
export async function fetchMagmaVisualDetail(visualId: string): Promise<MagmaMediaDetailResult> {
  const cacheKey = `visual:${visualId}`;
  const cached = mediaDetailCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const raw = await fetchMagmaJsonAuthorized(`/api/v2/volcano/visual/${encodeURIComponent(visualId)}/detail`);
  const detailData = asRecord(asRecord(raw)?.data) ?? asRecord(raw);

  if (detailData) {
    const rawUrls = collectCandidateUrls(detailData);
    const proxied = rawUrls
      .map((u) => registerDetailMediaUrl("visual_detail", u))
      .filter((id): id is string => Boolean(id))
      .map((id) => `/api/media/visual/${id}`);

    if (proxied.length > 0 || detailData.station || detailData.volcano_name) {
      const result: MagmaMediaDetailResult = {
        kind: "visual",
        id: visualId,
        volcano_code: asText(detailData.volcano_code),
        volcano_name: asText(detailData.volcano_name),
        station: asText(detailData.station),
        sensor: asText(detailData.sensor),
        captured_at: asText(detailData.captured_at) ?? asText(detailData.updated_at),
        image_urls: proxied,
        source_mode: "live_detail_cache",
        fetched_at: new Date().toISOString(),
      };
      setBounded(mediaDetailCache, cacheKey, { value: result, expiresAt: Date.now() + DETAIL_CACHE_TTL_MS });
      return result;
    }
  }

  // Fallback to already-cached visual feed
  const cachedFeed = await loadCachedFeedRaw("visual");
  const root = asRecord(cachedFeed);
  const items = asRecords(asRecord(root?.data)?.data ?? root?.data ?? cachedFeed);
  const match = items.find((item) => asText(item.id) === visualId);
  const fallbackUrls = match
    ? collectCandidateUrls(match)
        .map((u) => registerDetailMediaUrl("visual_detail", u))
        .filter((id): id is string => Boolean(id))
        .map((id) => `/api/media/visual/${id}`)
    : [];

  return {
    kind: "visual",
    id: visualId,
    volcano_code: asText(match?.volcano_code),
    volcano_name: asText(match?.volcano_name),
    station: asText(match?.station),
    sensor: asText(match?.sensor),
    captured_at: asText(match?.captured_at),
    image_urls: fallbackUrls,
    source_mode: "cached_feed_fallback",
    fetched_at: new Date().toISOString(),
  };
}

/**
 * On-demand detail for /api/v2/volcano/helicorder/:scnl/detail (15-min cache, NEVER polled in cron).
 */
export async function fetchMagmaHelicorderDetail(scnl: string): Promise<MagmaMediaDetailResult> {
  const cacheKey = `helicorder:${scnl}`;
  const cached = mediaDetailCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const raw = await fetchMagmaJsonAuthorized(`/api/v2/volcano/helicorder/${encodeURIComponent(scnl)}/detail`);
  const detailData = asRecord(asRecord(raw)?.data) ?? asRecord(raw);

  if (detailData) {
    const rawUrls = collectCandidateUrls(detailData);
    const proxied = rawUrls
      .map((u) => registerDetailMediaUrl("heli_detail", u))
      .filter((id): id is string => Boolean(id))
      .map((id) => `/api/media/visual/${id}`);

    if (proxied.length > 0 || detailData.scnl || detailData.station) {
      const result: MagmaMediaDetailResult = {
        kind: "helicorder",
        id: scnl,
        volcano_code: asText(detailData.volcano_code),
        volcano_name: asText(detailData.volcano_name),
        station: asText(detailData.station),
        sensor: asText(detailData.channel) ?? asText(detailData.scnl),
        captured_at: asText(detailData.captured_at) ?? asText(detailData.updated_at),
        image_urls: proxied,
        source_mode: "live_detail_cache",
        fetched_at: new Date().toISOString(),
      };
      setBounded(mediaDetailCache, cacheKey, { value: result, expiresAt: Date.now() + DETAIL_CACHE_TTL_MS });
      return result;
    }
  }

  const cachedFeed = await loadCachedFeedRaw("helicorder");
  const root = asRecord(cachedFeed);
  const items = asRecords(asRecord(root?.data)?.data ?? root?.data ?? cachedFeed);
  const match = items.find((item) => asText(item.scnl) === scnl);
  const fallbackUrls = match
    ? collectCandidateUrls(match)
        .map((u) => registerDetailMediaUrl("heli_detail", u))
        .filter((id): id is string => Boolean(id))
        .map((id) => `/api/media/visual/${id}`)
    : [];

  return {
    kind: "helicorder",
    id: scnl,
    volcano_code: asText(match?.volcano_code),
    volcano_name: asText(match?.volcano_name),
    station: asText(match?.station),
    sensor: asText(match?.channel) ?? scnl,
    captured_at: asText(match?.captured_at),
    image_urls: fallbackUrls,
    source_mode: "cached_feed_fallback",
    fetched_at: new Date().toISOString(),
  };
}

/**
 * Parses official PVMBG CAP 1.2 XML securely using parseMagmaXml (processEntities: false, anti-XXE).
 */
export function parseCapAlertXml(
  xmlText: string,
  kind: MagmaCapDetailResult["kind"],
  queryId: string,
): MagmaCapDetailResult {
  const parsed = asRecord(parseMagmaXml(xmlText));
  const alert = asRecord(parsed?.alert) ?? parsed;
  const infoRaw = alert?.info;
  const infoList = Array.isArray(infoRaw)
    ? asRecords(infoRaw)
    : asRecord(infoRaw)
      ? [asRecord(infoRaw)!]
      : [];
  const info =
    infoList.find((entry) => (asText(entry.language) ?? "").toLowerCase().startsWith("id")) ??
    infoList[0] ??
    undefined;

  const areaRaw = info?.area;
  const areaList = Array.isArray(areaRaw)
    ? asRecords(areaRaw)
    : asRecord(areaRaw)
      ? [asRecord(areaRaw)!]
      : [];
  const areas = Array.from(
    new Set(areaList.map((area) => asText(area.areaDesc)).filter((v): v is string => Boolean(v))),
  );

  return {
    kind,
    query_id: queryId,
    identifier: asText(alert?.identifier),
    sent: asText(alert?.sent),
    event: asText(info?.event),
    severity: asText(info?.severity),
    urgency: asText(info?.urgency),
    certainty: asText(info?.certainty),
    headline: asText(info?.headline),
    description: asText(info?.description),
    instruction: asText(info?.instruction),
    areas,
    source_mode: "live_cap_xml",
    fetched_at: new Date().toISOString(),
  };
}

/**
 * Fetches official PVMBG CAP 1.2 XML for:
 * - /api/public/cap/vona/latest/:smithsonianId
 * - /api/public/cap/vona/:noticeNumber
 * - /api/public/cap/ven/:uuid
 * Always parsed with fast-xml-parser processEntities: false + graceful cached feed fallback.
 */
export async function fetchMagmaCapDetail(
  kind: MagmaCapDetailResult["kind"],
  id: string,
): Promise<MagmaCapDetailResult> {
  const cacheKey = `${kind}:${id}`;
  const cached = capDetailCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const path =
    kind === "vona_latest"
      ? `/api/public/cap/vona/latest/${encodeURIComponent(id)}`
      : kind === "vona_notice"
        ? `/api/public/cap/vona/${encodeURIComponent(id)}`
        : `/api/public/cap/ven/${encodeURIComponent(id)}`;

  try {
    const response = await safeExternalFetch(
      `${MAGMA_BASE_URL}${path}`,
      { headers: { Accept: "application/xml, text/xml;q=0.9" } },
      { allowedHosts: MAGMA_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS },
    );
    if (response.ok) {
      const xmlText = await response.text();
      const parsed = parseCapAlertXml(xmlText, kind, id);
      setBounded(capDetailCache, cacheKey, { value: parsed, expiresAt: Date.now() + DETAIL_CACHE_TTL_MS });
      return parsed;
    }
    await response.body?.cancel();
  } catch {
    // Network offline / XML invalid / timeout -> safe fallback from cached VONA/VEN feed below
  }

  // Fallback to cached VONA / VEN payload (still 100% verbatim PVMBG text)
  const feedName = kind === "ven_uuid" ? "ven" : "vona";
  const feedRaw = await loadCachedFeedRaw(feedName);
  const data = asRecord(asRecord(feedRaw)?.data);
  const nowIso = new Date().toISOString();

  if (feedName === "vona" && data) {
    return {
      kind,
      query_id: id,
      identifier: asText(data.noticenumber) ?? asText(data.uuid),
      sent: asText(data.issued_utc) ?? asText(data.issued),
      event: `VONA ${asText(data.cu_code) ?? ""}`.trim() || "VONA",
      severity: asText(data.cu_code),
      urgency: null,
      certainty: "Observed",
      headline: [asText(data.volcano_name), asText(data.cu_code)].filter(Boolean).join(" — ") || "Pemberitahuan Abu Vulkanik (VONA)",
      description: asText(data.vch_other) ?? asText(data.vas) ?? asText(data.description),
      instruction: asText(data.remarks),
      areas: asText(data.volcano_name) ? [asText(data.volcano_name)!] : [],
      source_mode: "cached_feed_fallback",
      fetched_at: nowIso,
    };
  }

  if (feedName === "ven" && data) {
    const deskripsi = asRecord(data.deskripsi);
    return {
      kind,
      query_id: id,
      identifier: asText(data.uuid) ?? asText(data.id),
      sent: asText(data.iso_datetime) ?? asText(data.local_datetime),
      event: asText(data.tingkat_aktivitas) ?? "Volcano Eruption Notice (VEN)",
      severity: asText(data.tingkat_aktivitas),
      urgency: null,
      certainty: "Observed",
      headline: asText(data.judul) ?? `Pemberitahuan Erupsi ${asText(data.nama_gunung_api) ?? ""}`.trim(),
      description: [asText(deskripsi?.visual), asText(deskripsi?.instrumental)].filter(Boolean).join(" ") || null,
      instruction: asText(data.rekomendasi),
      areas: asText(data.nama_gunung_api) ? [asText(data.nama_gunung_api)!] : [],
      source_mode: "cached_feed_fallback",
      fetched_at: nowIso,
    };
  }

  return {
    kind,
    query_id: id,
    identifier: null,
    sent: null,
    event: null,
    severity: null,
    urgency: null,
    certainty: null,
    headline: null,
    description: null,
    instruction: null,
    areas: [],
    source_mode: "cached_feed_fallback",
    fetched_at: nowIso,
  };
}
