import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BMKG_CACHE_TTL_MS,
  BMKG_SOURCE_NAME,
  getBmkgJatimNowcast,
  isAllowedBmkgUrl,
  parseBmkgCapDetail,
  parseBmkgNowcastRss,
  resetBmkgCacheForTest,
} from "@/lib/bmkg-client";

const SAMPLE_RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Peringatan Dini Cuaca BMKG</title>
    <pubDate>Sat, 12 Dec 2026 09:15:11 +0000</pubDate>
    <item>
      <title>Hujan Lebat disertai Petir di Sulawesi Barat</title>
      <link>https://www.bmkg.go.id/alerts/nowcast/id/CSK20261212003_alert.xml</link>
      <description>Hujan lebat di Sulawesi Barat, khususnya di BINUANG, BULO.</description>
    </item>
    <item>
      <title>Hujan Lebat disertai Petir di Jawa Timur</title>
      <link>https://www.bmkg.go.id/alerts/nowcast/id/CJT20261212006_alert.xml</link>
      <description>Hujan lebat disertai petir akan terjadi di sebagian wilayah Jawa Timur, khususnya di CANDIPURO, PASRUJAMBE, TEMPEH, DAMPIT, TUREN.</description>
    </item>
  </channel>
</rss>`;

const SAMPLE_CAP_XML = `<?xml version="1.0" ?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <sent>2026-12-12T15:30:00+07:00</sent>
  <info>
    <language>id</language>
    <event>Hujan Lebat dan Petir</event>
    <severity>Moderate</severity>
    <effective>2026-12-12T16:00:00+07:00</effective>
    <expires>2026-12-12T19:00:00+07:00</expires>
    <headline>Hujan Lebat disertai Petir di Jawa Timur</headline>
    <description>Hujan lebat disertai petir akan terjadi di sebagian wilayah Jawa Timur, khususnya di CANDIPURO, PASRUJAMBE, TEMPEH, DAMPIT, TUREN.</description>
    <area><areaDesc>Kab. Lumajang, Kab. Malang</areaDesc></area>
  </info>
</alert>`;

beforeEach(() => {
  resetBmkgCacheForTest();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterEach(() => {
  resetBmkgCacheForTest();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("BMKG Nowcast CAP XML Client", () => {
  it("menolak payload XXE (DOCTYPE ENTITY) pada RSS maupun CAP XML", () => {
    const xxePayload = `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss><channel><item><title>&xxe;</title></item></channel></rss>`;
    expect(() => parseBmkgNowcastRss(xxePayload)).toThrow(/ENTITY/i);
    expect(() => parseBmkgCapDetail(xxePayload)).toThrow(/ENTITY/i);
  });

  it("hanya mengizinkan URL HTTPS dari domain resmi bmkg.go.id (anti-SSRF)", () => {
    expect(isAllowedBmkgUrl("https://www.bmkg.go.id/alerts/nowcast/id/CJT20261212006_alert.xml")).toBe(true);
    expect(isAllowedBmkgUrl("http://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isAllowedBmkgUrl("https://evil.example.test/cap.xml")).toBe(false);
  });

  it("mem-filter peringatan Jawa Timur & kecamatan koridor Semeru serta menerapkan cache minimal 10 menit", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(SAMPLE_RSS_XML, { status: 200 }))
      .mockResolvedValueOnce(new Response(SAMPLE_CAP_XML, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const first = await getBmkgJatimNowcast();
    expect(first.status).toBe("aktif");
    expect(first.has_active_alert).toBe(true);
    expect(first.corridor_affected).toBe(true);
    expect(first.corridor_areas).toEqual(expect.arrayContaining(["Candipuro", "Pasrujambe", "Tempeh", "Dampit", "Turen"]));
    expect(first.source).toBe(BMKG_SOURCE_NAME);
    expect(first.source_label).toBe("Sumber Peringatan Cuaca: BMKG");
    expect(first.cache_ttl_seconds).toBeGreaterThanOrEqual(600);
    expect(BMKG_CACHE_TTL_MS).toBeGreaterThanOrEqual(600_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Permintaan kedua dalam jendela 10 menit wajib dilayani dari cache tanpa fetch ulang
    const second = await getBmkgJatimNowcast();
    expect(second.title).toBe(first.title);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("mengembalikan fallback aman tanpa error saat jaringan mati atau mode offline", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new Error("ENETUNREACH")));

    const fallback = await getBmkgJatimNowcast();
    expect(fallback.status).toBe("tidak_ada_peringatan");
    expect(fallback.has_active_alert).toBe(false);
    expect(fallback.is_fallback).toBe(true);
    expect(fallback.title).toBe("Tidak ada peringatan cuaca ekstrem aktif");
    expect(fallback.source).toBe(BMKG_SOURCE_NAME);
  });
});
