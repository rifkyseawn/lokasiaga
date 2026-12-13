import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { z } from "zod";
import { db } from "../db";
import { apiTokens, magmaReleases, releaseDeltas } from "../db/schema";

const base = "https://vsi.esdm.go.id/data";
const hour = 3_600_000;
const publicFeeds = new Set(["cap", "wms"]);
const mediaHosts = new Set(["vsi.esdm.go.id", "magma.esdm.go.id"]);

export const feeds = {
  status: "/api/v2/volcano/list/status-date",
  var: "/api/v2/volcano/var",
  ven: "/api/v2/volcano/ven/latest",
  vona: "/api/v2/volcano/vona/latest",
  visual: "/api/v2/volcano/visual",
  helicorder: "/api/v2/volcano/helicorder",
  earthquake_tsunami: "/api/v2/earthquake-tsunami/latest",
  earthquake_tsunami_list: "/api/v2/earthquake-tsunami",
  ground_movement: "/api/v2/ground-movement/latest",
  ground_movement_list: "/api/v2/ground-movement",
  home_esdm: "/api/v2/home/esdm",
  dashboard_volcano: "/api/v2/geohazard-dashboard/gunung-api",
  dashboard_statistics: "/api/v2/geohazard-dashboard/statistics",
  rektek: "/api/v2/geohazard-dashboard/rektek",
  press_release: "/api/v2/press-release",
  cap: "/api/public/cap/feed",
  wms: "/api/public/geohazard/map-layer/layers",
} as const;

export type Feed = keyof typeof feeds;
export const liveFeeds = (Object.keys(feeds) as Feed[]).filter((feed) => feed !== "wms");

export class UpstreamError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

export async function fetchWithBackoff(url: string, init?: RequestInit, retries = 3) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (response?.ok) return response;
    const status = response?.status ?? 502;
    await response?.body?.cancel();
    if (attempt >= retries || (status !== 429 && status < 500)) {
      throw new UpstreamError("Permintaan ke sumber data gagal.", status);
    }
    await delay(Math.min(3_200 * 2 ** attempt, 60_000));
  }
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  processEntities: false,
  parseTagValue: false,
  trimValues: false,
});

export function parseMagmaXml(text: string): unknown {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text) || XMLValidator.validate(text) !== true) {
    throw new Error("XML tidak valid atau berisi deklarasi entitas.");
  }
  return xmlParser.parse(text);
}

export function decodeFeed(feed: Feed, text: string): unknown {
  return feed === "cap" ? parseMagmaXml(text) : JSON.parse(text);
}

