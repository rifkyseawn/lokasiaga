import { NextResponse } from "next/server";
import { getBmkgJatimNowcast } from "@/lib/bmkg-client";

export async function GET() {
  const payload = await getBmkgJatimNowcast();
  return NextResponse.json(payload, {
    status: 200,
    headers: {
      "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
