import { XMLParser } from "fast-xml-parser";
import { BMKG_HOSTS, DEFAULT_EXTERNAL_TIMEOUT_MS, safeExternalFetch } from "./external-allowlist";

export const BMKG_NOWCAST_RSS_URL = "https://www.bmkg.go.id/alerts/nowcast/id";
export const BMKG_FORECAST_BASE_URL = "https://api.bmkg.go.id/publik/prakiraan-cuaca";
export const BMKG_SOURCE_NAME = "BMKG (Badan Meteorologi, Klimatologi, dan Geofisika)";
export const BMKG_SOURCE_LABEL = "Sumber Peringatan Cuaca: BMKG";
export const BMKG_CACHE_TTL_MS = 10 * 60 * 1000; // Minimal 10 menit (patuh batas 60 req/menit BMKG)
const BMKG_FORECAST_TTL_MS = 30 * 60 * 1000;

const ALLOWED_BMKG_HOSTS = new Set(["www.bmkg.go.id", "bmkg.go.id"]);

// Wilayah kunci Koridor Gunung Semeru - Lumajang - Malang (untuk menyorot potensi hujan pemicu lahar/longsor)
const SEMERU_CORRIDOR_DISTRICTS: Array<{ key: string; label: string }> = [
  { key: "pronojiwo", label: "Pronojiwo" },
  { key: "candipuro", label: "Candipuro" },
  { key: "pasirian", label: "Pasirian" },
  { key: "tempursari", label: "Tempursari" },
  { key: "pasrujambe", label: "Pasrujambe" },
  { key: "tempeh", label: "Tempeh" },
  { key: "senduro", label: "Senduro" },
  { key: "lumajang", label: "Lumajang" },
  { key: "klakah", label: "Klakah" },
  { key: "kunir", label: "Kunir" },
  { key: "ampelgading", label: "Ampelgading" },
  { key: "tirtoyudo", label: "Tirtoyudo" },
  { key: "dampit", label: "Dampit" },
  { key: "turen", label: "Turen" },
  { key: "gondanglegi", label: "Gondanglegi" },
  { key: "kepanjen", label: "Kepanjen" },
  { key: "poncokusumo", label: "Poncokusumo" },
  { key: "pakisaji", label: "Pakisaji" },
  { key: "malang", label: "Malang" },
  { key: "probolinggo", label: "Probolinggo" },
];

const PROVINCE_ALIASES: Record<string, string[]> = {
  "jawa timur": ["jawa timur", "jatim"],
  "jawa tengah": ["jawa tengah", "jateng"],
  "di yogyakarta": ["di yogyakarta", "yogyakarta", "diy"],
  "jawa barat": ["jawa barat", "jabar"],
  "sumatera barat": ["sumatera barat", "sumbar"],
  "sumatera utara": ["sumatera utara", "sumut"],
  "sumatera selatan": ["sumatera selatan", "sumsel"],
  "nusa tenggara barat": ["nusa tenggara barat", "ntb"],
  "nusa tenggara timur": ["nusa tenggara timur", "ntt"],
  "sulawesi utara": ["sulawesi utara", "sulut"],
  "sulawesi tengah": ["sulawesi tengah", "sulteng"],
  "sulawesi selatan": ["sulawesi selatan", "sulsel"],
  "sulawesi barat": ["sulawesi barat", "sulbar"],
  "maluku utara": ["maluku utara", "malut"],
};

// Parser XML anti-XXE sesuai AGENTS.md B.4 (processEntities: false)
const bmkgXmlParser = new XMLParser({
  ignoreAttributes: false,
  processEntities: false,
  allowBooleanAttributes: true,
  trimValues: true,
});

export interface BmkgForecastSummary {
  adm4: string;
  location: string | null;
  weather_desc: string | null;
  temp_c: number | null;
  humidity_pct: number | null;
  wind_kmh: number | null;
  local_datetime: string | null;
  source: string;
}

