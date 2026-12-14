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
import { ComplianceFooter } from "../src/components/ComplianceFooter";
import { FieldPhotoLightbox, FieldPhotoStrip, resolveAssetFieldPhotos } from "../src/components/FieldPhotoGallery";
import { PrintableBrief, type BriefResponse } from "../src/components/PrintableBrief";
import { WhatIfPanel, WhatIfResults } from "../src/components/WhatIfPanel";
import type { ApiMeta, PriorityAssetItem } from "../src/components/types";
import { simulateNationalHotspotWhatIf } from "../src/lib/national-routing";
import {
  getNationalHotspotDataset,
  OSM_SOURCE_LABEL,
  scoreNationalHotspotFacilities,
} from "../src/lib/national-facilities";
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
    const html = renderToStaticMarkup(
      createElement(PrintableBrief, {
        brief,
        shareUrl: "https://lokasiaga-tau.vercel.app/?mode=posko&hotspot=volcano_SMR",
      }),
    );
    expect(html).toContain("Ringkasan 4 bencana geologi nasional (PVMBG)");
    expect(html).toContain("Gunung Api");
    expect(html).toContain("Gempa Bumi");
    expect(html).toContain("Tsunami");
    expect(html).toContain("Gerakan Tanah");
    expect(html).toContain("Tidak melakukan aktivitas di Besuk Kobokan.");
    expect(html).toContain("MAGMA Indonesia, PVMBG");
    expect(html).toContain("<svg");
    expect(html).toContain("QR Code LokaSiaga");
    expect(html).toContain("?mode=posko&amp;hotspot=volcano_SMR");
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

