import { describe, expect, it, vi } from "vitest";
import semeruAssetsDoc from "../data/semeru_assets.json";
import varFixture from "../data/fixtures/var.json";
import venFixture from "../data/fixtures/ven.json";
import vonaFixture from "../data/fixtures/vona.json";
import earthquakeFixture from "../data/fixtures/earthquake_tsunami.json";
import {
  analyzeBridgeCut,
  checkLocalHazardZone,
  findSafeRoute,
  findVillageSafeRoute,
  haversineKm,
  type AssetSector,
} from "../src/lib/graph-engine";
import {
  computeMinLogistics,
  extractHazardContextFromMagma,
  scoreAllAssets,
  scoreAssetPriority,
  type ScoringAssetInput,
} from "../src/lib/scoring-engine";

function toScoringInputs(): ScoringAssetInput[] {
  return semeruAssetsDoc.assets.map((a) => ({
    assetId: a.asset_id,
    name: a.name,
    sector: a.sector as AssetSector,
    lat: a.lat,
    lng: a.lng,
    betweennessScore: a.betweenness_score,
    structuralVulnerability: a.structural_vulnerability,
    dependentVillages: a.dependent_villages,
    dependentPop: a.dependent_pop,
    inspectionStatus: "perlu_inspeksi",
    roadSignalsCount: 0,
    hazardProfile: {
      volcanoIndga: a.hazard_profile.volcano_indga,
      hasLaharAdvisory: a.hazard_profile.has_lahar_advisory,
      groundMovementRisk: a.hazard_profile.ground_movement_risk,
      earthquakeRisk: a.hazard_profile.earthquake_risk,
      tsunamiRisk: a.hazard_profile.tsunami_risk,
    },
  }));
}

describe("Pre-built Semeru NetworkX Dataset", () => {
  it("contains 35-45 real vital assets across all 4 required sectors with structural_vulnerability default", () => {
    expect(semeruAssetsDoc.assets.length).toBeGreaterThanOrEqual(35);
    expect(semeruAssetsDoc.assets.length).toBeLessThanOrEqual(45);

    const sectors = new Set(semeruAssetsDoc.assets.map((a) => a.sector));
    expect(sectors).toEqual(new Set(["pu_bridge", "health_facility", "pln_substation", "rail_airport"]));

    const ids = new Set(semeruAssetsDoc.assets.map((a) => a.asset_id));
    for (const requiredId of [
      "bridge_gladak_perak",
      "bridge_besuk_kobokan",
      "road_piket_nol",
      "rsud_haryoto_lumajang",
      "puskesmas_pronojiwo",
      "puskesmas_candipuro",
      "puskesmas_pasirian",
      "gi_pln_lumajang",
      "stasiun_kai_klakah",
      "bandara_abdulrachman_saleh",
    ]) {
      expect(ids.has(requiredId)).toBe(true);
    }

    for (const asset of semeruAssetsDoc.assets) {
      expect(asset.structural_vulnerability).toBe("belum_diisi_pu");
      expect(asset.betweenness_score).toBeGreaterThanOrEqual(0);
      expect(asset.betweenness_score).toBeLessThanOrEqual(1);
    }

    // Core Semeru corridor assets (Gladak Perak & Piket Nol) must never show KRB 0 / Lahar 0
    for (const coreId of ["bridge_gladak_perak", "road_piket_nol", "bridge_besuk_kobokan"]) {
      const core = semeruAssetsDoc.assets.find((a) => a.asset_id === coreId);
      expect(core).toBeDefined();
      expect(core!.hazard_profile.volcano_indga).toBeGreaterThanOrEqual(2);
      expect(core!.hazard_profile.has_lahar_advisory).toBe(1);
    }
  });
});