export interface BmkgNowcastPayload {
  status: "aktif" | "tidak_ada_peringatan";
  has_active_alert: boolean;
  region: string;
  corridor_affected: boolean;
  title: string;
  event: string | null;
  severity: string | null;
  description: string;
  affected_areas: string[];
  corridor_areas: string[];
  published_at: string | null;
  effective_at: string | null;
  expires_at: string | null;
  fetched_at: string;
  cache_ttl_seconds: number;
  is_stale: boolean;
  is_fallback: boolean;
  source: string;
  source_label: string;
  disclaimer: string;
  forecast?: BmkgForecastSummary | null;
}

interface ParsedRssItem {
  title: string;
  link: string | null;
  description: string;
  pubDate: string | null;
}

interface ParsedRssBundle {
  channelPubDate: string | null;
  items: ParsedRssItem[];
  fetchedAt: string;
  expiresAtMs: number;
}

interface ParsedCapDetail {
  sent: string | null;
  event: string | null;
  severity: string | null;
  headline: string | null;
  description: string | null;
  effective: string | null;
  expires: string | null;
  areas: string[];
}

interface CacheEntry {
  payload: BmkgNowcastPayload;
  expiresAtMs: number;
}

let rssCache: ParsedRssBundle | null = null;
let rssInflight: Promise<ParsedRssBundle> | null = null;
const provinceCache = new Map<string, CacheEntry>();
const provinceInflight = new Map<string, Promise<BmkgNowcastPayload>>();
const capDetailCache = new Map<string, { detail: ParsedCapDetail; expiresAtMs: number }>();
const forecastCache = new Map<string, { forecast: BmkgForecastSummary | null; expiresAtMs: number }>();

export function resetBmkgCacheForTest(): void {
  rssCache = null;
  rssInflight = null;
  provinceCache.clear();
  provinceInflight.clear();
  capDetailCache.clear();
  forecastCache.clear();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function normalizeProvinceLabel(province?: string): string {
  const cleaned = (province ?? "").trim();
  if (!cleaned) return "Jawa Timur";
  const lower = cleaned.toLowerCase();
  if (lower === "diy" || lower === "yogyakarta" || lower === "di yogyakarta") return "DI Yogyakarta";
  if (lower === "dki jakarta" || lower === "jakarta") return "DKI Jakarta";
  return toTitleCase(cleaned);
}

function provinceKeywords(provinceLabel: string): string[] {
  const lower = provinceLabel.toLowerCase();
  return PROVINCE_ALIASES[lower] ?? [lower];
}

export function isAllowedBmkgUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return false;
    return ALLOWED_BMKG_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function extractAreasFromDescription(description: string): string[] {
  const match = description.match(/khususnya di\s+([^.\n]+)/i);
  if (!match?.[1]) return [];
  const rawList = match[1]
    .split(/,|dan\s+/i)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part.length >= 3 && part.length <= 40);
  return Array.from(new Set(rawList.map(toTitleCase)));
}

function extractCorridorAreas(text: string): string[] {
  const lower = text.toLowerCase();
  const matched: string[] = [];
  for (const district of SEMERU_CORRIDOR_DISTRICTS) {
    const regex = new RegExp(`\\b${district.key}\\b`, "i");
    if (regex.test(lower)) {
      matched.push(district.label);
    }
  }
  return matched;
}

function parseIsoOrNull(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toISOString();
}

export function parseBmkgNowcastRss(xmlText: string): {
  channelPubDate: string | null;
  items: ParsedRssItem[];
} {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xmlText)) {
    throw new Error("Deklarasi XML ENTITY ditolak (anti-XXE).");
  }
  const parsed = bmkgXmlParser.parse(xmlText) as Record<string, unknown>;
  const rss = asRecord(parsed.rss);
  const channel = asRecord(rss?.channel);
  const channelPubDate = parseIsoOrNull(asText(channel?.pubDate) || asText(channel?.lastBuildDate) || null);
  const rawItems = asArray(channel?.item);

  const items: ParsedRssItem[] = [];
  for (const entry of rawItems) {
    const item = asRecord(entry);
    if (!item) continue;
    const title = asText(item.title);
    const description = asText(item.description);
    if (!title && !description) continue;
    const rawLink = asText(item.link) || null;
    items.push({
      title,
      link: isAllowedBmkgUrl(rawLink) ? rawLink : null,
      description,
      pubDate: parseIsoOrNull(asText(item.pubDate) || null) ?? channelPubDate,
    });
  }
  return { channelPubDate, items };
}

