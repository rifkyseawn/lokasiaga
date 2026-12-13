import { sql } from "drizzle-orm";
import rawSheltersFile from "../../data/semeru_shelters.json";
import { db } from "@/db";
import { getNationalHotspotDataset } from "./national-facilities";
import { buildSafeSheltersForHotspot, getNationalHotspotVillages } from "./national-routing";
import { findDynamicShelterById } from "./dynamic-hydration";

export type ShelterStatus = "OPEN" | "NEAR_FULL" | "FULL";

export interface ShelterRecord {
  id: string;
  name: string;
  district: string;
  lat: number;
  lng: number;
  graph_node_id: string | null;
  capacity: number;
  current_evacuees: number;
  vulnerable_count: number;
  status: ShelterStatus;
  linked_villages: string[];
  dependent_bridges: string[];
  urgent_needs: string[];
  officer_note: string | null;
  supply_hub_preference: string | null;
  scope: "corridor" | "national";
  hotspot_id?: string | null;
  hotspot_name?: string | null;
  updated_by?: string | null;
  updated_at?: string | null;
}

export interface ShelterUpdatePayload {
  capacity?: number;
  current_evacuees: number;
  vulnerable_count: number;
  status: ShelterStatus;
  urgent_needs: string[];
  officer_note: string | null;
  updated_by: string;
}

interface RawSemeruShelter {
  id: string;
  name: string;
  district: string;
  lat: number;
  lng: number;
  graph_node_id: string;
  capacity: number;
  current_evacuees: number;
  vulnerable_count: number;
  status: ShelterStatus;
  linked_villages: string[];
  dependent_bridges: string[];
  urgent_needs: string[];
  officer_note: string | null;
  supply_hub_preference: string;
}

interface PersistedShelterOverride {
  capacity: number;
  current_evacuees: number;
  vulnerable_count: number;
  status: ShelterStatus;
  urgent_needs: string[];
  officer_note: string | null;
  updated_by: string | null;
  updated_at: string;
}

const BASE_SEMERU_SHELTERS: ShelterRecord[] = (rawSheltersFile.shelters as RawSemeruShelter[]).map((s) => ({
  ...s,
  scope: "corridor",
  hotspot_id: null,
  hotspot_name: "Koridor Semeru",
  updated_by: null,
  updated_at: null,
}));

// In-memory cache/fallback when DB is offline or during unit tests without Postgres
const memoryOverrides = new Map<string, PersistedShelterOverride>();
let tableEnsured = false;
let ensureTableInflight: Promise<boolean> | null = null;

