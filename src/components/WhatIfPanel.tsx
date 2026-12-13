"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ChevronDown, Play } from "lucide-react";
import { getGeologicalHazardProfile } from "@/lib/hazard-profiles";
import { Button } from "./ui/button";
import { CheckboxField } from "./ui/checkbox";
import { Select, type SelectOption } from "./ui/select";
import type {
  MinLogisticsEstimate,
  NationalHotspotSummary,
  PriorityAssetItem,
  RoutePayload,
  ZoneCheckMatchedZone,
} from "./types";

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
  normal: "Akses terbuka",
  detour_minor: "Rute memutar",
  corridor_isolated: "Koridor utama terganggu",
  strictly_disconnected: "Terputus total",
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
  activeHotspot?: NationalHotspotSummary | null;
  hotspotAssets?: PriorityAssetItem[];
  onJumpToFullGraph?: () => void;
}

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-p3-fg";
const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });

function bridgeLabel(id: string, assets: PriorityAssetItem[] | undefined) {
  return assets?.find((asset) => asset.asset_id === id)?.name || (Object.hasOwn(bridgeNames, id) ? bridgeNames[id as BridgeId] : id);
}

function routeLabel(route: RoutePayload | null) {
  if (!route) return "Belum tersedia";
  if (!route.reachable) return "Tidak terjangkau dalam model";
  const destination = route.target_name || "Tujuan pada graf";
  return route.distance_km === null ? destination : `${destination} (${number.format(route.distance_km)} km)`;
}

function scorePillClasses(priority: PriorityAssetItem["priority"]): string {
  if (priority === "P1") return "bg-red-50 text-red-700 ring-1 ring-red-200/80";
  if (priority === "P2") return "bg-amber-50 text-amber-800 ring-1 ring-amber-200/80";
  return "bg-slate-100 text-slate-600";
}

