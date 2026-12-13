import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OVERPASS_HOSTS,
  isAllowedExternalUrl,
} from "@/lib/external-allowlist";
import {
  computeHydrationGridKey,
  ensureAreaHydrated,
  findDynamicShelterById,
  isInsideSemeruCorridor,
  resetDynamicHydrationForTest,
  scoreDynamicHydratedFacilities,
} from "@/lib/dynamic-hydration";
import { GET as hydrateGet } from "@/app/api/area/hydrate/route";

vi.mock("@/db", () => ({
  db: {
    execute: vi.fn().mockRejectedValue(new Error("DB offline in unit test")),
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve([]),
        }),
        limit: () => Promise.resolve([]),
      }),
    }),
    insert: () => ({
      values: () => ({
        onConflictDoUpdate: () => Promise.resolve([]),
      }),
    }),
  },
}));

const SAMPLE_OVERPASS_PAYLOAD = {
  elements: [
    {
      type: "node",
      id: 1001,
      lat: -5.145,
      lon: 119.435,
      tags: { amenity: "hospital", name: "RSUP Dr. Wahidin Sudirohusodo" },
    },
    {
      type: "way",
      id: 2002,
      center: { lat: -5.152, lon: 119.442 },
      tags: { bridge: "yes", highway: "primary", name: "Jembatan Tallo Makassar" },
    },
    {
      type: "node",
      id: 3003,
      lat: -5.162,
      lon: 119.448,
      tags: { power: "substation", name: "GI Tello PLN" },
    },
    // Inside core radius (< 2.0 km for quake) -> should be deprioritized when safe candidates exist outside
    {
      type: "node",
      id: 4001,
      lat: -5.141,
      lon: 119.431,
      tags: { emergency: "assembly_point", name: "Titik Kumpul Inti (Terlalu Dekat)" },
    },
    // Outside core radius (>= 2.0 km) -> selected as safe shelter candidates
    {
      type: "node",
      id: 4002,
      lat: -5.185,
      lon: 119.462,
      tags: { emergency: "assembly_point", name: "Lapangan Karebosi Evakuasi" },
    },
    {
      type: "way",
      id: 4003,
      center: { lat: -5.195, lon: 119.475 },
      tags: { amenity: "community_centre", name: "Balai Warga Panakkukang" },
    },
    {
      type: "way",
      id: 4004,
      center: { lat: -5.205, lon: 119.485 },
      tags: { amenity: "school", name: "SMAN 1 Makassar (Titik Kumpul)" },
    },
  ],
};

