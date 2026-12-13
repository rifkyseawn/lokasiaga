import { z } from "zod";
import { fetchAllowedMedia, latestReleases, mediaItems, readFixture, fixtureEnabled, UpstreamError } from "@/lib/magma-client";
import { lookupDetailMediaUrl } from "@/lib/magma-extended";
import { magmaResponse } from "@/lib/magma-response";

const idSchema = z.string().max(100).regex(/^[a-zA-Z0-9_-]+$/);

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const parsed = idSchema.safeParse((await context.params).id);
  if (!parsed.success) return magmaResponse({ error: "ID media tidak valid." }, { status: 400 });
  try {
    // On-demand detail images registered server-side (still strictly allowlisted in fetchAllowedMedia)
    const detailUrl = lookupDetailMediaUrl(parsed.data);
    if (detailUrl) return await fetchAllowedMedia(detailUrl);

    const feeds = ["visual", "helicorder"] as const;
    const cached = await latestReleases([...feeds]).catch((error: unknown) => {
      if (!fixtureEnabled()) throw error;
      return [];
    });
    for (const feed of feeds) {
      const row = cached.find((entry) => entry.hazardType === feed);
      const raw = row ? JSON.parse(row.rawJson)
        : fixtureEnabled() && !cached.length ? (await readFixture(feed).catch(() => null))?.raw : null;
      const media = mediaItems(feed, raw).find((item) => item.id === parsed.data);
      if (media) return await fetchAllowedMedia(media.url);
    }
    return magmaResponse({ error: "Media tidak ditemukan." }, { status: 404 });
  } catch (error) {
    const status = error instanceof UpstreamError ? error.status : 503;
    return magmaResponse({ error: "Media PVMBG tidak tersedia." }, { status });
  }
}