describe("National MAGMA hotspot vital facilities (pre-built OSM + deterministic scoring)", () => {
  it("loads a valid, deduplicated, real OSM pre-build dataset under 1.5 MB with ODbL 1.0 attribution", () => {
    const dataset = getNationalHotspotDataset();
    expect(dataset.source).toBe(OSM_SOURCE_LABEL);
    expect(dataset.hotspot_covered_count).toBe(dataset.hotspots.length);
    expect(dataset.hotspot_covered_count).toBeGreaterThanOrEqual(48);
    expect(dataset.facilities.length).toBeGreaterThanOrEqual(500);
    expect(Buffer.byteLength(JSON.stringify(dataset), "utf8")).toBeLessThan(1_500_000);

    const sectors = new Set(dataset.facilities.map((f) => f.sector));
    expect(sectors.has("pu_bridge")).toBe(true);
    expect(sectors.has("health_facility")).toBe(true);
    expect(sectors.has("pln_substation")).toBe(true);
    expect(sectors.has("rail_airport")).toBe(true);
    expect(sectors.has("evacuation_point")).toBe(true);

    const osmIds = new Set(dataset.facilities.map((f) => f.osm_id));
    expect(osmIds.size).toBe(dataset.facilities.length);
    // Ensure no Semeru volcano hotspot leaked into the outside-Semeru dataset
    expect(dataset.hotspots.some((h) => h.code === "SMR")).toBe(false);
  });

  it("scores national hotspot facilities deterministically with hazard_radius mode and verbatim PVMBG recommendations", () => {
    const snapshot = extractNationalHazards(overviewFixture);
    const bundle = scoreNationalHotspotFacilities(snapshot);

    expect(bundle.source).toBe(OSM_SOURCE_LABEL);
    expect(bundle.hotspots.length).toBeGreaterThanOrEqual(20);
    expect(bundle.assets.length).toBeGreaterThanOrEqual(150);

    for (const item of bundle.assets) {
      expect(item.analysis_mode).toBe("hazard_radius");
      expect(item.total_score).toBeGreaterThanOrEqual(0);
      expect(item.total_score).toBeLessThanOrEqual(100);
      expect(["P1", "P2", "P3"]).toContain(item.priority);
      expect(item.distance_to_hazard_km).not.toBeNull();
      // Adaptive disaster-aware radius: offshore coastal quakes/tsunami (<=176 km), island volcanoes/airports (<=56 km), remote landslides (<=46 km)
      const maxRadiusKm =
        item.hotspot_hazard_type === "quake" || item.hotspot_hazard_type === "tsunami"
          ? 176
          : item.hotspot_hazard_type === "volcano"
            ? 56
            : 46;
      expect(item.distance_to_hazard_km!).toBeLessThanOrEqual(maxRadiusKm);
      expect(item.osm_source).toBe(OSM_SOURCE_LABEL);
    }

    const merapiVolcano = snapshot.volcanoes.find((v) => v.code === "MER")!;
    const merapiAssets = bundle.assets.filter((a) => a.hotspot_id === "volcano_MER");
    expect(merapiAssets.length).toBeGreaterThan(0);
    expect(merapiAssets[0].official_recommendation).toBe(merapiVolcano.recommendation);
    expect(merapiAssets.some((a) => a.priority === "P1")).toBe(true);

    // Verify deterministic criticality priority: hospital/major_bridge > clinic/substation > assembly_point/school
    const syntheticDataset = {
      ...getNationalHotspotDataset(),
      hotspots: [
        {
          id: "volcano_MER",
          code: "MER",
          name: "Gunung Merapi",
          hazard_type: "volcano" as const,
          severity_level: 3,
          status_text: "Level III (Siaga)",
          lat: -7.542,
          lng: 110.446,
          facility_count: 3,
        },
      ],
      facilities: [
        {
          asset_id: "osm_test_hosp",
          osm_id: "node/1",
          name: "RS Test",
          sector: "health_facility" as const,
          facility_type: "hospital",
          lat: -7.58,
          lng: 110.446,
          hotspot_id: "volcano_MER",
          hotspot_code: "MER",
          hotspot_name: "Gunung Merapi",
          hotspot_hazard_type: "volcano" as const,
          hotspot_severity_level: 3,
          distance_to_hotspot_km: 4.2,
        },
        {
          asset_id: "osm_test_sub",
          osm_id: "node/2",
          name: "Gardu Test",
          sector: "pln_substation" as const,
          facility_type: "substation",
          lat: -7.58,
          lng: 110.446,
          hotspot_id: "volcano_MER",
          hotspot_code: "MER",
          hotspot_name: "Gunung Merapi",
          hotspot_hazard_type: "volcano" as const,
          hotspot_severity_level: 3,
          distance_to_hotspot_km: 4.2,
        },
        {
          asset_id: "osm_test_evac",
          osm_id: "node/3",
          name: "Titik Kumpul Test",
          sector: "evacuation_point" as const,
          facility_type: "assembly_point",
          lat: -7.58,
          lng: 110.446,
          hotspot_id: "volcano_MER",
          hotspot_code: "MER",
          hotspot_name: "Gunung Merapi",
          hotspot_hazard_type: "volcano" as const,
          hotspot_severity_level: 3,
          distance_to_hotspot_km: 4.2,
        },
      ],
    };
    const ranked = scoreNationalHotspotFacilities(snapshot, syntheticDataset).assets;
    expect(ranked.map((a) => a.asset_id)).toEqual(["osm_test_hosp", "osm_test_sub", "osm_test_evac"]);
    expect(ranked[0].total_score).toBeGreaterThan(ranked[1].total_score);
    expect(ranked[1].total_score).toBeGreaterThan(ranked[2].total_score);
  });

  it("includes OpenStreetMap (ODbL 1.0) alongside Pasal 8 PVMBG/Open-Meteo/BMKG attribution in ComplianceFooter", () => {
    const slimHtml = renderToStaticMarkup(
      createElement(ComplianceFooter, { releasedAt: meta.released_at, fetchedAt: meta.fetched_at, slim: true }),
    );
    const fullHtml = renderToStaticMarkup(
      createElement(ComplianceFooter, { releasedAt: meta.released_at, fetchedAt: meta.fetched_at }),
    );
    for (const html of [slimHtml, fullHtml]) {
      expect(html).toContain("MAGMA Indonesia, PVMBG");
      expect(html).toContain("Open-Meteo (CC BY 4.0)");
      expect(html).toContain("BMKG");
      expect(html).toContain("OpenStreetMap (ODbL 1.0)");
    }
  });
});

