import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, query } from "@/lib/api-input";
import { getWeatherForLocation, OPEN_METEO_LABEL, OPEN_METEO_SOURCE } from "@/lib/weather-client";

const decimal = z.string().max(30).regex(/^-?\d+(?:\.\d+)?$/).transform(Number);

const weatherQuerySchema = z.strictObject({
  lat: decimal.pipe(z.number().min(-11).max(6)).default(-8.108),
  lng: decimal.pipe(z.number().min(95).max(141)).default(112.922),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { lat, lng } = query(request, weatherQuerySchema);
    const weather = await getWeatherForLocation(lat, lng);
    return NextResponse.json(
      {
        weather: {
          rainMm1h: weather.rainMm1h,
          windSpeedKmh: weather.windSpeedKmh,
          windDirDeg: weather.windDirDeg,
          pm25: weather.pm25,
          pm10: weather.pm10,
          lat: weather.lat,
          lng: weather.lng,
          fetchedAt: weather.fetchedAt,
        },
        is_fallback: weather.isFallback,
        source: OPEN_METEO_SOURCE,
        source_label: OPEN_METEO_LABEL,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, max-age=300",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  });
}
