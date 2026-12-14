"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Lock,
  Route,
  Search,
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
  /** Bila true (wilayah bencana spesifik aktif seperti G. Semeru, Merapi, Gempa Maluku, Longsor Garut), jenis bencana logistik otomatis terkunci sesuai wilayah aktif tanpa menampilkan tombol bencana lain yang membingungkan */
  regionHazardLocked?: boolean;
  /** Nama wilayah aktif untuk judul ringkas */
  activeRegionName?: string | null;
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

const HAZARD_SHORT_LABEL: Record<LogisticsHazardType, string> = {
  volcano: "Gunung Api",
  earthquake: "Gempa Bumi",
  tsunami: "Tsunami",
  landslide: "Gerakan Tanah",
};

const SHELTER_STATUS_META: Record<
  ShelterStatus,
  { label: string; variant: BadgeVariant; dotClass: string; pillClass: string; barClass: string }
> = {
  OPEN: {
    label: "Buka",
    variant: "safe",
    dotClass: "bg-emerald-600",
    pillClass: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80",
    barClass: "bg-emerald-600",
  },
  NEAR_FULL: {
    label: "Hampir Penuh",
    variant: "warning",
    dotClass: "bg-amber-600",
    pillClass: "bg-amber-50 text-amber-800 ring-1 ring-amber-200/80",
    barClass: "bg-amber-500",
  },
  FULL: {
    label: "Penuh",
    variant: "critical",
    dotClass: "bg-red-600",
    pillClass: "bg-red-50 text-red-700 ring-1 ring-red-200/80",
    barClass: "bg-red-600",
  },
};

type ShelterListFilter = "all" | "open" | "recorded" | "urgent";

const fmt = new Intl.NumberFormat("id-ID");

