import rawHotspotDataset from "../../data/national-hotspot-facilities.json";
import type {
  AssetSector,
  NationalHotspotSummary,
  PriorityAssetItem,
} from "@/components/types";
import { normalizeIndonesianRegionText } from "./format";
import {
  haversineKmPure,
  type NationalEarthquakeItem,
  type NationalGroundMovementItem,
  type NationalHazardsSnapshot,
  type NationalVolcanoItem,
} from "./national-hazards";
import { classifyPriority, computeMinLogistics, isVonaActive } from "./scoring-engine";

export const OSM_SOURCE_LABEL = "OpenStreetMap (ODbL 1.0)";

export interface RawHotspotRecord {
  id: string;
  code: string | null;
  name: string;
  hazard_type: "volcano" | "quake" | "tsunami" | "landslide";
  severity_level: number;
  status_text: string;
  lat: number;
  lng: number;
  facility_count: number;
}

export interface RawHotspotFacilityRecord {
  asset_id: string;
  osm_id: string;
  name: string;
  sector: AssetSector;
  facility_type:
    | "hospital"
    | "clinic"
    | "major_bridge"
    | "secondary_bridge"
    | "substation"
    | "assembly_point"
    | "school_shelter"
    | string;
  lat: number;
  lng: number;
  hotspot_id: string;
  hotspot_code: string | null;
  hotspot_name: string;
  hotspot_hazard_type: "volcano" | "quake" | "tsunami" | "landslide";
  hotspot_severity_level: number;
  distance_to_hotspot_km: number;
}

export interface NationalHotspotDataset {
  generated_at: string;
  source: string;
  source_attribution: string;
  radius_km: number;
  hotspot_queried_count: number;
  hotspot_covered_count: number;
  facility_count: number;
  hotspots: RawHotspotRecord[];
  facilities: RawHotspotFacilityRecord[];
}

