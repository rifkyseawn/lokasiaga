/**
 * Centralized strict outbound HTTPS host allowlist (anti-SSRF, Pasal 7).
 * Base URLs for all server-side external API calls are hardcoded in their respective clients;
 * this module provides defense-in-depth validation and safe fetch defaults (no redirects, 4.5s timeout).
 */

export const OFFICIAL_EXTERNAL_HOSTS = new Set<string>([
  "vsi.esdm.go.id",
  "magma.esdm.go.id",
  "router.project-osrm.org",
  "nominatim.openstreetmap.org",
  "overpass-api.de",
  "overpass.kumi.systems",
  "api.open-meteo.com",
  "air-quality-api.open-meteo.com",
  "www.bmkg.go.id",
  "bmkg.go.id",
  "api.bmkg.go.id",
]);

export const MAGMA_HOSTS = new Set<string>(["vsi.esdm.go.id", "magma.esdm.go.id"]);
export const OSRM_HOSTS = new Set<string>(["router.project-osrm.org"]);
export const NOMINATIM_HOSTS = new Set<string>(["nominatim.openstreetmap.org"]);
export const OVERPASS_HOSTS = new Set<string>(["overpass-api.de", "overpass.kumi.systems"]);
export const OPEN_METEO_HOSTS = new Set<string>(["api.open-meteo.com", "air-quality-api.open-meteo.com"]);
export const BMKG_HOSTS = new Set<string>(["www.bmkg.go.id", "bmkg.go.id", "api.bmkg.go.id"]);

export const DEFAULT_EXTERNAL_TIMEOUT_MS = 4_500;

function isIpLiteral(hostname: string): boolean {
  // Reject IPv4 or bracketed IPv6 literals outright
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return true;
  if (hostname.includes(":") || hostname.startsWith("[")) return true;
  return false;
}

export function isAllowedExternalUrl(
  rawUrl: string | null | undefined,
  allowedHosts: ReadonlySet<string> = OFFICIAL_EXTERNAL_HOSTS,
): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password || parsed.port) return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || isIpLiteral(host)) return false;
  return allowedHosts.has(host);
}

export function assertAllowedExternalUrl(
  rawUrl: string,
  allowedHosts: ReadonlySet<string> = OFFICIAL_EXTERNAL_HOSTS,
): URL {
  if (!isAllowedExternalUrl(rawUrl, allowedHosts)) {
    throw new Error("Domain eksternal tidak termasuk allowlist resmi.");
  }
  return new URL(rawUrl);
}

export async function safeExternalFetch(
  rawUrl: string,
  init: Omit<RequestInit, "redirect" | "cache" | "signal"> = {},
  options: {
    allowedHosts?: ReadonlySet<string>;
    timeoutMs?: number;
  } = {},
): Promise<Response> {
  const url = assertAllowedExternalUrl(rawUrl, options.allowedHosts ?? OFFICIAL_EXTERNAL_HOSTS);
  const timeoutMs = options.timeoutMs ?? DEFAULT_EXTERNAL_TIMEOUT_MS;
  return fetch(url.toString(), {
    ...init,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
}
