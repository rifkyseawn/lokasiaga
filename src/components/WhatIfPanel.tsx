"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, FlaskConical, Play, Users } from "lucide-react";
import { ComplianceBanner } from "./ComplianceBanner";
import { Alert } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { CheckboxField } from "./ui/checkbox";
import { Select, type SelectOption } from "./ui/select";
import type { MinLogisticsEstimate, PriorityAssetItem, RoutePayload, ZoneCheckMatchedZone } from "./types";

const scenarios = {
  bridge_cut: "Lahar / Putus akses jembatan",
  vona_red_west: "VONA RED, abu vulkanik ke barat",
  quake_m65: "Gempa M 6,5 & Risiko Tsunami",
  landslide_piket_nol: "Gerakan Tanah / Longsor Piket Nol",
  zone_entry_semeru: "Masuk zona rawan Semeru",
} as const;

const scenarioDescriptions: Record<keyof typeof scenarios, string> = {
  bridge_cut: "Uji isolasi desa & pengalihan rute saat jembatan arteri ditutup",
  vona_red_west: "Uji dampak sebaran abu vulkanik terhadap bandara & fasilitas timur-barat",
  quake_m65: "Uji guncangan gempa kuat & risiko tsunami di pesisir selatan",
  landslide_piket_nol: "Uji longsor lereng Piket Nol saat hujan deras di koridor utama",
  zone_entry_semeru: "Uji alarm geofence lokal & rute keluar dari zona Besuk Kobokan",
};

const bridgeNames = {
  bridge_gladak_perak: "Jembatan Gladak Perak",
  bridge_tempursari: "Jembatan Kali Glidik II (Tempursari)",
  bridge_regoyo: "Jembatan Regoyo",
} as const;

type Scenario = keyof typeof scenarios;
type BridgeId = keyof typeof bridgeNames;

const scenarioOptions: SelectOption<Scenario>[] = (Object.keys(scenarios) as Scenario[]).map((key) => ({
  value: key,
  label: scenarios[key],
  description: scenarioDescriptions[key],
}));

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

