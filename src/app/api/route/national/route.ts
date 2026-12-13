import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, query } from "@/lib/api-input";
import { computeNationalOsrmRoute } from "@/lib/osrm-client";

const decimal = z.string().max(30).regex(/^-?\d+(?:\.\d+)?$/).transform(Number);

const routeQuerySchema = z.strictObject({
  from_lat: decimal.pipe(z.number().min(-11).max(6)),
  from_lng: decimal.pipe(z.number().min(95).max(141)),
  to_lat: decimal.pipe(z.number().min(-11).max(6)),
  to_lng: decimal.pipe(z.number().min(95).max(141)),
  target_name: z
    .string()
    .trim()
    .max(120)
    .regex(/^[A-Za-z0-9\s.,/()'-]*$/)
    .optional(),
});

export async function GET(request: Request) {
  return handle(async () => {
    const params = query(request, routeQuerySchema);
    const result = await computeNationalOsrmRoute({
      fromLat: params.from_lat,
      fromLng: params.from_lng,
      toLat: params.to_lat,
      toLng: params.to_lng,
      targetName: params.target_name ?? null,
    });
    return NextResponse.json(result, {
      status: 200,
      headers: {
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
