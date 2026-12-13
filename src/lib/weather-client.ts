import { eq, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { weatherContextCache } from "../db/schema";
import { DEFAULT_EXTERNAL_TIMEOUT_MS, OPEN_METEO_HOSTS, safeExternalFetch } from "./external-allowlist";
import { fetchWithBackoff } from "./magma-client";

const locationKey = "semeru";
const semeruLat = -8.108;
const semeruLng = 112.922;
const numeric = z.number().nullable();
const DYNAMIC_CACHE_TTL_MS = 15 * 60_000;
const MAX_DYNAMIC_ENTRIES = 120;

export const OPEN_METEO_SOURCE = "Open-Meteo (CC BY 4.0)";
export const OPEN_METEO_LABEL = "Sumber Konteks Cuaca & Udara: Open-Meteo (CC BY 4.0)";

export interface DynamicWeatherContext {
  locationKey: string;
  lat: number;
  lng: number;
  rainMm1h: number | null;
  windSpeedKmh: number | null;
  windDirDeg: number | null;
  pm25: number | null;
  pm10: number | null;
  fetchedAt: string;
  isFallback: boolean;
  source: string;
  sourceLabel: string;
}

const dynamicWeatherCache = new Map<string, { value: DynamicWeatherContext; expiresAt: number }>();

export function resetDynamicWeatherCacheForTest(): void {
  dynamicWeatherCache.clear();
}

export async function readWeather() {
  const [entry] = await db.select().from(weatherContextCache).where(eq(weatherContextCache.locationKey, locationKey));
  return entry ?? null;
}

export async function syncWeather() {
  const entry = await readWeather();
  const fetchedAt = new Date();
  if (entry && fetchedAt.getTime() - entry.fetchedAt.getTime() < 15 * 60_000) return entry;
  const coordinates = new URLSearchParams({ latitude: String(semeruLat), longitude: String(semeruLng) });
  const weatherUrl = "https://api.open-meteo.com/v1/forecast?" + coordinates + "&current=rain,wind_speed_10m,wind_direction_10m";
  const airUrl = "https://air-quality-api.open-meteo.com/v1/air-quality?" + coordinates + "&current=pm2_5,pm10";
  const [weatherResponse, airResponse] = await Promise.all([fetchWithBackoff(weatherUrl), fetchWithBackoff(airUrl)]);
  const { current: weather } = z.object({ current: z.object({
    rain: numeric, wind_speed_10m: numeric, wind_direction_10m: numeric,
  }) }).parse(await weatherResponse.json());
  const { current: air } = z.object({ current: z.object({ pm2_5: numeric, pm10: numeric }) }).parse(await airResponse.json());
  if (weather.rain === null || weather.wind_speed_10m === null || weather.wind_direction_10m === null
    || air.pm2_5 === null || air.pm10 === null) throw new Error("Data Open-Meteo belum lengkap.");
  const values = {
    locationKey, lat: semeruLat, lng: semeruLng, fetchedAt,
    rainMm1h: weather.rain, windSpeedKmh: weather.wind_speed_10m,
    windDirDeg: weather.wind_direction_10m, pm25: air.pm2_5, pm10: air.pm10,
  };
  await db.insert(weatherContextCache).values(values).onConflictDoUpdate({
    target: weatherContextCache.locationKey, set: values,
    setWhere: lt(weatherContextCache.fetchedAt, fetchedAt),
  });
  return values;
}

function gridKey(lat: number, lng: number): { key: string; qLat: number; qLng: number } {
  // Quantize to 0.05° (~5.5 km) so nearby hotspot clicks reuse cache
  const qLat = Math.round(lat * 20) / 20;
  const qLng = Math.round(lng * 20) / 20;
  return { key: `om:${qLat.toFixed(2)},${qLng.toFixed(2)}`, qLat, qLng };
}

/**
 * Dynamic Open-Meteo weather & air quality context for ANY selected Indonesian hotspot.
 * Hardcoded official URLs, 4.5s timeout, redirect: "error", 15-min grid cache, graceful offline fallback.
 */
export async function getWeatherForLocation(lat: number, lng: number): Promise<DynamicWeatherContext> {
  const { key, qLat, qLng } = gridKey(lat, lng);
  const cached = dynamicWeatherCache.get(key);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const isNearSemeru = Math.abs(lat - semeruLat) < 0.2 && Math.abs(lng - semeruLng) < 0.2;
  if (isNearSemeru) {
    const dbEntry = await readWeather().catch(() => null);
    if (dbEntry && Date.now() - dbEntry.fetchedAt.getTime() < DYNAMIC_CACHE_TTL_MS) {
      const hydrated: DynamicWeatherContext = {
        locationKey: key,
        lat: dbEntry.lat,
        lng: dbEntry.lng,
        rainMm1h: dbEntry.rainMm1h,
        windSpeedKmh: dbEntry.windSpeedKmh,
        windDirDeg: dbEntry.windDirDeg,
        pm25: dbEntry.pm25,
        pm10: dbEntry.pm10,
        fetchedAt: dbEntry.fetchedAt.toISOString(),
        isFallback: false,
        source: OPEN_METEO_SOURCE,
        sourceLabel: OPEN_METEO_LABEL,
      };
      dynamicWeatherCache.set(key, { value: hydrated, expiresAt: Date.now() + DYNAMIC_CACHE_TTL_MS });
      return hydrated;
    }
  }

  if (process.env.OPEN_METEO_OFFLINE_FALLBACK !== "true") {
    const coordinates = new URLSearchParams({ latitude: qLat.toFixed(4), longitude: qLng.toFixed(4) });
    const weatherUrl = `https://api.open-meteo.com/v1/forecast?${coordinates}&current=rain,wind_speed_10m,wind_direction_10m`;
    const airUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?${coordinates}&current=pm2_5,pm10`;

    try {
      const [weatherRes, airRes] = await Promise.all([
        safeExternalFetch(weatherUrl, {}, { allowedHosts: OPEN_METEO_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS }),
        safeExternalFetch(airUrl, {}, { allowedHosts: OPEN_METEO_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS }).catch(() => null),
      ]);

      if (weatherRes.ok) {
        const wJson = await weatherRes.json();
        const parsedW = z.object({
          current: z.object({
            rain: numeric.optional(),
            wind_speed_10m: numeric.optional(),
            wind_direction_10m: numeric.optional(),
          }),
        }).safeParse(wJson);

        let pm25: number | null = null;
        let pm10: number | null = null;
        if (airRes?.ok) {
          const aJson = await airRes.json().catch(() => null);
          const parsedA = z.object({
            current: z.object({ pm2_5: numeric.optional(), pm10: numeric.optional() }),
          }).safeParse(aJson);
          if (parsedA.success) {
            pm25 = parsedA.data.current.pm2_5 ?? null;
            pm10 = parsedA.data.current.pm10 ?? null;
          }
        } else {
          await airRes?.body?.cancel();
        }

        if (parsedW.success) {
          const fresh: DynamicWeatherContext = {
            locationKey: key,
            lat: qLat,
            lng: qLng,
            rainMm1h: parsedW.data.current.rain ?? null,
            windSpeedKmh: parsedW.data.current.wind_speed_10m ?? null,
            windDirDeg: parsedW.data.current.wind_direction_10m ?? null,
            pm25,
            pm10,
            fetchedAt: new Date().toISOString(),
            isFallback: false,
            source: OPEN_METEO_SOURCE,
            sourceLabel: OPEN_METEO_LABEL,
          };
          if (dynamicWeatherCache.size >= MAX_DYNAMIC_ENTRIES) {
            const oldest = dynamicWeatherCache.keys().next().value;
            if (oldest) dynamicWeatherCache.delete(oldest);
          }
          dynamicWeatherCache.set(key, { value: fresh, expiresAt: Date.now() + DYNAMIC_CACHE_TTL_MS });
          return fresh;
        }
      } else {
        await weatherRes.body?.cancel();
        await airRes?.body?.cancel();
      }
    } catch {
      // Network offline or timeout -> clean fallback below
    }
  }

  // Fallback: reuse Semeru DB cache if near Semeru, otherwise explicit unavailable fallback
  if (isNearSemeru) {
    const dbEntry = await readWeather().catch(() => null);
    if (dbEntry) {
      return {
        locationKey: key,
        lat: dbEntry.lat,
        lng: dbEntry.lng,
        rainMm1h: dbEntry.rainMm1h,
        windSpeedKmh: dbEntry.windSpeedKmh,
        windDirDeg: dbEntry.windDirDeg,
        pm25: dbEntry.pm25,
        pm10: dbEntry.pm10,
        fetchedAt: dbEntry.fetchedAt.toISOString(),
        isFallback: true,
        source: OPEN_METEO_SOURCE,
        sourceLabel: OPEN_METEO_LABEL,
      };
    }
  }

  const fallback: DynamicWeatherContext = {
    locationKey: key,
    lat: qLat,
    lng: qLng,
    rainMm1h: null,
    windSpeedKmh: null,
    windDirDeg: null,
    pm25: null,
    pm10: null,
    fetchedAt: new Date().toISOString(),
    isFallback: true,
    source: OPEN_METEO_SOURCE,
    sourceLabel: OPEN_METEO_LABEL,
  };
  dynamicWeatherCache.set(key, { value: fallback, expiresAt: Date.now() + 2 * 60_000 });
  return fallback;
}
