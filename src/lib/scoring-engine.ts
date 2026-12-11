import { checkLocalHazardZone, haversineKm, type AssetSector } from "./graph-engine";

export type PriorityTier = "P1" | "P2" | "P3";
export type InspectionStatus = "perlu_inspeksi" | "aman" | "ditutup";
export type VonaColorCode = "GREEN" | "YELLOW" | "ORANGE" | "RED" | null;

export interface AssetHazardProfileInput {
  volcanoIndga: number;
  hasLaharAdvisory: number;
  groundMovementRisk: string;
  earthquakeRisk: string;
  tsunamiRisk: string;
}

export interface ScoringAssetInput {
  assetId: string;
  name: string;
  sector: AssetSector;
  lat: number;
  lng: number;
  betweennessScore: number;
  structuralVulnerability: string;
  dependentVillages: string[];
  dependentPop: number;
  inspectionStatus: InspectionStatus;
  roadSignalsCount?: number;
  hazardProfile: AssetHazardProfileInput;
}

export interface WeatherContextInput {
  rainMm1h: number;
  windSpeedKmh: number;
  windDirDeg: number;
  pm25: number;
  pm10: number;
}

export interface LiveHazardContext {
  volcanoStatusLevel: number; // 1 (Normal) .. 4 (Awas)
  volcanoLat?: number;
  volcanoLng?: number;
  venActive?: boolean;
  vonaColor?: VonaColorCode;
  vonaAshDirection?: string | null; // e.g. "south", "west", "northwest"
  earthquakeMagnitude?: number | null;
  earthquakeLat?: number | null;
  earthquakeLng?: number | null;
  tsunamiPotential?: boolean;
  groundMovementAlertActive?: boolean;
  weather?: WeatherContextInput | null;
}

export interface ScoreBreakdown {
  profile_my_location_max30: number;
  profile_detail: {
    volcano_indga: number;
    lahar_advisory: number;
    ground_movement: number;
    earthquake_zone: number;
    tsunami_zone: number;
  };
  exposure_magma_weather_max35: number;
  exposure_detail: {
    volcano_activity_proximity: number;
    vona_ash_exposure: number;
    earthquake_tsunami_release: number;
    weather_context_open_meteo: number;
  };
  criticality_network_max35: number;
  criticality_detail: {
    betweenness_networkx: number;
    dependent_population: number;
    citizen_road_signals: number;
    disruption_status_bonus: number;
  };
}

export interface MinLogisticsEstimate {
  air_bersih_liter_per_hari: number;
  masker_abu_vulkanik: number;
  estimasi_kapasitas_posko: number;
  catatan: string;
}

export interface ScoredAssetResult {
  assetId: string;
  name: string;
  sector: AssetSector;
  priority: PriorityTier;
  priorityLabel: string;
  totalScore: number;
  scoreBreakdown: ScoreBreakdown;
  dependentVillages: string[];
  dependentPop: number;
  inspectionStatus: InspectionStatus;
  roadSignalsCount: number;
  minLogistics: MinLogisticsEstimate;
}

const SEMERU_SUMMIT_LAT = -8.108;
const SEMERU_SUMMIT_LNG = 112.92;

