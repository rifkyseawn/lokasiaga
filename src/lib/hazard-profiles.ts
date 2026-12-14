export type GeologicalHazardType = "volcano" | "quake" | "tsunami" | "landslide";

export type WhatIfScenarioId =
  | "bridge_cut"
  | "vona_red_west"
  | "quake_m65"
  | "tsunami_coastal"
  | "landslide_piket_nol"
  | "zone_entry_semeru";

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
  defaultWhatIfScenario: WhatIfScenarioId;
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
    defaultWhatIfScenario: "tsunami_coastal",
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
  if (hazardType === "quake" || hazardType === "earthquake") {
    return GEOLOGICAL_HAZARD_PROFILES.quake;
  }
  if (hazardType === "tsunami" || hazardType === "landslide" || hazardType === "volcano") {
    return GEOLOGICAL_HAZARD_PROFILES[hazardType];
  }
  return GEOLOGICAL_HAZARD_PROFILES.volcano;
}

export function resolveScenarioHazardType(
  scenario: WhatIfScenarioId,
  regionHazardType?: GeologicalHazardType | string | null,
): "volcano" | "earthquake" | "tsunami" | "landslide" {
  switch (scenario) {
    case "vona_red_west":
      return "volcano";
    case "quake_m65":
      return "earthquake";
    case "tsunami_coastal":
      return "tsunami";
    case "landslide_piket_nol":
      return "landslide";
    case "bridge_cut":
    case "zone_entry_semeru":
    default: {
      if (regionHazardType === "quake" || regionHazardType === "earthquake") return "earthquake";
      if (regionHazardType === "tsunami") return "tsunami";
      if (regionHazardType === "landslide") return "landslide";
      return "volcano";
    }
  }
}