async function ensureShelterStatesTable(): Promise<boolean> {
  if (tableEnsured) return true;
  if (ensureTableInflight) return ensureTableInflight;
  ensureTableInflight = (async () => {
    try {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS shelter_states (
          shelter_id TEXT PRIMARY KEY,
          capacity INTEGER NOT NULL DEFAULT 0,
          current_evacuees INTEGER NOT NULL DEFAULT 0,
          vulnerable_count INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'OPEN',
          urgent_needs TEXT NOT NULL DEFAULT '[]',
          officer_note TEXT,
          updated_by TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        ALTER TABLE shelter_states ADD COLUMN IF NOT EXISTS capacity INTEGER NOT NULL DEFAULT 0
      `);
      tableEnsured = true;
      return true;
    } catch {
      return false;
    } finally {
      ensureTableInflight = null;
    }
  })();
  return ensureTableInflight;
}

function parseStatus(value: unknown): ShelterStatus {
  if (value === "OPEN" || value === "NEAR_FULL" || value === "FULL") return value;
  return "OPEN";
}

function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === "string");
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function readDbOverrides(): Promise<Map<string, PersistedShelterOverride>> {
  const merged = new Map<string, PersistedShelterOverride>(memoryOverrides);
  const queryRows = () =>
    db.execute(sql`
      SELECT shelter_id, capacity, current_evacuees, vulnerable_count, status, urgent_needs, officer_note, updated_by, updated_at
      FROM shelter_states
    `);

  let result: unknown;
  try {
    result = await queryRows();
    tableEnsured = true;
  } catch (err) {
    // Only run DDL lazily when the table or capacity column does not exist yet
    const code = (err as { code?: string; cause?: { code?: string } } | null)?.code
      ?? (err as { cause?: { code?: string } } | null)?.cause?.code;
    if (code === "42P01" || code === "42703") {
      const ready = await ensureShelterStatesTable();
      if (!ready) return merged;
      try {
        result = await queryRows();
      } catch {
        return merged;
      }
    } else {
      return merged;
    }
  }

  try {
    const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] }).rows ?? [];
    for (const rawRow of rows) {
      const row = rawRow as Record<string, unknown>;
      const id = typeof row.shelter_id === "string" ? row.shelter_id : null;
      if (!id) continue;
      merged.set(id, {
        capacity: Number(row.capacity ?? 0),
        current_evacuees: Number(row.current_evacuees ?? 0),
        vulnerable_count: Number(row.vulnerable_count ?? 0),
        status: parseStatus(row.status),
        urgent_needs: parseStringArray(row.urgent_needs),
        officer_note: typeof row.officer_note === "string" ? row.officer_note : null,
        updated_by: typeof row.updated_by === "string" ? row.updated_by : null,
        updated_at:
          row.updated_at instanceof Date
            ? row.updated_at.toISOString()
            : typeof row.updated_at === "string"
              ? row.updated_at
              : new Date().toISOString(),
      });
    }
  } catch {
    // Graceful fallback to memoryOverrides
  }
  return merged;
}

export function getBaseSemeruShelters(): ShelterRecord[] {
  return BASE_SEMERU_SHELTERS.map((s) => ({
    ...s,
    linked_villages: [...s.linked_villages],
    dependent_bridges: [...s.dependent_bridges],
    urgent_needs: [...s.urgent_needs],
  }));
}

export function getNationalShelterCandidates(): ShelterRecord[] {
  const dataset = getNationalHotspotDataset();
  const list: ShelterRecord[] = [];
  for (const hs of dataset.hotspots) {
    const hotspotShelters = buildSafeSheltersForHotspot(hs);
    const bridges = dataset.facilities
      .filter((f) => f.hotspot_id === hs.id && f.sector === "pu_bridge")
      .map((f) => f.asset_id);
    for (const s of hotspotShelters) {
      const realVillages = getNationalHotspotVillages(hs.id).map((v) => v.name);
      list.push({
        id: s.id,
        name: s.name,
        district: s.district,
        lat: s.lat,
        lng: s.lng,
        graph_node_id: null,
        capacity: s.capacity,
        current_evacuees: s.current_evacuees,
        vulnerable_count: s.vulnerable_count,
        status: s.status,
        linked_villages: realVillages.length > 0 ? realVillages : [hs.name],
        dependent_bridges: bridges,
        urgent_needs: [...s.urgent_needs],
        officer_note: s.officer_note,
        supply_hub_preference: null,
        scope: "national" as const,
        hotspot_id: hs.id,
        hotspot_name: hs.name,
        updated_by: null,
        updated_at: null,
      });
    }
  }
  return list;
}

export async function listNationalShelters(): Promise<ShelterRecord[]> {
  const overrides = await readDbOverrides();
  return getNationalShelterCandidates().map((base) => {
    const ov = overrides.get(base.id);
    if (!ov) return { ...base };
    return {
      ...base,
      capacity: ov.capacity,
      current_evacuees: ov.current_evacuees,
      vulnerable_count: ov.vulnerable_count,
      status: ov.status,
      urgent_needs: ov.urgent_needs,
      officer_note: ov.officer_note,
      updated_by: ov.updated_by,
      updated_at: ov.updated_at,
    };
  });
}

export async function listSemeruShelters(): Promise<ShelterRecord[]> {
  const overrides = await readDbOverrides();
  return BASE_SEMERU_SHELTERS.map((base) => {
    const ov = overrides.get(base.id);
    if (!ov) return { ...base };
    return {
      ...base,
      capacity: ov.capacity,
      current_evacuees: ov.current_evacuees,
      vulnerable_count: ov.vulnerable_count,
      status: ov.status,
      urgent_needs: ov.urgent_needs,
      officer_note: ov.officer_note,
      updated_by: ov.updated_by,
      updated_at: ov.updated_at,
    };
  });
}

export async function applyPersistedOverridesToShelters<T extends ShelterRecord>(items: T[]): Promise<T[]> {
  const overrides = await readDbOverrides();
  return items.map((base) => {
    const ov = overrides.get(base.id);
    if (!ov) return { ...base };
    return {
      ...base,
      capacity: ov.capacity,
      current_evacuees: ov.current_evacuees,
      vulnerable_count: ov.vulnerable_count,
      status: ov.status,
      urgent_needs: ov.urgent_needs,
      officer_note: ov.officer_note,
      updated_by: ov.updated_by,
      updated_at: ov.updated_at,
    };
  });
}

export async function updateShelterState(
  shelterId: string,
  payload: ShelterUpdatePayload,
): Promise<ShelterRecord | null> {
  const base =
    BASE_SEMERU_SHELTERS.find((s) => s.id === shelterId) ??
    getNationalShelterCandidates().find((s) => s.id === shelterId) ??
    (await findDynamicShelterById(shelterId));
  if (!base) return null;

  const updatedAt = new Date().toISOString();
  const previous = memoryOverrides.get(shelterId);
  const nextCapacity =
    typeof payload.capacity === "number" && Number.isFinite(payload.capacity)
      ? Math.max(0, Math.floor(payload.capacity))
      : previous?.capacity ?? base.capacity;
  const override: PersistedShelterOverride = {
    capacity: nextCapacity,
    current_evacuees: Math.max(0, Math.floor(payload.current_evacuees)),
    vulnerable_count: Math.max(0, Math.floor(payload.vulnerable_count)),
    status: payload.status,
    urgent_needs: payload.urgent_needs,
    officer_note: payload.officer_note,
    updated_by: payload.updated_by,
    updated_at: updatedAt,
  };

  memoryOverrides.set(shelterId, override);

  const ready = await ensureShelterStatesTable();
  if (ready) {
    try {
      await db.execute(sql`
        INSERT INTO shelter_states (shelter_id, capacity, current_evacuees, vulnerable_count, status, urgent_needs, officer_note, updated_by, updated_at)
        VALUES (
          ${shelterId},
          ${override.capacity},
          ${override.current_evacuees},
          ${override.vulnerable_count},
          ${override.status},
          ${JSON.stringify(override.urgent_needs)},
          ${override.officer_note},
          ${override.updated_by},
          NOW()
        )
        ON CONFLICT (shelter_id) DO UPDATE SET
          capacity = EXCLUDED.capacity,
          current_evacuees = EXCLUDED.current_evacuees,
          vulnerable_count = EXCLUDED.vulnerable_count,
          status = EXCLUDED.status,
          urgent_needs = EXCLUDED.urgent_needs,
          officer_note = EXCLUDED.officer_note,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
      `);
    } catch {
      // Keep memory override when DB write fails in offline demo
    }
  }

  return {
    ...base,
    ...override,
  };
}

export async function resetShelterStates(): Promise<void> {
  memoryOverrides.clear();
  const ready = await ensureShelterStatesTable();
  if (ready) {
    try {
      await db.execute(sql`DELETE FROM shelter_states`);
    } catch {
      // Ignore if DB unavailable
    }
  }
}
