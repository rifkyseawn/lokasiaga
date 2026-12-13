/**
 * Pre-build offline road-snapping script for ALL 48 national MAGMA hotspots.
 *
 * Fetches real OpenStreetMap driving road polylines via public OSRM at pre-build time,
 * simplifies them cleanly (Douglas-Peucker, 5 decimals), and saves to
 * `data/national-road-geometries.json` so runtime routing uses ZERO external API calls
 * (100% offline/Docker safe, 0% AI/LLM).
 *
 * Usage: npx tsx scripts/fetch-national-road-geometries.ts
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { haversineKmPure } from "../src/lib/national-hazards";
import {
  collectTraversedNationalEdgesForPrebuild,
  type PrebuildEdgeDescriptor,
  type SnappedRoadEdge,
} from "../src/lib/national-routing";
import { getNationalShelterCandidates } from "../src/lib/shelter-store";

const OUTPUT_PATH = path.join(process.cwd(), "data", "national-road-geometries.json");
const OSRM_BASE = "https://router.project-osrm.org/route/v1/driving";
const CONCURRENCY = 4;
const PACING_MS = 120;

interface RoadGeomFile {
  generated_at: string | null;
  source: string;
  edges: Record<string, SnappedRoadEdge>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function perpDistSq(pt: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) {
    const px = pt[0] - a[0];
    const py = pt[1] - a[1];
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  const projX = a[0] + t * dx;
  const projY = a[1] + t * dy;
  const px = pt[0] - projX;
  const py = pt[1] - projY;
  return px * px + py * py;
}

/**
 * Douglas-Peucker simplification preserving crisp road turns while keeping JSON lightweight.
 */
function simplifyCoords(coords: [number, number][], epsDeg = 0.00018): [number, number][] {
  if (coords.length <= 2) return coords;
  const epsSq = epsDeg * epsDeg;
  const keep = new Uint8Array(coords.length);
  keep[0] = 1;
  keep[coords.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, coords.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDistSq = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const dSq = perpDistSq(coords[i], coords[start], coords[end]);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        index = i;
      }
    }
    if (maxDistSq > epsSq && index !== -1) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }

  const out: [number, number][] = [];
  for (let i = 0; i < coords.length; i++) {
    if (keep[i]) {
      out.push([Number(coords[i][0].toFixed(5)), Number(coords[i][1].toFixed(5))]);
    }
  }
  return out;
}

async function fetchOsrmEdge(edge: PrebuildEdgeDescriptor): Promise<SnappedRoadEdge | null> {
  const straightKm = haversineKmPure(edge.fromLat, edge.fromLng, edge.toLat, edge.toLng);
  const url = `${OSRM_BASE}/${edge.fromLng.toFixed(6)},${edge.fromLat.toFixed(6)};${edge.toLng.toFixed(6)},${edge.toLat.toFixed(6)}?overview=full&geometries=geojson`;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(url, {
        headers: { "User-Agent": "LokaSiaga-PreBuild/1.0 (+https://github.com/rifkyseawn/lokasiaga)" },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (res.status === 429 || res.status >= 500) {
        await sleep(800 * attempt * attempt);
        continue;
      }
      if (!res.ok) return null;

      const data = (await res.json()) as {
        code?: string;
        routes?: Array<{ distance?: number; geometry?: { coordinates?: [number, number][] } }>;
        waypoints?: Array<{ distance?: number }>;
      };

      if (data.code !== "Ok" || !data.routes?.length) return null;
      const route = data.routes[0];
      const routeKm = Number(((route.distance ?? 0) / 1000).toFixed(2));
      const coords = route.geometry?.coordinates ?? [];
      if (coords.length < 2) return null;

      // Reject cross-ocean or severely off-road snaps (>7 km snap from requested node)
      const maxWaypointSnapM = Math.max(...(data.waypoints ?? []).map((w) => w.distance ?? 0), 0);
      if (maxWaypointSnapM > 7000) return null;

      // Reject extreme ferry detours across islands
      const maxAllowedKm = Math.max(straightKm * 4.5, straightKm + 28, 8);
      if (routeKm > maxAllowedKm || routeKm < 0.05) return null;

      const simplified = simplifyCoords(coords, 0.00018);
      if (simplified.length < 2) return null;

      return { d: routeKm, c: simplified };
    } catch {
      await sleep(700 * attempt);
    }
  }
  return null;
}

function saveProgress(edges: Record<string, SnappedRoadEdge>): void {
  const payload: RoadGeomFile = {
    generated_at: new Date().toISOString(),
    source: "OpenStreetMap / OSRM (ODbL 1.0)",
    edges,
  };
  writeFileSync(OUTPUT_PATH, JSON.stringify(payload), "utf8");
}

async function snapBatch(
  targets: PrebuildEdgeDescriptor[],
  edges: Record<string, SnappedRoadEdge>,
  attempted: Set<string>,
  label: string,
): Promise<{ snapped: number; skipped: number }> {
  const queue = targets.filter((e) => !edges[e.key] && !attempted.has(e.key));
  console.log(`[osrm-national] ${label}: ${queue.length} edges to snap (cached: ${Object.keys(edges).length})`);
  if (queue.length === 0) return { snapped: 0, skipped: 0 };

  let cursor = 0;
  let snapped = 0;
  let skipped = 0;
  let processed = 0;

  async function worker(): Promise<void> {
    while (true) {
      const idx = cursor++;
      if (idx >= queue.length) break;
      const edge = queue[idx];
      attempted.add(edge.key);
      const res = await fetchOsrmEdge(edge);
      if (res) {
        edges[edge.key] = res;
        snapped++;
      } else {
        skipped++;
      }
      processed++;
      if (processed % 60 === 0 || processed === queue.length) {
        console.log(
          `[osrm-national] ${label} progress: ${processed}/${queue.length} (snapped: ${snapped}, no-road: ${skipped})`,
        );
        saveProgress(edges);
      }
      await sleep(PACING_MS);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  saveProgress(edges);
  return { snapped, skipped };
}

async function main(): Promise<void> {
  const edges: Record<string, SnappedRoadEdge> = {};
  if (existsSync(OUTPUT_PATH)) {
    try {
      const existing = JSON.parse(readFileSync(OUTPUT_PATH, "utf8")) as RoadGeomFile;
      Object.assign(edges, existing.edges ?? {});
    } catch {
      // Fresh start
    }
  }

  const allShelters = getNationalShelterCandidates();
  const attempted = new Set<string>();

  // Pass 1: snap all traversed edges under baseline graph weights
  const pass1Edges = collectTraversedNationalEdgesForPrebuild(allShelters, edges);
  await snapBatch(pass1Edges, edges, attempted, "Pass 1");

  // Pass 2: re-evaluate Dijkstra with snapped OSRM driving distances and snap any newly preferred edges
  const pass2Edges = collectTraversedNationalEdgesForPrebuild(allShelters, edges);
  await snapBatch(pass2Edges, edges, attempted, "Pass 2");

  // Pass 3: final convergence check
  const pass3Edges = collectTraversedNationalEdgesForPrebuild(allShelters, edges);
  await snapBatch(pass3Edges, edges, attempted, "Pass 3");

  saveProgress(edges);
  const finalSizeKb = Math.round(readFileSync(OUTPUT_PATH).length / 1024);
  console.log(
    `[osrm-national] DONE! Saved ${Object.keys(edges).length} real OSM road edges (${finalSizeKb} KB) to data/national-road-geometries.json`,
  );
}

main().catch((err) => {
  console.error("[osrm-national] FATAL:", err);
  process.exit(1);
});
