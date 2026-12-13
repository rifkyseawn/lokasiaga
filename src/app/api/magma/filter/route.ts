import { z } from "zod";
import { handle, query } from "@/lib/api-input";
import {
  fetchFilteredEarthquakes,
  fetchFilteredGroundMovements,
  fetchMagmaArea,
} from "@/lib/magma-extended";
import { magmaResponse } from "@/lib/magma-response";

const safeName = z
  .string()
  .trim()
  .max(80)
  .regex(/^[A-Za-z0-9\s.,-]*$/)
  .optional();

const safeCode = z
  .string()
  .trim()
  .max(24)
  .regex(/^[A-Za-z0-9._-]*$/)
  .optional();

const filterQuerySchema = z.strictObject({
  type: z.enum(["ground_movement", "earthquake", "area"]),
  level: z.enum(["provinces", "cities", "districts"]).optional(),
  parent_code: safeCode,
  province: safeName,
  city: safeName,
  min_magnitude: z
    .string()
    .regex(/^\d(?:\.\d)?$/)
    .transform(Number)
    .pipe(z.number().min(0).max(9.9))
    .optional(),
  tsunami_only: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  page: z
    .string()
    .regex(/^\d{1,2}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(20))
    .optional(),
});

export async function GET(request: Request) {
  return handle(async () => {
    const params = query(request, filterQuerySchema);

    if (params.type === "area") {
      const result = await fetchMagmaArea(params.level ?? "provinces", params.parent_code);
      return magmaResponse(result, { fetchedAt: new Date(result.fetched_at) });
    }

    if (params.type === "ground_movement") {
      const result = await fetchFilteredGroundMovements({
        province: params.province,
        city: params.city,
        page: params.page,
      });
      return magmaResponse(result, { fetchedAt: new Date() });
    }

    const result = await fetchFilteredEarthquakes({
      minMagnitude: params.min_magnitude,
      tsunamiOnly: params.tsunami_only,
      page: params.page,
    });
    return magmaResponse(result, { fetchedAt: new Date() });
  });
}
