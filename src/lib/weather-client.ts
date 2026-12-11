import { eq, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { weatherContextCache } from "../db/schema";
import { fetchWithBackoff } from "./magma-client";

const locationKey = "semeru";
const lat = -8.108;
const lng = 112.922;
const numeric = z.number().nullable();

export async function readWeather() {
  const [entry] = await db.select().from(weatherContextCache).where(eq(weatherContextCache.locationKey, locationKey));
  return entry ?? null;
}

export async function syncWeather() {
  const entry = await readWeather();
  const fetchedAt = new Date();
  if (entry && fetchedAt.getTime() - entry.fetchedAt.getTime() < 15 * 60_000) return entry;
  const coordinates = new URLSearchParams({ latitude: String(lat), longitude: String(lng) });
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
    locationKey, lat, lng, fetchedAt,
    rainMm1h: weather.rain, windSpeedKmh: weather.wind_speed_10m,
    windDirDeg: weather.wind_direction_10m, pm25: air.pm2_5, pm10: air.pm10,
  };
  await db.insert(weatherContextCache).values(values).onConflictDoUpdate({
    target: weatherContextCache.locationKey, set: values,
    setWhere: lt(weatherContextCache.fetchedAt, fetchedAt),
  });
  return values;
}