export function parseBmkgCapDetail(xmlText: string): ParsedCapDetail {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xmlText)) {
    throw new Error("Deklarasi XML ENTITY ditolak (anti-XXE).");
  }
  const parsed = bmkgXmlParser.parse(xmlText) as Record<string, unknown>;
  const alert = asRecord(parsed.alert);
  const infoList = asArray(alert?.info).map(asRecord).filter((v): v is Record<string, unknown> => v !== null);
  const info = infoList.find((entry) => asText(entry.language).toLowerCase().startsWith("id")) ?? infoList[0] ?? null;

  const areas: string[] = [];
  for (const areaEntry of asArray(info?.area)) {
    const rec = asRecord(areaEntry);
    const desc = asText(rec?.areaDesc);
    if (desc) {
      for (const token of desc.split(",")) {
        const cleaned = token.trim();
        if (cleaned) areas.push(toTitleCase(cleaned));
      }
    }
  }

  return {
    sent: parseIsoOrNull(asText(alert?.sent) || null),
    event: asText(info?.event) || null,
    severity: asText(info?.severity) || null,
    headline: asText(info?.headline) || null,
    description: asText(info?.description) || null,
    effective: parseIsoOrNull(asText(info?.effective) || null),
    expires: parseIsoOrNull(asText(info?.expires) || null),
    areas: Array.from(new Set(areas)),
  };
}

function buildCalmFallback(
  fetchedAt: string,
  isFallback: boolean,
  region = "Jawa Timur",
  publishedAt: string | null = null,
): BmkgNowcastPayload {
  return {
    status: "tidak_ada_peringatan",
    has_active_alert: false,
    region,
    corridor_affected: false,
    title: "Tidak ada peringatan cuaca ekstrem aktif",
    event: null,
    severity: null,
    description: isFallback
      ? `Feed peringatan dini cuaca BMKG ${region} sedang tidak dapat dijangkau (mode offline/fallback aman).`
      : `Saat ini tidak terdapat peringatan dini cuaca ekstrem (nowcast) BMKG yang aktif untuk wilayah ${region}.`,
    affected_areas: [],
    corridor_areas: [],
    published_at: publishedAt,
    effective_at: null,
    expires_at: null,
    fetched_at: fetchedAt,
    cache_ttl_seconds: Math.round(BMKG_CACHE_TTL_MS / 1000),
    is_stale: isFallback,
    is_fallback: isFallback,
    source: BMKG_SOURCE_NAME,
    source_label: BMKG_SOURCE_LABEL,
    disclaimer: "Konteks cuaca pemicu potensi banjir lahar dan longsor. Bukan kanal peringatan resmi PVMBG.",
  };
}

async function fetchXmlWithTimeout(url: string, timeoutMs = DEFAULT_EXTERNAL_TIMEOUT_MS): Promise<string> {
  const res = await safeExternalFetch(
    url,
    {
      headers: {
        Accept: "application/xml, application/rss+xml, text/xml;q=0.9, */*;q=0.1",
        "User-Agent": "LokaSiaga-BMKG-Nowcast/1.0",
      },
    },
    { allowedHosts: BMKG_HOSTS, timeoutMs },
  );
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`BMKG HTTP ${res.status}`);
  }
  return await res.text();
}

async function getCachedNationalRss(): Promise<ParsedRssBundle> {
  const nowMs = Date.now();
  if (rssCache && nowMs < rssCache.expiresAtMs) {
    return rssCache;
  }
  if (rssInflight) {
    return rssInflight;
  }
  rssInflight = (async () => {
    try {
      const rssXml = await fetchXmlWithTimeout(BMKG_NOWCAST_RSS_URL, DEFAULT_EXTERNAL_TIMEOUT_MS);
      const parsed = parseBmkgNowcastRss(rssXml);
      const bundle: ParsedRssBundle = {
        ...parsed,
        fetchedAt: new Date().toISOString(),
        expiresAtMs: Date.now() + BMKG_CACHE_TTL_MS,
      };
      rssCache = bundle;
      return bundle;
    } finally {
      rssInflight = null;
    }
  })();
  return rssInflight;
}

