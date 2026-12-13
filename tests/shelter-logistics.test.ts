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
import { PoskoPanel } from "../src/components/PoskoPanel";
import { ShelterLogisticsPanel } from "../src/components/ShelterLogisticsPanel";
import type { ShelterItem } from "../src/components/types";

const GRAPH_NODE_IDS = new Set(Object.keys(semeruGraph.nodes));

const SEMERU_TARGETS: ShelterRoutingInput[] = getBaseSemeruShelters();

describe("Dataset Titik Pengungsian Aman (Koridor Semeru & Nasional)", () => {
  it("semua 6 titik pengungsian Semeru berada di luar seluruh zona KRB III / alur lahar dan terhubung ke graf", () => {
    expect(semeruSheltersRaw.shelters.length).toBeGreaterThanOrEqual(5);
    for (const shelter of semeruSheltersRaw.shelters) {
      const check = checkLocalHazardZone(shelter.lat, shelter.lng);
      expect(check.inHazardZone, `${shelter.name} tidak boleh berada di dalam zona bahaya`).toBe(false);
      expect(GRAPH_NODE_IDS.has(shelter.graph_node_id), `${shelter.graph_node_id} harus ada di semeru_graph.json`).toBe(true);
      expect(shelter.capacity).toBeGreaterThan(0);
      expect(shelter.current_evacuees).toBeLessThanOrEqual(shelter.capacity);
    }
  });

  it("menyediakan kandidat titik kumpul aman nasional dari dataset fasilitas OSM", () => {
    const national = getNationalShelterCandidates();
    expect(national.length).toBeGreaterThan(0);
    for (const item of national) {
      expect(item.scope).toBe("national");
      expect(item.hotspot_id).toBeTruthy();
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
    expect(actual.evacueeBasisLabel).toContain("Aktual Posko");
    expect(actual.evacueeCount).toBe(1200);
    expect(actual.coreItems.find((i) => i.key === "clean_water")?.quantity).toBe(1200 * 15 * 3);
    expect(actual.coreItems.find((i) => i.key === "food_rations")?.quantity).toBe(1200 * 3 * 3);
    expect(actual.coreItems.find((i) => i.key === "shelter_space")?.quantity).toBe(240);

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
    expect(publicHtml).toContain("Estimasi Standar Sphere");
    expect(publicHtml).toContain("Login Petugas");
    expect(publicHtml).not.toContain("Simpan Data Pengungsian");
    expect(publicHtml).not.toContain('type="file"');

    const officerHtml = renderToStaticMarkup(
      createElement(ShelterLogisticsPanel, {
        shelters,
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

    expect(officerHtml).toContain("Simpan Data Pengungsian");
    expect(officerHtml).not.toContain('type="file"');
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
