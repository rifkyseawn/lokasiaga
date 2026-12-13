export type GeologicalHazardType = "volcano" | "quake" | "tsunami" | "landslide";

export interface GeologicalHazardProfile {
  type: GeologicalHazardType;
  label: string;
  shortLabel: string;
  operationalFocus: string;
  shelterRole: string;
  shelterShortBadge: string;
  evacuationGuidance: string;
  criticalSectorsNote: string;
  zoneCoreColor: string;
  zoneOuterColor: string;
  zoneCoreLabel: string;
  zoneOuterLabel: string;
  defaultWhatIfScenario: "bridge_cut" | "vona_red_west" | "quake_m65" | "landslide_piket_nol";
}

export const GEOLOGICAL_HAZARD_PROFILES: Record<GeologicalHazardType, GeologicalHazardProfile> = {
  volcano: {
    type: "volcano",
    label: "Gunung Api",
    shortLabel: "Gunung Api",
    operationalFocus: "Fokus Erupsi, Alur Lahar & Sebaran Abu (VONA)",
    shelterRole: "Posko Pengungsian Luar KRB",
    shelterShortBadge: "Posko Aman",
    evacuationGuidance: "Menjauh dari puncak, kawah, dan lembah sungai berhulu puncak gunung api.",
    criticalSectorsNote:
      "Prioritas inspeksi: jembatan alur sungai/lahar, RS/Puskesmas, gardu PLN, dan bandara/stasiun terdampak abu VONA.",
    zoneCoreColor: "#DC2626",
    zoneOuterColor: "#EA580C",
    zoneCoreLabel: "Zona Inti KRB III / Erupsi",
    zoneOuterLabel: "Zona Waspada KRB II / Lahar",
    defaultWhatIfScenario: "bridge_cut",
  },
  quake: {
    type: "quake",
    label: "Gempa Bumi",
    shortLabel: "Gempa",
    operationalFocus: "Fokus Inspeksi Struktur Pasca-Guncangan & Trauma",
    shelterRole: "Titik Kumpul Ruang Terbuka",
    shelterShortBadge: "Titik Kumpul",
    evacuationGuidance: "Menuju ruang terbuka aman jauh dari bangunan retak, tiang listrik, dan jembatan rusak.",
    criticalSectorsNote:
      "Prioritas inspeksi: RS rujukan trauma, jembatan arteri utama, gardu PLN, dan lintasan rel/bandara pasca-guncangan.",
    zoneCoreColor: "#EA580C",
    zoneOuterColor: "#D97706",
    zoneCoreLabel: "Zona Guncangan Inti",
    zoneOuterLabel: "Zona Pantau Pasca-Gempa",
    defaultWhatIfScenario: "quake_m65",
  },
  tsunami: {
    type: "tsunami",
    label: "Tsunami",
    shortLabel: "Tsunami",
    operationalFocus: "Fokus Evakuasi Pesisir ke Dataran Tinggi (TEA)",
    shelterRole: "Titik Evakuasi Dataran Tinggi (TEA)",
    shelterShortBadge: "TEA Tinggi",
    evacuationGuidance: "Segera menjauh dari garis pantai dan muara sungai menuju dataran tinggi / TEA.",
    criticalSectorsNote:
      "Prioritas inspeksi: jembatan akses pantai ke dataran tinggi, pelabuhan/bandara pesisir, RS rujukan, dan TEA.",
    zoneCoreColor: "#0284C7",
    zoneOuterColor: "#0369A1",
    zoneCoreLabel: "Zona Waspada Pesisir / Tsunami",
    zoneOuterLabel: "Koridor Evakuasi Dataran Tinggi",
    defaultWhatIfScenario: "quake_m65",
  },
  landslide: {
    type: "landslide",
    label: "Gerakan Tanah",
    shortLabel: "Longsor",
    operationalFocus: "Fokus Lereng Rawan & Ruas Jalan Terputus Longsor",
    shelterRole: "Posko Relokasi Area Datar Stabil",
    shelterShortBadge: "Posko Stabil",
    evacuationGuidance: "Hindari lereng terjal, tebing retak, dan kaki bukit saat hujan lebat; menuju area datar stabil.",
    criticalSectorsNote:
      "Prioritas inspeksi: jembatan & jalan lereng rawan tertimbun longsor, gardu PLN, Puskesmas/RS, dan posko relokasi.",
    zoneCoreColor: "#92400E",
    zoneOuterColor: "#B45309",
    zoneCoreLabel: "Zona Kerentanan Gerakan Tanah Tinggi",
    zoneOuterLabel: "Zona Pantau Lereng & Bahan Rombakan",
    defaultWhatIfScenario: "landslide_piket_nol",
  },
};

export function getGeologicalHazardProfile(
  hazardType: GeologicalHazardType | string | null | undefined,
): GeologicalHazardProfile {
  if (hazardType === "quake" || hazardType === "tsunami" || hazardType === "landslide" || hazardType === "volcano") {
    return GEOLOGICAL_HAZARD_PROFILES[hazardType];
  }
  return GEOLOGICAL_HAZARD_PROFILES.volcano;
}
