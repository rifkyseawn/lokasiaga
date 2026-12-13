import { magmaOverview, mediaItems } from "@/lib/magma-client";
import { magmaResponse } from "@/lib/magma-response";
import { readWeather } from "@/lib/weather-client";

export async function GET() {
  try {
    const [overview, weather] = await Promise.all([magmaOverview(), readWeather().catch(() => null)]);
    const { rows, deltas, simulation } = overview;
    const newest = rows.reduce<typeof rows[number] | undefined>(
      (latest, row) => !latest || row.fetchedAt > latest.fetchedAt ? row : latest, undefined,
    );
    const data = Object.fromEntries(rows.map((row) => {
      const feed = row.hazardType;
      const payload = feed === "visual" || feed === "helicorder"
        ? mediaItems(feed, row.raw).map(({ id, title, detailId, volcanoCode, volcanoName, station, sensor, capturedAt }) => ({
            id,
            title,
            url: "/api/media/visual/" + id,
            detail_id: detailId,
            volcano_code: volcanoCode,
            volcano_name: volcanoName,
            station,
            sensor,
            captured_at: capturedAt,
          }))
        : row.raw;
      return [feed, {
        payload, released_at: row.releasedAt || null, fetched_at: row.fetchedAt.toISOString(),
        is_stale: Date.now() - row.fetchedAt.getTime() > 15 * 60_000,
      }];
    }));
    return magmaResponse({ ...data, deltas, weather }, {
      fetchedAt: newest?.fetchedAt, releasedAt: newest?.releasedAt, simulation, status: rows.length ? 200 : 503,
    });
  } catch {
    return magmaResponse({ error: "Cache MAGMA tidak tersedia." }, { status: 503 });
  }
}
