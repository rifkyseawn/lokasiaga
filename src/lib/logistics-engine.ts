/**
 * Deterministic multi-hazard × multi-day minimum emergency needs calculator (0% AI/LLM).
 * Follows Sphere Humanitarian Charter & BNPB baseline planning standards.
 *
 * Strictly a minimum needs planning calculator — NOT a warehouse/inventory system (no INALOGPAL overlap).
 */

export type LogisticsHazardType = "volcano" | "earthquake" | "tsunami" | "landslide";
export type LogisticsDurationDays = 1 | 3 | 7 | 14;
export type EvacueeBasis = "actual_posko" | "awaiting_officer" | "estimated_30pct";

export const LOGISTICS_DURATION_OPTIONS: ReadonlyArray<{ days: LogisticsDurationDays; label: string; shortLabel: string }> = [
  { days: 1, label: "1 Hari (Darurat)", shortLabel: "1 Hari" },
  { days: 3, label: "3 Hari (Tanggap Awal)", shortLabel: "3 Hari" },
  { days: 7, label: "7 Hari (Minggu I)", shortLabel: "7 Hari" },
  { days: 14, label: "14 Hari (Transisi)", shortLabel: "14 Hari" },
];

export const URGENT_NEED_PRESETS = [
  "Air Bersih",
  "Masker Abu",
  "Selimut / Terpal",
  "Pangan",
  "Obat / P3K",
  "Hygiene Kit",
] as const;

export interface LogisticsRequirementItem {
  key: string;
  label: string;
  quantity: number;
  unit: string;
  formula: string;
  priority: "core" | "hazard_specific";
  note?: string;
}

export interface LogisticsCalculationInput {
  hazardType: LogisticsHazardType;
  /** Jumlah pengungsi aktual terdata petugas di shelter (jika ada & >= 0 saat diinput eksplisit) */
  actualEvacuees?: number | null;
  /** Populasi terdampak untuk fallback 30% bila belum ada pendataan aktual posko */
  affectedPopulation?: number;
  /** Durasi perencanaan (hari): 1, 3 (default), 7, atau 14 */
  durationDays?: LogisticsDurationDays;
  /** Status aktif VONA/abu vulkanik untuk menekankan kebutuhan masker N95 */
  vonaActive?: boolean;
  /** Jumlah kelompok rentan (balita/lansia/ibu hamil) jika terdata */
  vulnerableCount?: number;
  /** Permintaan mendesak lapangan yang dicatat petugas posko */
  urgentNeeds?: string[];
}

export interface LogisticsPlanResult {
  hazardType: LogisticsHazardType;
  hazardLabel: string;
  durationDays: LogisticsDurationDays;
  evacueeBasis: EvacueeBasis;
  evacueeBasisLabel: string;
  evacueeCount: number;
  vulnerableCount: number;
  urgentNeeds: string[];
  coreItems: LogisticsRequirementItem[];
  hazardSpecificItems: LogisticsRequirementItem[];
  advisoryNote: string | null;
  disclaimer: string;
}

const HAZARD_LABELS: Record<LogisticsHazardType, string> = {
  volcano: "Gunung Api / Abu & Lahar",
  earthquake: "Gempa Bumi",
  tsunami: "Tsunami",
  landslide: "Gerakan Tanah / Longsor",
};

export function mapHazardFilterToLogisticsType(filter: string | null | undefined): LogisticsHazardType {
  switch (filter) {
    case "quake":
    case "earthquake":
      return "earthquake";
    case "tsunami":
      return "tsunami";
    case "landslide":
      return "landslide";
    default:
      return "volcano";
  }
}