async function getCachedCapDetail(link: string): Promise<ParsedCapDetail | null> {
  if (!isAllowedBmkgUrl(link)) return null;
  const cached = capDetailCache.get(link);
  if (cached && Date.now() < cached.expiresAtMs) return cached.detail;
  try {
    const capXml = await fetchXmlWithTimeout(link, DEFAULT_EXTERNAL_TIMEOUT_MS);
    const detail = parseBmkgCapDetail(capXml);
    capDetailCache.set(link, { detail, expiresAtMs: Date.now() + BMKG_CACHE_TTL_MS });
    return detail;
  } catch {
    return null;
  }
}

async function resolveNowcastForProvince(provinceLabel: string): Promise<BmkgNowcastPayload> {
  const nowIso = new Date().toISOString();
  if (process.env.BMKG_OFFLINE_FALLBACK === "true") {
    return buildCalmFallback(nowIso, true, provinceLabel);
  }

  const bundle = await getCachedNationalRss();
  const isJatim = provinceLabel.toLowerCase() === "jawa timur";
  const keywords = provinceKeywords(provinceLabel);

  const matchedItems = bundle.items.filter((item) => {
    const combined = `${item.title} ${item.description}`.toLowerCase();
    if (keywords.some((kw) => combined.includes(kw))) return true;
    if (isJatim && extractCorridorAreas(combined).length > 0) return true;
    return false;
  });

  if (matchedItems.length === 0) {
    return buildCalmFallback(nowIso, false, provinceLabel, bundle.channelPubDate);
  }

  const ranked = isJatim
    ? [...matchedItems].sort((a, b) => {
        const ca = extractCorridorAreas(`${a.title} ${a.description}`).length;
        const cb = extractCorridorAreas(`${b.title} ${b.description}`).length;
        return cb - ca;
      })
    : matchedItems;
  const primary = ranked[0];

  const capDetail = primary.link ? await getCachedCapDetail(primary.link) : null;

  const title = capDetail?.headline || primary.title || `Peringatan Dini Cuaca ${provinceLabel}`;
  const description = capDetail?.description || primary.description;
  const combinedText = `${title} ${description} ${(capDetail?.areas ?? []).join(" ")}`;
  const corridorAreas = isJatim ? extractCorridorAreas(combinedText) : [];
  const extractedAreas = extractAreasFromDescription(description);
  const affectedAreas =
    extractedAreas.length > 0
      ? extractedAreas
      : capDetail?.areas.length
        ? capDetail.areas
        : [provinceLabel];

  return {
    status: "aktif",
    has_active_alert: true,
    region: provinceLabel,
    corridor_affected: corridorAreas.length > 0,
    title,
    event: capDetail?.event ?? "Peringatan Dini Cuaca",
    severity: capDetail?.severity ?? "Moderate",
    description,
    affected_areas: affectedAreas.slice(0, 24),
    corridor_areas: corridorAreas,
    published_at: capDetail?.sent ?? primary.pubDate ?? bundle.channelPubDate,
    effective_at: capDetail?.effective ?? primary.pubDate ?? null,
    expires_at: capDetail?.expires ?? null,
    fetched_at: nowIso,
    cache_ttl_seconds: Math.round(BMKG_CACHE_TTL_MS / 1000),
    is_stale: false,
    is_fallback: false,
    source: BMKG_SOURCE_NAME,
    source_label: BMKG_SOURCE_LABEL,
    disclaimer: "Konteks cuaca pemicu potensi banjir lahar dan longsor. Bukan kanal peringatan resmi PVMBG.",
  };
}

/**
 * Mengambil peringatan dini cuaca (Nowcast CAP XML) BMKG untuk provinsi mana pun di Indonesia
 * menggunakan 1 cache feed nasional (minimal 10 menit) & fallback aman jika offline.
 */