const DIRECTION_BEARINGS: Array<[string, number]> = [
  ["barat laut", 315],
  ["northwest", 315],
  ["timur laut", 45],
  ["northeast", 45],
  ["tenggara", 135],
  ["southeast", 135],
  ["barat daya", 225],
  ["southwest", 225],
  ["utara", 0],
  ["north", 0],
  ["timur", 90],
  ["east", 90],
  ["selatan", 180],
  ["south", 180],
  ["barat", 270],
  ["west", 270],
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function riskPoints(risk: string, highPts: number, medPts: number, lowPts: number): number {
  const normalized = (risk || "").trim().toLowerCase();
  if (normalized === "tinggi" || normalized === "sangat_tinggi") return highPts;
  if (normalized === "menengah" || normalized === "sedang") return medPts;
  if (normalized === "rendah") return lowPts;
  return 0;
}

function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dLambda = ((lng2 - lng1) * Math.PI) / 180;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function angularDiffDeg(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function parseAshDirectionBearing(direction?: string | null): number | null {
  if (!direction) return null;
  const lower = direction.toLowerCase();
  for (const [token, deg] of DIRECTION_BEARINGS) {
    if (lower.includes(token)) return deg;
  }
  return null;
}

/**
 * Deterministic minimum initial emergency logistics estimator (Playbook 5.2).
 * Explicitly NOT a warehouse/inventory module (no INALOGPAL overlap).
 */
export function computeMinLogistics(isolatedPop: number, vonaActive: boolean): MinLogisticsEstimate {
  const pop = Math.max(0, Math.floor(isolatedPop));
  return {
    air_bersih_liter_per_hari: pop * 15, // Standar minimum 15 L/orang/hari (Sphere)
    masker_abu_vulkanik: vonaActive ? pop * 2 : 0, // Aktif otomatis hanya saat VONA terbit
    estimasi_kapasitas_posko: Math.ceil(pop * 0.3), // Baseline perencanaan awal 30% warga terdampak
    catatan: "Estimasi kebutuhan minimum awal berbasis standar perencanaan, bukan data stok gudang INALOGPAL.",
  };
}

export function isVonaActive(vonaColor?: VonaColorCode): boolean {
  return vonaColor === "ORANGE" || vonaColor === "RED" || vonaColor === "YELLOW";
}

export function classifyPriority(totalScore: number): { priority: PriorityTier; priorityLabel: string } {
  if (totalScore >= 70) {
    return { priority: "P1", priorityLabel: "P1 - Prioritas Inspeksi Operasional Utama" };
  }
  if (totalScore >= 40) {
    return { priority: "P2", priorityLabel: "P2 - Prioritas Inspeksi Operasional Menengah" };
  }
  return { priority: "P3", priorityLabel: "P3 - Pemantauan Operasional Standar" };
}

/**
 * Deterministic 3-pillar operational inspection priority scoring (0..100 -> P1/P2/P3):
 *   1. Profil my-location (max 30)
 *   2. Paparan Rilis MAGMA, VONA & Cuaca Open-Meteo (max 35)
 *   3. Kritikalitas NetworkX betweenness, populasi terdampak & sinyal warga (max 35)
 *
 * Strictly operational inspection triage (Layer-1), NOT physical structural damage prediction.
 */
export function scoreAssetPriority(
  asset: ScoringAssetInput,
  context: LiveHazardContext,
): ScoredAssetResult {
  const p = asset.hazardProfile;

  // --- Pillar 1: Pre-cached MAGMA my-location profile (max 30) ---
  const volcanoIndgaPts = p.volcanoIndga >= 3 ? 12 : p.volcanoIndga === 2 ? 9 : p.volcanoIndga === 1 ? 5 : 0;
  const laharPts = p.hasLaharAdvisory ? 6 : 0;
  const gmPts = riskPoints(p.groundMovementRisk, 9, 6, 2);
  const eqPts = riskPoints(p.earthquakeRisk, 8, 4, 1);
  const tsPts = riskPoints(p.tsunamiRisk, 8, 4, 1);
  const profileScore = clamp(volcanoIndgaPts + laharPts + gmPts + eqPts + tsPts, 0, 30);

  // --- Pillar 2: Live/Simulated MAGMA Releases, VONA & Open-Meteo Context (max 35) ---
  const volcanoLat = context.volcanoLat ?? SEMERU_SUMMIT_LAT;
  const volcanoLng = context.volcanoLng ?? SEMERU_SUMMIT_LNG;
  const distToVolcanoKm = haversineKm(asset.lat, asset.lng, volcanoLat, volcanoLng);

  const levelFactor =
    context.volcanoStatusLevel >= 4
      ? 1.0
      : context.volcanoStatusLevel === 3
        ? 0.9
        : context.volcanoStatusLevel === 2
          ? 0.55
          : 0.2;

  const proximityBase =
    distToVolcanoKm <= 12
      ? 16
      : distToVolcanoKm <= 19
        ? 14
        : distToVolcanoKm <= 28
          ? 9
          : distToVolcanoKm <= 45
            ? 4
            : 1;

  const venBonus = context.venActive && distToVolcanoKm <= 22 ? 3 : 0;
  const inLocalZone = checkLocalHazardZone(asset.lat, asset.lng).inHazardZone;
  const activeCorridorBonus = context.volcanoStatusLevel >= 3 && inLocalZone ? 4 : 0;
  const volcanoExposurePts = clamp(Math.round(proximityBase * levelFactor + venBonus + activeCorridorBonus), 0, 20);

  // VONA ash exposure (high relevance for rail_airport / Bandara MLG & downwind infrastructure)
  let vonaExposurePts = 0;
  const vonaColor = context.vonaColor ?? null;
  if (vonaColor && vonaColor !== "GREEN") {
    const ashBearing = parseAshDirectionBearing(context.vonaAshDirection);
    const assetBearing = bearingDeg(volcanoLat, volcanoLng, asset.lat, asset.lng);
    const isDownwind = ashBearing !== null && angularDiffDeg(ashBearing, assetBearing) <= 55;

    if (vonaColor === "RED") {
      if (asset.sector === "rail_airport" && distToVolcanoKm <= 65) {
        vonaExposurePts = isDownwind ? 14 : 11;
      } else if (distToVolcanoKm <= 35) {
        vonaExposurePts = isDownwind ? 10 : 7;
      } else if (isDownwind && distToVolcanoKm <= 65) {
        vonaExposurePts = 6;
      }
    } else if (vonaColor === "ORANGE") {
      if (asset.sector === "rail_airport" && distToVolcanoKm <= 55) {
        vonaExposurePts = isDownwind ? 10 : 7;
      } else if (distToVolcanoKm <= 25) {
        vonaExposurePts = isDownwind ? 7 : 5;
      } else if (isDownwind && distToVolcanoKm <= 45) {
        vonaExposurePts = 4;
      }
    } else if (vonaColor === "YELLOW") {
      if (asset.sector === "rail_airport" && distToVolcanoKm <= 45) {
        vonaExposurePts = 4;
      } else if (distToVolcanoKm <= 22) {
        vonaExposurePts = 2;
      }
    }
  }

  // Earthquake & Tsunami live/simulated release exposure
  let quakeExposurePts = 0;
  if (
    context.earthquakeMagnitude !== null &&
    context.earthquakeMagnitude !== undefined &&
    context.earthquakeMagnitude >= 5.0 &&
    context.earthquakeLat !== null &&
    context.earthquakeLat !== undefined &&
    context.earthquakeLng !== null &&
    context.earthquakeLng !== undefined
  ) {
    const distToEpicenterKm = haversineKm(asset.lat, asset.lng, context.earthquakeLat, context.earthquakeLng);
    if (distToEpicenterKm <= 120) {
      const magBonus = clamp((context.earthquakeMagnitude - 4.5) * 3.5, 0, 12);
      const distFactor = distToEpicenterKm <= 35 ? 1.0 : distToEpicenterKm <= 75 ? 0.7 : 0.4;
      quakeExposurePts = Math.round(magBonus * distFactor);
    }
  }
  if (context.tsunamiPotential && p.tsunamiRisk !== "tidak_terdampak") {
    quakeExposurePts = clamp(quakeExposurePts + 6, 0, 14);
  }
  if (context.groundMovementAlertActive && (p.groundMovementRisk === "tinggi" || p.groundMovementRisk === "menengah")) {
    quakeExposurePts = clamp(quakeExposurePts + 3, 0, 14);
  }

  // Open-Meteo weather & air quality context (clearly tracked separately)
  let weatherContextPts = 0;
  if (context.weather) {
    const { rainMm1h, pm25, pm10 } = context.weather;
    const isSlopeOrLaharProne =
      p.hasLaharAdvisory === 1 ||
      p.groundMovementRisk === "tinggi" ||
      p.groundMovementRisk === "menengah" ||
      distToVolcanoKm <= 22;

    if (isSlopeOrLaharProne) {
      if (rainMm1h >= 10) weatherContextPts += 4;
      else if (rainMm1h >= 3) weatherContextPts += 2;
      else if (rainMm1h >= 0.5) weatherContextPts += 1;
    }
    if (pm25 >= 55 || pm10 >= 100) weatherContextPts += 2;
    else if (pm25 >= 35 || pm10 >= 60) weatherContextPts += 1;
    weatherContextPts = clamp(weatherContextPts, 0, 6);
  }

  const exposureScore = clamp(volcanoExposurePts + vonaExposurePts + quakeExposurePts + weatherContextPts, 0, 35);

  // --- Pillar 3: Systemic Criticality (NetworkX betweenness + dependent_pop + road_signals) (max 35) ---
  const betweennessPts = clamp(Math.round(clamp(asset.betweennessScore, 0, 1) * 15), 0, 15);
  const popPts =
    asset.dependentPop > 0
      ? clamp(Math.round(Math.log10(asset.dependentPop / 500 + 1) * 8.2), 1, 14)
      : 0;
  const signalsCount = Math.max(0, Math.floor(asset.roadSignalsCount ?? 0));
  const roadSignalsPts = clamp(signalsCount * 2, 0, 4);
  const disruptionBonusPts = asset.inspectionStatus === "ditutup" ? 2 : 0;

  const criticalityScore = clamp(betweennessPts + popPts + roadSignalsPts + disruptionBonusPts, 0, 35);

  const totalScore = clamp(profileScore + exposureScore + criticalityScore, 0, 100);
  const { priority, priorityLabel } = classifyPriority(totalScore);

  return {
    assetId: asset.assetId,
    name: asset.name,
    sector: asset.sector,
    priority,
    priorityLabel,
    totalScore,
    scoreBreakdown: {
      profile_my_location_max30: profileScore,
      profile_detail: {
        volcano_indga: volcanoIndgaPts,
        lahar_advisory: laharPts,
        ground_movement: gmPts,
        earthquake_zone: eqPts,
        tsunami_zone: tsPts,
      },
      exposure_magma_weather_max35: exposureScore,
      exposure_detail: {
        volcano_activity_proximity: volcanoExposurePts,
        vona_ash_exposure: vonaExposurePts,
        earthquake_tsunami_release: quakeExposurePts,
        weather_context_open_meteo: weatherContextPts,
      },
      criticality_network_max35: criticalityScore,
      criticality_detail: {
        betweenness_networkx: betweennessPts,
        dependent_population: popPts,
        citizen_road_signals: roadSignalsPts,
        disruption_status_bonus: disruptionBonusPts,
      },
    },
    dependentVillages: asset.dependentVillages,
    dependentPop: asset.dependentPop,
    inspectionStatus: asset.inspectionStatus,
    roadSignalsCount: signalsCount,
    minLogistics: computeMinLogistics(asset.dependentPop, isVonaActive(vonaColor)),
  };
}

export function scoreAllAssets(
  assets: ScoringAssetInput[],
  context: LiveHazardContext,
): ScoredAssetResult[] {
  return assets
    .map((asset) => scoreAssetPriority(asset, context))
    .sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      return b.dependentPop - a.dependentPop;
    });
}

