import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import semeruGraph from "../data/semeru_graph.json";
import semeruSheltersRaw from "../data/semeru_shelters.json";
import {
  analyzeBridgeSupplyImpact,
  checkLocalHazardZone,
  findNearestShelterRoute,
  findSupplyRouteToShelter,
  type ShelterRoutingInput,
} from "../src/lib/graph-engine";
import {
  computeDisasterLogistics,
  LOGISTICS_DURATION_OPTIONS,
  mapHazardFilterToLogisticsType,
  type LogisticsDurationDays,
  type LogisticsHazardType,
} from "../src/lib/logistics-engine";
import { getBaseSemeruShelters, getNationalShelterCandidates } from "../src/lib/shelter-store";
import { PoskoEvidence, PoskoPanel } from "../src/components/PoskoPanel";
import { ShelterLogisticsPanel } from "../src/components/ShelterLogisticsPanel";
import { TopCommandBar } from "../src/components/TopCommandBar";
import { WhatIfPanel } from "../src/components/WhatIfPanel";
import type { ShelterItem } from "../src/components/types";
import {
  analyzeNationalFacilityRouteAndImpact,
  findHotspotEvacuationRoutes,
  findHotspotSupplyRoute,
  getAllNationalHotspotVillages,
  getHotspotHazardZonesById,
  getNationalHotspotVillages,
  simulateNationalHotspotWhatIf,
} from "../src/lib/national-routing";
import { getNationalHotspotDataset, scoreNationalHotspotFacilities } from "../src/lib/national-facilities";
import { extractNationalHazards } from "../src/lib/national-hazards";
import varFixture from "../data/fixtures/var.json";
import statusFixture from "../data/fixtures/status.json";
import gmListFixture from "../data/fixtures/ground_movement_list.json";

const GRAPH_NODE_IDS = new Set(Object.keys(semeruGraph.nodes));

const SEMERU_TARGETS: ShelterRoutingInput[] = getBaseSemeruShelters();

describe("Dataset Titik Pengungsian Aman (Koridor Semeru & Nasional)", () => {
  it("semua 6 titik pengungsian Semeru berada di luar seluruh zona KRB III / alur lahar dan terhubung ke graf", () => {
    expect(semeruSheltersRaw.shelters.length).toBeGreaterThanOrEqual(5);
    for (const shelter of semeruSheltersRaw.shelters) {
      const check = checkLocalHazardZone(shelter.lat, shelter.lng);
      expect(check.inHazardZone, `${shelter.name} tidak boleh berada di dalam zona bahaya`).toBe(false);
      expect(GRAPH_NODE_IDS.has(shelter.graph_node_id), `${shelter.graph_node_id} harus ada di semeru_graph.json`).toBe(true);
      expect(shelter.capacity).toBe(0);
      expect(shelter.current_evacuees).toBe(0);
      expect(shelter.urgent_needs).toEqual([]);
    }
  });

  it("menyediakan kandidat titik kumpul aman nasional dari dataset fasilitas OSM tanpa angka spekulasi", () => {
    const national = getNationalShelterCandidates();
    expect(national.length).toBeGreaterThan(0);
    for (const item of national) {
      expect(item.scope).toBe("national");
      expect(item.hotspot_id).toBeTruthy();
      expect(item.capacity).toBe(0);
      expect(item.current_evacuees).toBe(0);
      expect(item.urgent_needs).toEqual([]);
    }
  });
});

