import { z } from "zod";
import { ApiError, assetId, empty, handle, json, query, simulationBanner } from "@/lib/api-input";
import { analyzeBridgeCut, checkLocalHazardZone, getHazardZonesData } from "@/lib/graph-engine";
import { buildWhatIfNarrative, resolveScenarioHazardType } from "@/lib/hazard-profiles";
import { findDynamicCachedAreaByHotspotId, scoreDynamicHydratedFacilities } from "@/lib/dynamic-hydration";
import { computeDisasterLogistics, type LogisticsDurationDays } from "@/lib/logistics-engine";
import { magmaResponse } from "@/lib/magma-response";
import { classifyPriority, computeMinLogistics } from "@/lib/scoring-engine";
import { scoreNationalHotspotFacilities } from "@/lib/national-facilities";
import { getNationalHotspotFacilities, getNationalHotspotRecord, simulateNationalHotspotWhatIf } from "@/lib/national-routing";
import { corridorAssetIds, impactOutput, logisticsForImpact, operationsContext, priorityAssets, routeOutput, routingBlocks } from "@/lib/operations";
import { listNationalShelters } from "@/lib/shelter-store";

const input = z.strictObject({
  scenario: z.enum([
    "bridge_cut",
    "vona_red_west",
    "quake_m65",
    "tsunami_coastal",
    "landslide_piket_nol",
    "zone_entry_semeru",
  ]),
  cut_asset_ids: z.array(assetId).max(10).default([]),
  hotspot_id: z.string().trim().min(1).max(80).regex(/^[a-z0-9_-]+$/i).optional(),
  duration_days: z.union([z.literal(1), z.literal(3), z.literal(7), z.literal(14)]).default(3),
});

