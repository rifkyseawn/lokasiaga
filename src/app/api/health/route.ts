import { liveFeeds, latestReleases, fixtureEnabled } from "@/lib/magma-client";
import { magmaResponse } from "@/lib/magma-response";

export async function GET() {
  try {
    const rows = await latestReleases(liveFeeds);
    const newest = rows.reduce<typeof rows[number] | undefined>(
      (latest, row) => !latest || row.fetchedAt > latest.fetchedAt ? row : latest, undefined,
    );
    const simulation = !newest && fixtureEnabled();
    return magmaResponse({
      database: "ok", last_sync_at: newest?.fetchedAt.toISOString() ?? null, mode: simulation ? "fixture" : "live",
    }, { fetchedAt: newest?.fetchedAt, releasedAt: newest?.releasedAt, simulation });
  } catch {
    return magmaResponse({
      database: "unavailable", last_sync_at: null, mode: fixtureEnabled() ? "fixture" : "live",
    }, { status: 503, simulation: fixtureEnabled() });
  }
}