describe("Mesin Logistik Deterministik Multi-Bencana × Multi-Hari (0% LLM, Sphere/BNPB)", () => {
  it("membedakan basis data aktual posko vs estimasi awal 30% populasi", () => {
    const actual = computeDisasterLogistics({
      hazardType: "volcano",
      actualEvacuees: 1200,
      affectedPopulation: 10000,
      durationDays: 3,
      vonaActive: true,
    });
    expect(actual.evacueeBasis).toBe("actual_posko");
    expect(actual.evacueeBasisLabel).toContain("Data Aktual Petugas");
    expect(actual.evacueeCount).toBe(1200);
    expect(actual.coreItems.find((i) => i.key === "clean_water")?.quantity).toBe(1200 * 15 * 3);
    expect(actual.coreItems.find((i) => i.key === "food_rations")?.quantity).toBe(1200 * 3 * 3);
    expect(actual.coreItems.find((i) => i.key === "shelter_space")?.quantity).toBe(240);

    // Nol spekulasi: bila petugas belum menginput pengungsi & tidak ada input populasi eksplisit -> menunggu data petugas (0)
    const awaiting = computeDisasterLogistics({
      hazardType: "volcano",
      actualEvacuees: 0,
      affectedPopulation: 0,
      durationDays: 3,
      vonaActive: false,
    });
    expect(awaiting.evacueeBasis).toBe("awaiting_officer");
    expect(awaiting.evacueeBasisLabel).toContain("Menunggu Data Petugas");
    expect(awaiting.evacueeCount).toBe(0);
    expect(awaiting.coreItems.find((i) => i.key === "clean_water")?.quantity).toBe(0);

    const estimated = computeDisasterLogistics({
      hazardType: "volcano",
      actualEvacuees: 0,
      affectedPopulation: 10000,
      durationDays: 3,
      vonaActive: false,
    });
    expect(estimated.evacueeBasis).toBe("estimated_30pct");
    expect(estimated.evacueeBasisLabel).toContain("30%");
    expect(estimated.evacueeCount).toBe(3000);
    expect(estimated.coreItems.find((i) => i.key === "clean_water")?.quantity).toBe(3000 * 15 * 3);
  });

  it("menskalakan kebutuhan air dan pangan secara linier untuk 1, 3, 7, dan 14 hari", () => {
    const evacuees = 500;
    const daysList: LogisticsDurationDays[] = LOGISTICS_DURATION_OPTIONS.map((o) => o.days);
    expect(daysList).toEqual([1, 3, 7, 14]);
    for (const days of daysList) {
      const plan = computeDisasterLogistics({
        hazardType: "earthquake",
        actualEvacuees: evacuees,
        durationDays: days,
      });
      expect(plan.coreItems.find((i) => i.key === "clean_water")?.quantity).toBe(evacuees * 15 * days);
      expect(plan.coreItems.find((i) => i.key === "food_rations")?.quantity).toBe(evacuees * 3 * days);
      expect(plan.coreItems.find((i) => i.key === "shelter_space")?.quantity).toBe(Math.ceil(evacuees / 5));
    }
  });

  it("menghasilkan paket spesifik untuk seluruh 4 bencana geologi tanpa modul gudang INALOGPAL", () => {
    const hazards: LogisticsHazardType[] = ["volcano", "earthquake", "tsunami", "landslide"];
    const results = Object.fromEntries(
      hazards.map((h) => [
        h,
        computeDisasterLogistics({
          hazardType: h,
          actualEvacuees: 1000,
          durationDays: 3,
          vonaActive: h === "volcano",
          urgentNeeds: ["Air Bersih", "Masker Abu"],
        }),
      ]),
    );

    // Gunung Api + VONA aktif -> Masker N95 (2 × 1000 × 3 = 6000) & Kacamata (1000)
    const n95 = results.volcano.hazardSpecificItems.find((i) => i.key === "ash_masks");
    const goggles = results.volcano.hazardSpecificItems.find((i) => i.key === "protective_goggles");
    expect(n95?.quantity).toBe(6000);
    expect(n95?.label).toContain("VONA");
    expect(goggles?.quantity).toBe(1000);

    // Gempa Bumi -> Terpal/tenda (200), Selimut (1000), P3K/Trauma (20), Hygiene Kit (200)
    expect(results.earthquake.hazardSpecificItems.find((i) => i.key === "tarp_family_tent")?.quantity).toBe(200);
    expect(results.earthquake.hazardSpecificItems.find((i) => i.key === "blankets")?.quantity).toBe(1000);
    expect(results.earthquake.hazardSpecificItems.find((i) => i.key === "first_aid_trauma")?.quantity).toBe(20);
    expect(results.earthquake.hazardSpecificItems.find((i) => i.key === "hygiene_kit")?.quantity).toBe(200);

    // Tsunami -> Pakaian kering & selimut, air minum darurat cepat, P3K, dan catatan dataran tinggi
    expect(results.tsunami.hazardSpecificItems.find((i) => i.key === "dry_clothes_blanket")?.quantity).toBe(1000);
    expect(results.tsunami.hazardSpecificItems.find((i) => i.key === "emergency_drinking_water")?.quantity).toBe(1000 * 5 * 3);
    expect(results.tsunami.hazardSpecificItems.find((i) => i.key === "first_aid_tsunami")?.quantity).toBe(20);
    expect(results.tsunami.advisoryNote?.toLowerCase()).toContain("dataran tinggi");

    // Gerakan Tanah / Longsor -> Terpal retakan, selimut, peralatan evakuasi ringan
    expect(results.landslide.hazardSpecificItems.find((i) => i.key === "crack_tarp_tent")?.quantity).toBe(200);
    expect(results.landslide.hazardSpecificItems.find((i) => i.key === "blankets_landslide")?.quantity).toBe(1000);
    expect(results.landslide.hazardSpecificItems.find((i) => i.key === "light_evac_tools")?.quantity).toBe(10);

    // Semua mematuhi anti-overlap INALOGPAL & membawa permintaan mendesak
    for (const h of hazards) {
      expect(results[h].urgentNeeds).toEqual(["Air Bersih", "Masker Abu"]);
      expect(results[h].disclaimer.toLowerCase()).toContain("inalogpal");
    }
  });

  it("memetakan filter 4 bencana ke jenis logistik dengan benar", () => {
    expect(mapHazardFilterToLogisticsType("volcano")).toBe("volcano");
    expect(mapHazardFilterToLogisticsType("quake")).toBe("earthquake");
    expect(mapHazardFilterToLogisticsType("tsunami")).toBe("tsunami");
    expect(mapHazardFilterToLogisticsType("landslide")).toBe("landslide");
    expect(mapHazardFilterToLogisticsType("all")).toBe("volcano");
  });
});

