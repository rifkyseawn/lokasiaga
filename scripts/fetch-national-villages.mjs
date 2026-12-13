#!/usr/bin/env node
/**
 * Pre-build script: Fetch real OpenStreetMap villages / kelurahan / nagari (`place=village|town|suburb`)
 * around ALL 48 active MAGMA national hotspots outside Koridor Semeru.
 *
 * Output: data/national-hotspot-villages.json (< 120 KB, 100% static at runtime — zero live Overpass calls).
 * Source: OpenStreetMap (ODbL 1.0) + MAGMA Indonesia, PVMBG.
 */

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const CWD = process.cwd();
const HOTSPOTS_PATH = join(CWD, "data", "national-hotspot-facilities.json");
const OUTPUT_PATH = join(CWD, "data", "national-hotspot-villages.json");

const OVERPASS_ENDPOINTS = [
  "https://ovp.dresel.systems/api-as/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
];

const MAX_VILLAGES_PER_HOTSPOT = 6;
const POLITE_DELAY_MS = 700;

function haversineKm(lat1, lng1, lat2, lng2) {
  const r = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bboxFor(lat, lng, radiusKm) {
  const dLat = radiusKm / 111.32;
  const dLng = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return `${(lat - dLat).toFixed(4)},${(lng - dLng).toFixed(4)},${(lat + dLat).toFixed(4)},${(lng + dLng).toFixed(4)}`;
}

async function queryVillages(lat, lng, radiusKm) {
  const box = bboxFor(lat, lng, radiusKm);
  const query = `[out:json][timeout:18];
(
  node["place"~"^(village|town|suburb|hamlet)$"]["name"](${box});
);
out body;`;

  let lastErr = null;
  for (let attempt = 0; attempt < OVERPASS_ENDPOINTS.length; attempt++) {
    const endpoint = OVERPASS_ENDPOINTS[attempt];
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain; charset=UTF-8",
          "User-Agent": "LokaSiaga-Prebuild-Villages/1.0 (MAGMA-Hackathon-2026)",
        },
        body: query,
        signal: AbortSignal.timeout(18_000),
      });
      if (res.ok) {
        const text = await res.text();
        if (text.trimStart().startsWith("{")) {
          const json = JSON.parse(text);
          return Array.isArray(json?.elements) ? json.elements : [];
        }
      }
      lastErr = new Error(`HTTP ${res.status}`);
      await delay(1_500 * (attempt + 1));
    } catch (err) {
      lastErr = err;
      await delay(1_500 * (attempt + 1));
    }
  }
  throw lastErr ?? new Error("Overpass villages query failed");
}

