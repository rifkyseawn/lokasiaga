import { timingSafeEqual } from "node:crypto";

export function magmaResponse(data: unknown, {
  fetchedAt, releasedAt, simulation = false, status = 200,
}: { fetchedAt?: Date; releasedAt?: string; simulation?: boolean; status?: number } = {}) {
  return Response.json({
    meta: {
      source: "MAGMA Indonesia, PVMBG",
      weather_source: "Open-Meteo (CC BY 4.0)",
      released_at: releasedAt || null,
      fetched_at: fetchedAt?.toISOString() ?? null,
      is_stale: !fetchedAt || Date.now() - fetchedAt.getTime() > 15 * 60_000,
      is_simulation: simulation,
      disclaimer: "Bukan kanal peringatan resmi PVMBG. Rujuk magma.esdm.go.id untuk informasi resmi.",
    },
    data,
  }, { status, headers: { "Cache-Control": "no-store" } });
}

export function authorizeCron(header: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from("Bearer " + secret);
  const supplied = Buffer.from(header);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
