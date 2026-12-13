"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Package,
  Route,
  ShieldCheck,
  Tent,
  Truck,
  Users,
} from "lucide-react";
import {
  computeDisasterLogistics,
  LOGISTICS_DURATION_OPTIONS,
  URGENT_NEED_PRESETS,
  type LogisticsDurationDays,
  type LogisticsHazardType,
} from "@/lib/logistics-engine";
import { formatWibTimestamp } from "@/lib/format";
import type { OfficerSession } from "./OfficerAuthModal";
import { Badge, type BadgeVariant } from "./ui/badge";
import { CheckboxField } from "./ui/checkbox";
import { Select } from "./ui/select";
import type { ShelterItem, ShelterStatus } from "./types";

export interface ShelterLogisticsPanelProps {
  shelters: ShelterItem[];
  nationalShelters?: ShelterItem[];
  selectedShelterId: string | null;
  onSelectShelter: (shelter: ShelterItem | null) => void;
  onShowSupplyRoute: (shelter: ShelterItem) => void;
  hazardType: LogisticsHazardType;
  onHazardTypeChange: (next: LogisticsHazardType) => void;
  vonaActive: boolean;
  isNationalContext: boolean;
  officer: OfficerSession | null;
  onRequestOfficerLogin: () => void;
  onShelterUpdated: (updated: ShelterItem) => void;
}

const HAZARD_TABS: ReadonlyArray<{ id: LogisticsHazardType; label: string }> = [
  { id: "volcano", label: "Gunung Api" },
  { id: "earthquake", label: "Gempa Bumi" },
  { id: "tsunami", label: "Tsunami" },
  { id: "landslide", label: "Longsor" },
];

const SHELTER_STATUS_META: Record<ShelterStatus, { label: string; variant: BadgeVariant; barClass: string }> = {
  OPEN: { label: "Buka", variant: "safe", barClass: "bg-emerald-600" },
  NEAR_FULL: { label: "Hampir Penuh", variant: "warning", barClass: "bg-amber-500" },
  FULL: { label: "Penuh", variant: "critical", barClass: "bg-red-600" },
};

const fmt = new Intl.NumberFormat("id-ID");

