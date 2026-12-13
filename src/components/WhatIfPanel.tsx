"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ComplianceBanner } from "./ComplianceBanner";
import type { MinLogisticsEstimate, PriorityAssetItem, RoutePayload, ZoneCheckMatchedZone } from "./types";

const scenarios = {
  bridge_cut: "Lahar / Putus akses jembatan",
  vona_red_west: "VONA RED, abu vulkanik ke barat",
  quake_m65: "Gempa M 6,5 & Risiko Tsunami",
  landslide_piket_nol: "Gerakan Tanah / Longsor Piket Nol",
  zone_entry_semeru: "Masuk zona rawan Semeru",
} as const;

const bridgeNames = {
  bridge_gladak_perak: "Jembatan Gladak Perak",
  bridge_tempursari: "Jembatan Kali Glidik II (Tempursari)",
  bridge_regoyo: "Jembatan Regoyo",
} as const;

type Scenario = keyof typeof scenarios;
type BridgeId = keyof typeof bridgeNames;
const scenarioOptions = Object.entries(scenarios);
const bridgeOptions = Object.keys(bridgeNames) as BridgeId[];

const villageStatuses = {
  normal: "Akses koridor tersedia dalam model",
  detour_minor: "Rute memutar",
  corridor_isolated: "Koridor utama terganggu",
  strictly_disconnected: "Akses koridor terputus",
};

interface WhatIfResultData {
  scenario: Scenario;
  cut_asset_ids: string[];
  assets: PriorityAssetItem[];
  human_impact: {
    affected_villages: string[];
    strictly_disconnected_villages: string[];
    isolated_population_estimate: number;
    max_detour_km: number;
    villages: {
      name: string;
      status: keyof typeof villageStatuses;
      primary_route: RoutePayload | null;
      evacuation_route: RoutePayload | null;
    }[];
  };
  min_logistics: MinLogisticsEstimate;
  zone_entry: {
    in_hazard_zone: boolean;
    matched_zones: Pick<ZoneCheckMatchedZone, "id" | "name">[];
    escape_route: RoutePayload | null;
  } | null;
}

interface WhatIfProps {
  assets?: PriorityAssetItem[];
}

const card = "min-w-0 space-y-3 rounded-2xl border border-border-subtle/70 bg-card p-4";
const secondary = "text-sm leading-relaxed text-ink-secondary";
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-p3-fg";
const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });

function bridgeLabel(id: string, assets: PriorityAssetItem[] | undefined) {
  return assets?.find((asset) => asset.asset_id === id)?.name || (Object.hasOwn(bridgeNames, id) ? bridgeNames[id as BridgeId] : id);
}

function routeLabel(route: RoutePayload | null) {
  if (!route) return "Rute belum tersedia.";
  if (!route.reachable) return "Tidak terjangkau dalam model.";
  const destination = route.target_name || "Tujuan pada graf";
  return route.distance_km === null ? destination : `${destination} (${number.format(route.distance_km)} km)`;
}

