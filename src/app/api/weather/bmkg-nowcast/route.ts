import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, query } from "@/lib/api-input";
import { getBmkgForecastByAdm4, getBmkgNowcastForProvince } from "@/lib/bmkg-client";

const bmkgQuerySchema = z.strictObject({
  province: z
    .string()
    .trim()
    .max(60)
    .regex(/^[A-Za-z\s.-]+$/)
    .optional(),
  adm4: z
    .string()
    .trim()
    .regex(/^\d{2}\.\d{2}\.\d{2}\.\d{4}$/)
    .optional(),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { province, adm4 } = query(request, bmkgQuerySchema);
    const [nowcast, forecast] = await Promise.all([
      getBmkgNowcastForProvince(province),
      adm4 ? getBmkgForecastByAdm4(adm4) : Promise.resolve(null),
    ]);

    return NextResponse.json(
      forecast ? { ...nowcast, forecast } : nowcast,
      {
        status: 200,
        headers: {
          "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  });
}
