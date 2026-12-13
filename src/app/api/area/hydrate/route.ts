import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, query } from "@/lib/api-input";
import { ensureAreaHydrated, type DynamicHazardType } from "@/lib/dynamic-hydration";
import { enforceRateLimit } from "@/lib/rate-limit";
import { applyPersistedOverridesToShelters } from "@/lib/shelter-store";

export const runtime = "nodejs";

const decimal = z.string().max(30).regex(/^-?\d+(?:\.\d+)?$/).transform(Number);

const hydrateQuerySchema = z.strictObject({
  lat: decimal.pipe(z.number().min(-11).max(6)),
  lng: decimal.pipe(z.number().min(95).max(141)),
  label: z
    .string()
    .trim()
    .max(120)
    .regex(/^[\p{L}\p{N}\s.,/()'&:·–—+-]*$/u)
    .optional(),
  hazard_type: z.enum(["volcano", "quake", "tsunami", "landslide"]).optional(),
  severity_level: z
    .string()
    .regex(/^[1-4]$/)
    .transform(Number)
    .optional(),
  status_text: z
    .string()
    .trim()
    .max(120)
    .regex(/^[\p{L}\p{N}\s.,/()'&:·–—+-]*$/u)
    .optional(),
});

export async function GET(request: Request) {
  return handle(async () => {
    const params = query(request, hydrateQuerySchema);

    // Rate limit per IP via shared PostgreSQL rate_limits (gracefully skip only if DB is offline)
    try {
      await enforceRateLimit(request, "area-hydrate");
    } catch (err) {
      if (err && typeof err === "object" && "status" in err && (err as { status: number }).status === 429) {
        throw err;
      }
      // DB offline in standalone demo -> allow fallback
    }

    const hydrated = await ensureAreaHydrated(params.lat, params.lng, {
      label: params.label,
      hazardType: params.hazard_type as DynamicHazardType | undefined,
      severityLevel: params.severity_level,
      statusText: params.status_text,
    });

    // Apply any existing officer updates stored in shelter_states for dynamic candidate shelters
    const sheltersWithOverrides =
      hydrated.shelters.length > 0
        ? await applyPersistedOverridesToShelters(hydrated.shelters)
        : hydrated.shelters;

    return NextResponse.json(
      {
        ...hydrated,
        shelters: sheltersWithOverrides,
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
