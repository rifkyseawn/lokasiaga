import Dexie, { type EntityTable } from "dexie";

export interface OfflineSnapshot {
  key: string;
  payload: unknown;
  savedAt: string;
}

class LokaSiagaDB extends Dexie {
  snapshots!: EntityTable<OfflineSnapshot, "key">;

  constructor() {
    super("LokaSiagaOfflineDB");
    this.version(1).stores({ snapshots: "key, savedAt" });
  }
}

export const offlineDb = new LokaSiagaDB();

export function saveSnapshot(key: string, payload: unknown) {
  return offlineDb.snapshots.put({ key, payload, savedAt: new Date().toISOString() });
}

export async function readSnapshot<T>(key: string) {
  const snapshot = await offlineDb.snapshots.get(key).catch(() => undefined);
  return snapshot?.payload as T | undefined;
}

export async function fetchSnapshot<T extends { meta?: { is_stale: boolean }; data?: unknown }>(
  key: string, url: string, signal: AbortSignal, accept: (payload: T) => boolean,

) {
  if (navigator.onLine) {
    try {
      const response = await fetch(url, { cache: "no-store", signal });
      const payload = await response.json() as T;
      if (response.ok && accept(payload) && !signal.aborted) {
        await saveSnapshot(key, payload).catch(() => {});
        return { payload, cached: false };
      }
    } catch {
      if (signal.aborted) return null;
    }
  }

  const saved = await readSnapshot<T>(key);
  if (!saved || signal.aborted || !accept(saved)) return null;
  const payload = saved.meta ? { ...saved, meta: { ...saved.meta, is_stale: true } } : saved;
  return { payload, cached: true };
}

export async function prepareOfflineShell() {
  if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator) || !navigator.onLine) return;
  await navigator.serviceWorker.register("/sw.js");
  const registration = await navigator.serviceWorker.ready;
  const assets = performance.getEntriesByType("resource").map((resource) => resource.name);
  registration.active?.postMessage({ type: "cache-shell-assets", assets });
}
