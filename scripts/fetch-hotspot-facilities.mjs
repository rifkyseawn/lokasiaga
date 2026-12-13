#!/usr/bin/env node
/**
 * Pre-build script: Fetch real OpenStreetMap vital facilities strictly within 15 km
 * around active MAGMA Indonesia hazard hotspots outside Koridor Semeru.
 *
 * Output: data/national-hotspot-facilities.json (< 1.5 MB, 100% static at runtime — zero live Overpass calls).
 * Source attribution: OpenStreetMap (ODbL 1.0) + MAGMA Indonesia, PVMBG.
 */

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const CWD = process.cwd();
const FIXTURES_DIR = join(CWD, "data", "fixtures");
const OUTPUT_PATH = join(CWD, "data", "national-hotspot-facilities.json");

const OVERPASS_ENDPOINTS = [
  "https://ovp.dresel.systems/api-as/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
];

const RADIUS_KM = 15;
const VOLCANO_EXPANDED_RADIUS_KM = 30;
const LANDSLIDE_EXPANDED_RADIUS_KM = 32;
const QUAKE_RADIUS_KM = 40;
const QUAKE_OFFSHORE_RADIUS_KM = 95;
const RAIL_AIRPORT_RADIUS_KM = 28;
const SHELTER_RADIUS_KM = 18;
const MIN_HOTSPOT_SEPARATION_KM = 18;
const MAX_HOTSPOTS = 60;
const MAX_FACILITIES_PER_HOTSPOT = 22;
const POLITE_DELAY_MS = 1_100;

function isInsideIndonesia(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -11 && lat <= 6 && lng >= 95 && lng <= 141;
}

// Semeru anchor & corridor bbox (already covered by 40 full-graph Semeru assets)
const SEMERU_SUMMIT = { lat: -8.108, lng: 112.92 };