export async function getValidMagmaToken() {
  const appId = process.env.MAGMA_APP_ID;
  const secretKey = process.env.MAGMA_SECRET_KEY;

  let failure = "Token MAGMA tidak tersedia. Login dibatasi sekali per jam.";
  const token = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(902026)`);
    const [previous] = await tx.select().from(apiTokens).where(eq(apiTokens.id, 1));
    const issuedAt = new Date();
    // A manually supplied token has no timestamps, so never replace it by logging in.
    if (previous?.token && (!previous.expiredAt || previous.expiredAt > issuedAt)) return previous.token;
    if (previous?.issuedAt && issuedAt.getTime() - previous.issuedAt.getTime() < hour) return null;
    if (!appId || !secretKey) throw new Error("Kredensial MAGMA belum disetel.");

    let value = "";
    let expiredAt = issuedAt;
    try {
      const query = new URLSearchParams({ app_id: appId, secret_key: secretKey });
      const response = await fetchWithBackoff(base + "/api/login/stakeholder?" + query, { method: "POST" }, 0);
      const body = z.object({ token: z.string().min(1), expired_at: z.string().optional() }).parse(await response.json());
      expiredAt = body.expired_at ? new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(body.expired_at) ? body.expired_at.replace(" ", "T") + "+07:00" : body.expired_at) : new Date(issuedAt.getTime() + 12 * hour);
      if (expiredAt > issuedAt) value = body.token;
      else {
        expiredAt = issuedAt;
        failure = "MAGMA mengembalikan token kedaluwarsa.";
      }
    } catch (error) {
      failure = error instanceof UpstreamError
        ? "Login MAGMA gagal (HTTP " + error.status + ")."
        : "Format respons login MAGMA tidak valid.";
      // Record failed attempts too, so a failed login cannot trigger a retry storm.
    }
    const entry = { token: value, issuedAt, expiredAt };
    await tx.insert(apiTokens).values({ id: 1, ...entry }).onConflictDoUpdate({
      target: apiTokens.id,
      set: entry,
    });
    return value || null;
  });
  if (!token) throw new UpstreamError(failure, 502);
  return token;
}

export async function downloadFeed(feed: Feed, token: string, retries?: number) {
  const headers = publicFeeds.has(feed) ? undefined : { Authorization: "Bearer " + token };
  return (await fetchWithBackoff(base + feeds[feed], { headers }, retries)).text();
}

export async function readFixture(feed: Feed) {
  const extension = feed === "cap" ? "xml" : "json";
  const path = join(process.cwd(), "data", "fixtures", feed + "." + extension);
  const [text, file] = await Promise.all([readFile(path, "utf8"), stat(path)]);
  return { raw: decodeFeed(feed, text), fetchedAt: file.mtime };
}

const object = z.record(z.string(), z.unknown());
function record(value: unknown) {
  return object.safeParse(value).data ?? {};
}

function scalar(...values: unknown[]) {
  return values.find((value): value is string | number => typeof value === "string" && value.trim() !== "" || typeof value === "number")?.toString();
}

export function feedItems(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const root = record(raw);
  const feed = record(root.feed);
  const inner = root.data ?? root.results ?? feed.entry ?? root.alert;
  return inner === undefined ? [raw] : feedItems(inner);
}

export function describeRelease(raw: unknown) {
  const items = feedItems(raw).map(record);
  const item = items.find((entry) => record(entry.gunung_api).code === "SMR") ?? items[0] ?? {};
  const report = record(item.laporan_terakhir ?? item.laporan);
  const volcano = record(item.gunung_api);
  const info = record(item.info);
  const group = Array.isArray(item.latest)
    ? item.latest.map(record).find((entry) => Array.isArray(entry.daftar_gunungapi) &&
        entry.daftar_gunungapi.map(record).some((entry) => entry.name === "Semeru"))
    : undefined;
  const statusEntry = Array.isArray(group?.daftar_gunungapi)
    ? group.daftar_gunungapi.map(record).find((entry) => entry.name === "Semeru")
    : undefined;
  return {
    externalId: scalar(item.external_id, item.id, item.identifier, item.uuid, item.noticenumber,
      report.noticenumber, report.id, statusEntry?.date, item.code)
      ?? createHash("sha256").update(JSON.stringify(item)).digest("hex"),
    statusLevel: scalar(item.status_level, item.level, item.level_activity, item.status, item.tingkat_aktivitas,
      item.cu_code, volcano.status, report.tingkat_kerentanan, group?.status, info.severity) ?? null,
    releasedAt: scalar(item.released_at, item.release_date, item.published_at, item.iso_datetime, item.issued_utc,
      item.issued, item.sent, item.updated, item.created_at, item.date, item.captured_at,
      report.iso_datetime, report.tanggal, statusEntry?.date) ?? "",
    title: scalar(item.title, item.judul, item.nama_gunung_api, item.volcano, volcano.nama, report.judul, info.headline) ?? "",
    volcanoCode: scalar(item.volcano_code, item.code_volcano, item.code_ga, item.code_id, volcano.code, statusEntry && "SMR") ?? null,
  };
}

export function releaseChange(
  previous: Pick<ReturnType<typeof describeRelease>, "externalId" | "statusLevel"> | undefined,
  current: ReturnType<typeof describeRelease>,
) {
  if (!previous || (previous.externalId === current.externalId && previous.statusLevel === current.statusLevel)) return null;
  const statusChanged = previous.statusLevel !== current.statusLevel;
  return {
    prevExternalId: previous.externalId,
    currExternalId: current.externalId,
    summary: statusChanged ? "Perubahan tingkat/status pada data sumber MAGMA." : "Rilis MAGMA baru.",
    severity: statusChanged ? "high" : "info",
  };
}

async function saveFeed(hazardType: Feed, raw: unknown, fetchedAt: Date) {
  const current = describeRelease(raw);
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(902027)`);
    const [previous] = await tx.select().from(magmaReleases).where(eq(magmaReleases.hazardType, hazardType))
      .orderBy(desc(magmaReleases.fetchedAt), desc(magmaReleases.id)).limit(1);
    if (previous && previous.fetchedAt > fetchedAt) return;
    const change = releaseChange(previous, current);
    const values = { ...current, rawJson: JSON.stringify(raw), fetchedAt };
    await tx.insert(magmaReleases).values({ hazardType, ...values }).onConflictDoUpdate({
      target: [magmaReleases.hazardType, magmaReleases.externalId],
      set: values,
    });
    if (
      change &&
      hazardType !== "visual" &&
      hazardType !== "helicorder" &&
      hazardType !== "home_esdm" &&
      hazardType !== "dashboard_volcano" &&
      hazardType !== "dashboard_statistics"
    ) {
      await tx.insert(releaseDeltas).values({ hazardType, ...change, detectedAt: fetchedAt });
    }
  });
}

