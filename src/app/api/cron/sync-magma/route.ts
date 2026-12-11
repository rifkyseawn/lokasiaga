import { z } from "zod";
import { syncMagma } from "@/lib/magma-client";
import { authorizeCron, magmaResponse } from "@/lib/magma-response";
import { syncWeather } from "@/lib/weather-client";

export const maxDuration = 300;

export async function POST(request: Request) {
  if (!authorizeCron(request.headers.get("authorization"))) {
    return magmaResponse({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.text();
  if (body && !z.strictObject({}).safeParse(parseBody(body)).success) {
    return magmaResponse({ error: "Expected an empty JSON object." }, { status: 400 });
  }
  const [magma, weather] = await Promise.allSettled([syncMagma(), syncWeather()]);
  const result = magma.status === "fulfilled" ? magma.value : null;
  const ok = !!result && !result.failed.length && weather.status === "fulfilled";
  return magmaResponse({ magma: result, weather_synced: weather.status === "fulfilled" }, {
    status: ok ? 200 : 502,
    fetchedAt: result?.synced ? new Date() : undefined,
  });
}

function parseBody(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}