describe("Routing Dijkstra ke Titik Pengungsian, Distribusi Logistik, & Dampak Jembatan", () => {
  it("merutekan warga ke titik pengungsian aman terdekat dan melewati shelter berstatus FULL", () => {
    const openResult = findNearestShelterRoute("village_candipuro", SEMERU_TARGETS, []);
    expect(openResult.route.reachable).toBe(true);
    expect(openResult.shelter?.id).toBe("shelter_posko_candipuro");

    // Tandai Posko Candipuro penuh -> harus dialihkan ke shelter OPEN/NEAR_FULL terdekat berikutnya
    const withFullCandipuro = SEMERU_TARGETS.map((s) =>
      s.id === "shelter_posko_candipuro" ? { ...s, status: "FULL" as const } : s,
    );
    const rerouted = findNearestShelterRoute("village_candipuro", withFullCandipuro, []);
    expect(rerouted.route.reachable).toBe(true);
    expect(rerouted.shelter?.id).not.toBe("shelter_posko_candipuro");
    expect(rerouted.shelter?.status).not.toBe("FULL");
  });

  it("merutekan Desa Pronojiwo ke pengungsian aman bahkan saat Jembatan Gladak Perak terputus", () => {
    const res = findNearestShelterRoute("village_pronojiwo", SEMERU_TARGETS, ["bridge_gladak_perak"]);
    expect(res.route.reachable).toBe(true);
    expect(res.shelter).not.toBeNull();
    expect(res.route.avoidedAssets).toContain("bridge_gladak_perak");
  });

  it("menghitung rute distribusi logistik dari simpul suplai aman (Lumajang / Malang) ke setiap pengungsian", () => {
    for (const shelter of SEMERU_TARGETS) {
      const supply = findSupplyRouteToShelter(shelter, ["bridge_gladak_perak"]);
      expect(supply).not.toBeNull();
      expect(supply!.route.reachable, `Rute suplai ke ${shelter.name} harus dapat dicapai`).toBe(true);
      expect(supply!.hubName).toBeTruthy();
      expect(supply!.route.distanceKm).toBeGreaterThan(0);
    }
  });

  it("menghitung dampak jembatan & rute pengalihan untuk Jembatan Gladak Perak dan Curah Kobokan", () => {
    const gladak = analyzeBridgeSupplyImpact("bridge_gladak_perak", [], SEMERU_TARGETS);
    expect(gladak.affectedVillages.length).toBeGreaterThan(0);
    expect(gladak.affectedShelters.length).toBeGreaterThan(0);
    expect(gladak.alternateRoute?.reachable).toBe(true);

    const kobokan = analyzeBridgeSupplyImpact("bridge_besuk_kobokan", [], SEMERU_TARGETS);
    expect(kobokan.affectedShelters.length).toBeGreaterThan(0);
    expect(kobokan.alternateRoute?.reachable).toBe(true);
  });
});

