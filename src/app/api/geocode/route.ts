import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, query } from "@/lib/api-input";
import { searchIndonesianLocations } from "@/lib/geocode-client";

const geocodeSchema = z.strictObject({
  q: z
    .string()
    .trim()
    .min(2, "Masukkan minimal 2 karakter nama wilayah atau lokasi.")
    .max(80, "Kata kunci pencarian maksimal 80 karakter.")
    .regex(/^[A-Za-z0-9\s.,/()'-]+$/, "Kata kunci mengandung karakter yang tidak diizinkan."),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { q } = query(request, geocodeSchema);
    const result = await searchIndonesianLocations(q);
    return NextResponse.json(result, {
      status: 200,
      headers: {
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
