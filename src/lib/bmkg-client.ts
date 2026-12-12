import { XMLParser } from "fast-xml-parser";

export const BMKG_NOWCAST_RSS_URL = "https://www.bmkg.go.id/alerts/nowcast/id";
export const BMKG_SOURCE_NAME = "BMKG (Badan Meteorologi, Klimatologi, dan Geofisika)";
export const BMKG_SOURCE_LABEL = "Sumber Peringatan Cuaca: BMKG";
export const BMKG_CACHE_TTL_MS = 10 * 60 * 1000; // Minimal 10 menit (patuh batas 60 req/menit BMKG)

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

// Parser XML anti-XXE sesuai AGENTS.md B.4 (processEntities: false)
const bmkgXmlParser = new XMLParser({
  ignoreAttributes: false,
  processEntities: false,
  allowBooleanAttributes: true,
  trimValues: true,
});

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
}

interface ParsedRssItem {
  title: string;
  link: string | null;
  description: string;
  pubDate: string | null;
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

let memoryCache: CacheEntry | null = null;
let inflightPromise: Promise<BmkgNowcastPayload> | null = null;

export function resetBmkgCacheForTest(): void {
  memoryCache = null;
  inflightPromise = null;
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

export function isAllowedBmkgUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && ALLOWED_BMKG_HOSTS.has(parsed.hostname.toLowerCase());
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
  if (/<!ENTITY\s+/i.test(xmlText)) {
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
  if (/<!ENTITY\s+/i.test(xmlText)) {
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

function buildCalmFallback(fetchedAt: string, isFallback: boolean, publishedAt: string | null = null): BmkgNowcastPayload {
  return {
    status: "tidak_ada_peringatan",
    has_active_alert: false,
    region: "Jawa Timur",
    corridor_affected: false,
    title: "Tidak ada peringatan cuaca ekstrem aktif",
    event: null,
    severity: null,
    description: isFallback
      ? "Feed peringatan dini cuaca BMKG Jawa Timur sedang tidak dapat dijangkau (mode offline/fallback aman)."
      : "Saat ini tidak terdapat peringatan dini cuaca ekstrem (nowcast) BMKG yang aktif untuk wilayah Jawa Timur.",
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

async function fetchXmlWithTimeout(url: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/xml, application/rss+xml, text/xml;q=0.9, */*;q=0.1",
        "User-Agent": "LokaSiaga-BMKG-Nowcast/1.0",
      },
    });
    if (!res.ok) {
      throw new Error(`BMKG HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveBmkgJatimNowcast(): Promise<BmkgNowcastPayload> {
  const nowIso = new Date().toISOString();

  if (process.env.BMKG_OFFLINE_FALLBACK === "true") {
    return buildCalmFallback(nowIso, true);
  }

  const rssXml = await fetchXmlWithTimeout(BMKG_NOWCAST_RSS_URL, 6500);
  const { channelPubDate, items } = parseBmkgNowcastRss(rssXml);

  const jatimItems = items.filter((item) => {
    const combined = `${item.title} ${item.description}`.toLowerCase();
    return (
      combined.includes("jawa timur") ||
      extractCorridorAreas(combined).length > 0
    );
  });

  if (jatimItems.length === 0) {
    return buildCalmFallback(nowIso, false, channelPubDate);
  }

  // Prioritaskan item Jawa Timur yang langsung menyebut kecamatan Koridor Semeru–Lumajang–Malang
  const ranked = [...jatimItems].sort((a, b) => {
    const ca = extractCorridorAreas(`${a.title} ${a.description}`).length;
    const cb = extractCorridorAreas(`${b.title} ${b.description}`).length;
    return cb - ca;
  });
  const primary = ranked[0];

  let capDetail: ParsedCapDetail | null = null;
  if (primary.link && isAllowedBmkgUrl(primary.link)) {
    try {
      const capXml = await fetchXmlWithTimeout(primary.link, 5000);
      capDetail = parseBmkgCapDetail(capXml);
    } catch {
      // Fallback mulus tetap memakai data RSS jika XML detail lambat/gagal
      capDetail = null;
    }
  }

  const title = capDetail?.headline || primary.title || "Peringatan Dini Cuaca Jawa Timur";
  const description = capDetail?.description || primary.description;
  const combinedText = `${title} ${description} ${(capDetail?.areas ?? []).join(" ")}`;
  const corridorAreas = extractCorridorAreas(combinedText);
  const extractedAreas = extractAreasFromDescription(description);
  const affectedAreas =
    extractedAreas.length > 0
      ? extractedAreas
      : capDetail?.areas.length
        ? capDetail.areas
        : ["Jawa Timur"];

  return {
    status: "aktif",
    has_active_alert: true,
    region: "Jawa Timur",
    corridor_affected: corridorAreas.length > 0,
    title,
    event: capDetail?.event ?? "Peringatan Dini Cuaca",
    severity: capDetail?.severity ?? "Moderate",
    description,
    affected_areas: affectedAreas.slice(0, 24),
    corridor_areas: corridorAreas,
    published_at: capDetail?.sent ?? primary.pubDate ?? channelPubDate,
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
 * Mengambil peringatan dini cuaca (Nowcast CAP XML) BMKG Jawa Timur dengan cache server minimal 10 menit
 * dan fallback aman jika jaringan mati / mode Docker offline.
 */
export async function getBmkgJatimNowcast(): Promise<BmkgNowcastPayload> {
  const nowMs = Date.now();
  if (memoryCache && nowMs < memoryCache.expiresAtMs) {
    return memoryCache.payload;
  }

  if (inflightPromise) {
    return inflightPromise;
  }

  inflightPromise = (async () => {
    try {
      const fresh = await fetchLiveBmkgJatimNowcast();
      memoryCache = {
        payload: fresh,
        expiresAtMs: Date.now() + BMKG_CACHE_TTL_MS,
      };
      return fresh;
    } catch {
      if (memoryCache) {
        return {
          ...memoryCache.payload,
          is_stale: true,
        };
      }
      const fallback = buildCalmFallback(new Date().toISOString(), true);
      memoryCache = {
        payload: fallback,
        expiresAtMs: Date.now() + Math.min(BMKG_CACHE_TTL_MS, 2 * 60 * 1000),
      };
      return fallback;
    } finally {
      inflightPromise = null;
    }
  })();

  return inflightPromise;
}