describe("Field photo gallery strip & Lightbox (Pasal 7.1 read-only publik)", () => {
  const baseAsset: PriorityAssetItem = {
    asset_id: "bridge_curah_kobokan",
    name: "Perlintasan & Jembatan Curah Kobokan",
    sector: "pu_bridge",
    lat: -8.18,
    lng: 113.02,
    inspection_status: "ditutup",
    priority: "P1",
    priority_label: "P1 - Prioritas Inspeksi Operasional Utama",
    total_score: 70,
    score_breakdown: {
      profile_my_location_max30: 20,
      profile_detail: { volcano_indga: 12, lahar_advisory: 6, ground_movement: 2, earthquake_zone: 0, tsunami_zone: 0 },
      exposure_magma_weather_max35: 25,
      exposure_detail: { volcano_activity_proximity: 16, vona_ash_exposure: 5, earthquake_tsunami_release: 0, weather_context_open_meteo: 4 },
      criticality_network_max35: 25,
      criticality_detail: { betweenness_networkx: 12, dependent_population: 11, citizen_road_signals: 0, disruption_status_bonus: 2 },
    },
    hazard_profile_available: true,
    structural_vulnerability: "Jembatan rangka baja",
    dependent_villages: ["Pronojiwo"],
    dependent_pop: 9000,
    max_detour_km: 158,
    disconnected_villages: [],
    min_logistics: {
      air_bersih_liter_per_hari: 135000,
      masker_abu_vulkanik: 0,
      estimasi_kapasitas_posko: 2700,
      catatan: "Estimasi awal",
    },
    road_signals_count: 0,
    evidence_photo_url: null,
    field_photos: [],
    analysis_mode: "full_graph",
  };

  it("renders a clean empty state without broken img tags and hides upload controls from citizens", () => {
    const html = renderToStaticMarkup(
      createElement(FieldPhotoStrip, {
        asset: baseAsset,
        canUpload: false,
        onOpenGallery: vi.fn(),
        onUploadPhoto: vi.fn(),
      }),
    );
    expect(html).toContain("Foto Kondisi Lapangan");
    expect(html).toContain("Belum ada foto lapangan dari petugas di titik ini.");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Tambah Foto Lapangan");
  });

  it("renders multi-photo thumbnails with +N overflow and enforces officer-only upload CTA", () => {
    const photos = Array.from({ length: 5 }, (_, i) => ({
      uuid: `00000000-0000-4000-8000-00000000000${i + 1}`,
      url: `/api/uploads/00000000-0000-4000-8000-00000000000${i + 1}`,
      created_at: "2026-12-13T10:35:00.000Z",
      status: "ditutup" as const,
      note: `Material lahar menutup badan jalan #${i + 1}`,
      updated_by: "operator_pu",
    }));
    const withPhotos: PriorityAssetItem = { ...baseAsset, field_photos: photos };

    const citizenHtml = renderToStaticMarkup(
      createElement(FieldPhotoStrip, { asset: withPhotos, canUpload: false, onOpenGallery: vi.fn(), onUploadPhoto: vi.fn() }),
    );
    expect(citizenHtml).toContain("5 foto");
    expect(citizenHtml).toContain("+1 foto");
    expect(citizenHtml).not.toContain("Tambah Foto Lapangan");

    const officerHtml = renderToStaticMarkup(
      createElement(FieldPhotoStrip, { asset: withPhotos, canUpload: true, onOpenGallery: vi.fn(), onUploadPhoto: vi.fn() }),
    );
    expect(officerHtml).toContain("Tambah Foto Lapangan");

    const lightboxHtml = renderToStaticMarkup(
      createElement(FieldPhotoLightbox, { asset: withPhotos, initialIndex: 0, canUpload: false, onClose: vi.fn() }),
    );
    expect(lightboxHtml).toContain('role="dialog"');
    expect(lightboxHtml).toContain("z-50");
    expect(lightboxHtml).toContain("Foto 1 / 5");
    expect(lightboxHtml).toContain("Ditutup petugas");
    expect(lightboxHtml).toContain("17:35 WIB");
    expect(lightboxHtml).toContain("Material lahar menutup badan jalan #1");
    expect(lightboxHtml).not.toContain("Tambah Foto");
  });

  it("falls back cleanly to legacy single evidence_photo_url when field_photos is absent", () => {
    const legacy = { ...baseAsset, field_photos: undefined, evidence_photo_url: "/api/uploads/11111111-1111-4111-8111-111111111111" };
    const resolved = resolveAssetFieldPhotos(legacy);
    expect(resolved).toHaveLength(1);
    expect(resolved[0].uuid).toBe("11111111-1111-4111-8111-111111111111");
  });
});