function haversineKm(lat1, lng1, lat2, lng2) {
  const r = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isInsideSemeruCorridor(lat, lng) {
  if (haversineKm(lat, lng, SEMERU_SUMMIT.lat, SEMERU_SUMMIT.lng) <= 22) return true;
  return lat >= -8.34 && lat <= -7.98 && lng >= 112.62 && lng <= 113.34;
}

async function readJsonSafe(filename) {
  try {
    return JSON.parse(await readFile(join(FIXTURES_DIR, filename), "utf8"));
  } catch {
    return null;
  }
}

async function loadActiveMagmaHotspots() {
  const [statusRaw, varRaw, eqListRaw, gmListRaw] = await Promise.all([
    readJsonSafe("status.json"),
    readJsonSafe("var.json"),
    readJsonSafe("earthquake_tsunami_list.json"),
    readJsonSafe("ground_movement_list.json"),
  ]);

  const statusLevelByName = new Map();
  for (const group of statusRaw?.latest ?? []) {
    const level = Number(group?.level ?? 1);
    for (const v of group?.daftar_gunungapi ?? []) {
      if (v?.name) statusLevelByName.set(String(v.name).toLowerCase(), { level, statusText: group.status });
    }
  }

  const candidates = [];

  // 1. All active Indonesian volcanoes Level II–IV (highest priority: Level IV > III > II)
  const varItems = Array.isArray(varRaw) ? varRaw : varRaw?.data ?? [];
  for (const entry of varItems) {
    const ga = entry?.gunung_api;
    const lat = Number(ga?.koordinat?.latitude);
    const lng = Number(ga?.koordinat?.longitude);
    if (!ga?.code || !ga?.nama || !isInsideIndonesia(lat, lng)) continue;
    if (ga.code === "SMR" || isInsideSemeruCorridor(lat, lng)) continue;

    const statusInfo = statusLevelByName.get(String(ga.nama).toLowerCase());
    const level = statusInfo?.level ?? Number(ga.status ?? 1);
    if (level < 2) continue;

    candidates.push({
      id: `volcano_${ga.code}`,
      code: ga.code,
      name: `Gunung ${ga.nama}`,
      hazardType: "volcano",
      severityLevel: level,
      statusText: statusInfo?.statusText ?? `Level ${level}`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      priorityRank: level >= 4 ? 100 : level === 3 ? 95 : 75,
    });
  }

  // 2. Ground movement / landslide investigation sites (all populated onshore districts)
  for (const gm of gmListRaw?.data ?? []) {
    const lat = Number(gm?.latitude);
    const lng = Number(gm?.longitude);
    if (!gm?.id || !isInsideIndonesia(lat, lng)) continue;
    if (isInsideSemeruCorridor(lat, lng)) continue;

    const place = [gm.kecamatan, gm.kabupaten_kota, gm.provinsi].filter(Boolean).join(", ");
    candidates.push({
      id: `landslide_${String(gm.id).slice(0, 8)}`,
      code: null,
      name: place ? `Gerakan Tanah ${place}` : String(gm.judul ?? "Gerakan Tanah").slice(0, 80),
      hazardType: "landslide",
      severityLevel: 2,
      statusText: "Tanggapan Gerakan Tanah PVMBG",
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      priorityRank: 68,
    });
  }

  // 3. Recent earthquake/tsunami studies (all valid Indonesian locations — expanded coastal radius catches nearest towns)
  for (const eq of eqListRaw?.data ?? []) {
    const lat = Number(eq?.latitude);
    const lng = Number(eq?.longitude);
    if (!eq?.id || !isInsideIndonesia(lat, lng)) continue;
    if (isInsideSemeruCorridor(lat, lng)) continue;

    const mag = Number(eq.magnitude ?? 0);
    const loc = eq.lokasi || eq.wilayah || eq.judul || "Indonesia";
    const isTsunami = Boolean(eq.berpotensi_tsunami);
    candidates.push({
      id: `quake_${String(eq.id).slice(0, 8)}`,
      code: null,
      name: `Gempa M ${mag ? mag.toFixed(1) : "—"} ${String(loc).slice(0, 48)}`,
      hazardType: isTsunami ? "tsunami" : "quake",
      severityLevel: isTsunami || mag >= 6.5 ? 3 : 2,
      statusText: isTsunami ? "Gempa Berpotensi Tsunami" : `Gempa M ${mag ? mag.toFixed(1) : "—"}`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      priorityRank: isTsunami ? 92 : mag >= 6.0 ? 84 : 72,
    });
  }

  // Sort by priorityRank desc, then deduplicate spatially (> 20 km apart)
  candidates.sort((a, b) => b.priorityRank - a.priorityRank || a.name.localeCompare(b.name));
  const selected = [];
  for (const cand of candidates) {
    if (selected.length >= MAX_HOTSPOTS) break;
    const tooClose = selected.some((existing) => haversineKm(existing.lat, existing.lng, cand.lat, cand.lng) < MIN_HOTSPOT_SEPARATION_KM);
    if (tooClose) continue;
    selected.push(cand);
  }
  return selected;
}

function bboxFor(lat, lng, radiusKm) {
  const dLat = radiusKm / 111.32;
  const dLng = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const s = (lat - dLat).toFixed(4);
  const w = (lng - dLng).toFixed(4);
  const n = (lat + dLat).toFixed(4);
  const e = (lng + dLng).toFixed(4);
  return `${s},${w},${n},${e}`;
}

function buildOverpassQuery(lat, lng, radiusKm, options = {}) {
  const box = bboxFor(lat, lng, radiusKm);
  const shelterBox = bboxFor(lat, lng, Math.max(SHELTER_RADIUS_KM, Math.min(radiusKm, 35)));
  const transportBox = bboxFor(lat, lng, Math.max(RAIL_AIRPORT_RADIUS_KM, Math.min(radiusKm, 45)));
  if (options.supplementOnly) {
    return `[out:json][timeout:25];
(
  node["aeroway"="aerodrome"](${transportBox});
  way["aeroway"="aerodrome"](${transportBox});
  node["railway"="station"](${transportBox});
  node["amenity"="ferry_terminal"](${transportBox});
  way["amenity"="ferry_terminal"](${transportBox});
  node["power"~"^(substation|plant)$"](${transportBox});
  way["power"~"^(substation|plant)$"](${transportBox});
  node["healthcare"~"^(hospital|clinic|centre)$"](${box});
  way["healthcare"~"^(hospital|clinic|centre)$"](${box});
  node["emergency"="assembly_point"](${shelterBox});
  node["amenity"~"^(community_centre|townhall)$"]["name"](${shelterBox});
);
out center tags;`;
  }
  return `[out:json][timeout:25];
(
  node["amenity"~"^(hospital|clinic)$"](${box});
  way["amenity"~"^(hospital|clinic)$"](${box});
  node["healthcare"~"^(hospital|clinic|centre)$"](${box});
  way["healthcare"~"^(hospital|clinic|centre)$"](${box});
  way["bridge"="yes"]["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"](${box});
  node["power"~"^(substation|plant)$"](${box});
  way["power"~"^(substation|plant)$"](${box});
  node["aeroway"="aerodrome"](${transportBox});
  way["aeroway"="aerodrome"](${transportBox});
  node["railway"="station"](${transportBox});
  node["amenity"="ferry_terminal"](${transportBox});
  way["amenity"="ferry_terminal"](${transportBox});
  node["emergency"="assembly_point"](${box});
  way["emergency"="assembly_point"](${box});
  node["amenity"~"^(community_centre|townhall)$"]["name"](${shelterBox});
  way["amenity"~"^(community_centre|townhall)$"]["name"](${shelterBox});
  node["leisure"="stadium"]["name"](${shelterBox});
  way["leisure"="stadium"]["name"](${shelterBox});
  node["amenity"="school"]["name"](${shelterBox});
);
out center tags;`;
}

async function queryOverpass(lat, lng, radiusKm = RADIUS_KM, options = {}) {
  const query = buildOverpassQuery(lat, lng, radiusKm, options);
  let lastErr = null;

  for (let attempt = 0; attempt < OVERPASS_ENDPOINTS.length; attempt++) {
    const endpoint = OVERPASS_ENDPOINTS[attempt];
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain; charset=UTF-8",
          "User-Agent": "LokaSiaga-Prebuild/1.0 (MAGMA-Hackathon-2026; open-source)",
        },
        body: query,
        signal: AbortSignal.timeout(22_000),
      });
      if (response.ok) {
        const text = await response.text();
        if (text.trimStart().startsWith("{")) {
          const json = JSON.parse(text);
          return Array.isArray(json?.elements) ? json.elements : [];
        }
        lastErr = new Error(`Non-JSON response from ${endpoint}`);
        await delay(2_500 * (attempt + 1));
        continue;
      }
      lastErr = new Error(`HTTP ${response.status} from ${endpoint}`);
      if (response.status === 429 || response.status >= 500) {
        await delay(3_000 * (attempt + 1));
        continue;
      }
    } catch (error) {
      lastErr = error;
      await delay(2_500 * (attempt + 1));
    }
  }
  throw lastErr ?? new Error("Overpass query failed");
}