export async function syncMagma() {
  const token = await getValidMagmaToken().catch(() => null);
  const failed: Feed[] = [];
  for (const feed of liveFeeds) {
    if (!token && !publicFeeds.has(feed)) {
      failed.push(feed);
      continue;
    }
    try {
      const fetchedAt = new Date();
      const raw = decodeFeed(feed, await downloadFeed(feed, token ?? ""));
      await saveFeed(feed, raw, fetchedAt);
    } catch {
      failed.push(feed);
    }
  }
  return { synced: liveFeeds.length - failed.length, failed };
}

export async function latestReleases(types: Feed[]) {
  return db.selectDistinctOn([magmaReleases.hazardType]).from(magmaReleases)
    .where(inArray(magmaReleases.hazardType, types))
    .orderBy(magmaReleases.hazardType, desc(magmaReleases.fetchedAt), desc(magmaReleases.id));
}

export function fixtureEnabled() {
  return process.env.USE_FIXTURES_FALLBACK === "true";
}

export async function magmaOverview() {
  const [rows, deltas] = await Promise.all([
    latestReleases(liveFeeds),
    db.select().from(releaseDeltas).orderBy(desc(releaseDeltas.detectedAt)).limit(10),
  ]).catch((error: unknown) => {
    if (!fixtureEnabled()) throw error;
    return [[], []] as const;
  });
  if (rows.length || !fixtureEnabled()) {
    const dbRows = rows.map((row) => ({ ...row, raw: JSON.parse(row.rawJson) as unknown }));
    if (rows.length && fixtureEnabled()) {
      const present = new Set(rows.map((row) => row.hazardType));
      const supplemental: Feed[] = [
        "earthquake_tsunami_list",
        "ground_movement_list",
        "home_esdm",
        "dashboard_volcano",
        "dashboard_statistics",
      ].filter(
        (feed): feed is Feed => !present.has(feed),
      );
      if (supplemental.length) {
        const extra = await Promise.allSettled(supplemental.map(async (hazardType) => {
          const fixture = await readFixture(hazardType);
          return { hazardType, ...fixture, ...describeRelease(fixture.raw) };
        }));
        const extraRows = extra.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
        return { rows: [...dbRows, ...extraRows], deltas, simulation: false };
      }
    }
    return { rows: dbRows, deltas, simulation: false };
  }
  const fixtures = await Promise.allSettled(liveFeeds.map(async (hazardType) => {
    const fixture = await readFixture(hazardType);
    return { hazardType, ...fixture, ...describeRelease(fixture.raw) };
  }));
  return { rows: fixtures.flatMap((result) => result.status === "fulfilled" ? [result.value] : []), deltas: [], simulation: true };
}

export function mediaItems(feed: Feed, raw: unknown) {
  return feedItems(raw).flatMap((entry) => {
    const item = record(entry);
    const urls = Array.isArray(item.urls) ? item.urls : [item.urls];
    const url = scalar(record(item.preview).url, ...urls, item.url, item.image_url, item.photo_url, item.image, item.link, item.visual, item.helicorder);
    if (!url) return [];
    const key = createHash("sha256").update(url).digest("hex").slice(0, 24);
    const detailId = feed === "helicorder" ? scalar(item.scnl, item.id) ?? null : scalar(item.id) ?? null;
    const volcanoCode = scalar(item.volcano_code) ?? null;
    const volcanoName = scalar(item.volcano_name) ?? null;
    const station = scalar(item.station) ?? null;
    const sensor = scalar(item.sensor, item.channel) ?? null;
    const capturedAt = scalar(item.captured_at) ?? null;
    const fallbackTitle = [volcanoName, station, sensor].filter(Boolean).join(" · ");
    return [{
      id: feed + "_" + key,
      url,
      title: scalar(item.title, item.name) ?? fallbackTitle,
      detailId,
      volcanoCode,
      volcanoName,
      station,
      sensor,
      capturedAt,
    }];
  });
}

export async function fetchAllowedMedia(rawUrl: string) {
  const url = URL.parse(rawUrl);
  if (!url || url.protocol !== "https:" || !mediaHosts.has(url.hostname) || url.username || url.password || url.port) {
    throw new UpstreamError("Domain media tidak diizinkan.", 403);
  }
  const response = await fetch(url, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!response?.ok) throw new UpstreamError("Gagal mengambil media PVMBG.", 502);
  const type = response.headers.get("content-type")?.split(";")[0].toLowerCase();
  if (!type || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(type)) {
    await response.body?.cancel();
    throw new UpstreamError("Respons media bukan gambar yang didukung.", 415);
  }
  return new Response(response.body, {
    headers: { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=60" },
  });
}
