import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BMKG_HOSTS,
  MAGMA_HOSTS,
  NOMINATIM_HOSTS,
  OSRM_HOSTS,
  assertAllowedExternalUrl,
  isAllowedExternalUrl,
} from "@/lib/external-allowlist";
import {
  resetGeocodeCacheForTest,
  searchIndonesianLocations,
} from "@/lib/geocode-client";
import { GET as geocodeGet } from "@/app/api/geocode/route";
import {
  fetchFilteredEarthquakes,
  fetchFilteredGroundMovements,
  fetchMagmaArea,
  fetchMagmaCapDetail,
  fetchMagmaVisualDetail,
  lookupDetailMediaUrl,
  parseCapAlertXml,
  resetMagmaExtendedCacheForTest,
} from "@/lib/magma-extended";
import { extractNationalHazards } from "@/lib/national-hazards";
import {
  OSRM_SOURCE_LABEL,
  computeNationalOsrmRoute,
  resetOsrmCacheForTest,
} from "@/lib/osrm-client";
import {
  getWeatherForLocation,
  OPEN_METEO_SOURCE,
  resetDynamicWeatherCacheForTest,
} from "@/lib/weather-client";
import {
  getBmkgForecastByAdm4,
  getBmkgNowcastForProvince,
  resetBmkgCacheForTest,
} from "@/lib/bmkg-client";
import { GET as wmsGet } from "@/app/api/media/wms/route";

vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve([]),
      }),
    }),
    selectDistinctOn: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => Promise.resolve([]),
        }),
      }),
    }),
    transaction: vi.fn().mockRejectedValue(new Error("DB offline in unit test")),
  },
}));

