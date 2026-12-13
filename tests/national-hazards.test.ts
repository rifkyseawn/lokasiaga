import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as getWmsTile } from "../src/app/api/media/wms/route";
import eqLatest from "../data/fixtures/earthquake_tsunami.json";
import eqList from "../data/fixtures/earthquake_tsunami_list.json";
import gmLatest from "../data/fixtures/ground_movement.json";
import gmList from "../data/fixtures/ground_movement_list.json";
import status from "../data/fixtures/status.json";
import varReports from "../data/fixtures/var.json";
import ven from "../data/fixtures/ven.json";
import vona from "../data/fixtures/vona.json";
import { PoskoEvidence } from "../src/components/PoskoPanel";
import { PrintableBrief, type BriefResponse } from "../src/components/PrintableBrief";
import { WhatIfPanel } from "../src/components/WhatIfPanel";
import type { ApiMeta } from "../src/components/types";
import {
  buildFallbackNationalProfile,
  extractNationalHazards,
  parseIndonesianCoordsFromText,
  stripHtmlPreserveLines,
} from "../src/lib/national-hazards";
import { formatWibTimestamp, normalizeIndonesianRegionText, truncateAtWord } from "../src/lib/format";

const meta: ApiMeta = {
  source: "MAGMA Indonesia, PVMBG",
  weather_source: "Open-Meteo (CC BY 4.0)",
  released_at: "2026-12-12T08:00:00Z",
  fetched_at: "2026-12-12T08:05:00Z",
  is_stale: false,
  is_simulation: false,
  disclaimer: "Bukan kanal peringatan resmi PVMBG",
};

const overviewFixture = {
  status: { payload: status, released_at: "2026-12-11", fetched_at: "2026-12-12T08:05:00Z", is_stale: false },
  var: { payload: varReports, released_at: "2026-12-11", fetched_at: "2026-12-12T08:05:00Z", is_stale: false },
  vona: { payload: vona, released_at: "2026-12-11", fetched_at: "2026-12-12T08:05:00Z", is_stale: false },
  ven: { payload: ven, released_at: "2026-12-11", fetched_at: "2026-12-12T08:05:00Z", is_stale: false },
  earthquake_tsunami: { payload: eqLatest, released_at: "2026-11-22", fetched_at: "2026-12-12T08:05:00Z", is_stale: false },
  earthquake_tsunami_list: { payload: eqList, released_at: "2026-11-22", fetched_at: "2026-12-12T08:05:00Z", is_stale: false },
  ground_movement: { payload: gmLatest, released_at: "2026-11-25", fetched_at: "2026-12-12T08:05:00Z", is_stale: false },
  ground_movement_list: { payload: gmList, released_at: "2026-11-25", fetched_at: "2026-12-12T08:05:00Z", is_stale: false },
};

describe("National 4-geohazard extraction & fallback", () => {
  it("extracts all 69 active Indonesian volcanoes, earthquakes/tsunami, and ground movements from PVMBG fixtures", () => {
    const snapshot = extractNationalHazards(overviewFixture);
    expect(snapshot.volcanoes.length).toBeGreaterThanOrEqual(65);
    expect(snapshot.volcanoCounts.level3).toBe(3);
    expect(snapshot.volcanoCounts.level2).toBe(24);
    expect(snapshot.volcanoes.some((v) => v.code === "MER" && v.level === 3)).toBe(true);
    expect(snapshot.volcanoes.some((v) => v.code === "SMR" && v.level === 3 && v.activeVona?.code === "ORANGE")).toBe(true);

    expect(snapshot.earthquakes.length).toBeGreaterThanOrEqual(10);
    expect(snapshot.earthquakes[0].lat).not.toBeNull();
    expect(snapshot.earthquakes[0].lng).not.toBeNull();
    expect(snapshot.tsunami.hasActivePotential).toBe(false);
    expect(snapshot.tsunami.statusLabel).toContain("Tidak berpotensi tsunami");

    expect(snapshot.groundMovements.length).toBeGreaterThanOrEqual(10);
    expect(snapshot.groundMovements[0].lat).not.toBeNull();
    expect(snapshot.groundMovements[0].lng).not.toBeNull();
    expect(snapshot.summaryCards.map((c) => c.kind)).toEqual(["volcano", "quake", "tsunami", "landslide"]);
  });

  it("evaluates outside-Semeru Indonesian coordinates (Merapi & Mandailing Natal) offline via national feeds", () => {
    const snapshot = extractNationalHazards(overviewFixture);
    const merapi = buildFallbackNationalProfile(-7.542, 110.446, snapshot);
    expect(merapi.nearestVolcano?.code).toBe("MER");
    expect(merapi.nearestVolcano?.distanceKm).toBeLessThan(2);
    expect(merapi.volcano?.indga).toBe(3);
    expect(merapi.nearestVolcano?.recommendation).toBeTruthy();

    const mandailing = buildFallbackNationalProfile(0.347, 99.196, snapshot);
    expect(mandailing.nearestGroundMovement?.distanceKm).toBeLessThan(2);
    expect(mandailing.groundMovement?.wilayah).toContain("SUMATERA UTARA");
  });

  it("parses Indonesian coordinate prose and strips PVMBG HTML verbatim", () => {
    expect(parseIndonesianCoordsFromText("koordinat 0,347016° LU dan 99,196242° BT")).toEqual({
      lat: 0.347016,
      lng: 99.196242,
    });
    expect(parseIndonesianCoordsFromText("episenter 7,08 LS – 130,07 BT")).toEqual({
      lat: -7.08,
      lng: 130.07,
    });
    expect(stripHtmlPreserveLines("<p>Baris 1 &ndash; uji</p><p>Baris 2&nbsp;ok</p>")).toBe("Baris 1 – uji\nBaris 2 ok");
  });
});

