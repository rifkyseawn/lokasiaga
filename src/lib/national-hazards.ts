import { normalizeIndonesianRegionText, truncateAtWord } from "./format";

export type NationalHazardFilter = "all" | "volcano" | "quake" | "tsunami" | "landslide";

export interface NationalVolcanoItem {
  code: string;
  name: string;
  level: number; // 1..4
  statusText: string;
  lat: number;
  lng: number;
  elevation: number | null;
  description: string | null;
  recommendation: string | null;
  releasedAt: string | null;
  activeVona: { code: string; description: string | null; issuedAt: string | null } | null;
  activeVen: { activity: string | null; visual: string | null; recommendation: string | null; datetime: string | null } | null;
}

export interface NationalEarthquakeItem {
  id: string;
  title: string;
  magnitude: number | null;
  depthKm: number | null;
  lat: number | null;
  lng: number | null;
  location: string;
  nearestCity: string | null;
  datetime: string | null;
  tsunamiPotential: boolean;
  intensity: string | null;
  description: string | null;
  recommendation: string | null;
  shareUrl: string | null;
}

export interface NationalGroundMovementItem {
  id: string;
  title: string;
  lat: number | null;
  lng: number | null;
  province: string | null;
  regency: string | null;
  district: string | null;
  village: string | null;
  datetime: string | null;
  vulnerability: string | null;
  description: string | null;
  recommendation: string | null;
  shareUrl: string | null;
}

export interface NationalTsunamiStatus {
  hasActivePotential: boolean;
  statusLabel: string;
  checkedEventCount: number;
  latestEventTitle: string | null;
  latestEventLocation: string | null;
  latestEventDatetime: string | null;
  latestMagnitude: number | null;
  activeEvents: NationalEarthquakeItem[];
}

export interface NationalHazardSummaryCard {
  kind: Exclude<NationalHazardFilter, "all">;
  title: string;
  headline: string;
  detail: string;
  severity: "critical" | "high" | "normal";
  count: number;
  releasedAt: string | null;
}

export interface NationalDashboardStats {
  awas: number;
  siaga: number;
  waspada: number;
  normal: number;
  totalVolcanoes: number;
  varCount: number | null;
  venCount: number | null;
  vonaCount: number | null;
  earthquakeCount: number | null;
  groundMovementCount: number | null;
  sourceFeed: "dashboard_api" | "home_esdm" | "status_cache";
}

export interface NationalHazardsSnapshot {
  volcanoes: NationalVolcanoItem[];
  volcanoCounts: { level4: number; level3: number; level2: number; level1: number; total: number };
  dashboardStats: NationalDashboardStats;
  earthquakes: NationalEarthquakeItem[];
  tsunami: NationalTsunamiStatus;
  groundMovements: NationalGroundMovementItem[];
  summaryCards: NationalHazardSummaryCard[];
}