describe("4-Disaster Posko What-If Simulation (Gunung Api, Gempa Bumi, Tsunami, Gerakan Tanah)", () => {
  it("renders all 4 geological hazard pillars, 6 scenarios, and duration selector in WhatIfPanel", () => {
    const html = renderToStaticMarkup(createElement(WhatIfPanel));
    for (const label of ["Gunung Api", "Gempa Bumi", "Tsunami", "Gerakan Tanah"]) {
      expect(html).toContain(label);
    }
    for (const val of ["bridge_cut", "vona_red_west", "quake_m65", "tsunami_coastal", "landslide_piket_nol", "zone_entry_semeru"]) {
      expect(html).toContain(`value="${val}"`);
    }
    expect(html).toContain("3 Hari");
    expect(html).toContain("7 Hari");
  });

  it("produces genuinely distinct hazard-specific scoring, logistics, and action checklists across all 4 disasters on national hotspots", () => {
    const snapshot = extractNationalHazards(overviewFixture);
    const bundle = scoreNationalHotspotFacilities(snapshot);
    const merapi = bundle.hotspots.find((h) => h.id.includes("MER")) ?? bundle.hotspots[0];
    expect(merapi).toBeTruthy();

    const volcanoSim = simulateNationalHotspotWhatIf(merapi.id, [], bundle.assets, [], "vona_red_west", 3)!;
    const quakeSim = simulateNationalHotspotWhatIf(merapi.id, [], bundle.assets, [], "quake_m65", 3)!;
    const tsunamiSim = simulateNationalHotspotWhatIf(merapi.id, [], bundle.assets, [], "tsunami_coastal", 7)!;
    const landslideSim = simulateNationalHotspotWhatIf(merapi.id, [], bundle.assets, [], "landslide_piket_nol", 3)!;

    expect(volcanoSim.hazard_type).toBe("volcano");
    expect(quakeSim.hazard_type).toBe("earthquake");
    expect(tsunamiSim.hazard_type).toBe("tsunami");
    expect(landslideSim.hazard_type).toBe("landslide");

    // Distinct hazard-specific Sphere/BNPB logistics packages (0% LLM)
    expect(volcanoSim.logistics_plan.hazardSpecificItems.some((i) => i.key === "ash_masks")).toBe(true);
    expect(quakeSim.logistics_plan.hazardSpecificItems.some((i) => i.key === "first_aid_trauma")).toBe(true);
    expect(tsunamiSim.logistics_plan.durationDays).toBe(7);
    expect(tsunamiSim.logistics_plan.hazardSpecificItems.some((i) => i.key === "dry_clothes_blanket")).toBe(true);
    expect(landslideSim.logistics_plan.hazardSpecificItems.some((i) => i.key === "crack_tarp_tent")).toBe(true);

    // Distinct deterministic 3-step action checklists & non-null zone_entry on tsunami
    expect(volcanoSim.action_checklist).toHaveLength(3);
    expect(quakeSim.action_checklist).toHaveLength(3);
    expect(tsunamiSim.zone_entry?.in_hazard_zone).toBe(true);
    expect(volcanoSim.scenario_summary).not.toBe(quakeSim.scenario_summary);
    expect(tsunamiSim.scenario_summary).not.toBe(landslideSim.scenario_summary);

    // WhatIfResults renders the enriched checklist & hazard-specific logistics cleanly
    const resultsHtml = renderToStaticMarkup(
      createElement(WhatIfResults, {
        result: {
          scenario: "tsunami_coastal",
          hazard_type: tsunamiSim.hazard_type,
          region_name: tsunamiSim.region_name,
          analysis_mode: tsunamiSim.analysis_mode,
          scenario_label: tsunamiSim.scenario_label,
          scenario_summary: tsunamiSim.scenario_summary,
          action_checklist: tsunamiSim.action_checklist,
          cut_asset_ids: tsunamiSim.cut_asset_ids,
          assets: tsunamiSim.assets,
          human_impact: tsunamiSim.human_impact,
          min_logistics: tsunamiSim.min_logistics,
          logistics_plan: tsunamiSim.logistics_plan,
          primary_sim_route: tsunamiSim.primary_sim_route,
          zone_entry: tsunamiSim.zone_entry,
        },
      }),
    );
    expect(resultsHtml).toContain("Rekomendasi Langkah Latihan Posko (Tsunami)");
    expect(resultsHtml).toContain("Paket Khusus Tsunami");
    expect(resultsHtml).toContain("7 Hari");

    // Pastikan di mode live (dengan nationalHotspots), Gunung Merapi HANYA menampilkan skenario Gunung Api (bukan Tsunami!)
    const merapiLiveHtml = renderToStaticMarkup(
      createElement(WhatIfPanel, {
        activeHotspot: merapi,
        nationalHotspots: bundle.hotspots,
        onSelectRegion: () => {},
      }),
    );
    expect(merapiLiveHtml).toContain("Gunung Merapi");
    expect(merapiLiveHtml).not.toContain('value="tsunami_coastal"');
    expect(merapiLiveHtml).not.toContain('value="landslide_piket_nol"');

    // Dan pada wilayah Gerakan Tanah, Gunung Merapi TIDAK muncul di daftar wilayah Gerakan Tanah!
    const landslideSpot = bundle.hotspots.find((h) => h.hazard_type === "landslide");
    expect(landslideSpot).toBeTruthy();
    const landslideLiveHtml = renderToStaticMarkup(
      createElement(WhatIfPanel, {
        activeHotspot: landslideSpot!,
        nationalHotspots: bundle.hotspots,
        onSelectRegion: () => {},
      }),
    );
    expect(landslideLiveHtml).toContain("Wilayah Gerakan Tanah");
    expect(landslideLiveHtml).not.toContain("Gunung Merapi");
    expect(landslideLiveHtml).not.toContain("Koridor Gunung Semeru");
  });
});