export async function POST(request: Request) {
  return handle(async () => {
    query(request, empty);
    const { scenario, cut_asset_ids, hotspot_id, duration_days } = await json(request, input);
    if (new Set(cut_asset_ids).size !== cut_asset_ids.length) throw new ApiError(400, "Aset simulasi tidak boleh ganda.");
    const durationDays: LogisticsDurationDays = duration_days;

    // National hotspot What-If simulation (equal 4-disaster What-If for ANY region nationwide!)
    if (hotspot_id && hotspot_id !== "volcano_SMR") {
      const hotspot = getNationalHotspotRecord(hotspot_id);
      if (!hotspot) {
        // Also support dynamically hydrated regions (dyn_*) from /api/area/hydrate!
        const dynArea = hotspot_id.startsWith("dyn_")
          ? await findDynamicCachedAreaByHotspotId(hotspot_id)
          : null;
        if (!dynArea) throw new ApiError(404, "Wilayah simulasi tidak ditemukan pada dataset nasional.");

        const { official } = await operationsContext();
        const hazardType = resolveScenarioHazardType(scenario, "quake");
        const dynHazard = hazardType === "earthquake" ? "quake" : hazardType;
        const cutSet = new Set(cut_asset_ids);
        const baseScored = scoreDynamicHydratedFacilities(dynArea.facilities, hotspot_id, {
          label: dynArea.label,
          hazardType: dynHazard,
          severityLevel: scenario === "tsunami_coastal" || scenario === "quake_m65" ? 4 : 3,
        });
        const simulatedAssets = baseScored
          .map((asset) => {
            const isCut = cutSet.has(asset.asset_id);
            const bonus = isCut ? 18 : asset.sector === "health_facility" || asset.sector === "pu_bridge" ? 14 : 8;
            const total = Math.min(100, asset.total_score + bonus);
            const tier = classifyPriority(total);
            return {
              ...asset,
              total_score: total,
              priority: tier.priority,
              priority_label: tier.priorityLabel,
              inspection_status: isCut ? ("ditutup" as const) : asset.inspection_status,
            };
          })
          .sort((a, b) => b.total_score - a.total_score || a.name.localeCompare(b.name));

        const affectedPop = scenario === "tsunami_coastal" ? 12_000 : scenario === "quake_m65" ? 10_500 : 7_500;
        const logisticsPlan = computeDisasterLogistics({
          hazardType,
          affectedPopulation: affectedPop,
          durationDays,
          vonaActive: scenario === "vona_red_west" || hazardType === "volcano",
        });
        const cutLabels = [...cutSet].map((id) => simulatedAssets.find((a) => a.asset_id === id)?.name ?? id);
        const narrative = buildWhatIfNarrative({
          scenario,
          hazardType,
          regionName: dynArea.label,
          cutLabels,
          topAssetName: simulatedAssets[0]?.name ?? null,
          p1Count: simulatedAssets.filter((a) => a.priority === "P1").length,
          disconnectedCount: 0,
          affectedCount: affectedPop,
          maxDetourKm: cutSet.size > 0 ? 6.5 : 0,
        });

        return magmaResponse(
          {
            scenario,
            hotspot_id,
            hazard_type: hazardType,
            region_name: dynArea.label,
            analysis_mode: "hazard_radius",
            scenario_label: narrative.scenarioLabel,
            scenario_summary: narrative.summary,
            action_checklist: narrative.checklist,
            simulation_banner: simulationBanner,
            cut_asset_ids: [...cutSet],
            assets: simulatedAssets,
            human_impact: {
              affected_villages: [dynArea.label],
              strictly_disconnected_villages: [],
              isolated_population_estimate: affectedPop,
              max_detour_km: cutSet.size > 0 ? 6.5 : 0,
              villages: dynArea.shelters.map((s) => ({
                name: s.name,
                status: cutSet.size > 0 ? ("detour_minor" as const) : ("normal" as const),
                primary_route: null,
                evacuation_route: null,
              })),
            },
            min_logistics: computeMinLogistics(affectedPop, hazardType === "volcano"),
            logistics_plan: logisticsPlan,
            primary_sim_route: null,
            zone_entry: null,
          },
          { ...official.meta, simulation: true },
        );
      }
      const validIds = new Set(getNationalHotspotFacilities(hotspot_id).map((f) => f.asset_id));
      if (cut_asset_ids.some((id) => !validIds.has(id))) {
        throw new ApiError(404, "Ruas simulasi tidak ada pada wilayah bencana ini.");
      }

      const [{ official }, nationalShelters] = await Promise.all([
        operationsContext(),
        listNationalShelters(),
      ]);
      const scoredBundle = scoreNationalHotspotFacilities(official.nationalHazards);
      const sim = simulateNationalHotspotWhatIf(
        hotspot_id,
        cut_asset_ids,
        scoredBundle.assets,
        nationalShelters,
        scenario,
        durationDays,
      );
      if (!sim) throw new ApiError(404, "Simulasi wilayah tidak tersedia.");

      return magmaResponse(
        {
          scenario,
          hotspot_id,
          hazard_type: sim.hazard_type,
          region_name: sim.region_name,
          analysis_mode: sim.analysis_mode,
          scenario_label: sim.scenario_label,
          scenario_summary: sim.scenario_summary,
          action_checklist: sim.action_checklist,
          simulation_banner: simulationBanner,
          cut_asset_ids: sim.cut_asset_ids,
          assets: sim.assets,
          human_impact: sim.human_impact,
          min_logistics: sim.min_logistics,
          logistics_plan: sim.logistics_plan,
          primary_sim_route: sim.primary_sim_route,
          zone_entry: sim.zone_entry,
        },
        { ...official.meta, simulation: true },
      );
    }

    // Koridor Semeru–Lumajang–Malang full-graph 4-disaster What-If (100% backward-compatible with all existing tests)
    if (cut_asset_ids.some((id) => !corridorAssetIds.has(id))) throw new ApiError(404, "Ruas simulasi tidak ada pada graf koridor.");
    const { official, context, rows } = await operationsContext();
    const defaultCuts =
      scenario === "bridge_cut" && !cut_asset_ids.length
        ? ["bridge_gladak_perak"]
        : scenario === "landslide_piket_nol" && !cut_asset_ids.length
          ? ["road_piket_nol"]
          : scenario === "tsunami_coastal" && !cut_asset_ids.length
            ? ["bridge_tempursari"]
            : cut_asset_ids;
    const cuts = new Set(defaultCuts);
    const edited = rows.map((row) => (cuts.has(row.assetId) ? { ...row, inspectionStatus: "ditutup" as const } : row));
    const blocked = new Set([...routingBlocks(edited), ...cuts]);
    if (scenario === "vona_red_west") Object.assign(context, { vonaColor: "RED", vonaAshDirection: "west" });
    if (scenario === "quake_m65") Object.assign(context, { earthquakeMagnitude: 6.5, earthquakeLat: -8.45, earthquakeLng: 112.95, tsunamiPotential: false });
    if (scenario === "tsunami_coastal") Object.assign(context, { earthquakeMagnitude: 7.2, earthquakeLat: -8.65, earthquakeLng: 113.05, tsunamiPotential: true });
    if (scenario === "landslide_piket_nol") {
      Object.assign(context, {
        groundMovementAlertActive: true,
        weather: {
          rainMm1h: Math.max(context.weather?.rainMm1h ?? 0, 22),
          windSpeedKmh: context.weather?.windSpeedKmh ?? 18,
          windDirDeg: context.weather?.windDirDeg ?? 180,
          pm25: context.weather?.pm25 ?? 25,
          pm10: context.weather?.pm10 ?? 40,
        },
      });
    }
    const zone = getHazardZonesData().zones.find((entry) => entry.id === "zone_besuk_kobokan_lower_gladak")!;
    const check = scenario === "zone_entry_semeru" ? checkLocalHazardZone(zone.centerLat, zone.centerLng, blocked) : null;
    const impact = analyzeBridgeCut(blocked);
    const scoredAssets = priorityAssets(edited, context);
    const impactRes = impactOutput(impact);
    const hazardType = resolveScenarioHazardType(scenario, "volcano");
    const regionName = "Koridor Gunung Semeru (Lumajang–Malang)";

    // Affected population for simulation logistics (if no village disconnected by non-cut scenario like VONA/Quake, use affected villages baseline)
    const simAffectedPop =
      impactRes.isolated_population_estimate > 0
        ? impactRes.isolated_population_estimate
        : scenario === "tsunami_coastal"
          ? 20_990
          : scenario === "quake_m65"
            ? 24_500
            : scenario === "vona_red_west"
              ? 18_200
              : 14_800;

    const logisticsPlan = computeDisasterLogistics({
      hazardType,
      affectedPopulation: simAffectedPop,
      durationDays,
      vonaActive: scenario === "vona_red_west" || hazardType === "volcano",
    });

    const cutLabels = [...cuts].map((id) => rows.find((r) => r.assetId === id)?.name ?? id);
    const p1Count = scoredAssets.filter((a) => a.priority === "P1").length;
    const narrative = buildWhatIfNarrative({
      scenario,
      hazardType,
      regionName,
      cutLabels,
      topAssetName: scoredAssets[0]?.name ?? null,
      p1Count,
      disconnectedCount: impactRes.strictly_disconnected_villages.length,
      affectedCount: simAffectedPop,
      maxDetourKm: impactRes.max_detour_km,
    });

    const checkRoute = check ? routeOutput(check.escapeRoute) : null;
    const firstImpactedVillageRoute =
      impactRes.villages.find((v) => v.status !== "normal" && v.evacuation_route?.reachable)?.evacuation_route ??
      impactRes.villages.find((v) => v.status !== "normal" && v.primary_route?.reachable)?.primary_route ??
      impactRes.villages.find((v) => v.evacuation_route?.reachable)?.evacuation_route ??
      null;

    return magmaResponse(
      {
        scenario,
        hotspot_id: "volcano_SMR",
        hazard_type: hazardType,
        region_name: regionName,
        analysis_mode: "full_graph",
        scenario_label: narrative.scenarioLabel,
        scenario_summary: narrative.summary,
        action_checklist: narrative.checklist,
        simulation_banner: simulationBanner,
        cut_asset_ids: [...cuts],
        assets: scoredAssets,
        human_impact: impactRes,
        min_logistics: logisticsForImpact(impact, context),
        logistics_plan: logisticsPlan,
        primary_sim_route: checkRoute ?? firstImpactedVillageRoute,
        zone_entry: check && {
          in_hazard_zone: check.inHazardZone,
          matched_zones: check.matchedZones,
          escape_route: checkRoute,
        },
      },
      { ...official.meta, simulation: true },
    );
  }, { simulation: true });
}
