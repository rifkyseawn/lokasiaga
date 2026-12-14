"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Activity,
  ArrowLeft,
  ChevronDown,
  Flame,
  MapPin,
  Mountain,
  Play,
  RotateCcw,
  Route,
  Waves,
} from "lucide-react";
import {
  getGeologicalHazardProfile,
  type GeologicalHazardType,
  type WhatIfScenarioId,
} from "@/lib/hazard-profiles";
import {
  LOGISTICS_DURATION_OPTIONS,
  type LogisticsDurationDays,
  type LogisticsPlanResult,
} from "@/lib/logistics-engine";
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

const scenarios: Record<WhatIfScenarioId, string> = {
  bridge_cut: "Gunung Api · Lahar / Putus akses jembatan",
  vona_red_west: "Gunung Api · VONA RED, abu vulkanik ke barat",
  quake_m65: "Gempa Bumi · Guncangan kuat M 6,5 (struktur & trauma)",
  tsunami_coastal: "Tsunami · Risiko Tsunami & evakuasi pesisir ke TEA",
  landslide_piket_nol: "Gerakan Tanah · Longsor lereng hujan deras",
  zone_entry_semeru: "Uji Masuk Zona · Alarm geofence & rute keluar aman",
};

const scenarioDescriptions: Record<WhatIfScenarioId, string> = {
  bridge_cut: "Uji isolasi desa & pengalihan rute saat jembatan arteri alur lahar ditutup",
  vona_red_west: "Uji dampak sebaran abu vulkanik terhadap bandara, faskes & masker N95",
  quake_m65: "Uji guncangan gempa kuat M 6,5 pada RS trauma, jembatan arteri & gardu PLN",
  tsunami_coastal: "Uji Risiko Tsunami pesisir, jembatan evakuasi & rute naik ke dataran tinggi (TEA)",
  landslide_piket_nol: "Uji hujan deras (+22 mm/j) pemicu longsor lereng & pemutusan jalur",
  zone_entry_semeru: "Uji alarm masuk zona bahaya & rute keluar menuju posko aman terdekat",
};

const HAZARD_PILLARS: ReadonlyArray<{
  id: GeologicalHazardType;
  label: string;
  subtitle: string;
  defaultScenario: WhatIfScenarioId;
  accentDot: string;
}> = [
  {
    id: "volcano",
    label: "Gunung Api",
    subtitle: "Lahar & VONA RED",
    defaultScenario: "bridge_cut",
    accentDot: "bg-red-600",
  },
  {
    id: "quake",
    label: "Gempa Bumi",
    subtitle: "Guncangan M 6,5+",
    defaultScenario: "quake_m65",
    accentDot: "bg-amber-600",
  },
  {
    id: "tsunami",
    label: "Tsunami",
    subtitle: "Pesisir ke TEA",
    defaultScenario: "tsunami_coastal",
    accentDot: "bg-sky-600",
  },
  {
    id: "landslide",
    label: "Gerakan Tanah",
    subtitle: "Longsor Lereng",
    defaultScenario: "landslide_piket_nol",
    accentDot: "bg-amber-700",
  },
];

const bridgeNames = {
  bridge_gladak_perak: "Jembatan Gladak Perak",
  bridge_tempursari: "Jembatan Kali Glidik II (Tempursari)",
  bridge_regoyo: "Jembatan Regoyo",
} as const;

type Scenario = WhatIfScenarioId;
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

export interface WhatIfMapPreviewPayload {
  cutAssetIds: string[];
  route: RoutePayload | null;
  focusPoint: { lat: number; lng: number; zoom?: number } | null;
  label: string;
  collapseSheet?: boolean;
}

export interface WhatIfResultData {
  scenario: Scenario;
  hotspot_id?: string;
  hazard_type?: "volcano" | "earthquake" | "tsunami" | "landslide";
  region_name?: string;
  analysis_mode?: "full_graph" | "hazard_radius";
  scenario_label?: string;
  scenario_summary?: string;
  action_checklist?: string[];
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
  logistics_plan?: LogisticsPlanResult | null;
  primary_sim_route?: RoutePayload | null;
  zone_entry: {
    in_hazard_zone: boolean;
    matched_zones: Pick<ZoneCheckMatchedZone, "id" | "name">[];
    escape_route: RoutePayload | null;
  } | null;
}