export async function getBmkgNowcastForProvince(province?: string): Promise<BmkgNowcastPayload> {
  const provinceLabel = normalizeProvinceLabel(province);
  const cacheKey = provinceLabel.toLowerCase();
  const nowMs = Date.now();
  const hit = provinceCache.get(cacheKey);
  if (hit && nowMs < hit.expiresAtMs) {
    return hit.payload;
  }

  const inflight = provinceInflight.get(cacheKey);
  if (inflight) return inflight;

  const job = (async () => {
    try {
      const fresh = await resolveNowcastForProvince(provinceLabel);
      provinceCache.set(cacheKey, {
        payload: fresh,
        expiresAtMs: Date.now() + BMKG_CACHE_TTL_MS,
      });
      return fresh;
    } catch {
      if (hit) {
        return {
          ...hit.payload,
          is_stale: true,
        };
      }
      const fallback = buildCalmFallback(new Date().toISOString(), true, provinceLabel);
      provinceCache.set(cacheKey, {
        payload: fallback,
        expiresAtMs: Date.now() + Math.min(BMKG_CACHE_TTL_MS, 2 * 60 * 1000),
      });
      return fallback;
    } finally {
      provinceInflight.delete(cacheKey);
    }
  })();

  provinceInflight.set(cacheKey, job);
  return job;
}

/**
 * Backward-compatible entrypoint untuk Koridor Semeru / Jawa Timur.
 */
export async function getBmkgJatimNowcast(): Promise<BmkgNowcastPayload> {
  return getBmkgNowcastForProvince("Jawa Timur");
}

/**
 * Opsional: Prakiraan cuaca tingkat desa/kelurahan (kode Kemendagri adm4) dari api.bmkg.go.id.
 * Hardcoded base URL, 4.5s timeout, redirect: "error", 30-menit cache, graceful null fallback.
 */
export async function getBmkgForecastByAdm4(adm4: string): Promise<BmkgForecastSummary | null> {
  if (!/^\d{2}\.\d{2}\.\d{2}\.\d{4}$/.test(adm4)) return null;
  if (process.env.BMKG_OFFLINE_FALLBACK === "true") return null;

  const cached = forecastCache.get(adm4);
  if (cached && Date.now() < cached.expiresAtMs) return cached.forecast;

  try {
    const qs = new URLSearchParams({ adm4 });
    const response = await safeExternalFetch(
      `${BMKG_FORECAST_BASE_URL}?${qs.toString()}`,
      { headers: { Accept: "application/json", "User-Agent": "LokaSiaga-BMKG/1.0" } },
      { allowedHosts: BMKG_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS },
    );
    if (!response.ok) {
      await response.body?.cancel();
      forecastCache.set(adm4, { forecast: null, expiresAtMs: Date.now() + 5 * 60_000 });
      return null;
    }
    const raw = (await response.json()) as Record<string, unknown>;
    const lokasi = asRecord(raw.lokasi);
    const dataArr = asArray(raw.data);
    const firstData = asRecord(dataArr[0]);
    const cuacaGroups = asArray(firstData?.cuaca);
    const firstSlot = asRecord(Array.isArray(cuacaGroups[0]) ? cuacaGroups[0][0] : cuacaGroups[0]);
    if (!firstSlot) {
      forecastCache.set(adm4, { forecast: null, expiresAtMs: Date.now() + 5 * 60_000 });
      return null;
    }

    const summary: BmkgForecastSummary = {
      adm4,
      location:
        [asText(lokasi?.desa), asText(lokasi?.kecamatan), asText(lokasi?.kotkab)].filter(Boolean).join(", ") || null,
      weather_desc: asText(firstSlot.weather_desc) || null,
      temp_c: typeof firstSlot.t === "number" ? firstSlot.t : null,
      humidity_pct: typeof firstSlot.hu === "number" ? firstSlot.hu : null,
      wind_kmh: typeof firstSlot.ws === "number" ? firstSlot.ws : null,
      local_datetime: asText(firstSlot.local_datetime) || null,
      source: BMKG_SOURCE_NAME,
    };
    forecastCache.set(adm4, { forecast: summary, expiresAtMs: Date.now() + BMKG_FORECAST_TTL_MS });
    return summary;
  } catch {
    forecastCache.set(adm4, { forecast: null, expiresAtMs: Date.now() + 5 * 60_000 });
    return null;
  }
}