function pickVillagesForHotspot(elements, anchorLat, anchorLng, hs, maxRadiusKm) {
  const seenNames = new Set();
  const candidates = [];
  for (const el of elements) {
    const tags = el?.tags ?? {};
    const name = String(tags.name || tags["name:id"] || "").trim();
    const lat = Number(el?.lat);
    const lng = Number(el?.lon);
    if (!name || name.length < 3 || name.length > 48 || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const dist = Number(haversineKm(lat, lng, anchorLat, anchorLng).toFixed(2));
    if (dist > maxRadiusKm) continue;

    const place = tags.place || "village";
    const placeBonus = place === "village" ? 30 : place === "town" ? 26 : place === "suburb" ? 20 : 10;
    // Prefer villages close to hazard perimeter (2–14 km for volcano/landslide)
    const idealDist = hs.hazard_type === "volcano" ? 6.5 : hs.hazard_type === "landslide" ? 3.5 : 8.0;
    const distScore = Math.max(0, 35 - Math.abs(dist - idealDist) * 1.4);
    const norm = name.toLowerCase();
    if (seenNames.has(norm)) continue;
    seenNames.add(norm);

    candidates.push({
      osmId: `node/${el.id}`,
      name,
      placeType: place,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distanceFromHotspotKm: Number(haversineKm(lat, lng, hs.lat, hs.lng).toFixed(2)),
      score: placeBonus + distScore,
    });
  }

  // Spread spatially (> 1.4 km apart) so village labels on map don't overlap
  const picked = [];
  for (const cand of candidates.sort((a, b) => b.score - a.score)) {
    if (picked.length >= MAX_VILLAGES_PER_HOTSPOT) break;
    const tooClose = picked.some((p) => haversineKm(p.lat, p.lng, cand.lat, cand.lng) < 1.4);
    if (tooClose) continue;
    picked.push(cand);
  }
  return picked;
}

async function main() {
  const dataset = JSON.parse(await readFile(HOTSPOTS_PATH, "utf8"));
  const hotspots = dataset.hotspots ?? [];
  const facsByHotspot = new Map();
  for (const f of dataset.facilities ?? []) {
    if (!facsByHotspot.has(f.hotspot_id)) facsByHotspot.set(f.hotspot_id, []);
    facsByHotspot.get(f.hotspot_id).push(f);
  }

  const allVillages = [];
  let covered = 0;

  for (let i = 0; i < hotspots.length; i++) {
    const hs = hotspots[i];
    const hsFacs = facsByHotspot.get(hs.id) ?? [];

    // Anchor to centroid of actual mainland facilities when hotspot is offshore/island (>20 km away)
    let anchorLat = hs.lat;
    let anchorLng = hs.lng;
    const nearestFac = [...hsFacs].sort((a, b) => a.distance_to_hotspot_km - b.distance_to_hotspot_km)[0];
    if (nearestFac && nearestFac.distance_to_hotspot_km > 18) {
      anchorLat = nearestFac.lat;
      anchorLng = nearestFac.lng;
    }

    const initialRadius = hs.hazard_type === "quake" || hs.hazard_type === "tsunami" ? 18 : 14;
    let picked = [];
    try {
      let elements = await queryVillages(anchorLat, anchorLng, initialRadius);
      picked = pickVillagesForHotspot(elements, anchorLat, anchorLng, hs, initialRadius);
      if (picked.length < 3) {
        await delay(POLITE_DELAY_MS);
        elements = await queryVillages(anchorLat, anchorLng, 32);
        picked = pickVillagesForHotspot(elements, anchorLat, anchorLng, hs, 32);
      }
    } catch (err) {
      console.warn(`[${i + 1}/${hotspots.length}] WARN ${hs.name}: ${err instanceof Error ? err.message : err}`);
    }

    if (picked.length > 0) covered++;
    for (const v of picked) {
      const slug = v.osmId.replace("/", "_");
      allVillages.push({
        id: `nv_${hs.id}_${slug}`,
        osm_id: v.osmId,
        name: v.name,
        place_type: v.placeType,
        lat: v.lat,
        lng: v.lng,
        hotspot_id: hs.id,
        hotspot_name: hs.name,
        hotspot_hazard_type: hs.hazard_type,
        distance_to_hotspot_km: v.distanceFromHotspotKm,
      });
    }
    console.log(`[${i + 1}/${hotspots.length}] ${hs.name} -> ${picked.length} villages (${picked.map((p) => p.name).join(", ")})`);

    if (i + 1 < hotspots.length) {
      await delay(POLITE_DELAY_MS);
    }
  }

  const out = {
    generated_at: new Date().toISOString(),
    source: "OpenStreetMap (ODbL 1.0)",
    hotspot_count: hotspots.length,
    hotspot_covered_count: covered,
    village_count: allVillages.length,
    villages: allVillages,
  };
  const serialized = JSON.stringify(out, null, 2);
  await writeFile(OUTPUT_PATH, serialized, "utf8");
  console.log(`\nSaved ${OUTPUT_PATH} (${(Buffer.byteLength(serialized) / 1024).toFixed(1)} KB): ${covered}/${hotspots.length} hotspots, ${allVillages.length} real OSM villages.`);
}

main().catch((err) => {
  console.error("Failed to fetch national villages:", err);
  process.exitCode = 1;
});