export interface NationalLocationProfile {
  area: { province: string | null; regency: string | null };
  volcano: { name: string | null; indga: number; remark: string | null; laharAdvisory: boolean } | null;
  earthquake: { kelas: string | null; namobj: string | null } | null;
  tsunami: { kelas: string | null; namobj: string | null } | null;
  groundMovement: { unsur: string | null; keterangan: string | null; wilayah: string | null } | null;
  nearestVolcano: {
    code: string;
    name: string;
    level: number;
    statusText: string;
    distanceKm: number;
    recommendation: string | null;
  } | null;
  nearestEarthquake: {
    title: string;
    magnitude: number | null;
    location: string;
    distanceKm: number;
    tsunamiPotential: boolean;
    datetime: string | null;
  } | null;
  nearestGroundMovement: {
    title: string;
    province: string | null;
    regency: string | null;
    distanceKm: number;
    datetime: string | null;
  } | null;
  sourceMode: "my_location_cache" | "national_feeds_fallback";
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord).filter((v): v is Record<string, unknown> => v !== undefined) : [];
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asNum(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function haversineKmPure(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function stripHtmlPreserveLines(input: unknown): string | null {
  if (typeof input !== "string" || !input.trim()) return null;
  const cleaned = input
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\s*(?:br|\/p|\/li|\/div|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&ndash;|&mdash;/gi, "–")
    .replace(/&deg;/gi, "°")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

export function parseIndonesianCoordsFromText(text: string | null): { lat: number; lng: number } | null {
  if (!text) return null;
  const match = text.match(/(\d+(?:[.,]\d+)?)\s*°?\s*(LU|LS)\s*(?:dan|[-–—,\/]|\s)+\s*(\d+(?:[.,]\d+)?)\s*°?\s*(BT|BB)/i);
  if (!match) return null;
  const rawLat = Number(match[1].replace(",", "."));
  const rawLng = Number(match[3].replace(",", "."));
  if (!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) return null;
  const lat = match[2].toUpperCase() === "LS" ? -rawLat : rawLat;
  const lng = match[4].toUpperCase() === "BB" ? -rawLng : rawLng;
  if (lat < -11 || lat > 6 || lng < 95 || lng > 141) return null;
  return { lat, lng };
}

export function volcanoLevelLabel(level: number): string {
  switch (level) {
    case 4:
      return "Level IV (Awas)";
    case 3:
      return "Level III (Siaga)";
    case 2:
      return "Level II (Waspada)";
    default:
      return "Level I (Normal)";
  }
}

function unwrapPayload(overview: Record<string, unknown> | null, key: string): {
  payload: unknown;
  releasedAt: string | null;
} {
  if (!overview) return { payload: undefined, releasedAt: null };
  const entry = asRecord(overview[key]);
  if (entry && "payload" in entry) {
    return { payload: entry.payload, releasedAt: asText(entry.released_at) };
  }
  return { payload: overview[key], releasedAt: null };
}

function safeMagmaLink(value: unknown): string | null {
  const raw = asText(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (["https://vsi.esdm.go.id", "https://magma.esdm.go.id"].includes(url.origin)) {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

function extractRecommendationList(value: unknown): string | null {
  if (typeof value === "string") return stripHtmlPreserveLines(value);
  if (Array.isArray(value)) {
    const lines = value
      .map((item) => {
        if (typeof item === "string") return stripHtmlPreserveLines(item);
        const rec = asRecord(item);
        return stripHtmlPreserveLines(rec?.rekomendasi ?? rec?.isi ?? rec?.text ?? rec?.deskripsi);
      })
      .filter((line): line is string => Boolean(line));
    return lines.length > 0 ? lines.join("\n") : null;
  }
  return null;
}

function parseEarthquakeRecord(entry: Record<string, unknown>): NationalEarthquakeItem | null {
  const id = asText(entry.id) ?? asText(entry.judul);
  const title = asText(entry.judul) ?? asText(entry.title);
  if (!id || !title) return null;
  const desc = stripHtmlPreserveLines(entry.deskripsi);
  const parsedCoords = parseIndonesianCoordsFromText(desc);
  const lat = asNum(entry.latitude) ?? parsedCoords?.lat ?? null;
  const lng = asNum(entry.longitude) ?? parsedCoords?.lng ?? null;
  return {
    id,
    title,
    magnitude: asNum(entry.magnitude),
    depthKm: asNum(entry.kedalaman),
    lat,
    lng,
    location: asText(entry.lokasi) ?? asText(entry.kota_terdekat) ?? "Indonesia",
    nearestCity: asText(entry.kota_terdekat),
    datetime: asText(entry.local_datetime) ?? asText(entry.date) ?? asText(entry.iso_datetime),
    tsunamiPotential: Boolean(entry.berpotensi_tsunami),
    intensity: asText(entry.intensitas),
    description: desc,
    recommendation: stripHtmlPreserveLines(entry.rekomendasi),
    shareUrl: safeMagmaLink(asRecord(entry.share)?.url) ?? safeMagmaLink(entry.url),
  };
}

function parseGroundMovementRecord(entry: Record<string, unknown>, extraRec?: unknown): NationalGroundMovementItem | null {
  const laporan = asRecord(entry.laporan) ?? entry;
  const id = asText(laporan.id) ?? asText(laporan.judul);
  const title = asText(laporan.judul) ?? asText(laporan.title);
  if (!id || !title) return null;
  const desc = stripHtmlPreserveLines(laporan.deskripsi);
  const parsedCoords = parseIndonesianCoordsFromText(desc);
  const lat = asNum(laporan.latitude) ?? asNum(entry.latitude) ?? parsedCoords?.lat ?? null;
  const lng = asNum(laporan.longitude) ?? asNum(entry.longitude) ?? parsedCoords?.lng ?? null;
  const kerentanan = Array.isArray(laporan.tingkat_kerentanan)
    ? laporan.tingkat_kerentanan.map(asText).filter(Boolean).join(", ") || null
    : stripHtmlPreserveLines(laporan.kerentanan);
  const province = asText(laporan.provinsi) ?? asText(entry.provinsi);
  const regency = asText(laporan.kabupaten_kota) ?? asText(entry.kabupaten_kota);
  const district = asText(laporan.kecamatan) ?? asText(entry.kecamatan);
  const village = asText(laporan.kelurahan) ?? asText(entry.kelurahan);
  return {
    id,
    title,
    lat,
    lng,
    province,
    regency,
    district,
    village,
    datetime: asText(laporan.local_datetime) ?? asText(laporan.iso_datetime) ?? asText(laporan.local_date),
    vulnerability: kerentanan ? truncateAtWord(kerentanan, 260) : null,
    description: desc,
    recommendation: extractRecommendationList(extraRec ?? entry.rekomendasi ?? laporan.rekomendasi),
    shareUrl: safeMagmaLink(asRecord(entry.share)?.url) ?? safeMagmaLink(laporan.url),
  };
}

/**
 * Deterministically extracts national 4-geohazard data from cached MAGMA overview feeds.
 * Zero AI/LLM summarization; preserves official PVMBG text verbatim.
 */
export function extractNationalHazards(overview: Record<string, unknown> | null): NationalHazardsSnapshot {
  const statusWrap = unwrapPayload(overview, "status");
  const varWrap = unwrapPayload(overview, "var");
  const vonaWrap = unwrapPayload(overview, "vona");
  const venWrap = unwrapPayload(overview, "ven");
  const eqLatestWrap = unwrapPayload(overview, "earthquake_tsunami");
  const eqListWrap = unwrapPayload(overview, "earthquake_tsunami_list");
  const gmLatestWrap = unwrapPayload(overview, "ground_movement");
  const gmListWrap = unwrapPayload(overview, "ground_movement_list");
  const homeEsdmWrap = unwrapPayload(overview, "home_esdm");
  const dashVolcanoWrap = unwrapPayload(overview, "dashboard_volcano");
  const dashStatsWrap = unwrapPayload(overview, "dashboard_statistics");

  // 1. Volcano status map from status-date (authoritative level & date per volcano name)
  const statusByName = new Map<string, { level: number; statusText: string; date: string | null }>();
  const statusCounts = { level4: 0, level3: 0, level2: 0, level1: 0, total: 0 };
  const statusGroups = asRecords(asRecord(statusWrap.payload)?.latest);
  for (const group of statusGroups) {
    const level = asNum(group.level) ?? 1;
    const statusText = asText(group.status) ?? volcanoLevelLabel(level);
    const list = asRecords(group.daftar_gunungapi);
    const jumlah = asNum(group.jumlah) ?? list.length;
    if (level === 4) statusCounts.level4 = jumlah;
    else if (level === 3) statusCounts.level3 = jumlah;
    else if (level === 2) statusCounts.level2 = jumlah;
    else if (level === 1) statusCounts.level1 = jumlah;
    for (const v of list) {
      const name = asText(v.name);
      if (name) statusByName.set(name.toLowerCase(), { level, statusText, date: asText(v.date) });
    }
  }

  // VONA & VEN latest (national, matched to their volcano code)
  const vonaData = asRecord(asRecord(vonaWrap.payload)?.data);
  const vonaCodeId = asText(vonaData?.code_id);
  const venData = asRecord(asRecord(venWrap.payload)?.data);
  const venCodeGa = asText(venData?.code_ga);

  // 2. All active volcanoes from VAR feed (exact coordinates + verbatim PVMBG recommendation)
  const varRawList = Array.isArray(varWrap.payload) ? varWrap.payload : asRecord(varWrap.payload)?.data;
  const volcanoes: NationalVolcanoItem[] = [];
  for (const entry of asRecords(varRawList)) {
    const ga = asRecord(entry.gunung_api);
    const koord = asRecord(ga?.koordinat);
    const laporan = asRecord(entry.laporan_terakhir);
    const code = asText(ga?.code);
    const name = asText(ga?.nama);
    const lat = asNum(koord?.latitude);
    const lng = asNum(koord?.longitude);
    if (!code || !name || lat === null || lng === null) continue;

    const statusInfo = statusByName.get(name.toLowerCase());
    const level = statusInfo?.level ?? asNum(ga?.status) ?? 1;
    const statusText = statusInfo?.statusText ?? volcanoLevelLabel(level);
    const activeVona =
      vonaCodeId === code
        ? {
            code: asText(vonaData?.cu_code) ?? "",
            description: asText(vonaData?.vch_other) ?? asText(vonaData?.vas) ?? asText(vonaData?.description),
            issuedAt: asText(vonaData?.issued_utc) ?? asText(vonaData?.issued),
          }
        : null;
    const activeVen =
      venCodeGa === code
        ? {
            activity: asText(venData?.tingkat_aktivitas),
            visual: asText(asRecord(venData?.deskripsi)?.visual),
            recommendation: asText(venData?.rekomendasi),
            datetime: asText(venData?.local_datetime) ?? asText(venData?.iso_datetime),
          }
        : null;

    volcanoes.push({
      code,
      name,
      level,
      statusText,
      lat,
      lng,
      elevation: asNum(ga?.elevation),
      description: asText(ga?.deskripsi),
      recommendation: asText(laporan?.rekomendasi),
      releasedAt: asText(laporan?.tanggal) ?? statusInfo?.date ?? varWrap.releasedAt,
      activeVona: activeVona?.code ? activeVona : null,
      activeVen,
    });
  }

  volcanoes.sort((a, b) => (b.level !== a.level ? b.level - a.level : a.name.localeCompare(b.name)));
  if (statusGroups.length === 0 && volcanoes.length > 0) {
    for (const v of volcanoes) {
      if (v.level >= 4) statusCounts.level4++;
      else if (v.level === 3) statusCounts.level3++;
      else if (v.level === 2) statusCounts.level2++;
      else statusCounts.level1++;
    }
  }
  statusCounts.total = statusCounts.level4 + statusCounts.level3 + statusCounts.level2 + statusCounts.level1;

  // 3. Earthquakes & Tsunami (merge list + latest, dedupe by id)
  const eqById = new Map<string, NationalEarthquakeItem>();
  const eqLatestData = asRecord(asRecord(eqLatestWrap.payload)?.data);
  if (eqLatestData) {
    const parsed = parseEarthquakeRecord(eqLatestData);
    if (parsed) eqById.set(parsed.id, parsed);
  }
  const eqListRaw = Array.isArray(eqListWrap.payload) ? eqListWrap.payload : asRecord(eqListWrap.payload)?.data;
  for (const entry of asRecords(eqListRaw)) {
    const parsed = parseEarthquakeRecord(entry);
    if (parsed && !eqById.has(parsed.id)) eqById.set(parsed.id, parsed);
  }
  const earthquakes = [...eqById.values()];

  const tsunamiActiveEvents = earthquakes.filter((eq) => eq.tsunamiPotential);
  const latestEq = earthquakes[0] ?? null;
  const tsunami: NationalTsunamiStatus = {
    hasActivePotential: tsunamiActiveEvents.length > 0,
    statusLabel:
      tsunamiActiveEvents.length > 0
        ? `Berpotensi tsunami (${tsunamiActiveEvents.length} rilis)`
        : latestEq
          ? "Tidak berpotensi tsunami"
          : "Menunggu rilis PVMBG",
    checkedEventCount: earthquakes.length,
    latestEventTitle: latestEq?.title ?? null,
    latestEventLocation: latestEq?.nearestCity ?? latestEq?.location ?? null,
    latestEventDatetime: latestEq?.datetime ?? eqLatestWrap.releasedAt,
    latestMagnitude: latestEq?.magnitude ?? null,
    activeEvents: tsunamiActiveEvents,
  };

  // 4. Ground Movements / Landslides (merge list + latest, dedupe by id)
  const gmById = new Map<string, NationalGroundMovementItem>();
  const gmListRaw = Array.isArray(gmListWrap.payload) ? gmListWrap.payload : asRecord(gmListWrap.payload)?.data;
  for (const entry of asRecords(gmListRaw)) {
    const parsed = parseGroundMovementRecord(entry);
    if (parsed && !gmById.has(parsed.id)) gmById.set(parsed.id, parsed);
  }
  const gmLatestData = asRecord(asRecord(gmLatestWrap.payload)?.data);
  if (gmLatestData) {
    const parsed = parseGroundMovementRecord(gmLatestData, gmLatestData.rekomendasi);
    if (parsed) {
      const existing = gmById.get(parsed.id);
      if (existing) {
        gmById.set(parsed.id, {
          ...existing,
          recommendation: existing.recommendation ?? parsed.recommendation,
          description: parsed.description ?? existing.description,
        });
      } else {
        gmById.set(parsed.id, parsed);
      }
    }
  }
  const groundMovements = [...gmById.values()];

  // 5. Four parallel national summary cards (Gunung Api, Gempa Bumi, Tsunami, Gerakan Tanah)
  const topElevatedVolcanoes = volcanoes
    .filter((v) => v.level >= 3)
    .map((v) => v.name)
    .slice(0, 3);
  const latestGm = groundMovements[0] ?? null;

  const latestEqPlace = latestEq ? normalizeIndonesianRegionText(latestEq.location) : null;
  const latestGmPlace = latestGm
    ? normalizeIndonesianRegionText(
        [latestGm.regency ?? latestGm.district, latestGm.province].filter(Boolean).join(", ") || latestGm.title,
      )
    : null;

  const summaryCards: NationalHazardSummaryCard[] = [
    {
      kind: "volcano",
      title: "Gunung Api",
      headline:
        statusCounts.total > 0
          ? `${statusCounts.level4 > 0 ? `${statusCounts.level4} Awas · ` : ""}${statusCounts.level3} Siaga · ${statusCounts.level2} Waspada`
          : "Menunggu cache",
      detail:
        topElevatedVolcanoes.length > 0
          ? `Siaga: ${topElevatedVolcanoes.join(", ")} (${statusCounts.total} gunung)`
          : `${statusCounts.total} gunung api dipantau PVMBG`,
      severity: statusCounts.level4 > 0 ? "critical" : statusCounts.level3 > 0 ? "high" : "normal",
      count: statusCounts.level4 + statusCounts.level3 + statusCounts.level2,
      releasedAt: statusWrap.releasedAt ?? varWrap.releasedAt,
    },
    {
      kind: "quake",
      title: "Gempa Bumi",
      headline: latestEq
        ? `M ${latestEq.magnitude !== null ? latestEq.magnitude.toFixed(1) : "—"} · ${latestEqPlace}`
        : "Menunggu cache",
      detail: latestEq
        ? `${latestEq.depthKm !== null ? `Kedalaman ${latestEq.depthKm} km · ` : ""}${earthquakes.length} kajian PVMBG`
        : "Belum ada kajian gempa di cache",
      severity:
        latestEq?.magnitude !== null && latestEq?.magnitude !== undefined && latestEq.magnitude >= 6.0
          ? "critical"
          : latestEq?.magnitude !== null && latestEq?.magnitude !== undefined && latestEq.magnitude >= 5.0
            ? "high"
            : "normal",
      count: earthquakes.length,
      releasedAt: latestEq?.datetime ?? eqLatestWrap.releasedAt,
    },
    {
      kind: "tsunami",
      title: "Tsunami",
      headline: tsunami.statusLabel,
      detail: latestEq
        ? `Rilis terakhir: ${latestEqPlace} (${earthquakes.length} kajian)`
        : "Status dipantau dari rilis gempa PVMBG",
      severity: tsunami.hasActivePotential ? "critical" : "normal",
      count: tsunamiActiveEvents.length,
      releasedAt: tsunami.latestEventDatetime,
    },
    {
      kind: "landslide",
      title: "Gerakan Tanah",
      headline: latestGmPlace ?? "Menunggu cache",
      detail: latestGm
        ? `${groundMovements.length} tanggapan lapangan PVMBG`
        : "Belum ada laporan gerakan tanah di cache",
      severity: groundMovements.length > 0 ? "high" : "normal",
      count: groundMovements.length,
      releasedAt: latestGm?.datetime ?? gmLatestWrap.releasedAt,
    },
  ];

  // 6. Parse national dashboard statistics (/geohazard-dashboard/gunung-api, /statistics, /home/esdm)
  const dashVolcanoRoot = asRecord(dashVolcanoWrap.payload);
  const dashVolcanoData = asRecord(dashVolcanoRoot?.data) ?? dashVolcanoRoot;
  const dashStatsRoot = asRecord(dashStatsWrap.payload);
  const dashStatsData = asRecord(dashStatsRoot?.data) ?? dashStatsRoot;
  const homeEsdmRoot = asRecord(homeEsdmWrap.payload);
  const homeVolcanoGroups = asRecords(asRecord(homeEsdmRoot?.gunung_api)?.original);

  let dashAwas = statusCounts.level4;
  let dashSiaga = statusCounts.level3;
  let dashWaspada = statusCounts.level2;
  let dashNormal = statusCounts.level1;
  let statsSource: NationalDashboardStats["sourceFeed"] = "status_cache";

  const dashSummaryList = asRecords(dashVolcanoData?.summary ?? dashVolcanoData?.latest ?? dashVolcanoData?.levels);
  if (dashSummaryList.length > 0) {
    let a = 0;
    let s = 0;
    let w = 0;
    let n = 0;
    for (const grp of dashSummaryList) {
      const lvl = asNum(grp.level);
      const count = asNum(grp.jumlah ?? grp.count ?? grp.total) ?? 0;
      if (lvl === 4) a = count;
      else if (lvl === 3) s = count;
      else if (lvl === 2) w = count;
      else if (lvl === 1) n = count;
    }
    if (a + s + w + n > 0) {
      dashAwas = a;
      dashSiaga = s;
      dashWaspada = w;
      dashNormal = n;
      statsSource = "dashboard_api";
    }
  } else if (homeVolcanoGroups.length > 0 && statusCounts.total === 0) {
    for (const grp of homeVolcanoGroups) {
      const lvl = asNum(grp.level);
      const count = asNum(grp.jumlah) ?? asRecords(grp.daftar_gunungapi).length;
      if (lvl === 4) dashAwas = count;
      else if (lvl === 3) dashSiaga = count;
      else if (lvl === 2) dashWaspada = count;
      else if (lvl === 1) dashNormal = count;
    }
    if (dashAwas + dashSiaga + dashWaspada + dashNormal > 0) {
      statsSource = "home_esdm";
    }
  }

  const statVolcanoObj = asRecord(dashStatsData?.volcano ?? dashStatsData?.gunung_api);
  if (statVolcanoObj) {
    const a = asNum(statVolcanoObj.awas ?? statVolcanoObj.level4);
    const s = asNum(statVolcanoObj.siaga ?? statVolcanoObj.level3);
    const w = asNum(statVolcanoObj.waspada ?? statVolcanoObj.level2);
    const n = asNum(statVolcanoObj.normal ?? statVolcanoObj.level1);
    if (a !== null && s !== null && w !== null && n !== null && a + s + w + n > 0) {
      dashAwas = a;
      dashSiaga = s;
      dashWaspada = w;
      dashNormal = n;
      statsSource = "dashboard_api";
    }
  }

  const statReleasesObj = asRecord(dashStatsData?.releases ?? dashStatsData?.statistik ?? dashStatsData);
  const dashboardStats: NationalDashboardStats = {
    awas: dashAwas,
    siaga: dashSiaga,
    waspada: dashWaspada,
    normal: dashNormal,
    totalVolcanoes: dashAwas + dashSiaga + dashWaspada + dashNormal,
    varCount: asNum(statReleasesObj?.var ?? statReleasesObj?.total_var) ?? (volcanoes.length || null),
    venCount: asNum(statReleasesObj?.ven ?? statReleasesObj?.total_ven),
    vonaCount: asNum(statReleasesObj?.vona ?? statReleasesObj?.total_vona),
    earthquakeCount:
      asNum(statReleasesObj?.earthquake_tsunami ?? statReleasesObj?.gempa_bumi) ?? (earthquakes.length || null),
    groundMovementCount:
      asNum(statReleasesObj?.ground_movement ?? statReleasesObj?.gerakan_tanah) ?? (groundMovements.length || null),
    sourceFeed: statsSource,
  };

  return {
    volcanoes,
    volcanoCounts: statusCounts,
    dashboardStats,
    earthquakes,
    tsunami,
    groundMovements,
    summaryCards,
  };
}

/**
 * Deterministic fallback national 4-hazard assessment from cached MAGMA national feeds
 * when upstream /my-location is offline, rate-limited, or running in fixture/Docker mode.
 */
export function buildFallbackNationalProfile(
  lat: number,
  lng: number,
  snapshot: NationalHazardsSnapshot,
): NationalLocationProfile {
  let nearestVolcano: NationalLocationProfile["nearestVolcano"] = null;
  for (const v of snapshot.volcanoes) {
    const dist = haversineKmPure(lat, lng, v.lat, v.lng);
    if (!nearestVolcano || dist < nearestVolcano.distanceKm) {
      nearestVolcano = {
        code: v.code,
        name: v.name,
        level: v.level,
        statusText: v.statusText,
        distanceKm: Number(dist.toFixed(1)),
        recommendation: v.recommendation,
      };
    }
  }

  let nearestEarthquake: NationalLocationProfile["nearestEarthquake"] = null;
  for (const eq of snapshot.earthquakes) {
    if (eq.lat === null || eq.lng === null) continue;
    const dist = haversineKmPure(lat, lng, eq.lat, eq.lng);
    if (!nearestEarthquake || dist < nearestEarthquake.distanceKm) {
      nearestEarthquake = {
        title: eq.title,
        magnitude: eq.magnitude,
        location: eq.location,
        distanceKm: Number(dist.toFixed(1)),
        tsunamiPotential: eq.tsunamiPotential,
        datetime: eq.datetime,
      };
    }
  }

  let nearestGroundMovement: NationalLocationProfile["nearestGroundMovement"] = null;
  for (const gm of snapshot.groundMovements) {
    if (gm.lat === null || gm.lng === null) continue;
    const dist = haversineKmPure(lat, lng, gm.lat, gm.lng);
    if (!nearestGroundMovement || dist < nearestGroundMovement.distanceKm) {
      nearestGroundMovement = {
        title: gm.title,
        province: gm.province,
        regency: gm.regency,
        distanceKm: Number(dist.toFixed(1)),
        datetime: gm.datetime,
      };
    }
  }

  const nearActiveVolcano = nearestVolcano && nearestVolcano.distanceKm <= 25 ? nearestVolcano : null;
  const indgaFallback =
    nearActiveVolcano && nearActiveVolcano.level >= 3 && nearActiveVolcano.distanceKm <= 15
      ? 3
      : nearActiveVolcano && nearActiveVolcano.level >= 2 && nearActiveVolcano.distanceKm <= 20
        ? 2
        : 0;

  return {
    area: { province: null, regency: null },
    volcano: nearActiveVolcano
      ? {
          name: nearActiveVolcano.name,
          indga: indgaFallback,
          remark: `${nearActiveVolcano.statusText} (${nearActiveVolcano.distanceKm} km dari titik cek; data cache nasional PVMBG)`,
          laharAdvisory: false,
        }
      : null,
    earthquake: nearestEarthquake
      ? {
          kelas: `Rilis gempa PVMBG terdekat: M ${nearestEarthquake.magnitude ?? "—"} di ${nearestEarthquake.location} (${nearestEarthquake.distanceKm} km)`,
          namobj: nearestEarthquake.title,
        }
      : null,
    tsunami: {
      kelas: snapshot.tsunami.statusLabel,
      namobj: snapshot.tsunami.latestEventLocation,
    },
    groundMovement: nearestGroundMovement && nearestGroundMovement.distanceKm <= 80
      ? {
          unsur: `Tanggapan gerakan tanah PVMBG dalam ${nearestGroundMovement.distanceKm} km`,
          keterangan: nearestGroundMovement.title,
          wilayah: [nearestGroundMovement.regency, nearestGroundMovement.province].filter(Boolean).join(", ") || null,
        }
      : null,
    nearestVolcano,
    nearestEarthquake,
    nearestGroundMovement,
    sourceMode: "national_feeds_fallback",
  };
}