interface WhatIfProps {
  assets?: PriorityAssetItem[];
  activeHotspot?: NationalHotspotSummary | null;
  nationalHotspots?: NationalHotspotSummary[];
  hotspotAssets?: PriorityAssetItem[];
  onSelectRegion?: (regionId: string | null) => void;
  onJumpToFullGraph?: () => void;
  onFocusAsset?: (asset: PriorityAssetItem) => void;
  onSimulationPreview?: (preview: WhatIfMapPreviewPayload) => void;
  onClearSimulationPreview?: () => void;
}

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-p3-fg";
const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });

function HazardPillarIcon({ type, className }: { type: GeologicalHazardType; className?: string }) {
  switch (type) {
    case "volcano":
      return <Flame className={className} strokeWidth={2} aria-hidden="true" />;
    case "quake":
      return <Activity className={className} strokeWidth={2} aria-hidden="true" />;
    case "tsunami":
      return <Waves className={className} strokeWidth={2} aria-hidden="true" />;
    case "landslide":
      return <Mountain className={className} strokeWidth={2} aria-hidden="true" />;
  }
}

function isCoastalTsunamiRegion(hs: NationalHotspotSummary): boolean {
  if (hs.hazard_type === "tsunami") return true;
  const lower = hs.name.toLowerCase();
  if (hs.hazard_type === "quake") {
    // Kecualikan gempa daratan pedalaman murni seperti Lebong
    return !lower.includes("lebong");
  }
  if (hs.hazard_type === "volcano") {
    // Hanya gunung api pulau/laut dengan histori tsunami vulkanik
    return (
      lower.includes("krakatau") ||
      lower.includes("banda api") ||
      lower.includes("awu") ||
      lower.includes("karangetang") ||
      lower.includes("sangeangapi")
    );
  }
  return false;
}

function scenarioToPillar(scenario: Scenario, regionHazard?: GeologicalHazardType | null): GeologicalHazardType {
  if (scenario === "vona_red_west") return "volcano";
  if (scenario === "quake_m65") return "quake";
  if (scenario === "tsunami_coastal") return "tsunami";
  if (scenario === "landslide_piket_nol") return "landslide";
  return regionHazard ?? "volcano";
}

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

function sectorShortLabel(sector: PriorityAssetItem["sector"]): string {
  switch (sector) {
    case "pu_bridge":
      return "Jembatan / PU";
    case "health_facility":
      return "RS / Puskesmas";
    case "pln_substation":
      return "Gardu PLN";
    case "rail_airport":
      return "Bandara / KAI";
    case "evacuation_point":
      return "Pengungsian";
  }
}