export function WhatIfResults({ result, assets }: { result: WhatIfResultData } & WhatIfProps) {
  const impact = result.human_impact;
  const logistics = result.min_logistics;
  const zone = result.zone_entry;

  return (
    <section className={card} aria-label="Hasil simulasi">
      <header className="space-y-1 border-l-4 border-warn-border pl-3">
        <p className="text-xs font-semibold text-warn-fg">HASIL LATIHAN</p>
        <h3 className="font-semibold">{scenarios[result.scenario]}</h3>
        <p className={secondary}>Hasil model mencakup blokir yang sudah berlaku dan asumsi skenario. Bukan perbandingan dengan kondisi saat ini.</p>
      </header>
      {result.cut_asset_ids.length > 0 && (
        <p className="wrap-anywhere text-sm"><span className="font-semibold">Aset diasumsikan ditutup: </span>{result.cut_asset_ids.map((id) => bridgeLabel(id, assets)).join(", ")}</p>
      )}

      {zone && (
        <div className="space-y-1 rounded-lg bg-panel p-3 text-sm">
          <h4 className="font-semibold">Uji masuk zona</h4>
          <p>{zone.in_hazard_zone ? "Titik latihan berada di zona model." : "Titik latihan tidak terdeteksi di zona model. Ini bukan jaminan aman."}</p>
          {zone.matched_zones.length > 0 && <ul className="list-disc pl-5">{zone.matched_zones.map(({ id, name }) => <li key={id}>{name}</li>)}</ul>}
          <p>Rute keluar: {routeLabel(zone.escape_route)}</p>
          <p className={secondary}>Geofence untuk latihan, bukan zonasi resmi PVMBG.</p>
        </div>
      )}

      <div className="space-y-2 border-t border-border-subtle/70 pt-3">
        <h4 className="font-semibold">Dampak akses dalam model</h4>
        <dl className="space-y-2 text-sm">
          <div><dt className="font-medium">Desa terdampak</dt><dd>{impact.affected_villages.join(", ") || "Tidak ada dalam hasil model."}</dd></div>
          <div><dt className="font-medium">Desa terputus total dari koridor</dt><dd>{impact.strictly_disconnected_villages.join(", ") || "Tidak ada dalam hasil model."}</dd></div>
          <div><dt className="font-medium">Estimasi warga terisolasi</dt><dd className="mono-num">{number.format(impact.isolated_population_estimate)} jiwa</dd></div>
          <div><dt className="font-medium">Tambahan jarak maksimum pada rute terjangkau terhadap acuan graf</dt><dd className="mono-num">{`${number.format(impact.max_detour_km)} km`}</dd></div>
        </dl>
        {impact.villages.length > 0 && (
          <details className="rounded-lg bg-panel px-3">
            <summary className={`min-h-11 cursor-pointer rounded py-3 text-sm font-semibold ${focus}`}>Rincian rute per desa</summary>
            <ul className="space-y-2 pb-3 text-sm">
              {impact.villages.map((village) => (
                <li className="border-t border-border-subtle/70 pt-2" key={village.name}>
                  <p className="font-semibold">{village.name}</p>
                  <p>{villageStatuses[village.status]}</p>
                  <p>Rute koridor: {routeLabel(village.primary_route)}</p>
                  <p>Rute ke fasilitas kesehatan: {routeLabel(village.evacuation_route)}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className={secondary}>Rute berdasarkan graf koridor, bukan konfirmasi akses lapangan. Ikuti arahan petugas setempat.</p>
      </div>

      <div className="space-y-2 border-t border-border-subtle/70 pt-3">
        <h4 className="font-semibold">Estimasi logistik minimum</h4>
        <dl className="grid gap-1 text-sm">
          <div className="flex flex-wrap justify-between gap-x-2"><dt>Air bersih</dt><dd className="mono-num">{number.format(logistics.air_bersih_liter_per_hari)} L/hari</dd></div>
          <div className="flex flex-wrap justify-between gap-x-2"><dt>Masker abu vulkanik</dt><dd className="mono-num">{number.format(logistics.masker_abu_vulkanik)} unit</dd></div>
          <div className="flex flex-wrap justify-between gap-x-2"><dt>Kapasitas posko</dt><dd className="mono-num">{number.format(logistics.estimasi_kapasitas_posko)} jiwa</dd></div>
        </dl>
        <p className={secondary}>{logistics.catatan}</p>
      </div>

      {result.assets.length > 0 && (
        <div className="space-y-2 border-t border-border-subtle/70 pt-3">
          <h4 className="font-semibold">Prioritas Inspeksi Operasional</h4>
          <p className={secondary}>Hingga lima aset teratas dalam skenario.</p>
          <ol className="divide-y divide-border-subtle/70 text-sm">
            {result.assets.slice(0, 5).map((asset) => (
              <li key={asset.asset_id} className="flex items-start justify-between gap-2 py-2">
                <span className="min-w-0 wrap-anywhere">{asset.name}</span>
                <span className="mono-num shrink-0 font-semibold">{asset.priority} / {number.format(asset.total_score)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

export function WhatIfPanel({ assets }: WhatIfProps) {
  const selectId = useId();
  const [scenario, setScenario] = useState<Scenario>("bridge_cut");
  const [cuts, setCuts] = useState<BridgeId[]>(["bridge_gladak_perak"]);
  const [result, setResult] = useState<WhatIfResultData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  function clearOutput() {
    setResult(null);
    setError(null);
  }

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || (scenario === "bridge_cut" && cuts.length === 0)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    clearOutput();
    try {
      const response = await fetch("/api/simulate/what-if", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario, cut_asset_ids: scenario === "bridge_cut" ? cuts : [] }),
        signal: controller.signal,
        redirect: "error",
      });
      const envelope = await response.json() as {
        meta?: { is_simulation?: boolean };
        data?: WhatIfResultData & { error?: string };
      } | null;
      const data = envelope?.data;
      if (!response.ok) throw new Error(data?.error || "Simulasi tidak tersedia. Coba lagi.");
      if (envelope?.meta?.is_simulation !== true || data?.scenario !== scenario || !data.human_impact || !data.min_logistics) {
        throw new Error("Hasil simulasi tidak lengkap. Coba lagi.");
      }
      if (!controller.signal.aborted) setResult(data);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error && failure.name === "Error" ? failure.message : "Simulasi tidak tersedia. Coba lagi.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="space-y-3 p-3 sm:space-y-4 sm:p-5">
      <div className="overflow-hidden rounded-xl border border-warn-border">
        <ComplianceBanner isSimulation isStale={false} isOnline fetchedAt={null} />
      </div>
      <form onSubmit={run} className={card}>
        <header className="space-y-1">
          <h2 className="text-base font-semibold">Simulasi What-If</h2>
          <p className={secondary}>Uji skenario latihan tanpa mengubah status aset, rute, atau peta operasional.</p>
        </header>
        <div className="space-y-1">
          <label htmlFor={selectId} className="block text-sm font-semibold">Skenario latihan</label>
          <select id={selectId} value={scenario} disabled={busy} onChange={(event) => { setScenario(event.target.value as Scenario); clearOutput(); }}
            className={`min-h-11 w-full min-w-0 rounded-lg border border-border-strong bg-card px-2 text-base disabled:opacity-70 ${focus}`}>
            {scenarioOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        {scenario === "bridge_cut" && (
          <fieldset disabled={busy} className="min-w-0 space-y-1">
            <legend className="text-sm font-semibold">Jembatan yang diasumsikan ditutup</legend>
            <p className={secondary}>Pilih setidaknya satu jembatan pada koridor latihan.</p>
            {bridgeOptions.map((id) => (
              <label key={id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg bg-panel px-3 py-2 text-sm">
                <input type="checkbox" checked={cuts.includes(id)} className={`size-4 shrink-0 accent-topbar ${focus}`}
                  onChange={(event) => { const checked = event.target.checked; setCuts((current) => checked ? [...current, id] : current.filter((cut) => cut !== id)); clearOutput(); }} />
                <span className="min-w-0 wrap-anywhere">{bridgeLabel(id, assets)}</span>
              </label>
            ))}
          </fieldset>
        )}
        <button type="submit" disabled={busy || (scenario === "bridge_cut" && cuts.length === 0)}
          className={`min-h-11 w-full cursor-pointer rounded-lg bg-topbar px-3 py-2 text-sm font-semibold text-white hover:bg-ink-secondary disabled:cursor-not-allowed disabled:opacity-60 ${focus}`}>
          {busy ? "Menjalankan simulasi..." : "Jalankan simulasi"}
        </button>
      </form>
      <p role="status" className="sr-only">{busy ? "Sedang menghitung hasil simulasi." : result ? "Hasil simulasi tersedia." : ""}</p>
      {error && <p role="alert" className="rounded-lg border border-p1-border bg-p1-bg px-3 py-2 text-sm text-p1-fg">{error}</p>}
      {result && <WhatIfResults result={result} assets={assets} />}
    </div>
  );
}

export default WhatIfPanel;