describe("Runtime TypeScript Graph Engine", () => {
  it("routes Pronojiwo to RSUD dr. Haryoto Lumajang through Gladak Perak under normal conditions", () => {
    const baseline = findSafeRoute("village_pronojiwo", ["asset_rsud_haryoto_lumajang"]);
    expect(baseline.reachable).toBe(true);
    expect(baseline.pathNodes).toContain("asset_bridge_gladak_perak");
    expect(baseline.pathNodes).not.toContain("asset_bridge_besuk_kobokan");
    expect(baseline.usedLaharPath).toBe(false);
    expect(baseline.distanceKm).toBeGreaterThan(30);
    expect(baseline.distanceKm).toBeLessThan(65);
    expect(baseline.geojson.geometry.type).toBe("LineString");
    expect(baseline.geojson.geometry.coordinates.length).toBeGreaterThan(baseline.pathNodes.length * 3);
  });

  it("allows escaping from a lahar-flagged origin bridge while still blocking transit across it", () => {
    const blocked = new Set(["bridge_gladak_perak"]);
    const escape = findSafeRoute(
      "asset_bridge_gladak_perak",
      ["asset_puskesmas_pronojiwo", "asset_puskesmas_candipuro"],
      blocked,
    );
    expect(escape.reachable).toBe(true);
    expect(escape.targetNode).toBe("asset_puskesmas_pronojiwo");
    expect(escape.coordinates.length).toBeGreaterThan(escape.pathNodes.length * 3);

    // Transit from Pronojiwo to Sumberwuluh/Lumajang must still strictly avoid Gladak Perak
    const transit = findSafeRoute("village_pronojiwo", ["asset_puskesmas_candipuro"], blocked);
    expect(transit.reachable).toBe(true);
    expect(transit.pathNodes).not.toContain("asset_bridge_gladak_perak");
  });

  it("proves cutting bridge_gladak_perak isolates Pronojiwo & Supiturang and yields a safe detour route avoiding lahar", () => {
    const analysis = analyzeBridgeCut(["bridge_gladak_perak"]);

    expect(analysis.isolatedVillages).toContain("Pronojiwo");
    expect(analysis.isolatedVillages).toContain("Supiturang");
    expect(analysis.totalIsolatedPop).toBeGreaterThan(15_000);
    expect(analysis.maxDetourDeltaKm).toBeGreaterThan(80);

    const pronojiwo = analysis.villageImpacts.find((v) => v.villageName === "Pronojiwo");
    const supiturang = analysis.villageImpacts.find((v) => v.villageName === "Supiturang");
    expect(pronojiwo).toBeDefined();
    expect(supiturang).toBeDefined();

    // Corridor-isolated from Lumajang with an alternate northern detour route
    expect(pronojiwo!.isIsolated).toBe(true);
    expect(pronojiwo!.detourToPrimaryHub.reachable).toBe(true);
    expect(pronojiwo!.detourToPrimaryHub.pathNodes).not.toContain("asset_bridge_gladak_perak");
    expect(pronojiwo!.detourToPrimaryHub.pathNodes).not.toContain("asset_bridge_besuk_kobokan");
    expect(pronojiwo!.detourToPrimaryHub.pathNodes).toContain("asset_corridor_north_probolinggo");
    expect(pronojiwo!.detourToPrimaryHub.distanceKm).toBeGreaterThan(pronojiwo!.baselinePrimaryKm + 80);

    // Nearest regional hospital evacuation reroutes safely westward into Malang (RSU Pindad Turen)
    expect(pronojiwo!.nearestHospitalRoute.reachable).toBe(true);
    expect(pronojiwo!.nearestHospitalRoute.targetNode).toBe("asset_rs_pindad_turen");
    expect(pronojiwo!.nearestHospitalRoute.pathNodes).not.toContain("asset_bridge_gladak_perak");

    // Supiturang never gets routed through the active Curah Kobokan lahar path
    expect(supiturang!.isIsolated).toBe(true);
    expect(supiturang!.detourToPrimaryHub.reachable).toBe(true);
    expect(supiturang!.detourToPrimaryHub.usedLaharPath).toBe(false);
    expect(supiturang!.detourToPrimaryHub.pathNodes).not.toContain("asset_bridge_besuk_kobokan");
  });

  it("strictly disconnects Pronojiwo/Supiturang when both Gladak Perak and Kali Glidik II are severed, and Jugosari when Regoyo is cut", () => {
    const dualCut = analyzeBridgeCut(["bridge_gladak_perak", "bridge_tempursari"]);
    expect(dualCut.strictlyDisconnectedVillages).toContain("Pronojiwo");
    expect(dualCut.strictlyDisconnectedVillages).toContain("Supiturang");

    const pronojiwo = dualCut.villageImpacts.find((v) => v.villageName === "Pronojiwo")!;
    expect(pronojiwo.isolationStatus).toBe("strictly_disconnected");
    expect(pronojiwo.detourToPrimaryHub.reachable).toBe(false);
    expect(pronojiwo.nearestHospitalRoute.reachable).toBe(false);

    const regoyoCut = analyzeBridgeCut(["bridge_regoyo"]);
    expect(regoyoCut.strictlyDisconnectedVillages).toContain("Jugosari");
  });

  it("supports public village rerouting when a citizen reports a cut corridor", () => {
    const reroute = findVillageSafeRoute("Pronojiwo", ["bridge_gladak_perak"]);
    expect(reroute).not.toBeNull();
    expect(reroute!.corridorDisrupted).toBe(true);
    expect(reroute!.alternateEvacuationRoute.reachable).toBe(true);
    expect(reroute!.alternateEvacuationRoute.pathNodes).not.toContain("asset_bridge_gladak_perak");
  });

  it("performs checkLocalHazardZone 100% locally without calling fetch", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      // Gladak Perak / Piket Nol real OSM corridor coordinate -> inside local hazard zones
      const inZone = checkLocalHazardZone(-8.181508, 113.019303);
      expect(inZone.inHazardZone).toBe(true);
      expect(inZone.matchedZones.length).toBeGreaterThanOrEqual(1);
      expect(inZone.escapeRoute).not.toBeNull();
      expect(inZone.escapeRoute!.reachable).toBe(true);

      // Safe corridors (Kota Lumajang, Pronojiwo evacuation hub, Tempursari) -> outside local KRB/lahar zones
      const safeCity = checkLocalHazardZone(-8.121899, 113.226978);
      expect(safeCity.inHazardZone).toBe(false);
      expect(safeCity.matchedZones).toHaveLength(0);
      expect(safeCity.escapeRoute).toBeNull();

      const safePronojiwo = checkLocalHazardZone(-8.21166, 112.942049);
      expect(safePronojiwo.inHazardZone).toBe(false);

      const safeTempursari = checkLocalHazardZone(-8.291001, 112.972762);
      expect(safeTempursari.inHazardZone).toBe(false);

      // Zero outbound HTTP calls guaranteed (AGENTS.md A.4)
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(haversineKm(-8.108, 112.92, -8.181508, 113.019303)).toBeGreaterThan(10);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("Scoring Engine & Deterministic Auto-Logistics", () => {
  it("computes Sphere-based minimum logistics deterministically with VONA-gated masks", () => {
    const noVona = computeMinLogistics(1000, false);
    expect(noVona.air_bersih_liter_per_hari).toBe(15_000);
    expect(noVona.masker_abu_vulkanik).toBe(0);
    expect(noVona.estimasi_kapasitas_posko).toBe(300);
    expect(noVona.catatan).toContain("INALOGPAL");

    const withVona = computeMinLogistics(1000, true);
    expect(withVona.masker_abu_vulkanik).toBe(2_000);

    const clamped = computeMinLogistics(-25, true);
    expect(clamped.air_bersih_liter_per_hari).toBe(0);
    expect(clamped.masker_abu_vulkanik).toBe(0);
    expect(clamped.estimasi_kapasitas_posko).toBe(0);
  });

  it("ranks Semeru corridor assets into P1/P2/P3 transparently using real MAGMA fixtures", () => {
    const context = extractHazardContextFromMagma(
      {
        varRaw: varFixture,
        venRaw: venFixture,
        vonaRaw: vonaFixture,
        earthquakeRaw: earthquakeFixture,
      },
      { rainMm1h: 12.5, windSpeedKmh: 18, windDirDeg: 180, pm25: 42, pm10: 78 },
    );
    expect(context.volcanoStatusLevel).toBe(3);
    expect(context.venActive).toBe(true);
    expect(context.vonaColor).toBe("ORANGE");

    const scored = scoreAllAssets(toScoringInputs(), context);
    expect(scored.length).toBe(semeruAssetsDoc.assets.length);

    // Every score matches its transparent breakdown sum and avoids structural damage wording
    for (const item of scored) {
      const sum =
        item.scoreBreakdown.profile_my_location_max30 +
        item.scoreBreakdown.exposure_magma_weather_max35 +
        item.scoreBreakdown.criticality_network_max35;
      expect(item.totalScore).toBe(Math.min(100, sum));
      expect(item.priorityLabel).not.toMatch(/kerusakan fisik/i);
    }

    // Gladak Perak must emerge as P1 operational priority under active Semeru Level III + rain
    const gladak = scored.find((s) => s.assetId === "bridge_gladak_perak");
    expect(gladak).toBeDefined();
    expect(gladak!.priority).toBe("P1");
    expect(gladak!.totalScore).toBeGreaterThanOrEqual(70);
    expect(gladak!.minLogistics.masker_abu_vulkanik).toBe(gladak!.dependentPop * 2);
  });

  it("elevates Bandara Abdulrachman Saleh under VONA RED westward and boosts score on citizen signals", () => {
    const assets = toScoringInputs();
    const airport = assets.find((a) => a.assetId === "bandara_abdulrachman_saleh")!;

    const baselineAirport = scoreAssetPriority(airport, {
      volcanoStatusLevel: 2,
      vonaColor: "GREEN",
      weather: null,
    });
    const vonaRedWestAirport = scoreAssetPriority(airport, {
      volcanoStatusLevel: 3,
      venActive: true,
      vonaColor: "RED",
      vonaAshDirection: "northwest",
      weather: { rainMm1h: 0, windSpeedKmh: 28, windDirDeg: 315, pm25: 65, pm10: 120 },
    });

    expect(vonaRedWestAirport.totalScore).toBeGreaterThan(baselineAirport.totalScore + 10);
    expect(vonaRedWestAirport.scoreBreakdown.exposure_detail.vona_ash_exposure).toBeGreaterThanOrEqual(10);

    const gladak = assets.find((a) => a.assetId === "bridge_gladak_perak")!;
    const quiet = scoreAssetPriority(gladak, { volcanoStatusLevel: 3 });
    const reported = scoreAssetPriority(
      { ...gladak, roadSignalsCount: 3, inspectionStatus: "ditutup" },
      { volcanoStatusLevel: 3 },
    );
    expect(reported.totalScore).toBeGreaterThan(quiet.totalScore);
  });
});