export function ShelterLogisticsPanel({
  shelters,
  nationalShelters = [],
  selectedShelterId,
  onSelectShelter,
  onShowSupplyRoute,
  hazardType,
  onHazardTypeChange,
  regionHazardLocked = false,
  activeRegionName = null,
  vonaActive,
  isNationalContext,
  officer,
  onRequestOfficerLogin,
  onShelterUpdated,
}: ShelterLogisticsPanelProps) {
  const [durationDays, setDurationDays] = useState<LogisticsDurationDays>(3);
  const [listFilter, setListFilter] = useState<ShelterListFilter>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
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
    const recordedCount = sourceList.filter((s) => s.current_evacuees > 0 || s.capacity > 0).length;
    const urgentCount = sourceList.filter((s) => s.urgent_needs.length > 0).length;
    const allUrgent = Array.from(new Set(sourceList.flatMap((s) => s.urgent_needs)));
    return {
      totalEvacuees,
      totalCapacity,
      totalVulnerable,
      openCount,
      nearFullCount,
      fullCount,
      recordedCount,
      urgentCount,
      allUrgent,
    };
  }, [visibleList]);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleList.filter((s) => {
      if (listFilter === "open" && s.status !== "OPEN") return false;
      if (listFilter === "recorded" && s.current_evacuees === 0 && s.capacity === 0) return false;
      if (listFilter === "urgent" && s.urgent_needs.length === 0) return false;
      if (q) {
        const hay = `${s.name} ${s.district} ${s.hotspot_name ?? ""} ${s.linked_villages.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [visibleList, listFilter, searchQuery]);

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

  const hazardLabel = HAZARD_SHORT_LABEL[hazardType];

  // =========================================================================
  // DETAIL VIEW FOR SELECTED SHELTER (Focused Operational Workspace)
  // =========================================================================
  if (selectedShelter && selectedPlan) {
    const statusMeta = SHELTER_STATUS_META[selectedShelter.status];
    const pct =
      selectedShelter.capacity > 0
        ? Math.min(100, Math.round((selectedShelter.current_evacuees / selectedShelter.capacity) * 100))
        : 0;

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
        {/* Sticky Top Bar (48px) */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 sm:px-5">
          <button
            type="button"
            onClick={() => onSelectShelter(null)}
            className="inline-flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>Semua Pengungsian ({visibleList.length})</span>
          </button>
          <span className="mono-num rounded-full bg-slate-100 px-2.5 py-0.5 text-[10.5px] font-medium text-slate-600">
            {selectedShelter.lat.toFixed(4)}, {selectedShelter.lng.toFixed(4)}
          </span>
        </div>

        <div className="ops-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 pb-16 sm:px-5">
          {/* 1. Identitas Posko & Keterisian */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${statusMeta.pillClass}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} aria-hidden="true" />
                <span>{statusMeta.label}</span>
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-700">
                Standar {hazardLabel}
              </span>
              <Badge variant={selectedPlan.evacueeBasis === "actual_posko" ? "info" : "neutral"} className="text-[10px]">
                {selectedPlan.evacueeBasisLabel}
              </Badge>
              {selectedShelter.is_dynamic_candidate &&
                selectedShelter.current_evacuees === 0 &&
                selectedShelter.capacity === 0 && (
                  <Badge variant="warning">Kandidat Titik Kumpul OSM — Siap Diaktivasi Petugas</Badge>
                )}
            </div>

            <div>
              <h2 className="text-[16px] font-semibold leading-snug tracking-[-0.015em] text-slate-950">
                {selectedShelter.name}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">{selectedShelter.district}</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-slate-600">Keterisian pengungsi</span>
                <span className="mono-num font-semibold text-slate-950">
                  {selectedShelter.capacity > 0
                    ? `${fmt.format(selectedShelter.current_evacuees)} / ${fmt.format(selectedShelter.capacity)} jiwa (${pct}%)`
                    : selectedShelter.current_evacuees > 0
                      ? `${fmt.format(selectedShelter.current_evacuees)} jiwa`
                      : "Belum didata petugas"}
                </span>
              </div>
              {selectedShelter.capacity > 0 && (
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200/80">
                  <div className={`h-full rounded-full ${statusMeta.barClass}`} style={{ width: `${pct}%` }} />
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                <span>
                  Kelompok rentan:{" "}
                  <strong className="font-semibold text-slate-900">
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
                <p className="mt-2 border-t border-slate-200/70 pt-2 text-[11px] text-slate-600">
                  <span className="font-medium text-slate-500">Melayani desa: </span>
                  <span className="font-medium text-slate-800">{selectedShelter.linked_villages.join(", ")}</span>
                </p>
              )}
            </div>
          </section>

          {/* 2. Akses & Rute Distribusi Logistik */}
          {selectedShelter.supply_route && (
            <section className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">Rute Distribusi Logistik</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Dari <strong className="text-slate-800">{selectedShelter.supply_route.hub_name}</strong>
                  </p>
                </div>
                {selectedShelter.supply_route.route?.distance_km !== null &&
                  selectedShelter.supply_route.route?.distance_km !== undefined && (
                    <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-900 tabular-nums">
                      {selectedShelter.supply_route.route.distance_km.toFixed(1)} km
                    </span>
                  )}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-slate-700">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      selectedShelter.supply_route.corridor_status === "terbuka"
                        ? "bg-emerald-600"
                        : selectedShelter.supply_route.corridor_status === "pengalihan"
                          ? "bg-amber-600"
                          : "bg-red-600"
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    {selectedShelter.supply_route.corridor_status === "terbuka"
                      ? "Jalur suplai terbuka"
                      : selectedShelter.supply_route.corridor_status === "pengalihan"
                        ? `Jalur pengalihan (+${selectedShelter.supply_route.detour_delta_km?.toFixed(1) ?? "0"} km)`
                        : "Jalur suplai terputus"}
                  </span>
                </span>
                {selectedShelter.supply_route.route?.reachable && (
                  <button
                    type="button"
                    onClick={() => onShowSupplyRoute(selectedShelter)}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-slate-800"
                  >
                    <Route className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    <span>Lihat Rute Suplai di Peta</span>
                  </button>
                )}
              </div>
            </section>
          )}

          {/* 3. Permintaan Lapangan (Petugas Posko) */}
          <section
            className={`rounded-xl border border-slate-200 bg-white p-3.5 text-xs ${
              selectedShelter.urgent_needs.length > 0 ? "border-l-2 border-l-amber-600" : ""
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                <AlertTriangle
                  className={`h-3.5 w-3.5 ${
                    selectedShelter.urgent_needs.length > 0 ? "text-amber-600" : "text-slate-400"
                  }`}
                  strokeWidth={2}
                  aria-hidden="true"
                />
                <span>Permintaan Lapangan (Petugas Posko)</span>
              </span>
              {selectedShelter.urgent_needs.length > 0 && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-700">
                  Prioritas Kirim
                </span>
              )}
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
                Belum ada permintaan khusus dari petugas di posko ini.
              </p>
            )}

            {selectedShelter.officer_note && (
              <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-[11.5px] leading-relaxed text-slate-700">
                {selectedShelter.officer_note}
              </p>
            )}
          </section>

          {/* 4. Kebutuhan Logistik Standar Sphere / BNPB (Kontekstual sesuai Wilayah — Nol Pilihan Bencana Asing!) */}
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[13px] font-semibold text-slate-950">
                  Kebutuhan Logistik (Standar Sphere / BNPB)
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                  {selectedPlan.evacueeCount > 0
                    ? `${fmt.format(selectedPlan.evacueeCount)} pengungsi aktual × ${selectedPlan.durationDays} hari · ${selectedPlan.hazardLabel}`
                    : `Paket ${selectedPlan.hazardLabel} otomatis terhitung saat petugas mengisi pengungsi aktual`}
                </p>
              </div>
              <Badge variant={selectedPlan.evacueeBasis === "actual_posko" ? "info" : "neutral"} className="text-[10px]">
                {selectedPlan.evacueeBasisLabel}
              </Badge>
            </div>

            {/* Selector Durasi (hanya di dalam kalkulator logistik!) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
              <div className="flex items-center gap-1" role="group" aria-label="Pilih durasi perencanaan logistik">
                {LOGISTICS_DURATION_OPTIONS.map((opt) => {
                  const active = durationDays === opt.days;
                  return (
                    <button
                      key={opt.days}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDurationDays(opt.days)}
                      className={`min-h-8 rounded-lg px-2.5 text-[11px] font-semibold tabular-nums transition-colors ${
                        active
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>

              {!regionHazardLocked ? (
                <select
                  aria-label="Pilih standar bencana logistik"
                  value={hazardType}
                  onChange={(e) => onHazardTypeChange(e.target.value as LogisticsHazardType)}
                  className="min-h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-800 focus:border-slate-900 focus:outline-none"
                >
                  {HAZARD_TABS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[11px] font-medium text-slate-500">
                  Otomatis: <strong className="text-slate-800">{hazardLabel}</strong>
                </span>
              )}
            </div>

            {selectedPlan.evacueeCount > 0 ? (
              <>
                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                    Kebutuhan Dasar
                  </p>
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/50">
                    {selectedPlan.coreItems.map((item) => (
                      <div key={item.key} className="flex items-center justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900">{item.label}</p>
                          <p className="text-[10.5px] text-slate-500 tabular-nums">{item.formula}</p>
                        </div>
                        <span className="mono-num shrink-0 text-right font-semibold text-slate-950">
                          {fmt.format(item.quantity)}{" "}
                          <span className="text-[10.5px] font-normal text-slate-500">{item.unit}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                    Paket Spesifik {selectedPlan.hazardLabel}
                  </p>
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                    {selectedPlan.hazardSpecificItems.map((item) => (
                      <div key={item.key} className="flex items-center justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900">{item.label}</p>
                          <p className="text-[10.5px] text-slate-500 tabular-nums">{item.formula}</p>
                        </div>
                        <span className="mono-num shrink-0 text-right font-semibold text-slate-950">
                          {fmt.format(item.quantity)}{" "}
                          <span className="text-[10.5px] font-normal text-slate-500">{item.unit}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {selectedPlan.advisoryNote && (
                  <p className="rounded-lg border-l-2 border-amber-600 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                    {selectedPlan.advisoryNote}
                  </p>
                )}
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-600">
                Belum ada pengungsi aktual terdata. Input jumlah pengungsi di bawah agar air bersih, pangan, tenda, dan
                paket khusus <strong className="text-slate-900">{hazardLabel}</strong> terhitung otomatis (tanpa angka
                spekulasi).
              </div>
            )}
          </section>

          {/* 5. Form Pembaruan Data Posko (Petugas Login — Pasal 7.1 Read-Only untuk Publik) */}
          <section className="rounded-xl border border-slate-200 bg-slate-50/75 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-950">
                {officer ? (
                  <ShieldCheck className="h-4 w-4 text-emerald-700" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Lock className="h-3.5 w-3.5 text-slate-500" strokeWidth={2} aria-hidden="true" />
                )}
                <span>Kelola Data Posko (Petugas Logistik)</span>
              </span>
              {officer && <Badge variant="safe">{officer.username}</Badge>}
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
              <div className="mt-2.5 flex items-center justify-between gap-3 text-[11.5px] text-slate-600">
                <span>Login petugas untuk mengisi kapasitas, pengungsi aktual, &amp; permintaan logistik.</span>
                <button
                  type="button"
                  onClick={onRequestOfficerLogin}
                  className="inline-flex min-h-9 shrink-0 items-center rounded-lg bg-slate-900 px-3 text-[11px] font-semibold text-white hover:bg-slate-800"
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

  // =========================================================================
  // MASTER LIST VIEW — CLEAN, ABOVE-THE-FOLD, ZERO NOISE (Linear / Watch Duty)
  // =========================================================================
  const regionTitle = activeRegionName
    ? `Posko ${activeRegionName}`
    : isNationalContext
      ? visibleList.length > 0 && visibleList.every((s) => s.hotspot_name === visibleList[0].hotspot_name)
        ? `Posko ${visibleList[0].hotspot_name}`
        : "Posko Pengungsian Indonesia"
      : "Posko Gunung Semeru";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
      {/* Compact Command Header (maks 2 baris bersih — langsung tampil daftar posko di layar pertama!) */}
      <div className="shrink-0 space-y-2.5 border-b border-slate-200/80 bg-white px-4 py-3 sm:px-5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Tent className="h-3.5 w-3.5 shrink-0 text-emerald-700" strokeWidth={2} aria-hidden="true" />
              <h2 className="truncate text-[13.5px] font-semibold text-slate-950">{regionTitle}</h2>
              <span className="shrink-0 text-[11.5px] text-slate-400 tabular-nums">({visibleList.length})</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {regionHazardLocked ? (
                <>Standar logistik <strong className="font-medium text-slate-700">{hazardLabel}</strong> · Sphere/BNPB</>
              ) : (
                <>Cakupan nasional · Standar Sphere/BNPB</>
              )}
            </p>
          </div>

          {!officer ? (
            <button
              type="button"
              onClick={onRequestOfficerLogin}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-800 transition-colors hover:bg-slate-50"
            >
              <Lock className="h-3 w-3 text-slate-500" strokeWidth={2} aria-hidden="true" />
              <span>Input Petugas</span>
            </button>
          ) : (
            <span className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 text-[10.5px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
              <span>{officer.username}</span>
            </span>
          )}
        </div>

        {/* 1 Baris Metrik Ringkas (Tanpa 3 Kartu Besar Kosong) */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] tabular-nums">
          <span className="text-slate-600">
            Pengungsi:{" "}
            <strong className="font-semibold text-slate-950">
              {corridorTotals.totalEvacuees > 0
                ? corridorTotals.totalCapacity > 0
                  ? `${fmt.format(corridorTotals.totalEvacuees)} / ${fmt.format(corridorTotals.totalCapacity)}`
                  : `${fmt.format(corridorTotals.totalEvacuees)} jiwa`
                : "Belum didata"}
            </strong>
          </span>
          {corridorTotals.totalVulnerable > 0 && (
            <span className="text-slate-600">
              Rentan: <strong className="font-semibold text-slate-950">{fmt.format(corridorTotals.totalVulnerable)}</strong>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 text-slate-600">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
            <strong className="font-semibold text-slate-900">{corridorTotals.openCount}</strong> Buka
            {corridorTotals.nearFullCount > 0 && (
              <span className="text-amber-700">· {corridorTotals.nearFullCount} Hampir</span>
            )}
            {corridorTotals.fullCount > 0 && (
              <span className="text-red-600">· {corridorTotals.fullCount} Penuh</span>
            )}
          </span>
        </div>

        {/* Kebutuhan Logistik Gabungan HANYA tampil bila ada pengungsi aktual terdata! */}
        {combinedPlan.evacueeCount > 0 && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-800">
                Kebutuhan Gabungan ({combinedPlan.durationDays} Hari · {hazardLabel})
              </span>
              <div className="flex items-center gap-1">
                {LOGISTICS_DURATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    aria-pressed={durationDays === opt.days}
                    onClick={() => setDurationDays(opt.days)}
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums transition-colors ${
                      durationDays === opt.days
                        ? "bg-slate-900 text-white"
                        : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {opt.days}h
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {combinedPlan.coreItems.map((item) => (
                <div key={item.key} className="rounded-lg bg-white px-2 py-1.5 ring-1 ring-slate-200/75">
                  <span className="block truncate text-[10px] text-slate-500">
                    {item.key === "clean_water" ? "Air bersih" : item.key === "food_rations" ? "Pangan" : "Tenda"}
                  </span>
                  <span className="mono-num block text-[11.5px] font-bold text-slate-950">
                    {fmt.format(item.quantity)} {item.unit === "liter" ? "L" : item.unit}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filter & Pencarian Cepat (Hanya jika cakupan besar > 8 titik atau mode Seluruh Indonesia) */}
        {visibleList.length > 8 && (
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                strokeWidth={2}
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari posko, kecamatan, atau wilayah..."
                aria-label="Cari titik pengungsian"
                className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/80 pr-2.5 pl-8 text-[11.5px] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
              />
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {(
                [
                  { id: "all", label: "Semua" },
                  { id: "recorded", label: `Terisi (${corridorTotals.recordedCount})` },
                  ...(corridorTotals.urgentCount > 0 ? [{ id: "urgent" as const, label: `Mendesak (${corridorTotals.urgentCount})` }] : []),
                ] as Array<{ id: ShelterListFilter; label: string }>
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setListFilter(chip.id)}
                  className={`h-8 rounded-lg px-2 text-[10.5px] font-medium tabular-nums transition-colors ${
                    listFilter === chip.id
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Daftar Posko Flat List (Langsung terlihat 4–5 titik above the fold, matching Tab Prioritas!) */}
      <div className="ops-scroll min-h-0 flex-1 overflow-y-auto pb-16">
        {filteredList.length === 0 ? (
          <div className="mx-4 my-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600">
            <p className="font-semibold text-slate-900">Tidak ada posko yang cocok.</p>
            <button
              type="button"
              onClick={() => {
                setListFilter("all");
                setSearchQuery("");
              }}
              className="mt-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
            >
              Reset Filter
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filteredList.map((shelter) => {
              const meta = SHELTER_STATUS_META[shelter.status];
              const pct =
                shelter.capacity > 0
                  ? Math.min(100, Math.round((shelter.current_evacuees / shelter.capacity) * 100))
                  : 0;
              const villagesSummary =
                shelter.linked_villages.length > 0
                  ? `Melayani ${shelter.linked_villages.slice(0, 3).join(", ")}${shelter.linked_villages.length > 3 ? ` +${shelter.linked_villages.length - 3}` : ""}`
                  : null;

              return (
                <li key={shelter.id} className="px-4 py-3 transition-colors hover:bg-slate-50/80 sm:px-5">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onSelectShelter(shelter)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.pillClass}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
                          <span>{meta.label}</span>
                        </span>
                        {shelter.is_dynamic_candidate &&
                          shelter.current_evacuees === 0 &&
                          shelter.capacity === 0 && (
                            <span className="truncate rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-amber-500/40">
                              Kandidat Titik Kumpul OSM — Siap Diaktivasi Petugas
                            </span>
                          )}
                      </div>

                      <p className="mt-1 line-clamp-2 text-[13.5px] font-semibold leading-snug tracking-[-0.01em] text-slate-900">
                        {shelter.name}
                      </p>

                      <p className="mt-0.5 truncate text-[11.5px] text-slate-500">
                        {shelter.district}
                        {villagesSummary ? ` · ${villagesSummary}` : ""}
                      </p>

                      {/* Keterisian & Permintaan Mendesak */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
                        <span className="inline-flex items-center gap-1 text-slate-600">
                          <Users className="h-3 w-3 text-slate-400" strokeWidth={2} aria-hidden="true" />
                          <span>
                            {shelter.capacity > 0
                              ? `${fmt.format(shelter.current_evacuees)} / ${fmt.format(shelter.capacity)} jiwa (${pct}%)`
                              : shelter.current_evacuees > 0
                                ? `${fmt.format(shelter.current_evacuees)} jiwa`
                                : "Belum didata"}
                          </span>
                        </span>

                        {shelter.urgent_needs.length > 0 && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-amber-500/40">
                            {shelter.urgent_needs.slice(0, 2).join(", ")}
                            {shelter.urgent_needs.length > 2 ? ` +${shelter.urgent_needs.length - 2}` : ""}
                          </span>
                        )}
                      </div>

                      {shelter.capacity > 0 && (
                        <div className="mt-1.5 h-1 max-w-44 overflow-hidden rounded-full bg-slate-100">
                          <div className={`h-full rounded-full ${meta.barClass}`} style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </button>

                    <div className="flex shrink-0 flex-col items-end gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onSelectShelter(shelter)}
                        aria-label={`Buka detail ${shelter.name}`}
                        className="rounded-md p-1 text-slate-300 transition-colors hover:bg-slate-100 hover:text-slate-700"
                      >
                        <ChevronRight className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                      </button>

                      {shelter.supply_route?.route?.reachable && (
                        <button
                          type="button"
                          onClick={() => onShowSupplyRoute(shelter)}
                          title={`Tampilkan rute suplai dari ${shelter.supply_route.hub_name}`}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-700 tabular-nums transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950"
                        >
                          <Truck className="h-3 w-3 text-slate-500" strokeWidth={2} aria-hidden="true" />
                          <span>
                            {shelter.supply_route.route.distance_km !== null &&
                            shelter.supply_route.route.distance_km !== undefined
                              ? `${shelter.supply_route.route.distance_km.toFixed(1)} km`
                              : "Suplai"}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <p className="border-t border-slate-100 px-4 py-3 text-[10.5px] leading-relaxed text-slate-400 sm:px-5">
          {combinedPlan.disclaimer}
        </p>
      </div>
    </div>
  );
}