describe("UI Pengungsian, Kepatuhan Pasal 7.1 (Read-Only Publik), & PoskoPanel", () => {
  it("menyembunyikan form ubah posko ketika belum login (warga/publik read-only) dan menampilkannya saat petugas login", () => {
    const shelters: ShelterItem[] = getBaseSemeruShelters();
    const target = shelters[0];

    const publicHtml = renderToStaticMarkup(
      createElement(ShelterLogisticsPanel, {
        shelters,
        selectedShelterId: target.id,
        onSelectShelter: () => {},
        onShowSupplyRoute: () => {},
        hazardType: "volcano",
        onHazardTypeChange: () => {},
        vonaActive: true,
        isNationalContext: false,
        officer: null,
        onRequestOfficerLogin: () => {},
        onShelterUpdated: () => {},
      }),
    );

    expect(publicHtml).toContain("Permintaan Lapangan");
    expect(publicHtml).toContain("Kebutuhan Logistik (Standar Sphere / BNPB)");
    expect(publicHtml).toContain("Menunggu Data Petugas");
    expect(publicHtml).not.toContain("Estimasi Awal (30% Populasi)");
    expect(publicHtml).toContain("Login Petugas");
    expect(publicHtml).not.toContain("Simpan Data Pengungsian");
    expect(publicHtml).not.toContain('type="file"');

    const officerHtml = renderToStaticMarkup(
      createElement(ShelterLogisticsPanel, {
        shelters: [{ ...target, capacity: 800, current_evacuees: 300, urgent_needs: ["Susu bayi"] }],
        selectedShelterId: target.id,
        onSelectShelter: () => {},
        onShowSupplyRoute: () => {},
        hazardType: "volcano",
        onHazardTypeChange: () => {},
        vonaActive: true,
        isNationalContext: false,
        officer: { username: "operator_pu", csrfToken: "test-csrf" },
        onRequestOfficerLogin: () => {},
        onShelterUpdated: () => {},
      }),
    );

    expect(officerHtml).toContain("Data Aktual Petugas");
    expect(officerHtml).toContain("Kapasitas (jiwa)");
    expect(officerHtml).toContain("Susu bayi");
    expect(officerHtml).toContain("13.500");
    expect(officerHtml).toContain("Simpan Data Pengungsian");
    expect(officerHtml).not.toContain('type="file"');

    // Saat regionHazardLocked=true (mis. Gunung Semeru aktif), tidak menampilkan pilihan bencana lain (Gempa/Tsunami/Longsor)
    const lockedListHtml = renderToStaticMarkup(
      createElement(ShelterLogisticsPanel, {
        shelters,
        selectedShelterId: null,
        onSelectShelter: () => {},
        onShowSupplyRoute: () => {},
        hazardType: "volcano",
        onHazardTypeChange: () => {},
        regionHazardLocked: true,
        activeRegionName: "Gunung Semeru",
        vonaActive: true,
        isNationalContext: false,
        officer: null,
        onRequestOfficerLogin: () => {},
        onShelterUpdated: () => {},
      }),
    );
    expect(lockedListHtml).toContain("Posko Gunung Semeru");
    expect(lockedListHtml).toContain("Standar logistik");
    expect(lockedListHtml).toContain("Gunung Api");
    expect(lockedListHtml).not.toContain("Gempa Bumi");
    expect(lockedListHtml).not.toContain("Tsunami");
    expect(lockedListHtml).not.toContain("Longsor");
  });

  it("merender 4 tab pada PoskoPanel ketika slot shelters diberikan dan tetap 3 tab saat tidak diberikan", () => {
    const withShelters = renderToStaticMarkup(
      createElement(PoskoPanel, {
        overview: null,
        overviewMeta: null,
        assets: [],
        priority: createElement("div", null, "Prioritas"),
        shelters: createElement("div", null, "Pengungsian"),
      }),
    );
    expect(withShelters.match(/role="tab"/g)?.length).toBe(4);
    expect(withShelters).toContain("Pengungsian");

    const withoutShelters = renderToStaticMarkup(
      createElement(PoskoPanel, {
        overview: null,
        overviewMeta: null,
        assets: [],
        priority: createElement("div", null, "Prioritas"),
      }),
    );
    expect(withoutShelters.match(/role="tab"/g)?.length).toBe(3);
  });
});

