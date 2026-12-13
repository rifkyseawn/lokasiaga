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
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : null;
    const code = cause && typeof cause === "object" && "code" in cause ? String(cause.code) : "unknown";
    // Log only a code; connection errors may contain deployment details in their message.
    console.error("LokaSiaga database health failed:", /^[A-Z0-9_]{1,40}$/.test(code) ? code : "unknown");
    return magmaResponse({
      database: "unavailable", last_sync_at: null, mode: fixtureEnabled() ? "fixture" : "live",
    }, { status: 503, simulation: fixtureEnabled() });
  }
}