beforeEach(() => {
  resetMagmaExtendedCacheForTest();
  resetOsrmCacheForTest();
  resetDynamicWeatherCacheForTest();
  resetBmkgCacheForTest();
  resetGeocodeCacheForTest();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterEach(() => {
  resetMagmaExtendedCacheForTest();
  resetOsrmCacheForTest();
  resetDynamicWeatherCacheForTest();
  resetBmkgCacheForTest();
  resetGeocodeCacheForTest();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Strict Anti-SSRF External Allowlist", () => {
  it("mengizinkan hanya host resmi HTTPS tanpa kredensial/port/IP literal", () => {
    expect(isAllowedExternalUrl("https://vsi.esdm.go.id/data/api/v2/home/esdm", MAGMA_HOSTS)).toBe(true);
    expect(isAllowedExternalUrl("https://router.project-osrm.org/route/v1/driving/110,-7;111,-8", OSRM_HOSTS)).toBe(true);
    expect(isAllowedExternalUrl("https://www.bmkg.go.id/alerts/nowcast/id", BMKG_HOSTS)).toBe(true);

    // Reject HTTP, IP literals, ports, credentials, arbitrary domains, and skipped services
    expect(isAllowedExternalUrl("http://vsi.esdm.go.id/data/api/v2/home/esdm")).toBe(false);
    expect(isAllowedExternalUrl("https://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isAllowedExternalUrl("https://127.0.0.1/admin")).toBe(false);
    expect(isAllowedExternalUrl("https://vsi.esdm.go.id:8443/data")).toBe(false);
    expect(isAllowedExternalUrl("https://user:pass@vsi.esdm.go.id/data")).toBe(false);
    expect(isAllowedExternalUrl("https://data.petabencana.id/reports")).toBe(false);
    expect(isAllowedExternalUrl("https://sigi.pu.go.id/serverpu/rest/services")).toBe(false);
    expect(() => assertAllowedExternalUrl("https://evil.example.com/ssrf")).toThrow();
  });
});

describe("MAGMA Extended On-Demand Endpoints & Parsers", () => {
  it("mengekstrak statistik nasional dari dashboard_volcano dan dashboard_statistics", () => {
    const snap = extractNationalHazards({
      dashboard_volcano: {
        payload: {
          data: {
            summary: [
              { level: 4, jumlah: 1 },
              { level: 3, jumlah: 3 },
              { level: 2, jumlah: 22 },
              { level: 1, jumlah: 43 },
            ],
          },
        },
      },
      dashboard_statistics: {
        payload: {
          data: {
            releases: { var: 69, ven: 14, vona: 9, earthquake_tsunami: 15, ground_movement: 18 },
          },
        },
      },
    });
    expect(snap.dashboardStats.awas).toBe(1);
    expect(snap.dashboardStats.siaga).toBe(3);
    expect(snap.dashboardStats.waspada).toBe(22);
    expect(snap.dashboardStats.normal).toBe(43);
    expect(snap.dashboardStats.totalVolcanoes).toBe(69);
    expect(snap.dashboardStats.venCount).toBe(14);
    expect(snap.dashboardStats.vonaCount).toBe(9);
    expect(snap.dashboardStats.sourceFeed).toBe("dashboard_api");
  });

  it("mem-parse CAP 1.2 XML PVMBG dengan aman dan menolak XXE DOCTYPE/ENTITY", () => {
    const validCap = `<?xml version="1.0" encoding="UTF-8"?>
      <alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
        <identifier>VONA-2026SMR2330</identifier>
        <sent>2026-12-13T07:00:00+07:00</sent>
        <info>
          <language>id-ID</language>
          <event>Volcanic Ash Advisory</event>
          <severity>Severe</severity>
          <headline>Semeru VONA ORANGE</headline>
          <description>Kolom abu teramati 800 m di atas puncak.</description>
          <instruction>Hindari sektor tenggara sejauh 13 km.</instruction>
          <area><areaDesc>Kab. Lumajang, Jawa Timur</areaDesc></area>
        </info>
      </alert>`;
    const parsed = parseCapAlertXml(validCap, "vona_notice", "2026SMR2330");
    expect(parsed.identifier).toBe("VONA-2026SMR2330");
    expect(parsed.headline).toBe("Semeru VONA ORANGE");
    expect(parsed.instruction).toContain("13 km");
    expect(parsed.areas).toEqual(["Kab. Lumajang, Jawa Timur"]);

    const xxeCap = `<?xml version="1.0"?><!DOCTYPE alert [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><alert><identifier>&xxe;</identifier></alert>`;
    expect(() => parseCapAlertXml(xxeCap, "vona_notice", "BAD")).toThrow();
  });

  it("melayani /area/provinces dengan cache >= 24 jam & fallback offline saat DB/upstream mati", async () => {
    const first = await fetchMagmaArea("provinces");
    expect(first.items.length).toBeGreaterThanOrEqual(15);
    expect(first.cache_ttl_seconds).toBeGreaterThanOrEqual(86_400);
    expect(first.source_mode).toBe("offline_fallback");

    const second = await fetchMagmaArea("provinces");
    expect(second.fetched_at).toBe(first.fetched_at);
  });

  it("fallback ke cache fixture untuk filter gerakan tanah, gempa, CAP & visual detail saat offline", async () => {
    vi.stubEnv("USE_FIXTURES_FALLBACK", "true");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new Error("offline")));

    const gm = (await fetchFilteredGroundMovements({ province: "Sumatera" })) as {
      items: unknown[];
      source_mode: string;
    };
    expect(gm.source_mode).toBe("cached_feed_fallback");
    expect(Array.isArray(gm.items)).toBe(true);

    const eq = (await fetchFilteredEarthquakes({ minMagnitude: 4.5 })) as {
      items: unknown[];
      source_mode: string;
    };
    expect(eq.source_mode).toBe("cached_feed_fallback");
    expect(eq.items.length).toBeGreaterThan(0);

    const cap = await fetchMagmaCapDetail("vona_latest", "263300");
    expect(cap.source_mode).toBe("cached_feed_fallback");
    expect(cap.headline).toBeTruthy();

    const visual = await fetchMagmaVisualDetail("AMB:PAMB:CCTV:0");
    expect(visual.source_mode).toBe("cached_feed_fallback");
    expect(visual.image_urls.length).toBeGreaterThan(0);
    expect(visual.image_urls[0]).toMatch(/^\/api\/media\/visual\/visual_detail_/);
    const proxyId = visual.image_urls[0].replace("/api/media/visual/", "");
    expect(lookupDetailMediaUrl(proxyId)).toMatch(/^https:\/\/vsi\.esdm\.go\.id\//);
  });
});

describe("OSRM National Routing Proxy & Offline Fallback", () => {
  it("mengembalikan GeoJSON jalan nyata OSRM + cache memori 15 menit saat online", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 8420,
              duration: 960,
              geometry: {
                type: "LineString",
                coordinates: [
                  [110.446, -7.542],
                  [110.455, -7.52],
                  [110.469, -7.498],
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await computeNationalOsrmRoute({
      fromLat: -7.542,
      fromLng: 110.446,
      toLat: -7.498,
      toLng: 110.469,
      targetName: "SMP N 01 Selo",
    });
    expect(first.routing_mode).toBe("osrm_live");
    expect(first.is_fallback).toBe(false);
    expect(first.distance_km).toBe(8.42);
    expect(first.duration_min).toBe(16);
    expect(first.source).toBe(OSRM_SOURCE_LABEL);
    expect(first.geojson.features[0].geometry.coordinates.length).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Cache hit -> zero extra upstream fetch
    const second = await computeNationalOsrmRoute({
      fromLat: -7.542,
      fromLng: 110.446,
      toLat: -7.498,
      toLng: 110.469,
      targetName: "SMP N 01 Selo",
    });
    expect(second.routing_mode).toBe("osrm_live");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("otomatis fallback ke garis & jarak lurus Haversine saat OSRM timeout/offline", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new Error("AbortError")));

    const result = await computeNationalOsrmRoute({
      fromLat: -6.822,
      fromLng: 107.14,
      toLat: -6.805,
      toLng: 107.185,
      targetName: "Posko Aman Cianjur",
    });
    expect(result.reachable).toBe(true);
    expect(result.routing_mode).toBe("haversine_offline_fallback");
    expect(result.is_fallback).toBe(true);
    expect(result.notice).toContain("Estimasi jarak lurus (mode offline)");
    expect(result.distance_km).toBeGreaterThan(4);
    expect(result.geojson.features[0].geometry.coordinates.length).toBe(2);
  });
});

describe("Dynamic Open-Meteo & BMKG National Province Filter", () => {
  it("mengambil cuaca Open-Meteo sesuai koordinat hotspot terpilih dan fallback aman saat offline", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ current: { rain: 2.4, wind_speed_10m: 14.2, wind_direction_10m: 135 } }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ current: { pm2_5: 18, pm10: 29 } }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const live = await getWeatherForLocation(-7.542, 110.446);
    expect(live.isFallback).toBe(false);
    expect(live.rainMm1h).toBe(2.4);
    expect(live.pm25).toBe(18);
    expect(live.source).toBe(OPEN_METEO_SOURCE);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Offline location returns graceful fallback without throwing
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new Error("ENETUNREACH")));
    const offline = await getWeatherForLocation(-0.898, 119.87);
    expect(offline.isFallback).toBe(true);
    expect(offline.source).toBe(OPEN_METEO_SOURCE);
  });

  it("mem-filter BMKG Nowcast lintas provinsi menggunakan 1 cache feed nasional + fallback adm4 aman", async () => {
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <pubDate>Sun, 13 Dec 2026 09:00:00 +0000</pubDate>
        <item>
          <title>Hujan Lebat di Jawa Tengah</title>
          <description>Hujan sedang hingga lebat di Jawa Tengah, khususnya di BOYOLALI, MAGELANG.</description>
        </item>
        <item>
          <title>Hujan Lebat di Sumatera Barat</title>
          <description>Hujan lebat di Sumatera Barat, khususnya di AGAM, SOLOK.</description>
        </item>
      </channel></rss>`;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(rss, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const jateng = await getBmkgNowcastForProvince("Jawa Tengah");
    expect(jateng.has_active_alert).toBe(true);
    expect(jateng.region).toBe("Jawa Tengah");
    expect(jateng.title).toContain("Jawa Tengah");

    // Province 2 reuses cached RSS feed (fetch still called only once!)
    const sumbar = await getBmkgNowcastForProvince("Sumatera Barat");
    expect(sumbar.has_active_alert).toBe(true);
    expect(sumbar.region).toBe("Sumatera Barat");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Invalid adm4 format rejected cleanly without fetch
    expect(await getBmkgForecastByAdm4("bad-code")).toBeNull();
  });
});

describe("PVMBG WMS Proxy (GetLegendGraphic & GetFeatureInfo)", () => {
  it("menolak workspace layer non-resmi dan mengembalikan fallback bersih saat upstream gagal", async () => {
    const badRes = await wmsGet(new Request("http://localhost:3000/api/media/wms?request=GetLegendGraphic&layers=evil:hack"));
    expect(badRes.status).toBe(400);

    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new Error("timeout")));

    const legendRes = await wmsGet(
      new Request("http://localhost:3000/api/media/wms?request=GetLegendGraphic&layers=stakeholder_pvmbg:Jabar_Zonasi"),
    );
    expect(legendRes.status).toBe(204);

    const infoRes = await wmsGet(
      new Request(
        "http://localhost:3000/api/media/wms?request=GetFeatureInfo&layers=stakeholder_pvmbg:Jabar_Zonasi&bbox=107,-7,108,-6&width=512&height=512&x=256&y=256",
      ),
    );
    expect(infoRes.status).toBe(200);
    const infoJson = (await infoRes.json()) as { data: { available: boolean; features: unknown[] } };
    expect(infoJson.data.available).toBe(false);
    expect(infoJson.data.features).toEqual([]);
  });
});

describe("Geocode Proxy (/api/geocode · Nominatim + emsifa lokal) & OSRM Turn-by-Turn Steps", () => {
  it("mengizinkan nominatim.openstreetmap.org di allowlist dan memvalidasi input Zod di /api/geocode", async () => {
    expect(isAllowedExternalUrl("https://nominatim.openstreetmap.org/search?q=Garut", NOMINATIM_HOSTS)).toBe(true);
    expect(isAllowedExternalUrl("http://nominatim.openstreetmap.org/search?q=Garut", NOMINATIM_HOSTS)).toBe(false);

    const badShort = await geocodeGet(new Request("http://localhost:3000/api/geocode?q=a"));
    expect(badShort.status).toBe(400);

    const badChars = await geocodeGet(new Request("http://localhost:3000/api/geocode?q=<script>alert(1)</script>"));
    expect(badChars.status).toBe(400);
  });

  it("melayani indeks lokal MAGMA/emsifa secara offline dan fallback Nominatim dengan User-Agent LokaSiaga", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            place_id: 991,
            name: "Kecamatan Lembang",
            display_name: "Kecamatan Lembang, Kabupaten Bandung Barat, Jawa Barat, Indonesia",
            lat: "-6.8115",
            lon: "107.6177",
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    // Local MAGMA + emsifa match (Merapi) returns immediately without calling Nominatim
    const localHit = await searchIndonesianLocations("Merapi");
    expect(localHit.results.length).toBeGreaterThan(0);
    expect(localHit.results.some((r) => r.hotspot_id === "volcano_MER")).toBe(true);

    // Arbitrary Indonesian kecamatan falls back to Nominatim with required User-Agent
    const nomHit = await searchIndonesianLocations("Lembang");
    expect(nomHit.source_mode).toBe("local_plus_nominatim");
    expect(nomHit.results.some((r) => r.label.includes("Lembang"))).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const reqInit = fetchMock.mock.calls[0][1] as RequestInit | undefined;
    expect(String((reqInit?.headers as Record<string, string>)?.["User-Agent"] ?? "")).toContain("LokaSiaga-MAGMA-Hackathon/1.0");
  });

  it("meminta OSRM steps=true dan mem-parse petunjuk arah jalan (turn-by-turn) dalam Bahasa Indonesia", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 4200,
              duration: 540,
              geometry: {
                type: "LineString",
                coordinates: [
                  [110.446, -7.542],
                  [110.469, -7.498],
                ],
              },
              legs: [
                {
                  steps: [
                    { name: "Jl. Raya Selo", distance: 1200, duration: 150, maneuver: { type: "depart" } },
                    { name: "Jl. Boyolali-Magelang", distance: 2800, duration: 360, maneuver: { type: "turn", modifier: "left" } },
                    { name: "SMP N 01 Selo", distance: 0, duration: 0, maneuver: { type: "arrive" } },
                  ],
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const route = await computeNationalOsrmRoute({
      fromLat: -7.542,
      fromLng: 110.446,
      toLat: -7.498,
      toLng: 110.469,
      targetName: "SMP N 01 Selo",
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain("steps=true");
    expect(route.steps.length).toBe(3);
    expect(route.steps[0].instruction).toContain("Jl. Raya Selo");
    expect(route.steps[1].instruction).toContain("Belok kiri");
    expect(route.steps[2].instruction).toContain("SMP N 01 Selo");
  });
});