export function buildWhatIfNarrative(params: {
  scenario: WhatIfScenarioId;
  hazardType: "volcano" | "earthquake" | "tsunami" | "landslide";
  regionName: string;
  cutLabels: string[];
  topAssetName: string | null;
  p1Count: number;
  disconnectedCount: number;
  affectedCount: number;
  maxDetourKm: number;
}): {
  scenarioLabel: string;
  summary: string;
  checklist: string[];
} {
  const { scenario, hazardType, regionName, cutLabels, topAssetName, p1Count, disconnectedCount, affectedCount, maxDetourKm } = params;
  const profile = getGeologicalHazardProfile(hazardType);
  const topTarget = topAssetName ?? `aset P1 utama wilayah ${regionName}`;
  const cutSummary = cutLabels.length > 0 ? cutLabels.join(", ") : "koridor utama";

  if (scenario === "vona_red_west") {
    return {
      scenarioLabel: `Gunung Api · VONA RED & Sebaran Abu (${regionName})`,
      summary: `Simulasi eskalasi abu vulkanik VONA RED di ${regionName}: paparan abu meningkatkan urgensi bandara/stasiun, faskes, dan masker N95.`,
      checklist: [
        `Inspeksi segera dampak abu pada ${topTarget} dan ${p1Count} aset prioritas P1 lintas koridor.`,
        `Koordinasikan peringatan operasional penerbangan/transportasi dan kesiapan IGD gangguan pernapasan di sekitar ${regionName}.`,
        `Siapkan distribusi masker N95 & kacamata pelindung abu ke ${profile.shelterRole} untuk estimasi ${affectedCount.toLocaleString("id-ID")} warga terdampak.`,
      ],
    };
  }

  if (scenario === "quake_m65" || hazardType === "earthquake") {
    return {
      scenarioLabel: `Gempa Bumi · Guncangan Kuat M 6,5+ (${regionName})`,
      summary: `Simulasi guncangan gempa kuat M 6,5 di ${regionName}${cutLabels.length > 0 ? ` dengan penutupan ${cutSummary}` : ""}: fokus cek struktur jembatan, RS trauma, dan gardu PLN.`,
      checklist: [
        `Kerahkan tim inspeksi struktur cepat ke ${topTarget} (total ${p1Count} aset P1: RS rujukan, jembatan arteri, dan gardu PLN).`,
        disconnectedCount > 0
          ? `Aktifkan jalur suplai darurat untuk ${disconnectedCount} desa/titik yang aksesnya terputus dalam model.`
          : `Buka ${profile.shelterRole} di ruang terbuka aman jauh dari bangunan retak (tambahan jarak maks +${maxDetourKm.toFixed(1)} km).`,
        `Siapkan paket logistik pasca-gempa (tenda keluarga, selimut, P3K/trauma kit, hygiene kit) di posko penampung.`,
      ],
    };
  }

  if (scenario === "tsunami_coastal" || hazardType === "tsunami") {
    return {
      scenarioLabel: `Tsunami · Evakuasi Pesisir ke Dataran Tinggi / TEA (${regionName})`,
      summary: `Simulasi ancaman tsunami pesisir di ${regionName}${cutLabels.length > 0 ? ` dengan hambatan ${cutSummary}` : ""}: wajib evakuasi cepat menjauhi garis pantai menuju TEA dataran tinggi.`,
      checklist: [
        `Amankan kelancaran koridor naik menuju ${profile.shelterRole} dan cek jembatan pesisir kritis (${topTarget}).`,
        disconnectedCount > 0
          ? `Siapkan evakuasi vertikal/jalur darurat bagi ${disconnectedCount} titik pesisir yang koridor keluarnya terputus.`
          : `Kosongkan zona pantai/muara sungai dan arahkan warga mengikuti rute aman menjauh dari pesisir (${p1Count} aset P1 dipantau).`,
        `Prioritaskan logistik tanggap tsunami: pakaian kering, selimut, air minum darurat siap konsumsi, dan P3K di lokasi dataran tinggi.`,
      ],
    };
  }

  if (scenario === "landslide_piket_nol" || hazardType === "landslide") {
    return {
      scenarioLabel: `Gerakan Tanah / Longsor · Hujan Lebat (${regionName})`,
      summary: `Simulasi hujan deras (+22 mm/jam) pemicu longsor lereng di ${regionName}${cutLabels.length > 0 ? ` yang memutus ${cutSummary}` : ""}: cek tebing, jalur arteri, dan relokasi area datar.`,
      checklist: [
        `Tutup sementara ruas lereng rawan (${cutSummary}) dan prioritaskan inspeksi teknis di ${topTarget} (${p1Count} aset P1).`,
        disconnectedCount > 0
          ? `Mobilisasi alat berat/jalur memutar untuk membuka kembali isolasi ${disconnectedCount} desa/titik terdampak.`
          : `Alihkan lalu lintas & ambulans melalui koridor stabil (tambahan jarak maks +${maxDetourKm.toFixed(1)} km).`,
        `Siapkan terpal penutup retakan mahkota lereng, selimut, dan perlengkapan evakuasi ringan di ${profile.shelterRole}.`,
      ],
    };
  }

  if (scenario === "zone_entry_semeru") {
    return {
      scenarioLabel: `Uji Masuk Zona Rawan & Rute Evakuasi (${regionName})`,
      summary: `Simulasi deteksi posisi di dalam zona inti bahaya ${regionName} untuk menguji alarm geofence dan rute keluar menuju ${profile.shelterRole}.`,
      checklist: [
        `Pastikan rute keluar dari zona inti menuju ${profile.shelterRole} bebas hambatan di lapangan.`,
        `Siagakan petugas pemantau di simpul akses utama (${topTarget}) untuk mengarahkan warga keluar zona.`,
        `Cocokkan kesiapan daya tampung posko tujuan sebelum membuka evakuasi bertahap.`,
      ],
    };
  }

  return {
    scenarioLabel: `Gunung Api · Lahar & Putus Jembatan (${regionName})`,
    summary: `Simulasi banjir lahar / penutupan ${cutSummary} di ${regionName}: menghitung isolasi warga, tambahan jarak pengalihan, dan prioritas inspeksi koridor.`,
    checklist: [
      `Verifikasi kondisi jembatan & tanggul alur lahar pada ${topTarget} (${p1Count} aset naik/bertahan di P1).`,
      disconnectedCount > 0
        ? `Prioritaskan akses darurat untuk ${disconnectedCount} desa terputus total dalam model graf.`
        : `Aktifkan rute pengalihan keluar menuju ${profile.shelterRole} (tambahan jarak maks +${maxDetourKm.toFixed(1)} km).`,
      `Siapkan kebutuhan dasar + masker abu vulkanik di posko luar KRB untuk estimasi ${affectedCount.toLocaleString("id-ID")} warga terdampak.`,
    ],
  };
}