export function WhatIfResults({
  result,
  assets,
  onEditScenario,
}: {
  result: WhatIfResultData;
  onEditScenario?: () => void;
} & WhatIfProps) {
  const impact = result.human_impact;
  const logistics = result.min_logistics;
  const zone = result.zone_entry;
  const disconnectedCount = impact.strictly_disconnected_villages.length;
  const highlightedVillages =
    disconnectedCount > 0 ? impact.strictly_disconnected_villages : impact.affected_villages;
  const villageCountLabel = disconnectedCount > 0 ? disconnectedCount : impact.affected_villages.length;

  return (
    <section aria-label="Hasil simulasi" className="ui-reveal-enter space-y-3.5">
      {/* Header Hasil + Tombol Ubah Skenario */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-slate-500">Hasil Simulasi</p>
          <h3 className="truncate text-sm font-semibold text-slate-900">{scenarios[result.scenario]}</h3>
        </div>
        {onEditScenario && (
          <button
            type="button"
            onClick={onEditScenario}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-950"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>Ubah Skenario</span>
          </button>
        )}
      </div>

      {result.cut_asset_ids.length > 0 && (
        <p className="text-[11.5px] text-slate-600">
          <span className="font-medium text-slate-900">Ruas ditutup: </span>
          {result.cut_asset_ids.map((id) => bridgeLabel(id, assets)).join(", ")}
        </p>
      )}

      {/* 2 KPI Utama (Grid 2 Kolom Bersih, Background Putih, Border Tipis) */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <span className="block text-[11px] font-medium text-slate-500">Warga Terisolasi</span>
          <p className="mt-1 text-xl font-bold tracking-tight text-slate-900 tabular-nums">
            {number.format(impact.isolated_population_estimate)}{" "}
            <span className="text-xs font-normal text-slate-500">jiwa</span>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <span className="block text-[11px] font-medium text-slate-500">
            {disconnectedCount > 0 ? "Desa Terputus" : "Desa Terdampak"}
          </span>
          <p
            className={`mt-1 text-xl font-bold tracking-tight tabular-nums ${
              disconnectedCount > 0
                ? "text-red-600"
                : villageCountLabel > 0
                  ? "text-amber-600"
                  : "text-emerald-600"
            }`}
          >
            {villageCountLabel}{" "}
            <span className="text-xs font-normal text-slate-500">desa</span>
          </p>
        </div>
      </div>

      {/* 1 Baris Nama Desa + Status Jarak (Nol "0 km" Membingungkan) */}
      <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs">
        <p className="font-medium text-slate-900">
          {highlightedVillages.length > 0
            ? highlightedVillages.join(", ")
            : "Tidak ada desa terputus dalam hasil model."}
        </p>
        <p className="text-[11px] text-slate-600 tabular-nums">
          {impact.max_detour_km > 0 ? (
            <>
              Tambahan jarak maks:{" "}
              <span className="font-semibold text-slate-900">+{number.format(impact.max_detour_km)} km</span>{" "}
              (acuan graf)
            </>
          ) : disconnectedCount > 0 ? (
            <span className="font-medium text-red-600">
              {disconnectedCount} desa tanpa akses keluar (acuan graf)
            </span>
          ) : (
            <span>Akses keluar tersedia pada acuan graf</span>
          )}
        </p>
        <p className="text-[10.5px] text-slate-500">
          Bukan perbandingan dengan kondisi saat ini.
        </p>
      </div>

      {/* Uji Masuk Zona (khusus skenario zone_entry_semeru) */}
      {zone && (
        <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-3 text-xs">
          <p className="font-semibold text-slate-900">
            {zone.in_hazard_zone
              ? "Titik latihan berada di dalam zona rawan model."
              : "Titik latihan tidak terdeteksi di zona model."}
          </p>
          {zone.matched_zones.length > 0 && (
            <p className="text-[11px] text-slate-600">
              Zona: {zone.matched_zones.map((z) => z.name).join(", ")}
            </p>
          )}
          <p className="text-[11px] font-medium text-slate-800 tabular-nums">
            Rute keluar: {routeLabel(zone.escape_route)}
          </p>
        </div>
      )}

      {/* Aset Prioritas Terdampak (Top 5, Flat List 1 Baris per Aset) */}
      {result.assets.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5">
            <h4 className="text-xs font-semibold text-slate-900">Aset Prioritas Terdampak (Top 5)</h4>
            <span className="text-[10.5px] text-slate-500">Skor simulasi</span>
          </div>
          <ol className="divide-y divide-slate-100 text-xs">
            {result.assets.slice(0, 5).map((asset) => (
              <li key={asset.asset_id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <span className="min-w-0 truncate font-medium text-slate-900">{asset.name}</span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${scorePillClasses(
                    asset.priority,
                  )}`}
                >
                  {asset.priority === "P1" && (
                    <span className="h-1.5 w-1.5 rounded-full bg-red-600" aria-hidden="true" />
                  )}
                  {asset.priority === "P2" && (
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-600" aria-hidden="true" />
                  )}
                  <span>
                    {asset.priority} · {number.format(asset.total_score)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Rincian Rute & Estimasi Logistik (1 Accordion Tertutup Default) */}
      <details className="group rounded-xl border border-slate-200 bg-white">
        <summary
          className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-900 ${focus}`}
        >
          <span className="tabular-nums">
            Lihat rincian rute {impact.villages.length} desa &amp; estimasi logistik
          </span>
          <ChevronDown
            className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-150 group-open:rotate-180"
            strokeWidth={2}
            aria-hidden="true"
          />
        </summary>

        <div className="space-y-3 border-t border-slate-100 px-3.5 py-3 text-xs">
          {/* Estimasi Logistik Minimum */}
          <div className="space-y-1.5">
            <h5 className="text-[11px] font-semibold text-slate-500">Estimasi kebutuhan minimum awal</h5>
            <dl className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2">
                <dt className="text-[10.5px] text-slate-500">Air bersih</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                  {number.format(logistics.air_bersih_liter_per_hari)} L/h
                </dd>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2">
                <dt className="text-[10.5px] text-slate-500">Masker VONA</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                  {number.format(logistics.masker_abu_vulkanik)} unit
                </dd>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2">
                <dt className="text-[10.5px] text-slate-500">Posko 30%</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                  {number.format(logistics.estimasi_kapasitas_posko)} jiwa
                </dd>
              </div>
            </dl>
            <p className="text-[11px] text-slate-500">{logistics.catatan}</p>
          </div>

          {/* Rincian Rute per Desa */}
          {impact.villages.length > 0 && (
            <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
              <h5 className="text-[11px] font-semibold text-slate-500">Rincian rute desa dalam model</h5>
              <ul className="divide-y divide-slate-100">
                {impact.villages.map((village) => (
                  <li key={village.name} className="space-y-0.5 py-2 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{village.name}</span>
                      <span className="text-[11px] text-slate-500">{villageStatuses[village.status]}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 tabular-nums">
                      Koridor: {routeLabel(village.primary_route)}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Faskes: {routeLabel(village.evacuation_route)}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}

export function WhatIfPanel({ assets, activeHotspot, hotspotAssets, onJumpToFullGraph }: WhatIfProps) {
  const selectId = useId();
  const topRef = useRef<HTMLDivElement>(null);
  const [scenario, setScenario] = useState<Scenario>("bridge_cut");
  const [cuts, setCuts] = useState<string[]>(["bridge_gladak_perak"]);
  const [syncedHotspotId, setSyncedHotspotId] = useState<string | null>(null);
  const [result, setResult] = useState<WhatIfResultData | null>(null);
  const [viewStep, setViewStep] = useState<"input" | "result">("input");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  const regionalBridges = activeHotspot
    ? (hotspotAssets ?? []).filter((a) => a.hotspot_id === activeHotspot.id && a.sector === "pu_bridge").slice(0, 6)
    : [];
  const activeRegionId = activeHotspot?.id ?? null;

  // Reset selected cuts, default scenario matching the active hazard type, & result cleanly when switching active disaster region
  if (syncedHotspotId !== activeRegionId) {
    setSyncedHotspotId(activeRegionId);
    setResult(null);
    setViewStep("input");
    setError(null);
    if (activeHotspot) {
      setScenario(getGeologicalHazardProfile(activeHotspot.hazard_type).defaultWhatIfScenario);
      setCuts(regionalBridges.length > 0 ? [regionalBridges[0].asset_id] : []);
    } else {
      setScenario("bridge_cut");
      setCuts(["bridge_gladak_perak"]);
    }
  }

  const selectableBridges: Array<{ id: string; label: string }> = activeHotspot
    ? regionalBridges.map((b) => ({ id: b.asset_id, label: b.name }))
    : bridgeOptions.map((id) => ({ id, label: bridgeLabel(id, assets) }));
  const allCombinedAssets = activeHotspot ? [...(hotspotAssets ?? []), ...(assets ?? [])] : assets;
  const activeHazardProfile = activeHotspot ? getGeologicalHazardProfile(activeHotspot.hazard_type) : null;
  const contextualScenarioOptions: SelectOption<Scenario>[] = activeHotspot
    ? [
        {
          value: "bridge_cut",
          label: `Putus akses jembatan · ${activeHotspot.name}`,
          description: `Uji isolasi rute & pengalihan jika jembatan utama sekitar ${activeHotspot.name} ditutup`,
        },
        {
          value: "vona_red_west",
          label: "VONA RED, sebaran abu vulkanik",
          description: "Uji dampak abu vulkanik terhadap bandara, stasiun, & jalur evakuasi",
        },
        {
          value: "quake_m65",
          label: "Gempa M 6,5 & Risiko Tsunami",
          description: `Uji guncangan gempa kuat & evakuasi pesisir/dataran tinggi wilayah ${activeHotspot.name}`,
        },
        {
          value: "landslide_piket_nol",
          label: `Gerakan Tanah / Longsor · ${activeHotspot.name}`,
          description: `Uji longsor lereng & pemutusan jalan saat hujan deras di ${activeHotspot.name}`,
        },
        {
          value: "zone_entry_semeru",
          label: `Uji masuk zona bahaya · ${activeHotspot.name}`,
          description: `Uji alarm zona bahaya & rute keluar menuju ${activeHazardProfile?.shelterRole ?? "posko aman"}`,
        },
      ]
    : scenarioOptions;

  useEffect(() => () => request.current?.abort(), []);

  function clearOutput() {
    setResult(null);
    setError(null);
    setViewStep("input");
  }

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requiresCut = !activeHotspot && scenario === "bridge_cut" && cuts.length === 0;
    if (request.current || requiresCut) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        scenario,
        cut_asset_ids: scenario === "bridge_cut" ? cuts : [],
      };
      if (activeHotspot) {
        payload.hotspot_id = activeHotspot.id;
      }
      const response = await fetch("/api/simulate/what-if", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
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
      if (!controller.signal.aborted) {
        setResult(data);
        setViewStep("result");
        topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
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
    <div ref={topRef} className="space-y-3.5 bg-white px-4 pt-3 pb-16 sm:px-5">
      {/* 1 Strip Peringatan Tipis & Rapi (Patuh Pasal 8 C.5, nol banner kuning raksasa bertumpuk) */}
      <p
        role="status"
        className="rounded-md border-l-2 border-amber-600 bg-slate-50 px-3 py-2 text-[11px] leading-snug text-slate-700"
      >
        <span className="font-semibold text-slate-900">
          MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG
        </span>
        {" · "}Tidak mengubah data operasional live.
      </p>

      {/* Konteks model wilayah non-graf-penuh + 1 tombol pintasan ke Koridor Graf Penuh (G. Semeru) */}
      {activeHotspot && (
        <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50/75 px-3 py-2.5 text-xs text-slate-700">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <p className="leading-snug">
                <span className="font-semibold text-slate-900">{activeHotspot.name}</span> ·{" "}
                <span className="font-medium text-slate-700">{activeHazardProfile?.operationalFocus}</span>{" "}
                (model <span className="font-medium text-slate-900">Radius Bahaya MAGMA</span>).
              </p>
              <p className="text-[11px] text-slate-500">
                {activeHazardProfile?.evacuationGuidance}
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
              {activeHazardProfile?.shortLabel ?? "MAGMA"}
            </span>
          </div>
          {onJumpToFullGraph && (
            <button
              type="button"
              onClick={onJumpToFullGraph}
              className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-[11.5px] font-semibold text-slate-900 transition-colors hover:bg-slate-100"
            >
              Coba Simulasi di Koridor Graf Penuh (G. Semeru)
            </button>
          )}
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-md border-l-2 border-red-600 bg-slate-50 px-3 py-2 text-xs font-medium text-red-700"
        >
          {error}
        </p>
      )}

      {viewStep === "result" && result ? (
        <WhatIfResults
          result={result}
          assets={allCombinedAssets}
          onEditScenario={() => setViewStep("input")}
        />
      ) : (
        <form onSubmit={run} className="space-y-4">
          <header className="space-y-0.5">
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-slate-900">
              {activeHotspot
                ? `Simulasi Dampak · ${activeHotspot.name}`
                : "Simulasi Dampak Jalur Putus"}
            </h2>
            <p className="text-xs leading-relaxed text-slate-500">
              {activeHotspot
                ? `Pilih jembatan/ruas sekitar ${activeHotspot.name} yang diasumsikan putus untuk menghitung dampak posko dan kebutuhan logistik.`
                : "Pilih jembatan/ruas yang diasumsikan putus untuk menghitung desa terisolasi dan kebutuhan pengungsian."}
            </p>
          </header>

          {/* Dropdown Skenario Compact */}
          <div className="space-y-1.5">
            <label htmlFor={selectId} className="block text-xs font-medium text-slate-700">
              Skenario
            </label>
            <Select
              id={selectId}
              value={scenario}
              options={contextualScenarioOptions}
              disabled={busy}
              ariaLabel="Skenario simulasi"
              onValueChange={(next) => {
                setScenario(next);
                clearOutput();
              }}
            />
          </div>

          {/* Daftar Ruas/Jembatan Ditutup — Compact divide-y List (sama rata untuk Semeru & seluruh hotspot nasional) */}
          {scenario === "bridge_cut" && (
            <fieldset disabled={busy} className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <legend className="text-xs font-medium text-slate-700">
                  Pilih Ruas/Jembatan Ditutup
                </legend>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
                  {cuts.length} dipilih
                </span>
              </div>
              {selectableBridges.length > 0 ? (
                <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
                  {selectableBridges.map(({ id, label }) => (
                    <CheckboxField
                      key={id}
                      checked={cuts.includes(id)}
                      disabled={busy}
                      onCheckedChange={(checked) => {
                        setCuts((current) =>
                          checked
                            ? current.includes(id)
                              ? current
                              : [...current, id]
                            : current.filter((cut) => cut !== id),
                        );
                        setError(null);
                      }}
                      className="min-h-10 rounded-none border-0 bg-white px-3 py-2 text-xs hover:bg-slate-50 has-[:checked]:bg-slate-50/70"
                    >
                      {label}
                    </CheckboxField>
                  ))}
                </div>
              ) : (
                <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                  Simulasi akan menghitung dampak radius bahaya, rute posko, dan kebutuhan logistik wilayah {activeHotspot?.name}.
                </p>
              )}
            </fieldset>
          )}

          {/* 1 Tombol Hitam Tegas */}
          <Button
            type="submit"
            variant="default"
            disabled={busy || (!activeHotspot && scenario === "bridge_cut" && cuts.length === 0)}
            className="w-full"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>{busy ? "Menghitung dampak..." : "Hitung Dampak Simulasi"}</span>
          </Button>
        </form>
      )}

      <p role="status" className="sr-only">
        {busy ? "Sedang menghitung hasil simulasi." : result ? "Hasil simulasi tersedia." : ""}
      </p>
    </div>
  );
}

export default WhatIfPanel;