export function WhatIfResults({
  result,
  assets,
  onEditScenario,
  onResetSimulation,
  onFocusAsset,
  onPreviewRoute,
}: {
  result: WhatIfResultData;
  onEditScenario?: () => void;
  onResetSimulation?: () => void;
  onPreviewRoute?: (route: RoutePayload | null, label: string) => void;
} & Pick<WhatIfProps, "assets" | "onFocusAsset">) {
  const impact = result.human_impact;
  const logistics = result.min_logistics;
  const logisticsPlan = result.logistics_plan ?? null;
  const zone = result.zone_entry;
  const disconnectedCount = impact.strictly_disconnected_villages.length;
  const highlightedVillages =
    disconnectedCount > 0 ? impact.strictly_disconnected_villages : impact.affected_villages;
  const villageCountLabel = disconnectedCount > 0 ? disconnectedCount : impact.affected_villages.length;
  const p1Count = result.assets.filter((a) => a.priority === "P1").length;
  const hazardProfile = getGeologicalHazardProfile(result.hazard_type ?? "volcano");
  const cutSet = new Set(result.cut_asset_ids);
  const displayRoute =
    result.primary_sim_route ??
    zone?.escape_route ??
    impact.villages.find((v) => v.evacuation_route?.reachable)?.evacuation_route ??
    impact.villages.find((v) => v.primary_route?.reachable)?.primary_route ??
    null;

  return (
    <section aria-label="Hasil simulasi" className="ui-reveal-enter space-y-3.5">
      {/* Header Hasil + Konteks Bencana & Wilayah */}
      <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-800">
                <HazardPillarIcon type={hazardProfile.type} className="h-3 w-3 text-slate-600" />
                <span>{hazardProfile.label}</span>
              </span>
              {result.analysis_mode && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                  {result.analysis_mode === "full_graph" ? "Graf Jalan Penuh" : "Radius Bahaya MAGMA"}
                </span>
              )}
            </div>
            <h3 className="text-sm font-semibold leading-snug text-slate-900">
              {result.scenario_label || scenarios[result.scenario]}
            </h3>
            {result.scenario_summary && (
              <p className="text-[11.5px] leading-relaxed text-slate-600">{result.scenario_summary}</p>
            )}
          </div>
        </div>

        {result.cut_asset_ids.length > 0 && (
          <p className="border-t border-slate-100 pt-2 text-[11.5px] text-slate-600">
            <span className="font-semibold text-slate-900">Ruas disimulasikan putus: </span>
            {result.cut_asset_ids.map((id) => bridgeLabel(id, assets)).join(", ")}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {onPreviewRoute && displayRoute?.reachable && (
            <button
              type="button"
              onClick={() => onPreviewRoute(displayRoute, result.scenario_label || scenarios[result.scenario])}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-[11.5px] font-semibold text-white transition-colors hover:bg-slate-800"
            >
              <Route className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span>Tampilkan Dampak di Peta</span>
            </button>
          )}
          {onEditScenario && (
            <button
              type="button"
              onClick={onEditScenario}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-950"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span>Ubah Skenario</span>
            </button>
          )}
          {onResetSimulation && (
            <button
              type="button"
              onClick={onResetSimulation}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
            >
              <RotateCcw className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
              <span>Tutup</span>
            </button>
          )}
        </div>
      </div>

      {/* Grid 2×2 KPI Utama */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <span className="block text-[11px] font-medium text-slate-500">Warga Terisolasi / Terdampak</span>
          <p className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
            {number.format(impact.isolated_population_estimate)}{" "}
            <span className="text-xs font-normal text-slate-500">jiwa</span>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <span className="block text-[11px] font-medium text-slate-500">
            {disconnectedCount > 0 ? "Desa Terputus Total" : "Desa / Titik Terdampak"}
          </span>
          <p
            className={`mt-1 text-lg font-bold tracking-tight tabular-nums ${
              disconnectedCount > 0
                ? "text-red-600"
                : villageCountLabel > 0
                  ? "text-amber-600"
                  : "text-emerald-600"
            }`}
          >
            {villageCountLabel}{" "}
            <span className="text-xs font-normal text-slate-500">lokasi</span>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <span className="block text-[11px] font-medium text-slate-500">Tambahan Jarak Maks</span>
          <p className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
            {impact.max_detour_km > 0 ? (
              <>
                +{number.format(impact.max_detour_km)}{" "}
                <span className="text-xs font-normal text-slate-500">km</span>
              </>
            ) : disconnectedCount > 0 ? (
              <span className="text-sm font-semibold text-red-600">Tanpa akses</span>
            ) : (
              <span className="text-sm font-semibold text-emerald-600">Terbuka</span>
            )}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <span className="block text-[11px] font-medium text-slate-500">Aset Prioritas P1</span>
          <p className={`mt-1 text-lg font-bold tracking-tight tabular-nums ${p1Count > 0 ? "text-red-600" : "text-slate-900"}`}>
            {p1Count} <span className="text-xs font-normal text-slate-500">aset P1</span>
          </p>
        </div>
      </div>

      {/* Ringkasan Desa & Keterangan Acuan Graf */}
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

      {/* 3 Langkah Aksi Prioritas Posko (Deterministik sesuai Jenis Bencana) */}
      {result.action_checklist && result.action_checklist.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <h4 className="text-xs font-semibold text-slate-900">
            Rekomendasi Langkah Latihan Posko ({hazardProfile.shortLabel})
          </h4>
          <ol className="mt-2 space-y-2 text-[11.5px] leading-relaxed text-slate-700">
            {result.action_checklist.map((step, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10px] font-bold text-white tabular-nums">
                  {idx + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Uji Masuk Zona (khusus skenario zone_entry / tsunami) */}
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

      {/* Aset Prioritas Terdampak (Top 5, Bisa Diklik untuk Fokus Peta) */}
      {result.assets.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5">
            <h4 className="text-xs font-semibold text-slate-900">Aset Prioritas Terdampak (Top 5)</h4>
            <span className="text-[10.5px] text-slate-500">Klik untuk fokus peta</span>
          </div>
          <ol className="divide-y divide-slate-100 text-xs">
            {result.assets.slice(0, 5).map((asset) => {
              const isCut = cutSet.has(asset.asset_id);
              return (
                <li key={asset.asset_id}>
                  <button
                    type="button"
                    onClick={() => onFocusAsset?.(asset)}
                    disabled={!onFocusAsset}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 disabled:cursor-default disabled:hover:bg-white"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-slate-900">{asset.name}</p>
                      <p className="mt-0.5 text-[10.5px] text-slate-500">
                        {sectorShortLabel(asset.sector)}
                        {isCut ? " · Ditutup (Simulasi)" : ""}
                      </p>
                    </div>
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
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {/* Estimasi Logistik Latihan sesuai Jenis Bencana (Sphere / BNPB) */}
      <details open className="group rounded-xl border border-slate-200 bg-white">
        <summary
          className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-900 ${focus}`}
        >
          <span className="tabular-nums">
            {logisticsPlan
              ? `Kebutuhan Logistik Simulasi (${logisticsPlan.durationDays} Hari · ${logisticsPlan.hazardLabel})`
              : "Estimasi Kebutuhan Minimum Awal"}
          </span>
          <ChevronDown
            className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-150 group-open:rotate-180"
            strokeWidth={2}
            aria-hidden="true"
          />
        </summary>

        <div className="space-y-3 border-t border-slate-100 px-3.5 py-3 text-xs">
          {logisticsPlan ? (
            <>
              <p className="text-[11px] text-slate-500 tabular-nums">
                Basis latihan: {number.format(logisticsPlan.evacueeCount)} jiwa pengungsi (30% populasi terdampak · bukan data aktual posko).
              </p>
              <div className="space-y-1.5">
                <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                  Kebutuhan Dasar (Standar Sphere / BNPB)
                </p>
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/50">
                  {logisticsPlan.coreItems.map((item) => (
                    <li key={item.key} className="flex items-baseline justify-between gap-2 px-2.5 py-2">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900">{item.label}</p>
                        <p className="text-[10.5px] text-slate-500 tabular-nums">{item.formula}</p>
                      </div>
                      <span className="shrink-0 font-semibold text-slate-900 tabular-nums">
                        {number.format(item.quantity)} {item.unit}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              {logisticsPlan.hazardSpecificItems.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                    Paket Khusus {hazardProfile.label}
                  </p>
                  <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                    {logisticsPlan.hazardSpecificItems.map((item) => (
                      <li key={item.key} className="flex items-baseline justify-between gap-2 px-2.5 py-2">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900">{item.label}</p>
                          <p className="text-[10.5px] text-slate-500 tabular-nums">{item.formula}</p>
                        </div>
                        <span className="shrink-0 font-semibold text-slate-900 tabular-nums">
                          {number.format(item.quantity)} {item.unit}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {logisticsPlan.advisoryNote && (
                <p className="rounded-md border-l-2 border-amber-600 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">
                  {logisticsPlan.advisoryNote}
                </p>
              )}
            </>
          ) : (
            <div className="space-y-1.5">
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
          )}
        </div>
      </details>

      {/* Rincian Rute per Desa / Titik (Accordion Tertutup Default) */}
      {impact.villages.length > 0 && (
        <details className="group rounded-xl border border-slate-200 bg-white">
          <summary
            className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-900 ${focus}`}
          >
            <span className="tabular-nums">
              Lihat rincian rute {impact.villages.length} desa / titik dalam model
            </span>
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-150 group-open:rotate-180"
              strokeWidth={2}
              aria-hidden="true"
            />
          </summary>

          <div className="border-t border-slate-100 px-3.5 py-3 text-xs">
            <ul className="divide-y divide-slate-100">
              {impact.villages.map((village) => {
                const clickableRoute = village.evacuation_route?.reachable
                  ? village.evacuation_route
                  : village.primary_route?.reachable
                    ? village.primary_route
                    : null;
                return (
                  <li key={village.name} className="space-y-1 py-2 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{village.name}</span>
                      <span
                        className={`text-[11px] font-medium ${
                          village.status === "strictly_disconnected"
                            ? "text-red-600"
                            : village.status === "corridor_isolated"
                              ? "text-amber-700"
                              : "text-slate-500"
                        }`}
                      >
                        {villageStatuses[village.status]}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 tabular-nums">
                      Koridor: {routeLabel(village.primary_route)}
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        Faskes / Evakuasi: {routeLabel(village.evacuation_route)}
                      </p>
                      {onPreviewRoute && clickableRoute && (
                        <button
                          type="button"
                          onClick={() => onPreviewRoute(clickableRoute, `Rute simulasi ${village.name}`)}
                          className="shrink-0 text-[11px] font-semibold text-slate-800 underline decoration-slate-300 underline-offset-2 hover:text-slate-950"
                        >
                          Lihat rute
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </details>
      )}
    </section>
  );
}

export function WhatIfPanel({
  assets,
  activeHotspot,
  nationalHotspots,
  hotspotAssets,
  onSelectRegion,
  onJumpToFullGraph,
  onFocusAsset,
  onSimulationPreview,
  onClearSimulationPreview,
}: WhatIfProps) {
  const selectId = useId();
  const regionSelectId = useId();
  const topRef = useRef<HTMLDivElement>(null);
  const [scenario, setScenario] = useState<Scenario>("bridge_cut");
  const [durationDays, setDurationDays] = useState<LogisticsDurationDays>(3);
  const [cuts, setCuts] = useState<string[]>(["bridge_gladak_perak"]);
  const [syncedHotspotId, setSyncedHotspotId] = useState<string | null>(null);
  const [result, setResult] = useState<WhatIfResultData | null>(null);
  const [viewStep, setViewStep] = useState<"input" | "result">("input");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const pendingScenarioRef = useRef<Scenario | null>(null);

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
    const pending = pendingScenarioRef.current;
    pendingScenarioRef.current = null;
    if (activeHotspot) {
      setScenario(pending ?? getGeologicalHazardProfile(activeHotspot.hazard_type).defaultWhatIfScenario);
      setCuts(regionalBridges.length > 0 ? [regionalBridges[0].asset_id] : []);
    } else {
      setScenario(pending ?? "bridge_cut");
      setCuts(["bridge_gladak_perak"]);
    }
  }

  const activePillar = scenarioToPillar(scenario, activeHotspot?.hazard_type ?? null);
  const activePillarProfile = getGeologicalHazardProfile(activePillar);

  const selectableBridges: Array<{ id: string; label: string }> = activeHotspot
    ? regionalBridges.map((b) => ({ id: b.asset_id, label: b.name }))
    : bridgeOptions.map((id) => ({ id, label: bridgeLabel(id, assets) }));
  const allCombinedAssets = activeHotspot ? [...(hotspotAssets ?? []), ...(assets ?? [])] : assets;

  const groupedRegions = useMemo(() => {
    const list = nationalHotspots ?? [];
    const volcanoes = list.filter((h) => h.hazard_type === "volcano");
    const quakes = list.filter((h) => h.hazard_type === "quake" || h.hazard_type === "tsunami");
    const coastalTsunami = list.filter(isCoastalTsunamiRegion);
    const landslides = list.filter((h) => h.hazard_type === "landslide");
    return {
      volcanoes,
      quakes,
      tsunami: coastalTsunami.length > 0 ? coastalTsunami : quakes,
      landslides,
    };
  }, [nationalHotspots]);

  const hasLiveRegions = Boolean(nationalHotspots && nationalHotspots.length > 0 && onSelectRegion);

  const pillarRegions: NationalHotspotSummary[] =
    activePillar === "volcano"
      ? groupedRegions.volcanoes
      : activePillar === "quake"
        ? groupedRegions.quakes
        : activePillar === "tsunami"
          ? groupedRegions.tsunami
          : groupedRegions.landslides;

  const allContextualScenarios: SelectOption<Scenario>[] = activeHotspot
    ? [
        {
          value: "bridge_cut",
          label: `Gunung Api · Putus akses jembatan (${activeHotspot.name})`,
          description: `Uji isolasi rute & pengalihan jika jembatan arteri sekitar ${activeHotspot.name} ditutup`,
        },
        {
          value: "vona_red_west",
          label: `Gunung Api · VONA RED & sebaran abu (${activeHotspot.name})`,
          description: "Uji dampak abu vulkanik terhadap bandara, stasiun, faskes & kebutuhan masker N95",
        },
        {
          value: "quake_m65",
          label: `Gempa Bumi · Guncangan kuat M 6,5 (${activeHotspot.name})`,
          description: `Uji inspeksi struktur jembatan, RS trauma & gardu PLN wilayah ${activeHotspot.name}`,
        },
        {
          value: "tsunami_coastal",
          label: `Tsunami · Risiko Tsunami & evakuasi pesisir ke TEA (${activeHotspot.name})`,
          description: `Uji Risiko Tsunami, koridor pesisir ke dataran tinggi (TEA) & logistik darurat`,
        },
        {
          value: "landslide_piket_nol",
          label: `Gerakan Tanah · Longsor lereng hujan deras (${activeHotspot.name})`,
          description: `Uji longsor lereng & pemutusan jalan saat hujan deras (+22 mm/j) di ${activeHotspot.name}`,
        },
        {
          value: "zone_entry_semeru",
          label: `Uji Masuk Zona · Alarm & rute keluar (${activeHotspot.name})`,
          description: `Uji deteksi masuk zona inti & rute keluar menuju ${activePillarProfile.shelterRole}`,
        },
      ]
    : scenarioOptions;

  // Di aplikasi live (ada daftar wilayah nasional), tampilkan HANYA skenario yang relevan secara geologis dengan bencana terpilih!
  const allowedScenarioIdsForPillar: Record<GeologicalHazardType, Scenario[]> = {
    volcano: ["bridge_cut", "vona_red_west", "zone_entry_semeru"],
    quake: ["quake_m65", "zone_entry_semeru"],
    tsunami: ["tsunami_coastal", "zone_entry_semeru"],
    landslide: ["landslide_piket_nol", "zone_entry_semeru"],
  };

  const contextualScenarioOptions: SelectOption<Scenario>[] = hasLiveRegions
    ? allContextualScenarios.filter((opt) => allowedScenarioIdsForPillar[activePillar].includes(opt.value))
    : allContextualScenarios;

  const showBridgePicker =
    scenario === "bridge_cut" ||
    scenario === "quake_m65" ||
    scenario === "tsunami_coastal" ||
    scenario === "landslide_piket_nol";

  useEffect(() => () => {
    request.current?.abort();
  }, []);

  function clearOutput() {
    setResult(null);
    setError(null);
    setViewStep("input");
    onClearSimulationPreview?.();
  }

  function handleSelectPillar(pillarId: GeologicalHazardType) {
    const pillar = HAZARD_PILLARS.find((p) => p.id === pillarId);
    if (!pillar) return;
    setScenario(pillar.defaultScenario);
    clearOutput();

    if (!onSelectRegion || !nationalHotspots || nationalHotspots.length === 0) return;

    // Pastikan wilayah yang aktif SELALU cocok secara geologis dengan jenis bencana yang dipilih (tidak mungkin Tsunami di Gunung Merapi!)
    if (pillarId === "volcano") {
      const valid = !activeHotspot || activeHotspot.hazard_type === "volcano";
      if (!valid) {
        pendingScenarioRef.current = pillar.defaultScenario;
        onSelectRegion("volcano_SMR");
      }
      return;
    }

    if (pillarId === "quake") {
      const valid = Boolean(
        activeHotspot && (activeHotspot.hazard_type === "quake" || activeHotspot.hazard_type === "tsunami"),
      );
      if (!valid && groupedRegions.quakes[0]) {
        pendingScenarioRef.current = pillar.defaultScenario;
        onSelectRegion(groupedRegions.quakes[0].id);
      }
      return;
    }

    if (pillarId === "tsunami") {
      const valid = Boolean(activeHotspot && isCoastalTsunamiRegion(activeHotspot));
      if (!valid && groupedRegions.tsunami[0]) {
        pendingScenarioRef.current = pillar.defaultScenario;
        onSelectRegion(groupedRegions.tsunami[0].id);
      }
      return;
    }

    if (pillarId === "landslide") {
      const valid = Boolean(activeHotspot && activeHotspot.hazard_type === "landslide");
      if (!valid && groupedRegions.landslides[0]) {
        pendingScenarioRef.current = pillar.defaultScenario;
        onSelectRegion(groupedRegions.landslides[0].id);
      }
    }
  }

  function handleRegionDropdownChange(nextValue: string) {
    clearOutput();
    pendingScenarioRef.current = scenario;
    if (nextValue === "volcano_SMR") {
      onSelectRegion?.("volcano_SMR");
      return;
    }
    onSelectRegion?.(nextValue || null);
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
        cut_asset_ids: showBridgePicker ? cuts : [],
        duration_days: durationDays,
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

        // Immediately mirror simulation impacts onto the MapLibre map (cuts + escape/detour route + camera focus)
        const previewRoute =
          data.primary_sim_route ??
          data.zone_entry?.escape_route ??
          data.human_impact.villages.find((v) => v.evacuation_route?.reachable)?.evacuation_route ??
          data.human_impact.villages.find((v) => v.primary_route?.reachable)?.primary_route ??
          null;
        const topAsset = data.assets[0];
        const focusPt = activeHotspot
          ? { lat: activeHotspot.lat, lng: activeHotspot.lng, zoom: 11.4 }
          : topAsset
            ? { lat: topAsset.lat, lng: topAsset.lng, zoom: 11.6 }
            : null;
        onSimulationPreview?.({
          cutAssetIds: data.cut_asset_ids,
          route: previewRoute,
          focusPoint: focusPt,
          label: data.scenario_label || scenarios[data.scenario],
          collapseSheet: false,
        });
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
      {/* 1 Strip Peringatan Tipis & Wajib (Patuh Pasal 8 C.5) */}
      <p
        role="status"
        className="rounded-md border-l-2 border-amber-600 bg-slate-50 px-3 py-2 text-[11px] leading-snug text-slate-700"
      >
        <span className="font-semibold text-slate-900">
          MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG
        </span>
        {" · "}Tidak mengubah data operasional live.
      </p>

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
          onResetSimulation={clearOutput}
          onFocusAsset={onFocusAsset}
          onPreviewRoute={(route, label) =>
            onSimulationPreview?.({
              cutAssetIds: result.cut_asset_ids,
              route,
              focusPoint: activeHotspot
                ? { lat: activeHotspot.lat, lng: activeHotspot.lng, zoom: 11.4 }
                : result.assets[0]
                  ? { lat: result.assets[0].lat, lng: result.assets[0].lng, zoom: 11.6 }
                  : null,
              label,
              collapseSheet: true,
            })
          }
        />
      ) : (
        <form onSubmit={run} className="space-y-4">
          <header className="space-y-0.5">
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-slate-900">
              Latihan Simulasi Posko (4 Bencana Geologi)
            </h2>
            <p className="text-xs leading-relaxed text-slate-500">
              Pilih jenis bencana, wilayah di seluruh Indonesia, dan ruas yang diasumsikan terganggu untuk memetakan prioritas P1, rute pengalihan, dan logistik latihan.
            </p>
          </header>

          {/* LANGKAH 1: PILIH 1 DARI 4 BENCANA GEOLOGI */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10.5px] font-bold text-white tabular-nums">
                1
              </span>
              <span className="text-xs font-semibold text-slate-900">Pilih Jenis Bencana</span>
            </div>

            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Pilih jenis bencana simulasi">
              {HAZARD_PILLARS.map((pillar) => {
                const selected = activePillar === pillar.id;
                return (
                  <button
                    key={pillar.id}
                    type="button"
                    disabled={busy}
                    aria-pressed={selected}
                    onClick={() => handleSelectPillar(pillar.id)}
                    className={`flex min-h-12 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors ${focus} ${
                      selected
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${selected ? "bg-white" : pillar.accentDot}`}
                        aria-hidden="true"
                      />
                      <HazardPillarIcon
                        type={pillar.id}
                        className={`h-3.5 w-3.5 ${selected ? "text-white" : "text-slate-500"}`}
                      />
                      <span className="text-xs font-semibold">{pillar.label}</span>
                    </div>
                    <span className={`mt-0.5 text-[10.5px] ${selected ? "text-slate-300" : "text-slate-500"}`}>
                      {pillar.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="rounded-lg border border-slate-200 bg-slate-50/75 px-3 py-2 text-[11px] leading-snug text-slate-600">
              <span className="font-semibold text-slate-900">{activePillarProfile.operationalFocus}: </span>
              {activePillarProfile.evacuationGuidance}
            </p>
          </div>

          {/* LANGKAH 2: WILAYAH, SKENARIO & DURASI LOGISTIK */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10.5px] font-bold text-white tabular-nums">
                2
              </span>
              <span className="text-xs font-semibold text-slate-900">Wilayah &amp; Parameter Skenario</span>
            </div>

            {hasLiveRegions ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={regionSelectId} className="text-xs font-medium text-slate-700">
                    Wilayah {activePillarProfile.label} ({activePillar === "volcano" ? pillarRegions.length + 1 : pillarRegions.length} lokasi)
                  </label>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                    {activeHotspot ? "Radius Bahaya MAGMA" : "Graf Jalan Penuh"}
                  </span>
                </div>
                <div className="relative">
                  <MapPin
                    className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  <select
                    id={regionSelectId}
                    disabled={busy}
                    value={activeHotspot?.id ?? "volcano_SMR"}
                    onChange={(e) => handleRegionDropdownChange(e.target.value)}
                    className={`block min-h-11 w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-8 text-xs font-medium text-slate-900 transition-colors hover:border-slate-300 focus:border-slate-900 focus:outline-none ${focus}`}
                  >
                    {activePillar === "volcano" && (
                      <option value="volcano_SMR">
                        Koridor Gunung Semeru · Graf Jalan Penuh (40 aset, 10 desa)
                      </option>
                    )}
                    {pillarRegions.map((hs) => (
                      <option key={hs.id} value={hs.id}>
                        {hs.name}
                        {activePillar === "volcano"
                          ? ` · ${hs.status_text}`
                          : activePillar === "tsunami"
                            ? " · Zona Pesisir / Pulau"
                            : ""}
                      </option>
                    ))}
                  </select>
                </div>
                {activePillar === "volcano" && activeHotspot && onJumpToFullGraph && (
                  <button
                    type="button"
                    onClick={onJumpToFullGraph}
                    className="text-[11px] font-medium text-slate-600 underline decoration-slate-300 underline-offset-2 hover:text-slate-950"
                  >
                    Coba Simulasi di Koridor Graf Penuh (G. Semeru)
                  </button>
                )}
              </div>
            ) : activeHotspot ? (
              <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50/75 px-3 py-2.5 text-xs text-slate-700">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{activeHotspot.name}</span>
                  <span className="shrink-0 rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    Radius Bahaya MAGMA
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
            ) : null}

            {/* Dropdown Skenario Detail */}
            <div className="space-y-1.5">
              <label htmlFor={selectId} className="block text-xs font-medium text-slate-700">
                Detail Skenario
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

            {/* Durasi Kebutuhan Logistik Simulasi */}
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700">Durasi Perencanaan Logistik</span>
              <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Durasi logistik simulasi">
                {LOGISTICS_DURATION_OPTIONS.map((opt) => {
                  const active = durationDays === opt.days;
                  return (
                    <button
                      key={opt.days}
                      type="button"
                      disabled={busy}
                      aria-pressed={active}
                      onClick={() => setDurationDays(opt.days)}
                      className={`min-h-9 rounded-lg border px-2 text-[11px] font-semibold tabular-nums transition-colors ${focus} ${
                        active
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* LANGKAH 3: PILIH RUAS / JEMBATAN DITUTUP */}
          {showBridgePicker && (
            <fieldset disabled={busy} className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10.5px] font-bold text-white tabular-nums">
                    3
                  </span>
                  <legend className="text-xs font-semibold text-slate-900">
                    {scenario === "bridge_cut"
                      ? "Pilih Ruas/Jembatan Ditutup"
                      : "Ruas/Jembatan Terdampak (Opsional)"}
                  </legend>
                </div>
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
                  Simulasi otomatis menilai dampak radius bahaya, rute posko aman, dan logistik wilayah {activeHotspot?.name}.
                </p>
              )}
            </fieldset>
          )}

          {/* Tombol Utama Hitung Dampak */}
          <Button
            type="submit"
            variant="default"
            disabled={busy || (!activeHotspot && scenario === "bridge_cut" && cuts.length === 0)}
            className="w-full"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>{busy ? "Menghitung dampak simulasi..." : "Jalankan Simulasi Dampak"}</span>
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