export function ShelterLogisticsPanel({
  shelters,
  nationalShelters = [],
  selectedShelterId,
  onSelectShelter,
  onShowSupplyRoute,
  hazardType,
  onHazardTypeChange,
  vonaActive,
  isNationalContext,
  officer,
  onRequestOfficerLogin,
  onShelterUpdated,
}: ShelterLogisticsPanelProps) {
  const [durationDays, setDurationDays] = useState<LogisticsDurationDays>(3);
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const visibleList = isNationalContext && nationalShelters.length > 0 ? nationalShelters : shelters;
  const selectedShelter = useMemo(
    () =>
      selectedShelterId
        ? shelters.find((s) => s.id === selectedShelterId) ??
          nationalShelters.find((s) => s.id === selectedShelterId) ??
          null
        : null,
    [selectedShelterId, shelters, nationalShelters],
  );

  // Local editor state synced via key on selectedShelter
  const [editCapacity, setEditCapacity] = useState<string>("");
  const [editEvacuees, setEditEvacuees] = useState<string>("");
  const [editVulnerable, setEditVulnerable] = useState<string>("");
  const [editStatus, setEditStatus] = useState<ShelterStatus>("OPEN");
  const [editUrgentNeeds, setEditUrgentNeeds] = useState<string[]>([]);
  const [customNeedInput, setCustomNeedInput] = useState<string>("");
  const [editNote, setEditNote] = useState<string>("");
  const [editingShelterKey, setEditingShelterKey] = useState<string | null>(null);

  if (selectedShelter && editingShelterKey !== selectedShelter.id) {
    setEditingShelterKey(selectedShelter.id);
    setEditCapacity(String(selectedShelter.capacity));
    setEditEvacuees(String(selectedShelter.current_evacuees));
    setEditVulnerable(String(selectedShelter.vulnerable_count));
    setEditStatus(selectedShelter.status);
    setEditUrgentNeeds([...selectedShelter.urgent_needs]);
    setCustomNeedInput("");
    setEditNote(selectedShelter.officer_note ?? "");
    setSaveFeedback(null);
  } else if (!selectedShelter && editingShelterKey !== null) {
    setEditingShelterKey(null);
  }

  const corridorTotals = useMemo(() => {
    const sourceList = visibleList;
    const totalEvacuees = sourceList.reduce((sum, s) => sum + s.current_evacuees, 0);
    const totalCapacity = sourceList.reduce((sum, s) => sum + s.capacity, 0);
    const totalVulnerable = sourceList.reduce((sum, s) => sum + s.vulnerable_count, 0);
    const openCount = sourceList.filter((s) => s.status === "OPEN").length;
    const nearFullCount = sourceList.filter((s) => s.status === "NEAR_FULL").length;
    const fullCount = sourceList.filter((s) => s.status === "FULL").length;
    const allUrgent = Array.from(new Set(sourceList.flatMap((s) => s.urgent_needs)));
    return { totalEvacuees, totalCapacity, totalVulnerable, openCount, nearFullCount, fullCount, allUrgent };
  }, [visibleList]);

  // 100% berbasis data aktual petugas — NOL estimasi spekulatif 30% atau angka kapasitas bawaan
  const combinedPlan = useMemo(
    () =>
      computeDisasterLogistics({
        hazardType,
        actualEvacuees: corridorTotals.totalEvacuees > 0 ? corridorTotals.totalEvacuees : 0,
        affectedPopulation: 0,
        durationDays,
        vonaActive,
        vulnerableCount: corridorTotals.totalVulnerable,
        urgentNeeds: corridorTotals.allUrgent,
      }),
    [hazardType, corridorTotals, durationDays, vonaActive],
  );

  const selectedPlan = useMemo(() => {
    if (!selectedShelter) return null;
    return computeDisasterLogistics({
      hazardType,
      actualEvacuees: selectedShelter.current_evacuees > 0 ? selectedShelter.current_evacuees : 0,
      affectedPopulation: 0,
      durationDays,
      vonaActive,
      vulnerableCount: selectedShelter.vulnerable_count,
      urgentNeeds: selectedShelter.urgent_needs,
    });
  }, [selectedShelter, hazardType, durationDays, vonaActive]);

  const toggleUrgentNeed = (item: string) => {
    setEditUrgentNeeds((prev) =>
      prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item],
    );
  };

  const addCustomUrgentNeed = () => {
    const trimmed = customNeedInput.trim().slice(0, 60);
    if (!trimmed) return;
    setEditUrgentNeeds((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed].slice(0, 20)));
    setCustomNeedInput("");
  };

  async function handleSaveShelter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!officer || !selectedShelter || saving) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      const response = await fetch(`/api/shelters/${encodeURIComponent(selectedShelter.id)}`, {
        method: "PATCH",
        mode: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": officer.csrfToken,
        },
        body: JSON.stringify({
          capacity: Math.max(0, Math.floor(Number(editCapacity) || 0)),
          current_evacuees: Math.max(0, Math.floor(Number(editEvacuees) || 0)),
          vulnerable_count: Math.max(0, Math.floor(Number(editVulnerable) || 0)),
          status: editStatus,
          urgent_needs: editUrgentNeeds,
          officer_note: editNote.trim() || null,
        }),
      });
      const json = (await response.json().catch(() => null)) as {
        data?: { shelter?: ShelterItem; error?: string };
      } | null;
      if (!response.ok || !json?.data?.shelter) {
        throw new Error(json?.data?.error ?? `Gagal menyimpan data posko (HTTP ${response.status}).`);
      }
      onShelterUpdated(json.data.shelter);
      setSaveFeedback({ tone: "ok", text: "Data pengungsi & permintaan mendesak berhasil disimpan." });
    } catch (error) {
      setSaveFeedback({
        tone: "err",
        text: error instanceof Error ? error.message : "Gagal menyimpan pembaruan posko.",
      });
    } finally {
      setSaving(false);
    }
  }

  const controlsBar = (
    <div className="space-y-2 border-b border-slate-200/80 bg-white px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
          <Package className="h-3.5 w-3.5 text-p3-fg" strokeWidth={2} aria-hidden="true" />
          <span>Durasi &amp; Jenis Bencana Logistik</span>
        </span>
        <span className="text-[10.5px] font-medium text-slate-500">Standar Sphere / BNPB</span>
      </div>

      {/* Selector Durasi Hari */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Pilih durasi perencanaan logistik">
        {LOGISTICS_DURATION_OPTIONS.map((opt) => {
          const active = durationDays === opt.days;
          return (
            <button
              key={opt.days}
              type="button"
              aria-pressed={active}
              onClick={() => setDurationDays(opt.days)}
              className={`min-h-8 rounded-full px-3 py-1 text-[11.5px] font-semibold tabular-nums transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.98] ${
                active
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {opt.days === 3 ? "3 Hari (Awal)" : opt.shortLabel}
            </button>
          );
        })}
      </div>

      {/* Selector 4 Jenis Bencana */}
      <div className="no-scrollbar scroll-fade-x flex items-center gap-1.5 overflow-x-auto pr-4 pb-0.5" role="group" aria-label="Pilih jenis bencana logistik">
        {HAZARD_TABS.map((tab) => {
          const active = hazardType === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={active}
              onClick={() => onHazardTypeChange(tab.id)}
              className={`min-h-8 shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                active
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200/80"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  // DETAIL VIEW FOR SELECTED SHELTER
  if (selectedShelter && selectedPlan) {
    const statusMeta = SHELTER_STATUS_META[selectedShelter.status];
    const pct = selectedShelter.capacity > 0
      ? Math.min(100, Math.round((selectedShelter.current_evacuees / selectedShelter.capacity) * 100))
      : 0;

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 sm:px-5">
          <button
            type="button"
            onClick={() => onSelectShelter(null)}
            className="inline-flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-950"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>Semua Pengungsian ({visibleList.length})</span>
          </button>
          <span className="mono-num rounded-full bg-slate-100 px-2.5 py-0.5 text-[10.5px] font-medium text-slate-600">
            {selectedShelter.lat.toFixed(4)}, {selectedShelter.lng.toFixed(4)}
          </span>
        </div>

        {controlsBar}

        <div className="ops-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 pb-16 sm:px-5">
          {/* Header Identitas Shelter & Kapasitas */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
              <Badge variant={selectedPlan.evacueeBasis === "actual_posko" ? "info" : "neutral"}>
                {selectedPlan.evacueeBasisLabel}
              </Badge>
              {selectedShelter.is_dynamic_candidate && selectedShelter.current_evacuees === 0 && selectedShelter.capacity === 0 && (
                <Badge variant="warning">Kandidat Titik Kumpul OSM — Siap Diaktivasi Petugas</Badge>
              )}
            </div>
            <div>
              <h2 className="text-[16px] font-semibold leading-snug tracking-[-0.015em] text-slate-950">
                {selectedShelter.name}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">{selectedShelter.district}</p>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-slate-50/75 p-3">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-700">Keterisian pengungsi</span>
                <span className="mono-num font-bold text-slate-950">
                  {selectedShelter.capacity > 0
                    ? `${fmt.format(selectedShelter.current_evacuees)} / ${fmt.format(selectedShelter.capacity)} jiwa (${pct}%)`
                    : selectedShelter.current_evacuees > 0
                      ? `${fmt.format(selectedShelter.current_evacuees)} jiwa`
                      : "Belum didata petugas"}
                </span>
              </div>
              {selectedShelter.capacity > 0 && (
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-200/80">
                  <div className={`h-full rounded-full ${statusMeta.barClass}`} style={{ width: `${pct}%` }} />
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 tabular-nums">
                <span>
                  Kelompok rentan:{" "}
                  <strong className="text-slate-900">
                    {selectedShelter.vulnerable_count > 0 || selectedShelter.updated_at
                      ? `${fmt.format(selectedShelter.vulnerable_count)} jiwa`
                      : "Belum didata"}
                  </strong>
                </span>
                {selectedShelter.updated_at && (
                  <span>Diperbarui {formatWibTimestamp(selectedShelter.updated_at)}</span>
                )}
              </div>
              {selectedShelter.linked_villages.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <span className="text-[10.5px] font-medium text-slate-500">Desa dilayani:</span>
                  {selectedShelter.linked_villages.map((v) => (
                    <span key={v} className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-700 ring-1 ring-slate-200">
                      {v}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Rute Distribusi Logistik dari Hub Aman (Lumajang / Malang) */}
          {selectedShelter.supply_route && (
            <section className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">Rute Distribusi Logistik</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Dari <strong className="text-slate-800">{selectedShelter.supply_route.hub_name}</strong>
                  </p>
                </div>
                {selectedShelter.supply_route.route?.distance_km !== null && selectedShelter.supply_route.route?.distance_km !== undefined && (
                  <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-900 tabular-nums">
                    {selectedShelter.supply_route.route.distance_km.toFixed(1)} km
                  </span>
                )}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <Badge
                  variant={
                    selectedShelter.supply_route.corridor_status === "terbuka"
                      ? "safe"
                      : selectedShelter.supply_route.corridor_status === "pengalihan"
                        ? "warning"
                        : "critical"
                  }
                >
                  {selectedShelter.supply_route.corridor_status === "terbuka"
                    ? "Jalur suplai terbuka"
                    : selectedShelter.supply_route.corridor_status === "pengalihan"
                      ? `Jalur pengalihan (+${selectedShelter.supply_route.detour_delta_km?.toFixed(1) ?? "0"} km)`
                      : "Jalur suplai terputus"}
                </Badge>
                {selectedShelter.supply_route.route?.reachable && (
                  <button
                    type="button"
                    onClick={() => onShowSupplyRoute(selectedShelter)}
                    className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-slate-800"
                  >
                    <Route className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                    <span>Lihat Rute Suplai di Peta</span>
                  </button>
                )}
              </div>
            </section>
          )}

          {/* 1. PERMINTAAN MENDESAK LAPANGAN (DI ATAS ESTIMASI STANDAR) */}
          <section className="rounded-xl border border-slate-200 border-l-2 border-l-amber-600 bg-white p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" strokeWidth={2} aria-hidden="true" />
                <span>Permintaan Lapangan (Petugas Posko)</span>
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-700">Prioritas Kirim</span>
            </div>

            {selectedShelter.urgent_needs.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selectedShelter.urgent_needs.map((need) => (
                  <span
                    key={need}
                    className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-800"
                  >
                    {need}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-[11.5px] text-slate-500">
                Belum ada permintaan khusus tambahan dari petugas di posko ini.
              </p>
            )}

            {selectedShelter.officer_note && (
              <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-[11.5px] leading-relaxed text-slate-700">
                {selectedShelter.officer_note}
              </p>
            )}
          </section>

          {/* 2. KEBUTUHAN LOGISTIK STANDAR SPHERE / BNPB (100% BERDASARKAN DATA AKTUAL PETUGAS — NOL SPEKULASI) */}
          <section className="space-y-3 rounded-xl border border-slate-200/90 bg-white p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-semibold text-slate-950">
                  Kebutuhan Logistik (Standar Sphere / BNPB)
                </h3>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {selectedPlan.evacueeCount > 0
                    ? `${fmt.format(selectedPlan.evacueeCount)} pengungsi aktual × ${selectedPlan.durationDays} hari · ${selectedPlan.hazardLabel}`
                    : `Menunggu input jumlah pengungsi aktual dari petugas logistik`}
                </p>
              </div>
              <Badge variant={selectedPlan.evacueeBasis === "actual_posko" ? "info" : "neutral"} className="text-[10px]">
                {selectedPlan.evacueeBasisLabel}
              </Badge>
            </div>

            {selectedPlan.evacueeCount > 0 ? (
              <>
                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                    Kebutuhan Dasar (Semua Bencana)
                  </p>
                  {selectedPlan.coreItems.map((item) => (
                    <div key={item.key} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 ring-1 ring-slate-200/70">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">{item.label}</p>
                        <p className="text-[10.5px] text-slate-500 tabular-nums">{item.formula}</p>
                      </div>
                      <span className="mono-num shrink-0 text-right font-bold text-slate-950">
                        {fmt.format(item.quantity)} <span className="text-[10.5px] font-medium text-slate-500">{item.unit}</span>
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                    Paket Spesifik {selectedPlan.hazardLabel}
                  </p>
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                    {selectedPlan.hazardSpecificItems.map((item) => (
                      <div key={item.key} className="flex items-center justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900">{item.label}</p>
                          <p className="text-[10.5px] text-slate-500 tabular-nums">{item.formula}</p>
                        </div>
                        <span className="shrink-0 text-right font-semibold text-slate-900 tabular-nums">
                          {fmt.format(item.quantity)} <span className="text-[10.5px] font-normal text-slate-500">{item.unit}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {selectedPlan.advisoryNote && (
                  <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200/80">
                    {selectedPlan.advisoryNote}
                  </p>
                )}
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-3 py-3 text-[11.5px] leading-relaxed text-slate-600">
                Belum ada data pengungsi aktual dari petugas logistik di titik ini. Perhitungan kebutuhan air bersih,
                pangan, tenda, dan paket spesifik bencana otomatis aktif begitu petugas menginput angka riil lapangan di
                form bawah (nol estimasi spekulatif).
              </div>
            )}
            <p className="text-[10.5px] leading-relaxed text-slate-500">{selectedPlan.disclaimer}</p>
          </section>

          {/* 3. FORM PEMBARUAN DATA POSKO (HANYA PETUGAS LOGIN — KONTROL PENUH KAPASITAS, PENGUNGSI & LOGISTIK — PASAL 7.1) */}
          <section className="rounded-xl border border-slate-200 bg-slate-50/75 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-950">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" strokeWidth={2} aria-hidden="true" />
                  <span>Pembaruan Data Posko (Petugas Logistik)</span>
                </span>
                {officer && <Badge variant="safe">Petugas: {officer.username}</Badge>}
              </div>

              {officer ? (
                <form onSubmit={(e) => void handleSaveShelter(e)} className="mt-3 space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <label className="block">
                      <span className="text-[10.5px] font-semibold text-slate-700">Kapasitas (jiwa)</span>
                      <input
                        type="number"
                        min={0}
                        max={200000}
                        value={editCapacity}
                        onChange={(e) => setEditCapacity(e.target.value)}
                        className="mono-num mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-950 focus:border-slate-900 focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[10.5px] font-semibold text-slate-700">Pengungsi aktual</span>
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        value={editEvacuees}
                        onChange={(e) => setEditEvacuees(e.target.value)}
                        className="mono-num mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-950 focus:border-slate-900 focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[10.5px] font-semibold text-slate-700">Kelompok rentan</span>
                      <input
                        type="number"
                        min={0}
                        max={50000}
                        value={editVulnerable}
                        onChange={(e) => setEditVulnerable(e.target.value)}
                        className="mono-num mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-950 focus:border-slate-900 focus:outline-none"
                      />
                    </label>
                  </div>

                  <div>
                    <span className="mb-1 block text-[11px] font-semibold text-slate-700">Status kapasitas shelter</span>
                    <Select<ShelterStatus>
                      ariaLabel="Status kapasitas shelter"
                      value={editStatus}
                      onValueChange={setEditStatus}
                      options={[
                        { value: "OPEN", label: "Buka — Masih menerima pengungsi" },
                        { value: "NEAR_FULL", label: "Hampir Penuh — Prioritas pengalihan" },
                        { value: "FULL", label: "Penuh — Arahkan ke posko lain" },
                      ]}
                    />
                  </div>

                  <div>
                    <span className="mb-1.5 block text-[11px] font-semibold text-slate-700">
                      Permintaan logistik mendesak
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {URGENT_NEED_PRESETS.map((preset) => (
                        <CheckboxField
                          key={preset}
                          checked={editUrgentNeeds.includes(preset)}
                          onCheckedChange={() => toggleUrgentNeed(preset)}
                          className="min-h-9 px-2.5 py-1.5 text-[11.5px]"
                        >
                          {preset}
                        </CheckboxField>
                      ))}
                    </div>

                    {/* Input kebutuhan logistik kustom agar petugas dapat mengatur seluruh kebutuhan riil */}
                    <div className="mt-2 flex gap-1.5">
                      <input
                        type="text"
                        maxLength={60}
                        value={customNeedInput}
                        onChange={(e) => setCustomNeedInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addCustomUrgentNeed();
                          }
                        }}
                        placeholder="Tambah kebutuhan lain (mis. Susu bayi, Genset)..."
                        aria-label="Tambah permintaan logistik kustom"
                        className="min-h-9 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={addCustomUrgentNeed}
                        className="min-h-9 shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-[11px] font-semibold text-slate-900 hover:bg-slate-100"
                      >
                        + Tambah
                      </button>
                    </div>

                    {editUrgentNeeds.filter((n) => !(URGENT_NEED_PRESETS as readonly string[]).includes(n)).length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {editUrgentNeeds
                          .filter((n) => !(URGENT_NEED_PRESETS as readonly string[]).includes(n))
                          .map((custom) => (
                            <button
                              key={custom}
                              type="button"
                              onClick={() => toggleUrgentNeed(custom)}
                              title="Klik untuk menghapus"
                              className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-slate-700"
                            >
                              <span>{custom}</span>
                              <span aria-hidden="true">×</span>
                            </button>
                          ))}
                      </div>
                    )}
                  </div>

                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-700">Catatan singkat petugas</span>
                    <textarea
                      rows={2}
                      maxLength={300}
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                      placeholder="Contoh: Butuh tambahan tandon air bersih & masker anak."
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </label>

                  {saveFeedback && (
                    <p
                      role="status"
                      className={`rounded-lg px-3 py-2 text-xs font-medium ${
                        saveFeedback.tone === "ok"
                          ? "bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200"
                          : "bg-red-50 text-red-900 ring-1 ring-red-200"
                      }`}
                    >
                      {saveFeedback.text}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    <span>{saving ? "Menyimpan pembaruan posko…" : "Simpan Data Pengungsian"}</span>
                  </button>
                </form>
              ) : (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-600">
                  <span>Hanya Petugas Posko terautentikasi yang dapat mengubah data pengungsi &amp; permintaan mendesak.</span>
                  <button
                    type="button"
                    onClick={onRequestOfficerLogin}
                    className="inline-flex min-h-9 items-center rounded-full bg-slate-900 px-3 text-[11px] font-semibold text-white hover:bg-slate-800"
                  >
                    Login Petugas
                  </button>
                </div>
              )}
          </section>
        </div>
      </div>
    );
  }

  // MASTER LIST VIEW (ALL SHELTERS + COMBINED SPHERE/BNPB LOGISTICS SUMMARY — EQUAL FOR SEMERU & ALL NATIONAL HOTSPOTS)
  const regionTitle = isNationalContext
    ? visibleList.length > 0 && visibleList.every((s) => s.hotspot_name === visibleList[0].hotspot_name)
      ? `Pengungsian ${visibleList[0].hotspot_name} (${visibleList.length} titik aman)`
      : `Pengungsian Indonesia (${visibleList.length} titik aman)`
    : `Pengungsian G. Semeru (${visibleList.length} titik aman)`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
      {controlsBar}

      <div className="ops-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5 pb-16 sm:px-5">
        {/* Ringkasan Keterisian Pengungsian Wilayah Aktif (sama rata Semeru & Nasional) */}
        {visibleList.length > 0 && (
          <section className="rounded-xl border border-slate-200/90 bg-slate-50/75 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-950">
                <Tent className="h-4 w-4 text-emerald-700" strokeWidth={2} aria-hidden="true" />
                <span>{regionTitle}</span>
              </span>
              <Badge variant={combinedPlan.evacueeBasis === "actual_posko" ? "info" : "neutral"} className="text-[10px]">
                {combinedPlan.evacueeBasisLabel}
              </Badge>
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-2">
              <div className="rounded-lg bg-white px-2.5 py-2 ring-1 ring-slate-200/80">
                <span className="block text-[10px] font-medium text-slate-500">Pengungsi terdata</span>
                <span className="mono-num mt-0.5 block text-sm font-bold text-slate-950">
                  {corridorTotals.totalEvacuees > 0 ? fmt.format(corridorTotals.totalEvacuees) : "—"}
                </span>
                <span className="mono-num text-[10px] text-slate-500">
                  {corridorTotals.totalCapacity > 0
                    ? `/ ${fmt.format(corridorTotals.totalCapacity)} cap`
                    : "belum didata"}
                </span>
              </div>
              <div className="rounded-lg bg-white px-2.5 py-2 ring-1 ring-slate-200/80">
                <span className="block text-[10px] font-medium text-slate-500">Kelompok rentan</span>
                <span className="mono-num mt-0.5 block text-sm font-bold text-slate-950">
                  {corridorTotals.totalVulnerable > 0 ? fmt.format(corridorTotals.totalVulnerable) : "—"}
                </span>
                <span className="text-[10px] text-slate-500">balita/lansia</span>
              </div>
              <div className="rounded-lg bg-white px-2.5 py-2 ring-1 ring-slate-200/80">
                <span className="block text-[10px] font-medium text-slate-500">Status posko</span>
                <span className="mono-num mt-0.5 block text-sm font-bold text-emerald-700">
                  {corridorTotals.openCount} Buka
                </span>
                <span className="mono-num text-[10px] text-amber-700">
                  {corridorTotals.nearFullCount} Hampir · {corridorTotals.fullCount} Penuh
                </span>
              </div>
            </div>

            {/* Kebutuhan Logistik Gabungan (Hanya Tampil Jika Petugas Sudah Menginput Pengungsi Aktual — Nol Spekulasi) */}
            {combinedPlan.evacueeCount > 0 ? (
              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-2.5">
                {combinedPlan.coreItems.map((item) => (
                  <div key={item.key} className="rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200/75">
                    <span className="block truncate text-[10px] font-medium text-slate-500">
                      {item.key === "clean_water" ? "Air bersih" : item.key === "food_rations" ? "Paket pangan" : "Tenda keluarga"}
                    </span>
                    <span className="mono-num block text-xs font-bold text-slate-950">
                      {fmt.format(item.quantity)} {item.unit === "liter" ? "L" : item.unit}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2.5 border-t border-slate-200/70 pt-2 text-[11px] leading-snug text-slate-600">
                Belum ada data pengungsi aktual dari petugas logistik di wilayah ini. Pilih salah satu posko di bawah untuk mengatur kapasitas, jumlah pengungsi, dan kebutuhan lapangan.
              </p>
            )}
            <p className="mt-2 text-[10.5px] text-slate-500">
              {combinedPlan.disclaimer}
            </p>
          </section>
        )}

        {/* Daftar Kartu Pengungsian / Titik Kumpul Aman */}
        <ul className="space-y-2">
          {visibleList.map((shelter) => {
            const meta = SHELTER_STATUS_META[shelter.status];
            const pct = shelter.capacity > 0
              ? Math.min(100, Math.round((shelter.current_evacuees / shelter.capacity) * 100))
              : 0;
            return (
              <li key={shelter.id} className="rounded-xl border border-slate-200/90 bg-white p-3 transition-colors hover:border-slate-300">
                <button
                  type="button"
                  onClick={() => onSelectShelter(shelter)}
                  className="w-full text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={meta.variant} className="px-2 py-0 text-[10px]">
                          {meta.label}
                        </Badge>
                        {shelter.is_dynamic_candidate && shelter.current_evacuees === 0 && shelter.capacity === 0 && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-amber-500/40">
                            Kandidat Titik Kumpul OSM — Siap Diaktivasi Petugas
                          </span>
                        )}
                        {shelter.supply_route?.route?.distance_km !== null && shelter.supply_route?.route?.distance_km !== undefined && (
                          <span className="mono-num text-[10.5px] font-medium text-slate-500">
                            Suplai {shelter.supply_route.route.distance_km.toFixed(1)} km
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-[13.5px] font-semibold leading-snug text-slate-950">
                        {shelter.name}
                      </p>
                      <p className="text-[11px] text-slate-500">{shelter.district}</p>
                    </div>
                    <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" strokeWidth={2} aria-hidden="true" />
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2 text-[11.5px] tabular-nums">
                    <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                      <Users className="h-3.5 w-3.5 text-emerald-700" strokeWidth={2} aria-hidden="true" />
                      <span>
                        {shelter.capacity > 0
                          ? `${fmt.format(shelter.current_evacuees)} / ${fmt.format(shelter.capacity)} jiwa`
                          : shelter.current_evacuees > 0
                            ? `${fmt.format(shelter.current_evacuees)} pengungsi terdata`
                            : "Belum didata petugas"}
                      </span>
                    </span>
                    {shelter.capacity > 0 && (
                      <span className="text-[11px] font-semibold text-slate-500">{pct}%</span>
                    )}
                  </div>
                  {shelter.capacity > 0 && (
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full rounded-full ${meta.barClass}`} style={{ width: `${pct}%` }} />
                    </div>
                  )}

                  {shelter.urgent_needs.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {shelter.urgent_needs.slice(0, 4).map((need) => (
                        <span
                          key={need}
                          className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-700"
                        >
                          {need}
                        </span>
                      ))}
                    </div>
                  )}
                </button>

                {shelter.supply_route?.route?.reachable && (
                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                    <span className="truncate text-[10.5px] text-slate-500">
                      Dari {shelter.supply_route.hub_name}
                    </span>
                    <button
                      type="button"
                      onClick={() => onShowSupplyRoute(shelter)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Truck className="h-3 w-3 text-slate-500" strokeWidth={2} aria-hidden="true" />
                      <span>Rute Suplai</span>
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