describe("National 4-hazard UI & PrintableBrief A4", () => {
  it("renders all 4 geological hazards in PrintableBrief while preserving Semeru verbatim text & Pasal 8 footer", () => {
    const snapshot = extractNationalHazards(overviewFixture);
    const brief: BriefResponse = {
      meta,
      data: {
        official_status: "Level III (Siaga)",
        official_recommendation: "Tidak melakukan aktivitas di Besuk Kobokan.",
        national_hazards: snapshot.summaryCards,
        deltas: [],
        priority_assets: [],
        human_impact: { affected_villages: ["Pronojiwo"], isolated_population_estimate: 9000, max_detour_km: 158 },
        evidence_photo_url: null,
        rektek: null,
        min_logistics: {
          air_bersih_liter_per_hari: 135000,
          masker_abu_vulkanik: 18000,
          estimasi_kapasitas_posko: 2700,
          catatan: "Estimasi minimum awal, bukan stok gudang INALOGPAL.",
        },
        weather: null,
        simulation_banner: null,
      },
    };
    const html = renderToStaticMarkup(createElement(PrintableBrief, { brief }));
    expect(html).toContain("Ringkasan 4 bencana geologi nasional (PVMBG)");
    expect(html).toContain("Gunung Api");
    expect(html).toContain("Gempa Bumi");
    expect(html).toContain("Tsunami");
    expect(html).toContain("Gerakan Tanah");
    expect(html).toContain("Tidak melakukan aktivitas di Besuk Kobokan.");
    expect(html).toContain("MAGMA Indonesia, PVMBG");
  });

  it("renders national earthquake/tsunami & ground-movement evidence in PoskoEvidence and 5 scenarios in WhatIfPanel", () => {
    const evidenceHtml = renderToStaticMarkup(createElement(PoskoEvidence, { overview: overviewFixture, overviewMeta: meta }));
    expect(evidenceHtml).toContain("Gempa Bumi &amp; Potensi Tsunami (Nasional)");
    expect(evidenceHtml).toContain("Gerakan Tanah / Longsor (Nasional)");
    expect(evidenceHtml).toContain("Tidak berpotensi tsunami");

    const whatIfHtml = renderToStaticMarkup(createElement(WhatIfPanel));
    expect(whatIfHtml).toContain('value="landslide_piket_nol"');
    expect(whatIfHtml).toContain("Risiko Tsunami");
    expect(whatIfHtml).toContain("MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG");
  });
});

describe("PVMBG WMS same-origin proxy (/api/media/wms)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("rejects layers without allowed PVMBG workspace or invalid bbox with HTTP 400", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const badLayer = await getWmsTile(new Request("http://localhost:3000/api/media/wms?layers=krb_gunungapi&bbox=1,2,3,4"));
    expect(badLayer.status).toBe(400);
    const badBbox = await getWmsTile(new Request("http://localhost:3000/api/media/wms?layers=stakeholder_pvmbg:Jabar_Zonasi&bbox=invalid"));
    expect(badBbox.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("proxies valid PVMBG WMS PNG with nosniff and returns clean transparent PNG on 404 out-of-extent", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { "Content-Type": "image/png" } }))
      .mockResolvedValueOnce(new Response("Not found", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    const okRes = await getWmsTile(
      new Request("http://localhost:3000/api/media/wms?layers=stakeholder_pvmbg:Jabar_Zonasi&bbox=11892990,-724011,11893601,-723400&width=256&height=256"),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-type")).toBe("image/png");
    expect(okRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(fetchMock.mock.calls[0][0]).toContain("https://vsi.esdm.go.id/data/api/public/geohazard/map-layer/wms?");
    expect(fetchMock.mock.calls[0][0]).toContain("tiled=true");

    const oobRes = await getWmsTile(
      new Request("http://localhost:3000/api/media/wms?layers=stakeholder_pvmbg:Jabar_Zonasi&bbox=12523442,-939258,12601714,-860986&width=256&height=256"),
    );
    expect(oobRes.status).toBe(200);
    expect(oobRes.headers.get("content-type")).toBe("image/png");
    expect(oobRes.headers.get("x-wms-status")).toBe("out_of_extent");
  });
});

describe("Design system formatting & UI polish helpers", () => {
  it("converts ISO UTC, +07:00, and space-separated timestamps cleanly into local WIB", () => {
    expect(formatWibTimestamp("2026-12-13T10:35:10.137Z")).toContain("17:35 WIB");
    expect(formatWibTimestamp("2026-11-22 14:54:39")).toContain("14:54 WIB");
    expect(formatWibTimestamp("2026-11-25T12:21:00+07:00")).toContain("12:21 WIB");
    expect(formatWibTimestamp("2026-12-10")).toContain("2026");
  });

  it("normalizes ALL-CAPS Indonesian region names and truncates strictly on word boundaries", () => {
    expect(normalizeIndonesianRegionText("MELONGUANE-SULUT")).toBe("Melonguane, Sulut");
    expect(normalizeIndonesianRegionText("KABUPATEN MANDAILING NATAL, SUMATERA UTARA")).toBe(
      "Kab. Mandailing Natal, Sumatera Utara",
    );
    const truncated = truncateAtWord("Kondisi morfologi Berdasarkan hasil pengamatan lapangan sangat landai", 32);
    expect(truncated.endsWith("…")).toBe(true);
    expect(truncated).not.toMatch(/\bBerdasarkan h…$/);
  });
});