/**
 * Extracts LiveHazardContext deterministically from cached MAGMA feed JSONs (var, vona, ven, status, earthquake_tsunami).
 */
export function extractHazardContextFromMagma(
  feeds: {
    varRaw?: unknown;
    vonaRaw?: unknown;
    venRaw?: unknown;
    statusRaw?: unknown;
    earthquakeRaw?: unknown;
    groundMovementRaw?: unknown;
  },
  weather: WeatherContextInput | null = null,
): LiveHazardContext {
  let volcanoStatusLevel = 3; // Semeru baseline Siaga if feed omitted
  let venActive = false;
  let vonaColor: VonaColorCode = null;
  let vonaAshDirection: string | null = null;
  let earthquakeMagnitude: number | null = null;
  let earthquakeLat: number | null = null;
  let earthquakeLng: number | null = null;
  let tsunamiPotential = false;

  // Parse VAR array for Semeru (code === "SMR")
  if (Array.isArray(feeds.varRaw)) {
    const smr = feeds.varRaw.find(
      (entry) => typeof entry === "object" && entry !== null && (entry as { gunung_api?: { code?: string } }).gunung_api?.code === "SMR",
    ) as { gunung_api?: { status?: number } } | undefined;
    if (smr?.gunung_api?.status && Number.isFinite(smr.gunung_api.status)) {
      volcanoStatusLevel = smr.gunung_api.status;
    }
  } else if (feeds.statusRaw && typeof feeds.statusRaw === "object") {
    const latest = (feeds.statusRaw as { latest?: Array<{ level?: number; daftar_gunungapi?: Array<{ name?: string }> }> }).latest;
    if (Array.isArray(latest)) {
      const group = latest.find((g) => g.daftar_gunungapi?.some((v) => v.name === "Semeru"));
      if (group?.level) volcanoStatusLevel = group.level;
    }
  }

  // Parse VEN latest
  if (feeds.venRaw && typeof feeds.venRaw === "object") {
    const venData = (feeds.venRaw as { data?: { code_ga?: string } }).data;
    if (venData?.code_ga === "SMR") {
      venActive = true;
    }
  }

  // Parse VONA latest
  if (feeds.vonaRaw && typeof feeds.vonaRaw === "object") {
    const vonaData = (feeds.vonaRaw as {
      data?: { code_id?: string; cu_code?: string; vch_other?: string; description?: string };
    }).data;
    if (vonaData?.code_id === "SMR") {
      const code = (vonaData.cu_code || "").toUpperCase();
      if (code === "RED" || code === "ORANGE" || code === "YELLOW" || code === "GREEN") {
        vonaColor = code;
      }
      vonaAshDirection = vonaData.vch_other || vonaData.description || null;
    }
  }

  // Parse Earthquake/Tsunami latest
  if (feeds.earthquakeRaw && typeof feeds.earthquakeRaw === "object") {
    const eqData = (feeds.earthquakeRaw as {
      data?: { magnitude?: number; latitude?: number; longitude?: number; berpotensi_tsunami?: boolean };
    }).data;
    if (eqData && typeof eqData.magnitude === "number") {
      earthquakeMagnitude = eqData.magnitude;
      earthquakeLat = typeof eqData.latitude === "number" ? eqData.latitude : null;
      earthquakeLng = typeof eqData.longitude === "number" ? eqData.longitude : null;
      tsunamiPotential = Boolean(eqData.berpotensi_tsunami);
    }
  }

  return {
    volcanoStatusLevel,
    volcanoLat: SEMERU_SUMMIT_LAT,
    volcanoLng: SEMERU_SUMMIT_LNG,
    venActive,
    vonaColor,
    vonaAshDirection,
    earthquakeMagnitude,
    earthquakeLat,
    earthquakeLng,
    tsunamiPotential,
    groundMovementAlertActive: Boolean(feeds.groundMovementRaw),
    weather,
  };
}