beforeEach(() => {
  resetDynamicHydrationForTest();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterEach(() => {
  resetDynamicHydrationForTest();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Dynamic Lazy-Hydration & Overpass Allowlist", () => {
  it("hanya mengizinkan host Overpass resmi HTTPS di anti-SSRF allowlist", () => {
    expect(isAllowedExternalUrl("https://overpass-api.de/api/interpreter", OVERPASS_HOSTS)).toBe(true);
    expect(isAllowedExternalUrl("https://overpass.kumi.systems/api/interpreter", OVERPASS_HOSTS)).toBe(true);
    expect(isAllowedExternalUrl("http://overpass-api.de/api/interpreter", OVERPASS_HOSTS)).toBe(false);
    expect(isAllowedExternalUrl("https://evil-overpass.example.com/api/interpreter", OVERPASS_HOSTS)).toBe(false);
  });

  it("menghitung grid_key ~11 km secara deterministik dan melindungi Koridor Semeru", async () => {
    expect(computeHydrationGridKey(-5.1412, 119.4388)).toBe("-5.1,119.4");
    expect(isInsideSemeruCorridor(-8.108, 112.922)).toBe(true);
    expect(isInsideSemeruCorridor(-5.14, 119.43)).toBe(false);

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // Semeru full graph guard -> NEVER calls Overpass
    const semeru = await ensureAreaHydrated(-8.108, 112.922, { label: "G. Semeru" });
    expect(semeru.source_mode).toBe("semeru_full_graph");
    expect(semeru.matched_hotspot_id).toBe("volcano_SMR");

    // Pre-built 48-hotspot dataset fast path (Gunung Merapi) -> NEVER calls Overpass
    const merapi = await ensureAreaHydrated(-7.5407, 110.4457, { label: "Gunung Merapi" });
    expect(merapi.source_mode).toBe("prebuilt_dataset");
    expect(merapi.matched_hotspot_id).toBeTruthy();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("melakukan lazy-hydration 1 query Overpass, scoring P1/P2/P3 deterministik, filter shelter luar inti, lalu cache memori", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(SAMPLE_OVERPASS_PAYLOAD), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await ensureAreaHydrated(-5.14, 119.43, {
      label: "Gempa Makassar",
      hazardType: "quake",
      severityLevel: 3,
      statusText: "Gempa M 6.1 · Makassar",
    });

    expect(first.source_mode).toBe("overpass_live");
    expect(first.degraded).toBe(false);
    expect(first.grid_key).toBe("-5.1,119.4");
    expect(first.facilities.length).toBe(3);
    // Hospital + Major Bridge near epicenter (severityLevel 3 -> 23 + proximity 28 + crit 34 = 85 -> P1)
    expect(first.facilities[0].priority).toBe("P1");
    expect(first.facilities[0].total_score).toBeGreaterThanOrEqual(70);
    expect(first.facilities[0].analysis_mode).toBe("hazard_radius");
    expect(first.facilities[0].osm_source).toContain("OpenStreetMap");

    // Shelters should exclude the core point (< 2.0 km) since >= 2 safe points exist outside
    expect(first.shelters.length).toBe(3);
    expect(first.shelters.every((s) => s.name !== "Titik Kumpul Inti (Terlalu Dekat)")).toBe(true);
    expect(first.shelters[0].is_dynamic_candidate).toBe(true);
    expect(first.shelters[0].officer_note).toBe("Kandidat Titik Kumpul OSM — Siap Diaktivasi Petugas");

    // Officer lookup registry should find newly hydrated shelter by ID
    const registered = await findDynamicShelterById(first.shelters[0].id);
    expect(registered?.name).toBe(first.shelters[0].name);

    // 2nd call within the same ~11 km grid hits memory_cache with ZERO additional Overpass calls
    const second = await ensureAreaHydrated(-5.143, 119.432, {
      label: "Gempa Makassar",
      hazardType: "quake",
      severityLevel: 3,
    });
    expect(second.source_mode).toBe("memory_cache");
    expect(second.facilities.length).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://overpass-api.de/api/interpreter",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
      }),
    );
  });

  it("menjalankan in-flight deduplication lock: 6 request paralel ke grid baru hanya memicu 1 request Overpass", async () => {
    let releaseResponse!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });

    const fetchMock = vi.fn().mockImplementation(async () => {
      await gate;
      return new Response(JSON.stringify(SAMPLE_OVERPASS_PAYLOAD), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const calls = Array.from({ length: 6 }, () =>
      ensureAreaHydrated(-5.14, 119.43, {
        label: "Wilayah Uji Paralel",
        hazardType: "quake",
        severityLevel: 3,
      }),
    );

    // Allow microtasks to enter the lock before releasing Overpass response
    await new Promise((r) => setTimeout(r, 25));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    releaseResponse();

    const results = await Promise.all(calls);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const res of results) {
      expect(res.degraded).toBe(false);
      expect(res.facilities.length).toBe(3);
      expect(res.shelters.length).toBe(3);
    }
  });

  it("failover ke mirror overpass.kumi.systems saat overpass-api.de 429, dan fallback aman saat semua gagal/timeout", async () => {
    // 1. Primary 429 -> mirror 200 succeeds
    const failoverFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("Too Many Requests", { status: 429 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(SAMPLE_OVERPASS_PAYLOAD), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", failoverFetch);

    const mirrored = await ensureAreaHydrated(-5.14, 119.43, { label: "Uji Mirror", hazardType: "landslide" });
    expect(mirrored.source_mode).toBe("overpass_live");
    expect(mirrored.degraded).toBe(false);
    expect(failoverFetch).toHaveBeenCalledTimes(2);
    expect(new URL(String(failoverFetch.mock.calls[0][0])).hostname).toBe("overpass-api.de");
    expect(new URL(String(failoverFetch.mock.calls[1][0])).hostname).toBe("overpass.kumi.systems");

    // 2. Both endpoints timeout -> graceful offline_fallback + activates cooldown
    resetDynamicHydrationForTest();
    const timeoutFetch = vi.fn().mockRejectedValue(new DOMException("Aborted", "TimeoutError"));
    vi.stubGlobal("fetch", timeoutFetch);

    const degraded = await ensureAreaHydrated(-3.32, 114.59, { label: "Banjarmasin", hazardType: "quake" });
    expect(degraded.source_mode).toBe("offline_fallback");
    expect(degraded.degraded).toBe(true);
    expect(degraded.facilities).toEqual([]);
    expect(timeoutFetch).toHaveBeenCalledTimes(2);

    // Subsequent call during 90s cooldown skips Overpass immediately
    const cooledDown = await ensureAreaHydrated(-1.26, 116.83, { label: "Balikpapan", hazardType: "quake" });
    expect(cooledDown.source_mode).toBe("offline_fallback");
    expect(cooledDown.degraded).toBe(true);
    expect(timeoutFetch).toHaveBeenCalledTimes(2);
  });

  it("menghitung skor deterministik P1/P2/P3 berbeda sesuai jenis bencana & jarak", () => {
    const scored = scoreDynamicHydratedFacilities(
      [
        {
          asset_id: "osm_dyn_node_1",
          osm_id: "node/1",
          name: "RS Pesisir",
          sector: "health_facility",
          facility_type: "hospital",
          lat: -5.14,
          lng: 119.43,
          distance_km: 1.5,
        },
        {
          asset_id: "osm_dyn_node_2",
          osm_id: "node/2",
          name: "Gardu Jauh",
          sector: "pln_substation",
          facility_type: "substation",
          lat: -5.25,
          lng: 119.52,
          distance_km: 13.8,
        },
      ],
      "dyn__5_1_119_4",
      { label: "Pesisir Uji", hazardType: "tsunami", severityLevel: 4 },
    );

    expect(scored[0].asset_id).toBe("osm_dyn_node_1");
    expect(scored[0].priority).toBe("P1");
    expect(scored[0].score_breakdown.profile_detail.tsunami_zone).toBe(28);
    expect(scored[1].total_score).toBeLessThan(scored[0].total_score);
  });

  it("route GET /api/area/hydrate memvalidasi koordinat Indonesia secara ketat dengan Zod", async () => {
    // Out of Indonesia bounds -> 400
    const badRes = await hydrateGet(new Request("http://localhost:3000/api/area/hydrate?lat=40.71&lng=-74.00"));
    expect(badRes.status).toBe(400);

    // Valid Semeru coord with Unicode label -> 200 fast path + nosniff header
    const okRes = await hydrateGet(
      new Request("http://localhost:3000/api/area/hydrate?lat=-8.108&lng=112.922&label=G.+Semeru+%C2%B7+Level+III+(Siaga)"),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("x-content-type-options")).toBe("nosniff");
    const json = (await okRes.json()) as { source_mode: string; matched_hotspot_id: string };
    expect(json.source_mode).toBe("semeru_full_graph");
    expect(json.matched_hotspot_id).toBe("volcano_SMR");
  });
});