describe("Kesetaraan Nasional (Sama Rata Semeru & Seluruh Bencana/Daerah Indonesia)", () => {
  it("setiap hotspot bencana nasional (Gunung Api, Gempa/Tsunami, Gerakan Tanah) memiliki >= 2 titik pengungsian aman & zona bahaya", () => {
    const dataset = getNationalHotspotDataset();
    expect(dataset.hotspots.length).toBeGreaterThanOrEqual(40);
    const hazardTypes = new Set(dataset.hotspots.map((h) => h.hazard_type));
    expect(hazardTypes.has("volcano")).toBe(true);
    expect(hazardTypes.has("quake")).toBe(true);
    expect(hazardTypes.has("landslide")).toBe(true);

    const allNationalShelters = getNationalShelterCandidates();
    for (const hs of dataset.hotspots) {
      const hsShelters = allNationalShelters.filter((s) => s.hotspot_id === hs.id);
      expect(hsShelters.length, `${hs.name} harus memiliki minimal 2 titik pengungsian aman`).toBeGreaterThanOrEqual(2);
      const zones = getHotspotHazardZonesById(hs.id);
      expect(zones.length, `${hs.name} harus memiliki zona bahaya`).toBeGreaterThanOrEqual(1);
    }
  });

  it("menghitung rute evakuasi pengungsian (skip FULL), rute RS, rute suplai, dampak jembatan, dan What-If untuk daerah di luar Semeru", () => {
    const dataset = getNationalHotspotDataset();
    const allNationalShelters = getNationalShelterCandidates();
    const scoredBundle = scoreNationalHotspotFacilities(null);

    // Uji 3 jenis bencana berbeda: Gunung Merapi (volcano), Gempa dengan fasilitas (quake), dan Gerakan Tanah (landslide)
    const merapi = dataset.hotspots.find((h) => h.id === "volcano_MER")!;
    const quakeWithFac = dataset.hotspots.find((h) => h.hazard_type === "quake" && h.facility_count >= 6)!;
    const landslideWithFac = dataset.hotspots.find((h) => h.hazard_type === "landslide" && h.facility_count >= 6)!;

    for (const hs of [merapi, quakeWithFac, landslideWithFac]) {
      expect(hs).toBeTruthy();
      const evac = findHotspotEvacuationRoutes(hs.id, allNationalShelters, []);
      expect(evac?.shelterRoute?.reachable, `Rute pengungsian ${hs.name} harus terjangkau`).toBe(true);
      expect(evac?.targetShelter).not.toBeNull();
      expect(evac?.hospitalRoute?.reachable, `Rute RS ${hs.name} harus terjangkau`).toBe(true);

      // Uji skip shelter FULL
      const firstShelterId = evac!.targetShelter!.id;
      const withFull = allNationalShelters.map((s) =>
        s.id === firstShelterId ? { ...s, status: "FULL" as const } : s,
      );
      const rerouted = findHotspotEvacuationRoutes(hs.id, withFull, []);
      expect(rerouted?.shelterRoute?.reachable).toBe(true);
      expect(rerouted?.targetShelter?.id).not.toBe(firstShelterId);

      // Uji rute suplai logistik ke shelter
      const supply = findHotspotSupplyRoute(evac!.targetShelter!, allNationalShelters);
      expect(supply?.route?.reachable, `Rute suplai ${hs.name} harus terjangkau`).toBe(true);

      // Uji What-If nasional
      const bridges = dataset.facilities.filter((f) => f.hotspot_id === hs.id && f.sector === "pu_bridge");
      const sim = simulateNationalHotspotWhatIf(
        hs.id,
        bridges.length > 0 ? [bridges[0].asset_id] : [],
        scoredBundle.assets,
        allNationalShelters,
      );
      expect(sim?.human_impact.isolated_population_estimate).toBeGreaterThan(0);
      expect(sim?.min_logistics.air_bersih_liter_per_hari).toBeGreaterThan(0);

      if (bridges.length > 0) {
        const impact = analyzeNationalFacilityRouteAndImpact(bridges[0].asset_id, allNationalShelters);
        expect(impact?.bridgeImpact?.affected_shelters.length).toBeGreaterThanOrEqual(2);
        expect(impact?.bridgeImpact?.alternate_route?.reachable).toBe(true);
      }
    }
  });

  it("petugas login dapat mengedit pengungsian nasional sama seperti Semeru (warga tetap read-only Pasal 7.1) & Observasi mengikuti gunung api terpilih", () => {
    const nationalShelters = getNationalShelterCandidates().filter((s) => s.hotspot_id === "volcano_MER");
    expect(nationalShelters.length).toBeGreaterThanOrEqual(2);

    const officerHtml = renderToStaticMarkup(
      createElement(ShelterLogisticsPanel, {
        shelters: [],
        nationalShelters,
        selectedShelterId: nationalShelters[0].id,
        onSelectShelter: () => {},
        onShowSupplyRoute: () => {},
        hazardType: "volcano",
        onHazardTypeChange: () => {},
        vonaActive: false,
        isNationalContext: true,
        officer: { username: "operator_pu", csrfToken: "test-csrf" },
        onRequestOfficerLogin: () => {},
        onShelterUpdated: () => {},
      }),
    );
    expect(officerHtml).toContain("Simpan Data Pengungsian");

    const publicHtml = renderToStaticMarkup(
      createElement(ShelterLogisticsPanel, {
        shelters: [],
        nationalShelters,
        selectedShelterId: nationalShelters[0].id,
        onSelectShelter: () => {},
        onShowSupplyRoute: () => {},
        hazardType: "volcano",
        onHazardTypeChange: () => {},
        vonaActive: false,
        isNationalContext: true,
        officer: null,
        onRequestOfficerLogin: () => {},
        onShelterUpdated: () => {},
      }),
    );
    expect(publicHtml).not.toContain("Simpan Data Pengungsian");

    // Observasi untuk Gunung Merapi menampilkan data Merapi (bukan Semeru & bukan gerakan tanah/gempa nasional provinsi lain)
    const merapiHtml = renderToStaticMarkup(
      createElement(PoskoEvidence, {
        overview: {
          status: { payload: statusFixture, released_at: null, fetched_at: "2026-12-13T10:00:00Z", is_stale: false },
          var: { payload: varFixture, released_at: null, fetched_at: "2026-12-13T10:00:00Z", is_stale: false },
          ground_movement: { payload: { data: { title: "Laporan Mandailing Natal" } }, released_at: null, fetched_at: "2026-12-13T10:00:00Z", is_stale: false },
          earthquake_tsunami: { payload: { data: { title: "Gempa Maluku" } }, released_at: null, fetched_at: "2026-12-13T10:00:00Z", is_stale: false },
        },
        overviewMeta: null,
        activeHotspot: {
          id: "volcano_MER",
          code: "MER",
          name: "Gunung Merapi",
          hazard_type: "volcano",
          severity_level: 3,
          status_text: "Level III (Siaga)",
          lat: -7.54,
          lng: 110.446,
          facility_count: 14,
          p1_count: 4,
          p2_count: 8,
          p3_count: 2,
          official_recommendation: null,
        },
      }),
    );
    expect(merapiHtml).toContain("Gunung Merapi");
    expect(merapiHtml).not.toContain("Gunung Semeru");
    expect(merapiHtml).not.toContain("Gerakan Tanah / Longsor (Nasional)");
    expect(merapiHtml).not.toContain("Gempa Bumi &amp; Potensi Tsunami (Nasional)");
    expect(merapiHtml).not.toContain("Laporan Mandailing Natal");
  });

  it("menyatukan satu sistem nasional tanpa toggle [Nasional | Semeru], menyediakan Quick-Jump wilayah aktif, dan pintasan What-If graf penuh", () => {
    const topBarHtml = renderToStaticMarkup(
      createElement(TopCommandBar, {
        mode: "posko",
        onModeChange: () => {},
        isSimulation: false,
        isStale: false,
        isOnline: true,
        onPrintBrief: () => {},
        onOpenAuth: () => {},
      }),
    );
    expect(topBarHtml).toContain("LokaSiaga");
    expect(topBarHtml).toContain("Nasional · 4 Bencana Geologi");
    expect(topBarHtml).not.toContain("Koridor Semeru");

    const whatIfMerapiHtml = renderToStaticMarkup(
      createElement(WhatIfPanel, {
        activeHotspot: {
          id: "volcano_MER",
          code: "MER",
          name: "Gunung Merapi",
          hazard_type: "volcano",
          severity_level: 3,
          status_text: "Level III (Siaga)",
          lat: -7.54,
          lng: 110.446,
          facility_count: 14,
          p1_count: 4,
          p2_count: 8,
          p3_count: 2,
          official_recommendation: null,
        },
        hotspotAssets: [],
        onJumpToFullGraph: () => {},
      }),
    );
    expect(whatIfMerapiHtml).toContain("MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG");
    expect(whatIfMerapiHtml).toContain("Radius Bahaya MAGMA");
    expect(whatIfMerapiHtml).toContain("Coba Simulasi di Koridor Graf Penuh (G. Semeru)");

    const hazardMapSrc = readFileSync(path.join(process.cwd(), "src/components/HazardMap.tsx"), "utf8");
    expect(hazardMapSrc).toContain("Pilih wilayah bencana aktif Indonesia");
    expect(hazardMapSrc).toContain("relative isolate z-0");
    expect(hazardMapSrc).toContain('maxWidth: "312px"');
    expect(hazardMapSrc).not.toContain("handleFocusNational");
    expect(hazardMapSrc).not.toContain("Cakupan wilayah peta");

    const globalsCss = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    expect(globalsCss).toContain(".maplibregl-popup {");
    expect(globalsCss).toContain("z-index: 80 !important;");

    // Pastikan rute nasional di daerah daratan (mis. G. Marapi / G. Talang / G. Merapi) memakai geometri jalan asli OSM pre-snapped (bukan garis melengkung acak)
    const roadGeoms = JSON.parse(
      readFileSync(path.join(process.cwd(), "data/national-road-geometries.json"), "utf8"),
    ) as { edges: Record<string, { d: number; c: [number, number][] }> };
    expect(Object.keys(roadGeoms.edges).length).toBeGreaterThan(250);

    const nationalShelters = getNationalShelterCandidates();
    const kerinciEvac = findHotspotEvacuationRoutes("volcano_KER", nationalShelters, []);
    expect(kerinciEvac?.shelterRoute?.reachable).toBe(true);
    expect(kerinciEvac?.shelterRoute?.geojson?.geometry.coordinates.length).toBeGreaterThan(15);

    const marapiEvac = findHotspotEvacuationRoutes("volcano_MAR", nationalShelters, []);
    expect(marapiEvac?.shelterRoute?.reachable).toBe(true);
    expect(marapiEvac?.shelterRoute?.geojson?.geometry.coordinates.length).toBeGreaterThanOrEqual(4);
  });

  it("menyediakan desa nyata OpenStreetMap di seluruh 48/48 wilayah nasional, merutekan dari desa Merapi, dan membersihkan label gempa/longsor", () => {
    const dataset = getNationalHotspotDataset();
    const allVillages = getAllNationalHotspotVillages();
    expect(allVillages.length).toBeGreaterThanOrEqual(250);

    for (const hs of dataset.hotspots) {
      const hsVillages = getNationalHotspotVillages(hs.id);
      expect(hsVillages.length, `${hs.id} (${hs.name}) harus memiliki minimal 1 desa OSM`).toBeGreaterThanOrEqual(1);
    }

    // Merapi villages route cleanly to a safe shelter and hospital, and appear in What-If + national shelters
    const merapiVillages = getNationalHotspotVillages("volcano_MER");
    expect(merapiVillages.length).toBeGreaterThanOrEqual(4);
    const firstMerapiVillage = merapiVillages[0];

    const nationalShelters = getNationalShelterCandidates();
    const merapiShelters = nationalShelters.filter((s) => s.hotspot_id === "volcano_MER");
    expect(merapiShelters.length).toBeGreaterThanOrEqual(2);
    expect(merapiShelters[0].linked_villages).toContain(firstMerapiVillage.name);

    const villageEvac = findHotspotEvacuationRoutes("volcano_MER", nationalShelters, [], {
      id: firstMerapiVillage.id,
      lat: firstMerapiVillage.lat,
      lng: firstMerapiVillage.lng,
      label: firstMerapiVillage.name,
    });
    expect(villageEvac?.shelterRoute?.reachable).toBe(true);
    expect(villageEvac?.shelterRoute?.origin_node).toBe(firstMerapiVillage.id);
    expect(villageEvac?.shelterRoute?.path_names[0]).toBe(firstMerapiVillage.name);

    // What-If on Merapi evaluates real OSM villages instead of generic hotspot center
    const bundle = scoreNationalHotspotFacilities(extractNationalHazards({}));
    const merapiWhatIf = simulateNationalHotspotWhatIf("volcano_MER", [], bundle.assets, nationalShelters);
    expect(merapiWhatIf?.human_impact.villages.map((v) => v.name)).toContain(firstMerapiVillage.name);

    // Clean formatted earthquake & disambiguated landslide labels (zero ALL-CAPS duplicated codes!)
    const quakeHotspots = bundle.hotspots.filter((h) => h.hazard_type === "quake" || h.hazard_type === "tsunami");
    for (const q of quakeHotspots) {
      expect(q.name).not.toMatch(/MALUKUBRTDAYA|SERAMBAGIANTIMUR|KEBARMANOKWARI/);
      expect(q.status_text).not.toContain(q.name);
    }
    const uniqueNames = new Set(bundle.hotspots.map((h) => h.name));
    expect(uniqueNames.size).toBe(bundle.hotspots.length);

    // Tab Observasi harus langsung berpindah ke Gerakan Tanah Bungbulang (bukan tetap di Gunung Semeru)
    const bungbulangHtml = renderToStaticMarkup(
      createElement(PoskoEvidence, {
        overview: {
          status: { payload: statusFixture, released_at: "2026-12-13", fetched_at: "2026-12-14T02:55:00Z", is_stale: false },
          var: { payload: varFixture, released_at: "2026-12-13", fetched_at: "2026-12-14T02:55:00Z", is_stale: false },
          ground_movement_list: { payload: gmListFixture, released_at: "2026-10-21", fetched_at: "2026-12-14T02:55:00Z", is_stale: false },
        },
        overviewMeta: null,
        activeHotspot: {
          id: "landslide_734c0964",
          code: null,
          name: "Gerakan Tanah Bungbulang, Kab. Garut, Jawa Barat",
          hazard_type: "landslide",
          severity_level: 2,
          status_text: "Gerakan Tanah · Kab. Garut, Jawa Barat",
          lat: -7.444887,
          lng: 107.620999,
          facility_count: 17,
          p1_count: 3,
          p2_count: 14,
          p3_count: 0,
          official_recommendation: null,
        },
      }),
    );
    expect(bungbulangHtml).toContain("Bungbulang");
    expect(bungbulangHtml).toContain("Gerakan Tanah / Longsor");
    expect(bungbulangHtml).toContain("magma.esdm.go.id");
    expect(bungbulangHtml).not.toContain("Gunung Semeru");
  });
});