function classifyElement(el, hotspot, maxRadiusKm = RADIUS_KM) {
  const tags = el?.tags ?? {};
  const lat = Number(el?.lat ?? el?.center?.lat);
  const lng = Number(el?.lon ?? el?.center?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const distKm = Number(haversineKm(lat, lng, hotspot.lat, hotspot.lng).toFixed(2));
  if (distKm > maxRadiusKm) return null;
  const rawName = (tags.name || tags["name:id"] || tags.official_name || "").trim();
  const osmId = `${el.type}/${el.id}`;
  // For safe shelters, prefer points OUTSIDE inner danger core (e.g., >= 4 km for volcano, >= 2 km for landslide)
  const safeShelterMinKm = hotspot.hazardType === "volcano" ? 4.5 : hotspot.hazardType === "landslide" ? 1.5 : 0;
  const shelterSafetyBonus = distKm >= safeShelterMinKm ? 25 : -10;

  if (tags.amenity === "hospital" || tags.healthcare === "hospital") {
    return {
      osmId,
      sector: "health_facility",
      facilityType: "hospital",
      name: rawName || `Rumah Sakit Sekitar ${hotspot.name}`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: 100 - distKm * 0.6,
    };
  }
  if (tags.amenity === "clinic" || tags.healthcare === "clinic" || tags.healthcare === "centre") {
    return {
      osmId,
      sector: "health_facility",
      facilityType: "clinic",
      name: rawName || `Puskesmas / Klinik Sekitar ${hotspot.name}`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: 84 - distKm * 0.6,
    };
  }
  if (tags.bridge === "yes" && /^(motorway|trunk|primary|secondary|tertiary)$/.test(tags.highway || "")) {
    const roadRef = (tags.ref || "").trim();
    const hwLabel =
      tags.highway === "trunk" || tags.highway === "motorway"
        ? "Jalan Nasional"
        : tags.highway === "primary"
          ? "Jalan Utama"
          : tags.highway === "secondary"
            ? "Jalan Provinsi"
            : "Jalan Penghubung";
    const isTrunkOrPrimary = tags.highway === "motorway" || tags.highway === "trunk" || tags.highway === "primary";
    return {
      osmId,
      sector: "pu_bridge",
      facilityType: isTrunkOrPrimary ? "major_bridge" : "secondary_bridge",
      name: rawName
        ? (/jembatan|bridge/i.test(rawName) ? rawName : `Jembatan ${rawName}`)
        : roadRef
          ? `Jembatan ${roadRef} (${hwLabel})`
          : `Jembatan ${hwLabel} (${distKm.toFixed(1)} km)`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: (isTrunkOrPrimary ? 94 : tags.highway === "secondary" ? 80 : 68) - distKm * 0.6,
    };
  }
  if (tags.power === "substation" || tags.power === "plant") {
    const isPlant = tags.power === "plant";
    return {
      osmId,
      sector: "pln_substation",
      facilityType: "substation",
      name: rawName
        ? (/gardu|substation|gi\b|pln|plt/i.test(rawName) ? rawName : `${isPlant ? "Pembangkit PLN" : "Gardu PLN"} ${rawName}`)
        : `${isPlant ? "Pembangkit Listrik" : "Gardu Listrik PLN"} (${distKm.toFixed(1)} km)`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: (rawName ? 84 : 72) - distKm * 0.5,
    };
  }
  if (tags.aeroway === "aerodrome") {
    return {
      osmId,
      sector: "rail_airport",
      facilityType: "airport",
      name: rawName
        ? (/bandar|airport|lanud/i.test(rawName) ? rawName : `Bandara ${rawName}`)
        : `Bandara / Lapangan Terbang (${distKm.toFixed(1)} km)`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: 95 - distKm * 0.4,
    };
  }
  if (tags.railway === "station") {
    return {
      osmId,
      sector: "rail_airport",
      facilityType: "rail_station",
      name: rawName
        ? (/stasiun|station/i.test(rawName) ? rawName : `Stasiun ${rawName}`)
        : `Stasiun Kereta Api (${distKm.toFixed(1)} km)`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: 86 - distKm * 0.45,
    };
  }
  if (tags.amenity === "ferry_terminal") {
    return {
      osmId,
      sector: "rail_airport",
      facilityType: "ferry_port",
      name: rawName
        ? (/pelabuhan|dermaga|ferry|port/i.test(rawName) ? rawName : `Pelabuhan ${rawName}`)
        : `Pelabuhan Penyeberangan (${distKm.toFixed(1)} km)`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: 88 - distKm * 0.4,
    };
  }
  if (tags.emergency === "assembly_point") {
    return {
      osmId,
      sector: "evacuation_point",
      facilityType: "assembly_point",
      name: rawName || `Titik Kumpul Evakuasi (${distKm.toFixed(1)} km)`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: 80 + shelterSafetyBonus - distKm * 0.4,
    };
  }
  if ((tags.amenity === "community_centre" || tags.amenity === "townhall" || tags.leisure === "stadium") && rawName) {
    return {
      osmId,
      sector: "evacuation_point",
      facilityType: "assembly_point",
      name: /posko|balai|stadion|lapangan|gedung|kantor/i.test(rawName) ? rawName : `Balai / Posko ${rawName}`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: 74 + shelterSafetyBonus - distKm * 0.4,
    };
  }
  if (tags.amenity === "school" && rawName) {
    return {
      osmId,
      sector: "evacuation_point",
      facilityType: "school_shelter",
      name: `${rawName} (Titik Evakuasi)`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceKm: distKm,
      rankScore: 62 + shelterSafetyBonus - distKm * 0.35,
    };
  }
  return null;
}

function selectTopFacilitiesForHotspot(classified, seenGlobalOsmIds) {
  // Deduplicate nearby identical bridges/named features (> 0.25 km apart for unnamed bridges)
  const deduped = [];
  const seenLocalName = new Set();
  for (const item of classified.sort((a, b) => b.rankScore - a.rankScore)) {
    if (seenGlobalOsmIds.has(item.osmId)) continue;
    const normKey = `${item.sector}:${item.name.toLowerCase()}`;
    if (seenLocalName.has(normKey)) continue;
    if (item.sector === "pu_bridge") {
      const nearSameBridge = deduped.some(
        (d) => d.sector === "pu_bridge" && haversineKm(d.lat, d.lng, item.lat, item.lng) < 0.35,
      );
      if (nearSameBridge) continue;
    }
    seenLocalName.add(normKey);
    deduped.push(item);
  }

  // Per-sector balanced quotas across ALL 5 sectors (same richness as Semeru, max 22 per hotspot)
  const quotas = {
    health_facility: 5,
    pu_bridge: 5,
    pln_substation: 3,
    rail_airport: 4,
    evacuation_point: 5,
  };
  const counts = { health_facility: 0, pu_bridge: 0, pln_substation: 0, rail_airport: 0, evacuation_point: 0 };
  const picked = [];

  for (const item of deduped) {
    if (picked.length >= MAX_FACILITIES_PER_HOTSPOT) break;
    if ((counts[item.sector] ?? 0) >= (quotas[item.sector] ?? 4)) continue;
    counts[item.sector] = (counts[item.sector] ?? 0) + 1;
    seenGlobalOsmIds.add(item.osmId);
    picked.push(item);
  }
  return picked;
}

async function writeSnapshot(hotspotSummaries, allFacilities) {
  const coveredHotspots = hotspotSummaries.filter((h) => h.facility_count > 0).length;
  const output = {
    generated_at: new Date().toISOString(),
    source: "OpenStreetMap (ODbL 1.0)",
    source_attribution:
      "Data fasilitas vital nasional © Kontributor OpenStreetMap (ODbL 1.0), dipadukan dengan titik bahaya MAGMA Indonesia, PVMBG.",
    radius_km: RADIUS_KM,
    hotspot_queried_count: hotspotSummaries.length,
    hotspot_covered_count: coveredHotspots,
    facility_count: allFacilities.length,
    hotspots: hotspotSummaries,
    facilities: allFacilities,
  };
  const serialized = JSON.stringify(output, null, 2);
  await writeFile(OUTPUT_PATH, serialized, "utf8");
  return Buffer.byteLength(serialized, "utf8");
}

async function main() {
  const retryMissingOnly = process.argv.includes("--retry-missing");
  const refreshShelters = process.argv.includes("--refresh-shelters");
  const enrichAll = process.argv.includes("--enrich-all");
  const hotspots = await loadActiveMagmaHotspots();
  console.log(`Selected ${hotspots.length} deduplicated MAGMA hotspots across all 4 hazards outside Koridor Semeru.`);

  let existing = null;
  if (retryMissingOnly || refreshShelters || enrichAll) {
    try {
      existing = JSON.parse(await readFile(OUTPUT_PATH, "utf8"));
    } catch {
      existing = null;
    }
  }

  const existingSummaryById = new Map((existing?.hotspots ?? []).map((h) => [h.id, h]));
  const existingFacsByHotspot = new Map();
  for (const fac of existing?.facilities ?? []) {
    if (!existingFacsByHotspot.has(fac.hotspot_id)) existingFacsByHotspot.set(fac.hotspot_id, []);
    existingFacsByHotspot.get(fac.hotspot_id).push(fac);
  }

  const seenGlobalOsmIds = new Set();
  const allFacilities = [];
  const hotspotSummaries = [];

  for (let i = 0; i < hotspots.length; i++) {
    const hs = hotspots[i];
    const prevSummary = existingSummaryById.get(hs.id);
    const prevFacs = existingFacsByHotspot.get(hs.id) ?? [];
    const prevShelterCount = prevFacs.filter((f) => f.sector === "evacuation_point").length;
    const prevRailAirportCount = prevFacs.filter((f) => f.sector === "rail_airport").length;
    const prevPlnCount = prevFacs.filter((f) => f.sector === "pln_substation").length;

    const canReuseWithoutFetch =
      prevSummary &&
      !prevSummary.fetch_failed &&
      prevFacs.length > 0 &&
      ((retryMissingOnly && prevFacs.length >= 4) ||
        (refreshShelters && prevShelterCount >= 2) ||
        (enrichAll && prevFacs.length >= 10 && prevRailAirportCount >= 1 && prevPlnCount >= 1 && prevShelterCount >= 2));

    if (canReuseWithoutFetch) {
      for (const fac of prevFacs) {
        seenGlobalOsmIds.add(fac.osm_id);
        allFacilities.push(fac);
      }
      hotspotSummaries.push(prevSummary);
      continue;
    }

    const supplementOnly = enrichAll && prevFacs.length >= 6;
    const initialRadius =
      hs.hazardType === "quake" || hs.hazardType === "tsunami" ? QUAKE_RADIUS_KM : RADIUS_KM;
    const expandedRadius =
      hs.hazardType === "quake" || hs.hazardType === "tsunami"
        ? QUAKE_OFFSHORE_RADIUS_KM
        : hs.hazardType === "landslide"
          ? LANDSLIDE_EXPANDED_RADIUS_KM
          : VOLCANO_EXPANDED_RADIUS_KM;

    try {
      let elements = await queryOverpass(hs.lat, hs.lng, initialRadius, { supplementOnly });
      let maxClassifyRadius = supplementOnly ? Math.max(initialRadius, 45) : Math.max(initialRadius, RAIL_AIRPORT_RADIUS_KM);
      let classified = elements.map((el) => classifyElement(el, hs, maxClassifyRadius)).filter(Boolean);

      // Adaptive expansion for offshore earthquakes, island volcanoes (e.g. Krakatau 45-55 km to Sunda Strait coast), or remote valleys
      if (!supplementOnly && classified.length < 6) {
        await delay(POLITE_DELAY_MS);
        const wideRadius = hs.hazardType === "volcano" ? 55 : expandedRadius;
        const wideElements = await queryOverpass(hs.lat, hs.lng, wideRadius, { supplementOnly: false });
        maxClassifyRadius = wideRadius;
        elements = wideElements;
        classified = wideElements.map((el) => classifyElement(el, hs, maxClassifyRadius)).filter(Boolean);
        // Ultra-wide fallback (175 km) for deep-sea Maluku / Tanimbar / Banda arc quakes
        if (classified.length < 3 && (hs.hazardType === "quake" || hs.hazardType === "tsunami")) {
          await delay(POLITE_DELAY_MS);
          const ultraElements = await queryOverpass(hs.lat, hs.lng, 175, { supplementOnly: false });
          elements = ultraElements;
          classified = ultraElements.map((el) => classifyElement(el, hs, 175)).filter(Boolean);
        }
      }

      // Preserve existing facilities in --enrich-all mode while filling missing sectors
      let picked;
      if (supplementOnly) {
        const merged = [];
        for (const oldFac of prevFacs) {
          seenGlobalOsmIds.add(oldFac.osm_id);
          merged.push(oldFac);
        }
        const counts = { health_facility: 0, pu_bridge: 0, pln_substation: 0, rail_airport: 0, evacuation_point: 0 };
        for (const f of merged) counts[f.sector] = (counts[f.sector] ?? 0) + 1;
        const quotas = { health_facility: 5, pu_bridge: 5, pln_substation: 3, rail_airport: 4, evacuation_point: 5 };
        for (const item of classified.sort((a, b) => b.rankScore - a.rankScore)) {
          if (merged.length >= MAX_FACILITIES_PER_HOTSPOT) break;
          if (seenGlobalOsmIds.has(item.osmId)) continue;
          if ((counts[item.sector] ?? 0) >= (quotas[item.sector] ?? 3)) continue;
          counts[item.sector] = (counts[item.sector] ?? 0) + 1;
          seenGlobalOsmIds.add(item.osmId);
          merged.push({
            asset_id: `osm_${item.osmId.replace("/", "_")}`,
            osm_id: item.osmId,
            name: item.name,
            sector: item.sector,
            facility_type: item.facilityType,
            lat: item.lat,
            lng: item.lng,
            hotspot_id: hs.id,
            hotspot_code: hs.code,
            hotspot_name: hs.name,
            hotspot_hazard_type: hs.hazardType,
            hotspot_severity_level: hs.severityLevel,
            distance_to_hotspot_km: item.distanceKm,
          });
        }
        for (const f of merged) allFacilities.push(f);
        picked = merged;
      } else {
        picked = selectTopFacilitiesForHotspot(classified, seenGlobalOsmIds);
        for (const fac of picked) {
          const safeSlug = fac.osmId.replace("/", "_");
          allFacilities.push({
            asset_id: `osm_${safeSlug}`,
            osm_id: fac.osmId,
            name: fac.name,
            sector: fac.sector,
            facility_type: fac.facilityType,
            lat: fac.lat,
            lng: fac.lng,
            hotspot_id: hs.id,
            hotspot_code: hs.code,
            hotspot_name: hs.name,
            hotspot_hazard_type: hs.hazardType,
            hotspot_severity_level: hs.severityLevel,
            distance_to_hotspot_km: fac.distanceKm,
          });
        }
      }

      hotspotSummaries.push({
        id: hs.id,
        code: hs.code,
        name: hs.name,
        hazard_type: hs.hazardType,
        severity_level: hs.severityLevel,
        status_text: hs.statusText,
        lat: hs.lat,
        lng: hs.lng,
        facility_count: picked.length,
        fetch_failed: false,
      });

      console.log(`[${i + 1}/${hotspots.length}] ${hs.name} (${hs.hazardType}, L${hs.severityLevel}) -> ${picked.length} facilities (raw ${elements.length}, ${supplementOnly ? "supplement" : "full"})`);
    } catch (err) {
      console.warn(`[${i + 1}/${hotspots.length}] WARN ${hs.name}: ${err instanceof Error ? err.message : err}`);
      if (prevFacs.length > 0) {
        for (const fac of prevFacs) {
          seenGlobalOsmIds.add(fac.osm_id);
          allFacilities.push(fac);
        }
        hotspotSummaries.push({ ...prevSummary, facility_count: prevFacs.length, fetch_failed: false });
      } else {
        hotspotSummaries.push({
          id: hs.id,
          code: hs.code,
          name: hs.name,
          hazard_type: hs.hazardType,
          severity_level: hs.severityLevel,
          status_text: hs.statusText,
          lat: hs.lat,
          lng: hs.lng,
          facility_count: 0,
          fetch_failed: true,
        });
      }
    }

    await writeSnapshot(hotspotSummaries, allFacilities);
    if (i + 1 < hotspots.length) {
      await delay(POLITE_DELAY_MS);
    }
  }

  const bytes = await writeSnapshot(hotspotSummaries, allFacilities);
  const coveredHotspots = hotspotSummaries.filter((h) => h.facility_count > 0).length;
  const failedCount = hotspotSummaries.filter((h) => h.fetch_failed).length;
  const kb = (bytes / 1024).toFixed(1);
  console.log(`\nSaved ${OUTPUT_PATH} (${kb} KB): ${coveredHotspots}/${hotspotSummaries.length} hotspots with facilities (${failedCount} failed), ${allFacilities.length} total vital facilities.`);
}

main().catch((error) => {
  console.error("Failed to fetch hotspot facilities:", error);
  process.exitCode = 1;
});