export function computeDisasterLogistics(input: LogisticsCalculationInput): LogisticsPlanResult {
  const durationDays: LogisticsDurationDays =
    input.durationDays === 1 || input.durationDays === 3 || input.durationDays === 7 || input.durationDays === 14
      ? input.durationDays
      : 3;

  const hasActual = typeof input.actualEvacuees === "number" && Number.isFinite(input.actualEvacuees) && input.actualEvacuees > 0;
  const hasExplicitPop =
    !hasActual &&
    typeof input.affectedPopulation === "number" &&
    Number.isFinite(input.affectedPopulation) &&
    input.affectedPopulation > 0;
  const evacueeBasis: EvacueeBasis = hasActual
    ? "actual_posko"
    : hasExplicitPop
      ? "estimated_30pct"
      : "awaiting_officer";
  const evacueeCount = hasActual
    ? Math.floor(input.actualEvacuees as number)
    : hasExplicitPop
      ? Math.ceil((input.affectedPopulation as number) * 0.3)
      : 0;
  const vulnerableCount = Math.max(0, Math.floor(input.vulnerableCount ?? 0));
  const urgentNeeds = Array.from(new Set((input.urgentNeeds ?? []).map((item) => item.trim()).filter(Boolean)));

  // 1. Standar Sphere / BNPB untuk semua jenis bencana
  const waterLiters = evacueeCount * 15 * durationDays;
  const foodPortions = evacueeCount * 3 * durationDays;
  const shelterAreaSqm = Math.ceil(evacueeCount * 3.5);
  const familyTents = evacueeCount > 0 ? Math.ceil(evacueeCount / 5) : 0;

  const coreItems: LogisticsRequirementItem[] = [
    {
      key: "clean_water",
      label: "Air bersih (minum, masak, sanitasi)",
      quantity: waterLiters,
      unit: "liter",
      formula: `15 L × ${evacueeCount.toLocaleString("id-ID")} jiwa × ${durationDays} hari`,
      priority: "core",
    },
    {
      key: "food_rations",
      label: "Paket pangan siap saji / dapur umum",
      quantity: foodPortions,
      unit: "porsi",
      formula: `3 porsi × ${evacueeCount.toLocaleString("id-ID")} jiwa × ${durationDays} hari`,
      priority: "core",
    },
    {
      key: "shelter_space",
      label: "Ruang shelter / tenda keluarga",
      quantity: familyTents,
      unit: "tenda",
      formula: `1 tenda / 5 jiwa (${shelterAreaSqm.toLocaleString("id-ID")} m² · 3,5 m²/jiwa)`,
      priority: "core",
    },
  ];

  // 2. Paket khusus sesuai jenis bencana geologi
  const hazardSpecificItems: LogisticsRequirementItem[] = [];
  let advisoryNote: string | null = null;

  if (input.hazardType === "volcano") {
    const maskQty = evacueeCount * 2 * durationDays;
    hazardSpecificItems.push(
      {
        key: "ash_masks",
        label: input.vonaActive ? "Masker N95 / abu vulkanik (VONA aktif)" : "Masker N95 / pelindung abu vulkanik",
        quantity: maskQty,
        unit: "pcs",
        formula: `2 pcs × ${evacueeCount.toLocaleString("id-ID")} jiwa × ${durationDays} hari`,
        priority: "hazard_specific",
        note: input.vonaActive ? "Prioritas tinggi karena kode VONA / potensi abu aktif." : undefined,
      },
      {
        key: "protective_goggles",
        label: "Kacamata pelindung abu vulkanik",
        quantity: evacueeCount,
        unit: "unit",
        formula: `1 unit × ${evacueeCount.toLocaleString("id-ID")} jiwa`,
        priority: "hazard_specific",
      },
    );
    advisoryNote = "Siapkan distribusi air bilas mata & masker khusus anak/lansia saat hujan abu vulkanik.";
  } else if (input.hazardType === "earthquake") {
    hazardSpecificItems.push(
      {
        key: "tarp_family_tent",
        label: "Terpal & tenda keluarga prioritas",
        quantity: familyTents,
        unit: "unit",
        formula: `1 paket / 5 jiwa (${evacueeCount.toLocaleString("id-ID")} jiwa)`,
        priority: "hazard_specific",
      },
      {
        key: "blankets",
        label: "Selimut & alas tidur",
        quantity: evacueeCount,
        unit: "lembar",
        formula: `1 lembar × ${evacueeCount.toLocaleString("id-ID")} jiwa`,
        priority: "hazard_specific",
      },
      {
        key: "first_aid_trauma",
        label: "Paket P3K & trauma kit",
        quantity: evacueeCount > 0 ? Math.ceil(evacueeCount / 50) : 0,
        unit: "paket",
        formula: "1 paket / 50 pengungsi",
        priority: "hazard_specific",
      },
      {
        key: "hygiene_kit",
        label: "Hygiene kit keluarga",
        quantity: familyTents,
        unit: "paket",
        formula: "1 paket / 5 pengungsi",
        priority: "hazard_specific",
      },
    );
    advisoryNote = "Prioritaskan tenda terbuka di lapangan jauh dari bangunan retak selama gempa susulan.";
  } else if (input.hazardType === "tsunami") {
    const emergencyDrinkDays = Math.min(durationDays, 3);
    hazardSpecificItems.push(
      {
        key: "dry_clothes_blanket",
        label: "Pakaian kering & selimut hangat",
        quantity: evacueeCount,
        unit: "paket",
        formula: `1 paket × ${evacueeCount.toLocaleString("id-ID")} jiwa`,
        priority: "hazard_specific",
      },
      {
        key: "emergency_drinking_water",
        label: "Air minum darurat cepat (kemasan/siap minum)",
        quantity: evacueeCount * 5 * emergencyDrinkDays,
        unit: "liter",
        formula: `5 L × ${evacueeCount.toLocaleString("id-ID")} jiwa × ${emergencyDrinkDays} hari awal`,
        priority: "hazard_specific",
      },
      {
        key: "first_aid_tsunami",
        label: "Paket P3K & perawatan luka",
        quantity: evacueeCount > 0 ? Math.ceil(evacueeCount / 50) : 0,
        unit: "paket",
        formula: "1 paket / 50 pengungsi",
        priority: "hazard_specific",
      },
    );
    advisoryNote = "WAJIB arahkan titik pengungsian ke dataran tinggi / lokasi vertikal aman di luar KRB Tsunami.";
  } else {
    // landslide
    hazardSpecificItems.push(
      {
        key: "crack_tarp_tent",
        label: "Terpal penutup retakan & tenda darurat",
        quantity: familyTents,
        unit: "unit",
        formula: `1 unit / 5 jiwa (${evacueeCount.toLocaleString("id-ID")} jiwa)`,
        priority: "hazard_specific",
      },
      {
        key: "blankets_landslide",
        label: "Selimut hangat & matras",
        quantity: evacueeCount,
        unit: "lembar",
        formula: `1 lembar × ${evacueeCount.toLocaleString("id-ID")} jiwa`,
        priority: "hazard_specific",
      },
      {
        key: "light_evac_tools",
        label: "Paket peralatan evakuasi & pembersihan ringan",
        quantity: evacueeCount > 0 ? Math.max(1, Math.ceil(evacueeCount / 100)) : 0,
        unit: "set",
        formula: "1 set / 100 pengungsi (sekop, senter, tali, jas hujan)",
        priority: "hazard_specific",
      },
    );
    advisoryNote = "Hindari mendirikan tenda di bawah tebing curam atau alur lembah saat curah hujan tinggi.";
  }

  return {
    hazardType: input.hazardType,
    hazardLabel: HAZARD_LABELS[input.hazardType],
    durationDays,
    evacueeBasis,
    evacueeBasisLabel:
      evacueeBasis === "actual_posko"
        ? "Data Aktual Petugas"
        : evacueeBasis === "estimated_30pct"
          ? "Estimasi Simulasi (30% Populasi)"
          : "Menunggu Data Petugas",
    evacueeCount,
    vulnerableCount,
    urgentNeeds,
    coreItems,
    hazardSpecificItems,
    advisoryNote,
    disclaimer:
      "Estimasi kebutuhan minimum awal standar Sphere/BNPB & permintaan posko — bukan modul stok/inventaris gudang INALOGPAL.",
  };
}