const secondary = "text-xs leading-relaxed text-slate-600";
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
  const disconnectedCount = impact.strictly_disconnected_villages.length;

  return (
    <Card
      aria-label="Hasil simulasi"
      className="ui-reveal-enter space-y-4 border-amber-300/90 bg-white ring-1 ring-amber-200/60"
    >
      <CardHeader className="rounded-xl border border-amber-200/90 bg-amber-50/75 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="simulation">
            <FlaskConical className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
            <span>HASIL LATIHAN</span>
          </Badge>
          <span className="text-[11px] font-medium text-amber-900/80">Bukan data live PVMBG</span>
        </div>
        <CardTitle className="pt-1 text-base">{scenarios[result.scenario]}</CardTitle>
        <CardDescription className="text-amber-950/75">
          Hasil model mencakup blokir yang sudah berlaku dan asumsi skenario. Bukan perbandingan dengan kondisi saat ini.
        </CardDescription>
      </CardHeader>

      {result.cut_asset_ids.length > 0 && (
        <p className="wrap-anywhere rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200/70">
          <span className="font-semibold text-slate-900">Aset diasumsikan ditutup: </span>
          {result.cut_asset_ids.map((id) => bridgeLabel(id, assets)).join(", ")}
        </p>
      )}

      {/* Highlight KPI Kritis (Warga Terisolasi & Desa Terputus Total) */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="rounded-xl border border-amber-200/90 bg-amber-50/55 p-3">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-950/80">
            <Users className="h-3.5 w-3.5 text-amber-700" strokeWidth={2} aria-hidden="true" />
            <span>Estimasi warga terisolasi</span>
          </span>
          <p className="mt-1 text-xl font-bold tracking-tight text-slate-950 tabular-nums">
            {number.format(impact.isolated_population_estimate)}{" "}
            <span className="text-xs font-medium text-slate-600">jiwa</span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
            {impact.affected_villages.length} desa terdampak dalam model
          </p>
        </div>

        <div
          className={`rounded-xl border p-3 ${
            disconnectedCount > 0
              ? "border-red-200/90 bg-red-50/65"
              : "border-emerald-200/90 bg-emerald-50/55"
          }`}
        >
          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
              disconnectedCount > 0 ? "text-red-900" : "text-emerald-900"
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>Desa terputus total dari koridor</span>
          </span>
          <p
            className={`mt-1 text-base font-bold leading-snug ${
              disconnectedCount > 0 ? "text-red-950" : "text-emerald-950"
            }`}
          >
            {disconnectedCount > 0
              ? impact.strictly_disconnected_villages.join(", ")
              : "Tidak ada dalam hasil model."}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
            {disconnectedCount > 0 ? `${disconnectedCount} desa tanpa jalur keluar` : "Semua desa masih memiliki alternatif"}
          </p>
        </div>
      </div>

      {zone && (
        <div className="space-y-1.5 rounded-xl border border-slate-200/80 bg-slate-50/75 p-3 text-xs">
          <h4 className="font-semibold text-slate-900">Uji masuk zona</h4>
          <p className="text-slate-700">
            {zone.in_hazard_zone
              ? "Titik latihan berada di zona model."
              : "Titik latihan tidak terdeteksi di zona model. Ini bukan jaminan aman."}
          </p>
          {zone.matched_zones.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-slate-700">
              {zone.matched_zones.map(({ id, name }) => (
                <li key={id}>{name}</li>
              ))}
            </ul>
          )}
          <p className="font-medium text-slate-900 tabular-nums">Rute keluar: {routeLabel(zone.escape_route)}</p>
          <p className={secondary}>Geofence untuk latihan, bukan zonasi resmi PVMBG.</p>
        </div>
      )}

      <div className="space-y-2.5 border-t border-slate-100 pt-3">
        <h4 className="text-xs font-semibold text-slate-900">Dampak akses dalam model</h4>
        <dl className="space-y-2 text-xs">
          <div>
            <dt className="font-medium text-slate-500">Desa terdampak</dt>
            <dd className="mt-0.5 font-medium text-slate-900">
              {impact.affected_villages.join(", ") || "Tidak ada dalam hasil model."}
            </dd>
          </div>
          <div>
            <dt className="font-medium text-slate-500">
              Tambahan jarak maksimum pada rute terjangkau terhadap acuan graf
            </dt>
            <dd className="mt-0.5 font-semibold text-slate-950 tabular-nums">
              {`${number.format(impact.max_detour_km)} km`}
            </dd>
          </div>
        </dl>

        {impact.villages.length > 0 && (
          <details className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3">
            <summary className={`min-h-11 cursor-pointer rounded py-3 text-xs font-semibold text-slate-900 ${focus}`}>
              Rincian rute per desa ({impact.villages.length})
            </summary>
            <ul className="space-y-2 pb-3 text-xs">
              {impact.villages.map((village) => (
                <li className="border-t border-slate-200/70 pt-2" key={village.name}>
                  <p className="font-semibold text-slate-900">{village.name}</p>
                  <p className="text-slate-600">{villageStatuses[village.status]}</p>
                  <p className="text-slate-700 tabular-nums">Rute koridor: {routeLabel(village.primary_route)}</p>
                  <p className="text-slate-700 tabular-nums">
                    Rute ke fasilitas kesehatan: {routeLabel(village.evacuation_route)}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className={secondary}>
          Rute berdasarkan graf koridor, bukan konfirmasi akses lapangan. Ikuti arahan petugas setempat.
        </p>
      </div>

      <div className="space-y-2 border-t border-slate-100 pt-3">
        <h4 className="text-xs font-semibold text-slate-900">Estimasi logistik minimum</h4>
        <dl className="grid grid-cols-3 gap-2 text-xs">
          <div className="rounded-xl bg-slate-50 px-2.5 py-2 ring-1 ring-slate-200/70">
            <dt className="text-[10.5px] text-slate-500">Air bersih</dt>
            <dd className="mt-0.5 font-bold text-slate-950 tabular-nums">
              {number.format(logistics.air_bersih_liter_per_hari)} L/hari
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 px-2.5 py-2 ring-1 ring-slate-200/70">
            <dt className="text-[10.5px] text-slate-500">Masker VONA</dt>
            <dd className="mt-0.5 font-bold text-slate-950 tabular-nums">
              {number.format(logistics.masker_abu_vulkanik)} unit
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 px-2.5 py-2 ring-1 ring-slate-200/70">
            <dt className="text-[10.5px] text-slate-500">Kapasitas posko</dt>
            <dd className="mt-0.5 font-bold text-slate-950 tabular-nums">
              {number.format(logistics.estimasi_kapasitas_posko)} jiwa
            </dd>
          </div>
        </dl>
        <p className={secondary}>{logistics.catatan}</p>
      </div>

      {result.assets.length > 0 && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <h4 className="text-xs font-semibold text-slate-900">Prioritas Inspeksi Operasional</h4>
          <p className={secondary}>Hingga lima aset teratas dalam skenario.</p>
          <ol className="divide-y divide-slate-100 text-xs">
            {result.assets.slice(0, 5).map((asset) => (
              <li key={asset.asset_id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0 line-clamp-2 font-medium text-slate-800">{asset.name}</span>
                <Badge
                  variant={asset.priority === "P1" ? "critical" : asset.priority === "P2" ? "warning" : "neutral"}
                  className="shrink-0"
                >
                  {asset.priority} / {number.format(asset.total_score)}
                </Badge>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Card>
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
      const envelope = (await response.json()) as {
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
      if (!controller.signal.aborted) {
        setError(failure instanceof Error && failure.name === "Error" ? failure.message : "Simulasi tidak tersedia. Coba lagi.");
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="space-y-3.5 p-3 pb-10 sm:space-y-4 sm:p-5 sm:pb-10">
      <div className="overflow-hidden rounded-xl border border-amber-300 shadow-2xs">
        <ComplianceBanner isSimulation isStale={false} isOnline fetchedAt={null} />
      </div>

      <form onSubmit={run} className="min-w-0 space-y-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold tracking-[-0.01em] text-slate-950">Simulasi What-If</h2>
            <Badge variant="simulation">Latihan</Badge>
          </div>
          <CardDescription>
            Uji skenario latihan tanpa mengubah status aset, rute, atau peta operasional live.
          </CardDescription>
        </CardHeader>

        <div className="space-y-1.5">
          <label htmlFor={selectId} className="block text-xs font-semibold text-slate-700">
            Skenario latihan
          </label>
          <Select
            id={selectId}
            value={scenario}
            options={scenarioOptions}
            disabled={busy}
            ariaLabel="Skenario latihan"
            onValueChange={(next) => {
              setScenario(next);
              clearOutput();
            }}
          />
        </div>

        {scenario === "bridge_cut" && (
          <fieldset disabled={busy} className="min-w-0 space-y-2">
            <legend className="text-xs font-semibold text-slate-700">Jembatan yang diasumsikan ditutup</legend>
            <p className={secondary}>Pilih setidaknya satu jembatan pada koridor latihan.</p>
            <div className="space-y-1.5 pt-0.5">
              {bridgeOptions.map((id) => (
                <CheckboxField
                  key={id}
                  checked={cuts.includes(id)}
                  disabled={busy}
                  onCheckedChange={(checked) => {
                    setCuts((current) =>
                      checked ? (current.includes(id) ? current : [...current, id]) : current.filter((cut) => cut !== id),
                    );
                    clearOutput();
                  }}
                >
                  {bridgeLabel(id, assets)}
                </CheckboxField>
              ))}
            </div>
          </fieldset>
        )}

        <div className="sticky bottom-0 -mx-4 -mb-4 rounded-b-2xl border-t border-slate-100 bg-white/96 px-4 py-3 backdrop-blur-xs">
          <Button
            type="submit"
            variant="default"
            disabled={busy || (scenario === "bridge_cut" && cuts.length === 0)}
            className="w-full"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>{busy ? "Menjalankan simulasi..." : "Jalankan simulasi"}</span>
          </Button>
        </div>
      </form>

      <p role="status" className="sr-only">
        {busy ? "Sedang menghitung hasil simulasi." : result ? "Hasil simulasi tersedia." : ""}
      </p>
      {error && (
        <Alert role="alert" variant="critical">
          {error}
        </Alert>
      )}
      {result && <WhatIfResults result={result} assets={assets} />}
    </div>
  );
}

export default WhatIfPanel;