export interface ScoredNationalHotspotBundle {
  assets: PriorityAssetItem[];
  hotspots: NationalHotspotSummary[];
  source: string;
  generatedAt: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function severityScore(
  hazardType: "volcano" | "quake" | "tsunami" | "landslide",
  severityLevel: number,
  magnitude: number | null,
  tsunamiPotential: boolean,
): number {
  if (tsunamiPotential || hazardType === "tsunami" || severityLevel >= 4) return 30;
  if (severityLevel === 3 || (magnitude !== null && magnitude >= 6.0)) return 24;
  if (severityLevel === 2 || hazardType === "landslide" || (magnitude !== null && magnitude >= 5.0)) return 18;
  return 10;
}

function proximityScore(distanceKm: number): number {
  if (distanceKm <= 3.0) return 30;
  if (distanceKm <= 6.0) return 25;
  if (distanceKm <= 9.0) return 20;
  if (distanceKm <= 12.0) return 14;
  if (distanceKm <= 15.0) return 9;
  return 4;
}

/**
 * Bobot kritikalitas deterministik jenis fasilitas vital (RS & Jembatan Utama > Puskesmas/Gardu > Titik Kumpul).
 */
function facilityCriticalityScore(facilityType: string, sector: AssetSector): {
  total: number;
  infraWeight: number;
  serviceWeight: number;
  label: string;
} {
  switch (facilityType) {
    case "hospital":
      return { total: 35, infraWeight: 12, serviceWeight: 23, label: "Rumah Sakit rujukan (OSM)" };
    case "major_bridge":
      return { total: 33, infraWeight: 23, serviceWeight: 10, label: "Jembatan jalan utama/nasional (OSM)" };
    case "clinic":
      return { total: 25, infraWeight: 8, serviceWeight: 17, label: "Puskesmas / klinik kesehatan (OSM)" };
    case "secondary_bridge":
      return { total: 24, infraWeight: 17, serviceWeight: 7, label: "Jembatan jalan provinsi/sekunder (OSM)" };
    case "substation":
      return { total: 24, infraWeight: 18, serviceWeight: 6, label: "Gardu listrik / utilitas PLN (OSM)" };
    case "assembly_point":
      return { total: 16, infraWeight: 5, serviceWeight: 11, label: "Titik kumpul evakuasi (OSM)" };
    case "school_shelter":
      return { total: 13, infraWeight: 4, serviceWeight: 9, label: "Sekolah / titik evakuasi alternatif (OSM)" };
    default:
      if (sector === "health_facility") return { total: 25, infraWeight: 8, serviceWeight: 17, label: "Fasilitas kesehatan (OSM)" };
      if (sector === "pu_bridge") return { total: 26, infraWeight: 18, serviceWeight: 8, label: "Jembatan utama (OSM)" };
      if (sector === "pln_substation") return { total: 24, infraWeight: 18, serviceWeight: 6, label: "Gardu listrik (OSM)" };
      return { total: 15, infraWeight: 5, serviceWeight: 10, label: "Fasilitas evakuasi (OSM)" };
  }
}

function matchVolcano(hs: RawHotspotRecord, snapshot: NationalHazardsSnapshot | null): NationalVolcanoItem | null {
  if (!snapshot?.volcanoes.length) return null;
  if (hs.code) {
    const exact = snapshot.volcanoes.find((v) => v.code === hs.code);
    if (exact) return exact;
  }
  let best: { item: NationalVolcanoItem; dist: number } | null = null;
  for (const v of snapshot.volcanoes) {
    const dist = haversineKmPure(hs.lat, hs.lng, v.lat, v.lng);
    if (dist <= 20 && (!best || dist < best.dist)) best = { item: v, dist };
  }
  return best?.item ?? null;
}

function matchEarthquake(hs: RawHotspotRecord, snapshot: NationalHazardsSnapshot | null): NationalEarthquakeItem | null {
  if (!snapshot?.earthquakes.length) return null;
  const suffix = hs.id.replace(/^quake_/, "");
  const exact = snapshot.earthquakes.find((eq) => eq.id.startsWith(suffix));
  if (exact) return exact;
  let best: { item: NationalEarthquakeItem; dist: number } | null = null;
  for (const eq of snapshot.earthquakes) {
    if (eq.lat === null || eq.lng === null) continue;
    const dist = haversineKmPure(hs.lat, hs.lng, eq.lat, eq.lng);
    if (dist <= 30 && (!best || dist < best.dist)) best = { item: eq, dist };
  }
  return best?.item ?? null;
}

function matchGroundMovement(hs: RawHotspotRecord, snapshot: NationalHazardsSnapshot | null): NationalGroundMovementItem | null {
  if (!snapshot?.groundMovements.length) return null;
  const suffix = hs.id.replace(/^landslide_/, "");
  const exact = snapshot.groundMovements.find((gm) => gm.id.startsWith(suffix));
  if (exact) return exact;
  let best: { item: NationalGroundMovementItem; dist: number } | null = null;
  for (const gm of snapshot.groundMovements) {
    if (gm.lat === null || gm.lng === null) continue;
    const dist = haversineKmPure(hs.lat, hs.lng, gm.lat, gm.lng);
    if (dist <= 30 && (!best || dist < best.dist)) best = { item: gm, dist };
  }
  return best?.item ?? null;
}

function formatHotspotDisplayName(rawName: string, hazardType: "volcano" | "quake" | "tsunami" | "landslide"): string {
  if (hazardType === "landslide" && rawName.startsWith("Gerakan Tanah ")) {
    const place = normalizeIndonesianRegionText(rawName.slice("Gerakan Tanah ".length));
    return `Gerakan Tanah ${place}`;
  }
  if ((hazardType === "quake" || hazardType === "tsunami") && rawName === rawName.toUpperCase()) {
    return normalizeIndonesianRegionText(rawName);
  }
  return rawName;
}

export function getNationalHotspotDataset(): NationalHotspotDataset {
  return rawHotspotDataset as unknown as NationalHotspotDataset;
}

/**
 * Deterministic 0%-LLM scoring for pre-built OSM vital facilities within 15 km of active MAGMA hotspots
 * outside Koridor Semeru (`analysis_mode: "hazard_radius"`).
 * Zero runtime Overpass/network calls — reads only static pre-build JSON + cached MAGMA snapshot.
 */
export function scoreNationalHotspotFacilities(
  snapshot: NationalHazardsSnapshot | null,
  dataset: NationalHotspotDataset = getNationalHotspotDataset(),
): ScoredNationalHotspotBundle {
  const hotspotMetaById = new Map<
    string,
    {
      raw: RawHotspotRecord;
      hazardType: "volcano" | "quake" | "tsunami" | "landslide";
      severityLevel: number;
      statusText: string;
      lat: number;
      lng: number;
      magnitude: number | null;
      tsunamiPotential: boolean;
      vonaActive: boolean;
      venActive: boolean;
      recommendation: string | null;
    }
  >();

  for (const hs of dataset.hotspots) {
    let hazardType = hs.hazard_type;
    let severityLevel = hs.severity_level;
    let statusText = hs.status_text;
    let lat = hs.lat;
    let lng = hs.lng;
    let magnitude: number | null = null;
    let tsunamiPotential = hazardType === "tsunami";
    let vonaActive = false;
    let venActive = false;
    let recommendation: string | null = null;

    if (hs.hazard_type === "volcano") {
      const v = matchVolcano(hs, snapshot);
      if (v) {
        severityLevel = v.level;
        statusText = v.statusText;
        lat = v.lat;
        lng = v.lng;
        const codeUpper = (v.activeVona?.code ?? "").toUpperCase();
        vonaActive = isVonaActive(
          codeUpper === "RED" || codeUpper === "ORANGE" || codeUpper === "YELLOW" || codeUpper === "GREEN"
            ? codeUpper
            : null,
        );
        venActive = Boolean(v.activeVen);
        recommendation = v.recommendation ?? v.activeVen?.recommendation ?? null;
      }
    } else if (hs.hazard_type === "quake" || hs.hazard_type === "tsunami") {
      const eq = matchEarthquake(hs, snapshot);
      if (eq) {
        magnitude = eq.magnitude;
        tsunamiPotential = eq.tsunamiPotential;
        hazardType = eq.tsunamiPotential ? "tsunami" : "quake";
        severityLevel = eq.tsunamiPotential || (eq.magnitude !== null && eq.magnitude >= 6.5) ? 3 : 2;
        statusText = eq.tsunamiPotential
          ? `Gempa M ${eq.magnitude?.toFixed(1) ?? "—"} · Berpotensi Tsunami`
          : `Gempa M ${eq.magnitude?.toFixed(1) ?? "—"} · ${eq.location}`;
        if (eq.lat !== null && eq.lng !== null) {
          lat = eq.lat;
          lng = eq.lng;
        }
        recommendation = eq.recommendation ?? eq.description ?? null;
      }
    } else if (hs.hazard_type === "landslide") {
      const gm = matchGroundMovement(hs, snapshot);
      if (gm) {
        severityLevel = 2;
        statusText = `Gerakan Tanah · ${[gm.regency, gm.province].filter(Boolean).join(", ") || "PVMBG"}`;
        if (gm.lat !== null && gm.lng !== null) {
          lat = gm.lat;
          lng = gm.lng;
        }
        recommendation = gm.recommendation ?? gm.vulnerability ?? null;
      }
    }

    hotspotMetaById.set(hs.id, {
      raw: hs,
      hazardType,
      severityLevel,
      statusText,
      lat,
      lng,
      magnitude,
      tsunamiPotential,
      vonaActive,
      venActive,
      recommendation,
    });
  }

  const tierCounts = new Map<string, { total: number; p1: number; p2: number; p3: number }>();
  const scoredAssets: PriorityAssetItem[] = [];

  for (const fac of dataset.facilities) {
    const hsMeta = hotspotMetaById.get(fac.hotspot_id);
    const hazardType = hsMeta?.hazardType ?? fac.hotspot_hazard_type;
    const sevLevel = hsMeta?.severityLevel ?? fac.hotspot_severity_level;
    const refLat = hsMeta?.lat ?? fac.lat;
    const refLng = hsMeta?.lng ?? fac.lng;
    const distKm = hsMeta
      ? Number(haversineKmPure(fac.lat, fac.lng, refLat, refLng).toFixed(2))
      : fac.distance_to_hotspot_km;

    const p1Severity = clamp(
      severityScore(hazardType, sevLevel, hsMeta?.magnitude ?? null, hsMeta?.tsunamiPotential ?? false),
      0,
      30,
    );
    const proxPts = proximityScore(distKm);
    const vonaVenBonus = hsMeta?.vonaActive || hsMeta?.venActive ? 5 : 0;
    const p2Proximity = clamp(proxPts + vonaVenBonus, 0, 35);
    const crit = facilityCriticalityScore(fac.facility_type, fac.sector);
    const p3Criticality = clamp(crit.total, 0, 35);

    const totalScore = clamp(p1Severity + p2Proximity + p3Criticality, 0, 100);
    const { priority, priorityLabel } = classifyPriority(totalScore);

    const bucket = tierCounts.get(fac.hotspot_id) ?? { total: 0, p1: 0, p2: 0, p3: 0 };
    bucket.total++;
    if (priority === "P1") bucket.p1++;
    else if (priority === "P2") bucket.p2++;
    else bucket.p3++;
    tierCounts.set(fac.hotspot_id, bucket);

    scoredAssets.push({
      asset_id: fac.asset_id,
      name: fac.name,
      sector: fac.sector,
      lat: fac.lat,
      lng: fac.lng,
      inspection_status: "perlu_inspeksi",
      priority,
      priority_label: priorityLabel,
      total_score: totalScore,
      score_breakdown: {
        profile_my_location_max30: p1Severity,
        profile_detail: {
          volcano_indga: hazardType === "volcano" ? p1Severity : 0,
          lahar_advisory: 0,
          ground_movement: hazardType === "landslide" ? p1Severity : 0,
          earthquake_zone: hazardType === "quake" ? p1Severity : hazardType === "tsunami" ? Math.min(8, p1Severity) : 0,
          tsunami_zone: hazardType === "tsunami" ? p1Severity : 0,
        },
        exposure_magma_weather_max35: p2Proximity,
        exposure_detail: {
          volcano_activity_proximity: hazardType === "volcano" ? proxPts : 0,
          vona_ash_exposure: hsMeta?.vonaActive ? vonaVenBonus : 0,
          earthquake_tsunami_release: hazardType === "quake" || hazardType === "tsunami" ? proxPts : 0,
          weather_context_open_meteo: 0,
        },
        criticality_network_max35: p3Criticality,
        criticality_detail: {
          betweenness_networkx: crit.infraWeight,
          dependent_population: crit.serviceWeight,
          citizen_road_signals: 0,
          disruption_status_bonus: 0,
        },
      },
      hazard_profile_available: true,
      structural_vulnerability: `${crit.label} · ${distKm.toFixed(1)} km dari ${formatHotspotDisplayName(hsMeta?.raw.name ?? fac.hotspot_name, hazardType)}`,
      dependent_villages: [],
      dependent_pop: 0,
      max_detour_km: null,
      disconnected_villages: [],
      min_logistics: computeMinLogistics(0, Boolean(hsMeta?.vonaActive)),
      road_signals_count: 0,
      evidence_photo_url: null,
      field_photos: [],
      analysis_mode: "hazard_radius",
      facility_type: fac.facility_type,
      hotspot_id: fac.hotspot_id,
      hotspot_name: formatHotspotDisplayName(hsMeta?.raw.name ?? fac.hotspot_name, hazardType),
      hotspot_hazard_type: hazardType,
      hotspot_status_text: hsMeta?.statusText ?? `Level ${sevLevel}`,
      distance_to_hazard_km: distKm,
      official_recommendation: hsMeta?.recommendation ?? null,
      osm_source: dataset.source || OSM_SOURCE_LABEL,
    });
  }

  scoredAssets.sort((a, b) => {
    if (b.total_score !== a.total_score) return b.total_score - a.total_score;
    return (a.distance_to_hazard_km ?? 99) - (b.distance_to_hazard_km ?? 99);
  });

  const hotspots: NationalHotspotSummary[] = dataset.hotspots
    .map((hs) => {
      const hsMeta = hotspotMetaById.get(hs.id);
      const counts = tierCounts.get(hs.id) ?? { total: 0, p1: 0, p2: 0, p3: 0 };
      const hazardType = hsMeta?.hazardType ?? hs.hazard_type;
      return {
        id: hs.id,
        code: hs.code,
        name: formatHotspotDisplayName(hs.name, hazardType),
        hazard_type: hazardType,
        severity_level: hsMeta?.severityLevel ?? hs.severity_level,
        status_text: hsMeta?.statusText ?? hs.status_text,
        lat: hsMeta?.lat ?? hs.lat,
        lng: hsMeta?.lng ?? hs.lng,
        facility_count: counts.total,
        p1_count: counts.p1,
        p2_count: counts.p2,
        p3_count: counts.p3,
        official_recommendation: hsMeta?.recommendation ?? null,
      };
    })
    .filter((hs) => hs.facility_count > 0)
    .sort((a, b) => {
      if (b.severity_level !== a.severity_level) return b.severity_level - a.severity_level;
      if (b.p1_count !== a.p1_count) return b.p1_count - a.p1_count;
      return b.facility_count - a.facility_count;
    });

  return {
    assets: scoredAssets,
    hotspots,
    source: dataset.source || OSM_SOURCE_LABEL,
    generatedAt: dataset.generated_at,
  };
}
