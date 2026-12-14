"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { formatWibTimestamp } from "@/lib/format";
import { extractPoskoEvidence, type EvidenceFeed, type EvidenceField } from "./posko-evidence";
import type { ApiMeta, NationalHotspotSummary, PriorityAssetItem } from "./types";
import { CheckboxField } from "./ui/checkbox";
import { Tabs } from "./ui/tabs";
import { WhatIfPanel, type WhatIfMapPreviewPayload } from "./WhatIfPanel";

interface EvidenceProps {
  overview: Record<string, unknown> | null;
  overviewMeta: ApiMeta | null;
  activeHotspot?: NationalHotspotSummary | null;
  /** True saat pengguna memfokuskan satu wilayah bencana spesifik (mis. G. Merapi, G. Semeru, Gempa Maluku, Longsor Garut) agar rilis bencana nasional lain tidak tampil terbuka di bawah observasi wilayah tersebut */
  isRegionFocused?: boolean;
}

export interface PoskoPanelProps extends EvidenceProps {
  priority: ReactNode;
  /** Tab Pengungsian & Logistik opsional (bila tidak dikirim, tetap 3 tab klasik agar kompatibel dengan tes Sprint 5) */
  shelters?: ReactNode;
  activeTab?: PoskoTabKey;
  onTabChange?: (next: PoskoTabKey) => void;
  assets?: PriorityAssetItem[];
  nationalHotspots?: NationalHotspotSummary[];
  hotspotAssets?: PriorityAssetItem[];
  onSelectRegion?: (regionId: string | null) => void;
  /** Pintasan satu klik ke wilayah graf jalan penuh (G. Semeru) dari tab What-If saat berada di wilayah Radius Bahaya MAGMA */
  onJumpToFullGraph?: () => void;
  onFocusSimAsset?: (asset: PriorityAssetItem) => void;
  onSimulationPreview?: (preview: WhatIfMapPreviewPayload) => void;
  onClearSimulationPreview?: () => void;
}

export type PoskoTabKey = "priority" | "shelters" | "evidence" | "what-if";

const baseTabs: ReadonlyArray<{ key: PoskoTabKey; label: string }> = [
  { key: "priority", label: "Prioritas" },
  { key: "evidence", label: "Observasi" },
  { key: "what-if", label: "Simulasi" },
];

const fullTabs: ReadonlyArray<{ key: PoskoTabKey; label: string }> = [
  { key: "priority", label: "Prioritas" },
  { key: "shelters", label: "Pengungsian" },
  { key: "evidence", label: "Observasi" },
  { key: "what-if", label: "Simulasi" },
];

const focus = "focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-p3-fg";
const officialText = "whitespace-pre-wrap wrap-anywhere text-[12.5px] leading-[1.6] text-slate-800";

const DELTA_FEED_LABELS: Record<string, string> = {
  status: "Status",
  var: "VAR",
  ven: "VEN",
  vona: "VONA",
  cap: "CAP",
  earthquake_tsunami: "Gempa",
  earthquake_tsunami_list: "Gempa",
  ground_movement: "Longsor",
  ground_movement_list: "Longsor",
  rektek: "Rektek",
  press_release: "Pers",
};

function deltaLabel(feed: string | null): string | null {
  if (!feed) return null;
  return DELTA_FEED_LABELS[feed] ?? feed.toUpperCase();
}

function statusDotClass(value: string): string {
  const lower = value.toLowerCase();
  if (lower.includes("awas") || lower.includes("siaga") || lower.includes("iv") || lower.includes("iii")) {
    return "bg-red-600";
  }
  if (lower.includes("waspada") || lower.includes("ii")) {
    return "bg-amber-600";
  }
  if (lower.includes("normal")) {
    return "bg-emerald-600";
  }
  return "bg-slate-400";
}

function WibTime({ raw, className }: { raw: string | null | undefined; className?: string }) {
  if (!raw) return null;
  return (
    <time dateTime={raw} title={raw} className={`tabular-nums ${className ?? ""}`}>
      {formatWibTimestamp(raw)}
    </time>
  );
}

function formatClockOnlyWib(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return formatWibTimestamp(raw);
  try {
    const time = new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Jakarta",
    }).format(parsed);
    return `${time} WIB`;
  } catch {
    return formatWibTimestamp(raw);
  }
}

function latestFeedFetchedAt(feeds: Array<EvidenceFeed | undefined>): string | null {
  let latestIso: string | null = null;
  let latestMs = -Infinity;
  for (const feed of feeds) {
    if (!feed?.fetchedAt) continue;
    const ms = new Date(feed.fetchedAt).getTime();
    if (!Number.isNaN(ms) && ms > latestMs) {
      latestMs = ms;
      latestIso = feed.fetchedAt;
    } else if (!latestIso) {
      latestIso = feed.fetchedAt;
    }
  }
  return latestIso;
}

interface OnDemandMediaDetail {
  volcano_name: string | null;
  station: string | null;
  sensor: string | null;
  captured_at: string | null;
  image_urls: string[];
  source_mode: string;
}

interface OnDemandCapDetail {
  identifier: string | null;
  sent: string | null;
  event: string | null;
  severity: string | null;
  headline: string | null;
  description: string | null;
  instruction: string | null;
  areas: string[];
  source_mode: string;
}

function MediaFigure({
  src,
  title,
  kind,
  detailId,
}: {
  src: string;
  title: string;
  kind?: "visual" | "helicorder";
  detailId?: string | null;
}) {
  const figureRef = useRef<HTMLElement>(null);
  const captionId = useId();
  const [state, setState] = useState<"initial" | "failed" | "retrying" | "loaded">("initial");
  const [retryAt, setRetryAt] = useState(0);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<OnDemandMediaDetail | null>(null);
  const showFallback = state === "failed" || state === "retrying";
  const status =
    state === "failed"
      ? "Pratinjau tidak tersedia."
      : state === "retrying"
        ? "Memuat ulang gambar..."
        : state === "loaded" && retryAt
          ? "Gambar berhasil dimuat."
          : "";

  function retry() {
    figureRef.current?.focus();
    const now = Date.now();
    setRetryAt((previous) => Math.max(previous + 1, now));
    setState("retrying");
  }

  async function toggleFullDetail() {
    if (!detailId || !kind) return;
    if (detailOpen) {
      setDetailOpen(false);
      return;
    }
    setDetailOpen(true);
    if (detailData) return;
    setDetailLoading(true);
    try {
      const params = new URLSearchParams({ kind, id: detailId });
      const res = await fetch(`/api/magma/detail?${params.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: OnDemandMediaDetail };
        if (json.data) setDetailData(json.data);
      }
    } catch {
      // Fallback safely without breaking image card
    } finally {
      setDetailLoading(false);
    }
  }

  const activeSrc = detailOpen && detailData?.image_urls?.[0] ? detailData.image_urls[0] : src;

  return (
    <figure
      ref={figureRef}
      tabIndex={-1}
      aria-labelledby={captionId}
      className={`min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 ${focus}`}
    >
      <div className="relative aspect-video min-h-24">
        {state !== "failed" && (
          // Retry through the same allowlisted proxy with a fresh browser cache key.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={retryAt ? `${activeSrc}?retry=${retryAt}` : activeSrc}
            alt={title}
            loading={retryAt ? "eager" : "lazy"}
            decoding="async"
            onError={() => setState("failed")}
            onLoad={() => setState("loaded")}
            className="h-full w-full object-contain"
          />
        )}
        <div
          className={
            showFallback
              ? "absolute inset-0 flex flex-col items-center justify-center gap-1 bg-slate-50 px-2 text-center"
              : "sr-only"
          }
        >
          <p role="status" className="text-xs text-slate-600">
            {status}
          </p>
          {state === "failed" && (
            <button
              type="button"
              onClick={retry}
              aria-describedby={captionId}
              className={`min-h-10 rounded-md px-3 text-xs font-semibold text-slate-900 underline underline-offset-2 hover:bg-white ${focus}`}
            >
              Coba lagi
            </button>
          )}
        </div>
      </div>
      <figcaption id={captionId} className="space-y-1 px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate">{title}</span>
          {detailId && kind && (
            <button
              type="button"
              onClick={() => void toggleFullDetail()}
              className="shrink-0 text-[10.5px] font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-slate-900"
            >
              {detailOpen ? "Tutup" : "Detail"}
            </button>
          )}
        </div>
        {detailOpen && (
          <div className="border-t border-slate-200/80 pt-1 text-[10.5px] font-normal text-slate-500 tabular-nums">
            {detailLoading ? (
              <span>Memuat detail MAGMA...</span>
            ) : detailData ? (
              <span>
                {[detailData.volcano_name, detailData.station, detailData.sensor, detailData.captured_at ? formatWibTimestamp(detailData.captured_at) : null]
                  .filter(Boolean)
                  .join(" · ") || `ID: ${detailId}`}
              </span>
            ) : (
              <span>Detail on-demand memakai cache lokal.</span>
            )}
          </div>
        )}
      </figcaption>
    </figure>
  );
}

function NationalFieldBlock({ field }: { field: EvidenceField }) {
  if (field.value === null) return null;
  return (
    <div className="space-y-0.5">
      <dt className="text-[10.5px] font-semibold text-slate-500">{field.label}</dt>
      <dd className={officialText}>{field.value}</dd>
    </div>
  );
}

export function PoskoEvidence({ overview, overviewMeta, activeHotspot, isRegionFocused }: EvidenceProps) {
  const [recExpanded, setRecExpanded] = useState(false);
  const [capDetail, setCapDetail] = useState<OnDemandCapDetail | null>(null);
  const [capDetailLoading, setCapDetailLoading] = useState(false);
  const [capDetailKey, setCapDetailKey] = useState<string | null>(null);
  const evidence = extractPoskoEvidence(overview, activeHotspot);
  const focusedOnSpecificRegion = Boolean(isRegionFocused || activeHotspot);

  useEffect(() => {
    setRecExpanded(false);
    setCapDetailKey(null);
    setCapDetail(null);
  }, [activeHotspot?.id]);

  async function loadCapDetail(kind: "cap_vona" | "cap_vona_latest" | "cap_ven", id: string) {
    const key = `${kind}:${id}`;
    if (capDetailKey === key) {
      setCapDetailKey(null);
      return;
    }
    setCapDetailKey(key);
    setCapDetailLoading(true);
    setCapDetail(null);
    try {
      const params = new URLSearchParams({ kind, id });
      const res = await fetch(`/api/magma/detail?${params.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: OnDemandCapDetail };
        if (json.data) setCapDetail(json.data);
      }
    } catch {
      setCapDetail(null);
    } finally {
      setCapDetailLoading(false);
    }
  }

  const [statusSection, varSection, vonaSection, venSection] = evidence.official;
  const allFeeds: Array<EvidenceFeed | undefined> = [
    ...evidence.official.map((s) => s.feed),
    ...evidence.national.map((s) => s.feed),
    ...evidence.media.map((s) => s.feed),
    evidence.rektek.feed,
  ];
  const hasFeeds = allFeeds.some(Boolean);
  const latestFetched = latestFeedFetchedAt(allFeeds);

  const statusText = statusSection?.fields.find((f) => f.kind === "status")?.value ?? null;
  const varActivity = varSection?.fields.find((f) => f.kind === "status")?.value ?? null;
  const varRec = varSection?.fields.find((f) => f.kind === "recommendation")?.value ?? null;
  const primaryStatus = statusText ?? varActivity;

  const vonaCode = vonaSection?.fields.find((f) => f.kind === "vona")?.value ?? null;
  const vonaDesc = vonaSection?.fields.find((f) => f.label === "Deskripsi")?.value ?? null;
  const vonaMissingSemeru = Boolean(vonaSection?.feed) && !vonaCode && !vonaDesc;

  const venActivity = venSection?.fields.find((f) => f.label === "Tingkat aktivitas")?.value ?? null;
  const venVisual = venSection?.fields.find((f) => f.label === "Visual")?.value ?? null;
  const venInstrumental = venSection?.fields.find((f) => f.label === "Instrumental")?.value ?? null;
  const venRec = venSection?.fields.find((f) => f.label === "Rekomendasi")?.value ?? null;
  const hasVenContent = Boolean(venActivity || venVisual || venInstrumental || venRec);
  const venMissingSemeru = Boolean(venSection?.feed) && !hasVenContent;

  const hasOfficialCardContent = Boolean(
    primaryStatus || varRec || vonaCode || vonaDesc || hasVenContent || vonaMissingSemeru || venMissingSemeru,
  );

  // Collect independent stale notices (only for feeds explicitly marked stale)
  const staleFeeds = [
    ...evidence.official,
    ...evidence.national,
    ...evidence.media,
    { name: "Rektek", feed: evidence.rektek.feed },
  ].filter((entry) => entry.feed?.stale === true);

  // Collect independent feed timestamps ONLY when present (never show "Tidak tersedia")
  const officialTimestamps: Array<{ label: string; raw: string }> = [];
  if (statusSection?.feed?.releasedAt ?? statusSection?.release) {
    officialTimestamps.push({ label: "Status", raw: (statusSection?.feed?.releasedAt ?? statusSection?.release)! });
  }
  if (statusSection?.feed?.fetchedAt) {
    officialTimestamps.push({ label: "Diambil Status", raw: statusSection.feed.fetchedAt });
  }
  if (varSection?.feed?.releasedAt ?? varSection?.release) {
    officialTimestamps.push({ label: "VAR", raw: (varSection?.feed?.releasedAt ?? varSection?.release)! });
  }
  if (varSection?.feed?.fetchedAt) {
    officialTimestamps.push({ label: "Diambil VAR", raw: varSection.feed.fetchedAt });
  }
  if (vonaSection?.feed?.releasedAt ?? vonaSection?.release) {
    officialTimestamps.push({ label: "VONA", raw: (vonaSection?.feed?.releasedAt ?? vonaSection?.release)! });
  }
  if (venSection?.feed?.releasedAt ?? venSection?.release) {
    officialTimestamps.push({ label: "VEN", raw: (venSection?.feed?.releasedAt ?? venSection?.release)! });
  }

  return (
    <div className="space-y-3 bg-white px-4 pt-3 pb-16 sm:px-5">
      {/* Header Ringkas 1 Baris */}
      <header className="space-y-1 border-b border-slate-100 pb-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-600">
          <span className="font-semibold text-slate-900">
            {overviewMeta?.source || "MAGMA Indonesia, PVMBG"}
          </span>
          {latestFetched && (
            <span className="tabular-nums text-slate-500">
              Diambil{" "}
              <time dateTime={latestFetched} title={latestFetched} className="font-medium text-slate-700">
                {formatClockOnlyWib(latestFetched)}
              </time>
            </span>
          )}
        </div>
        <p className="text-[11px] text-slate-500">
          {overviewMeta?.disclaimer || "Bukan kanal peringatan resmi PVMBG"}
        </p>

        {overviewMeta?.is_simulation && (
          <p className="mt-1.5 rounded-md border-l-2 border-amber-600 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700">
            Data contoh, bukan rilis live PVMBG.
          </p>
        )}

        {staleFeeds.map((entry) => (
          <p
            key={entry.name}
            className="mt-1.5 rounded-md border-l-2 border-amber-600 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700"
          >
            Cache lebih dari 15 menit ({entry.name}). Bukan data real-time.
          </p>
        ))}

        {!hasFeeds && (
          <p className="pt-1 text-xs font-medium text-slate-700">Cache observasi belum tersedia.</p>
        )}
      </header>

      {/* 1. Status & Rekomendasi Resmi — Dinamis untuk Wilayah / Bencana Aktif (Semeru, Merapi, Gempa, Longsor, dll.) */}
      {evidence.focusIsNonVolcano && evidence.focusSummary ? (
        <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${
                evidence.focusSummary.hazardType === "tsunami"
                  ? "bg-red-50 text-red-700 ring-red-200/80"
                  : "bg-amber-50 text-amber-800 ring-amber-200/80"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  evidence.focusSummary.hazardType === "tsunami" ? "bg-red-600" : "bg-amber-600"
                }`}
                aria-hidden="true"
              />
              <span>{evidence.focusSummary.statusText}</span>
            </span>
            <span className="text-[11px] font-medium text-slate-500">
              {evidence.focusSummary.releasedAt ? (
                <WibTime raw={evidence.focusSummary.releasedAt} />
              ) : (
                "Fokus Wilayah Aktif"
              )}
            </span>
          </div>
          <div className="space-y-1">
            <h3 className="text-[13.5px] font-semibold leading-snug text-slate-900">
              {evidence.focusSummary.title}
            </h3>
            {evidence.focusSummary.subtitle && (
              <p className="text-[11.5px] font-medium text-slate-500">{evidence.focusSummary.subtitle}</p>
            )}
          </div>
          {evidence.focusSummary.hazardType !== "landslide" && evidence.focusSummary.detailLine && (
            <p className="rounded-lg bg-slate-50 px-2.5 py-2 text-xs leading-relaxed text-slate-700 tabular-nums">
              {evidence.focusSummary.detailLine}
            </p>
          )}
          {evidence.focusSummary.description && (
            <div className="space-y-1 border-t border-slate-100 pt-2">
              <span className="text-[11px] font-semibold text-slate-500">Deskripsi Kejadian / Laporan PVMBG</span>
              <p className={officialText}>{evidence.focusSummary.description}</p>
            </div>
          )}
          {evidence.focusSummary.vulnerability && (
            <div className="space-y-1 border-t border-slate-100 pt-2">
              <span className="text-[11px] font-semibold text-slate-500">Kerentanan &amp; Kondisi Lapangan</span>
              <p className={officialText}>{evidence.focusSummary.vulnerability}</p>
            </div>
          )}
          {evidence.focusSummary.recommendation && (
            <div className="space-y-1 border-t border-slate-100 pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-slate-900">Rekomendasi Resmi PVMBG</span>
                <button
                  type="button"
                  onClick={() => setRecExpanded((v) => !v)}
                  className="text-[11px] font-medium text-slate-600 underline decoration-slate-300 underline-offset-2 hover:text-slate-900"
                >
                  {recExpanded ? "Tampilkan ringkas" : "Baca selengkapnya"}
                </button>
              </div>
              <div className={`${officialText} ${recExpanded ? "" : "line-clamp-4"}`}>
                {evidence.focusSummary.recommendation}
              </div>
            </div>
          )}
          {evidence.focusSummary.shareUrl && (
            <div className="border-t border-slate-100 pt-2">
              <a
                href={evidence.focusSummary.shareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center text-[11px] font-medium text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-slate-950 ${focus}`}
              >
                Buka laporan lengkap di magma.esdm.go.id (tab baru)
              </a>
            </div>
          )}
        </section>
      ) : hasOfficialCardContent && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {primaryStatus && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-red-200/80">
                  <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass(primaryStatus)}`} aria-hidden="true" />
                  <span>{primaryStatus}</span>
                </span>
              )}
              {vonaCode && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  VONA {vonaCode}
                </span>
              )}
            </div>
            <span className="text-[11px] font-medium text-slate-500">{evidence.focusLabel}</span>
          </div>

          {officialTimestamps.length > 0 && (
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] text-slate-500 tabular-nums">
              {officialTimestamps.map((ts) => (
                <span key={`${ts.label}-${ts.raw}`}>
                  {ts.label}: <WibTime raw={ts.raw} className="font-medium text-slate-700" />
                </span>
              ))}
            </div>
          )}

          {/* Rekomendasi Resmi PVMBG (Verbatim, max ~2 poin tampil + Baca selengkapnya) */}
          {varRec && (
            <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11.5px] font-semibold text-slate-900">Rekomendasi Resmi PVMBG</h3>
                <button
                  type="button"
                  onClick={() => setRecExpanded((v) => !v)}
                  className="text-[11px] font-medium text-slate-600 underline decoration-slate-300 underline-offset-2 hover:text-slate-900"
                >
                  {recExpanded ? "Tampilkan ringkas" : "Baca selengkapnya"}
                </button>
              </div>
              <div
                className={`${officialText} ${recExpanded ? "" : "line-clamp-4"}`}
              >
                {varRec}
              </div>
            </div>
          )}

          {/* Deskripsi VONA Semeru (Verbatim) + On-Demand CAP 1.2 XML Detail */}
          {vonaDesc && (
            <div className="space-y-1 border-t border-slate-100 pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold text-slate-500">Pemberitahuan Abu Vulkanik (VONA)</h3>
                {(evidence.capRefs.vonaNotice || evidence.capRefs.vonaSmithsonianId) && (
                  <button
                    type="button"
                    onClick={() =>
                      void loadCapDetail(
                        evidence.capRefs.vonaNotice ? "cap_vona" : "cap_vona_latest",
                        (evidence.capRefs.vonaNotice ?? evidence.capRefs.vonaSmithsonianId)!,
                      )
                    }
                    className="text-[10.5px] font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-slate-900"
                  >
                    {capDetailKey?.startsWith("cap_vona") ? "Tutup CAP" : "CAP XML"}
                  </button>
                )}
              </div>
              <p className={officialText}>{vonaDesc}</p>
              {capDetailKey?.startsWith("cap_vona") && (
                <div className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700">
                  {capDetailLoading ? (
                    <p className="text-slate-500">Memuat dokumen CAP 1.2 PVMBG...</p>
                  ) : capDetail?.headline || capDetail?.description ? (
                    <div className="space-y-1">
                      <p className="font-semibold text-slate-900">{capDetail.headline ?? "CAP VONA PVMBG"}</p>
                      {capDetail.description && <p className="whitespace-pre-wrap leading-relaxed">{capDetail.description}</p>}
                      {capDetail.instruction && <p className="whitespace-pre-wrap text-slate-600">{capDetail.instruction}</p>}
                      <p className="text-[10px] text-slate-500 tabular-nums">
                        CAP 1.2 · {capDetail.identifier ?? "PVMBG"}
                        {capDetail.sent ? ` · ${formatWibTimestamp(capDetail.sent)}` : ""}
                      </p>
                    </div>
                  ) : (
                    <p className="text-slate-500">Detail CAP XML belum tersedia (mode cache lokal).</p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Pemberitahuan Erupsi (VEN Semeru — Verbatim) + On-Demand CAP XML Detail */}
          {hasVenContent && (
            <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold text-slate-500">Pemberitahuan Erupsi (VEN)</h3>
                <div className="flex items-center gap-2">
                  {venActivity && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-700">
                      {venActivity}
                    </span>
                  )}
                  {evidence.capRefs.venUuid && (
                    <button
                      type="button"
                      onClick={() => void loadCapDetail("cap_ven", evidence.capRefs.venUuid!)}
                      className="text-[10.5px] font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-slate-900"
                    >
                      {capDetailKey?.startsWith("cap_ven") ? "Tutup CAP" : "CAP XML"}
                    </button>
                  )}
                </div>
              </div>
              {venVisual && <p className={officialText}>{venVisual}</p>}
              {venInstrumental && <p className="text-xs leading-relaxed text-slate-600">{venInstrumental}</p>}
              {venRec && <p className={officialText}>{venRec}</p>}
              {capDetailKey?.startsWith("cap_ven") && (
                <div className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700">
                  {capDetailLoading ? (
                    <p className="text-slate-500">Memuat dokumen CAP 1.2 VEN...</p>
                  ) : capDetail?.headline || capDetail?.description ? (
                    <div className="space-y-1">
                      <p className="font-semibold text-slate-900">{capDetail.headline ?? "CAP VEN PVMBG"}</p>
                      {capDetail.description && <p className="whitespace-pre-wrap leading-relaxed">{capDetail.description}</p>}
                      {capDetail.instruction && <p className="whitespace-pre-wrap text-slate-600">{capDetail.instruction}</p>}
                      <p className="text-[10px] text-slate-500 tabular-nums">
                        CAP 1.2 · {capDetail.identifier ?? "PVMBG"}
                        {capDetail.sent ? ` · ${formatWibTimestamp(capDetail.sent)}` : ""}
                      </p>
                    </div>
                  ) : (
                    <p className="text-slate-500">Detail CAP XML belum tersedia (mode cache lokal).</p>
                  )}
                </div>
              )}
            </div>
          )}

          {(vonaMissingSemeru || venMissingSemeru) && (
            <p className="border-t border-slate-100 pt-2 text-[11px] text-slate-500">
              Data {evidence.focusLabel === "Gunung Semeru" ? "Semeru" : evidence.focusLabel} belum tersedia. Rilis aktif terakhir pada feed{" "}
              {[vonaMissingSemeru ? "VONA" : null, venMissingSemeru ? "VEN" : null].filter(Boolean).join(" / ")}{" "}
              berasal dari gunung api lain atau belum masuk ke cache.
            </p>
          )}
        </section>
      )}

      {/* 2. Pantauan Visual & Sensor Gunung Api (HANYA saat melihat Gunung Api atau tampilan Nasional — tidak muncul pada kejadian Gempa/Gerakan Tanah) */}
      {!evidence.focusIsNonVolcano && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-3.5 py-2.5">
            <h3 className="text-xs font-semibold text-slate-900">Pantauan Visual &amp; Sensor</h3>
          </div>
          <div className="divide-y divide-slate-100">
            {evidence.media.map(({ name, feed, items }) => {
              const unit = name.toLowerCase().includes("cctv") ? "foto" : "grafik";
              const fetchedClock = formatClockOnlyWib(feed?.fetchedAt);
              return (
                <div key={name} className="px-3.5 py-2.5">
                  {items.length > 0 ? (
                    <details className="group">
                      <summary
                        className={`flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-slate-900 ${focus}`}
                      >
                        <span className="tabular-nums">
                          {name} <span className="text-slate-500">({items.length} {unit})</span>
                        </span>
                        <span className="inline-flex items-center gap-2 text-[11px] text-slate-500">
                          {fetchedClock && feed?.fetchedAt && (
                            <time dateTime={feed.fetchedAt} className="tabular-nums">
                              {fetchedClock}
                            </time>
                          )}
                          <ChevronDown
                            className="h-3.5 w-3.5 text-slate-400 transition-transform duration-150 group-open:rotate-180"
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        </span>
                      </summary>
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        Cuplikan feed PVMBG; lokasi tidak selalu {evidence.focusLabel}.
                      </p>
                      <div className="mt-2 grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                        {items.map((item, index) => (
                          <MediaFigure
                            key={item.id}
                            src={item.src}
                            title={item.title ?? `${name} ${index + 1}`}
                            kind={item.kind}
                            detailId={item.detailId}
                          />
                        ))}
                      </div>
                    </details>
                  ) : (
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-700">{name}</span>
                      <span className="text-[11px] text-slate-500">Belum tersedia dari cache</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Kajian Nasional: Gempa Bumi, Tsunami & Gerakan Tanah (HANYA pada tampilan Seluruh Indonesia; tidak ditampilkan saat memfokuskan 1 wilayah spesifik seperti G. Merapi / G. Semeru agar data tidak tercampur dengan bencana provinsi lain) */}
      {!focusedOnSpecificRegion && evidence.national.length > 0 && (
        <section className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {evidence.national.map(({ name, feed, fields, release }) => {
            const releaseTime = feed?.releasedAt ?? release;
            return (
              <div key={name} className="space-y-2 p-3.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900">{name}</h3>
                  {releaseTime && (
                    <span className="text-[10.5px] text-slate-500">
                      <WibTime raw={releaseTime} />
                    </span>
                  )}
                </div>
                {fields.some(({ value }) => value !== null) ? (
                  <dl className="space-y-2">
                    {fields.map((field) => (
                      <NationalFieldBlock key={field.label} field={field} />
                    ))}
                  </dl>
                ) : (
                  <p className="text-xs text-slate-500">Data nasional belum tersedia.</p>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* 4. Riwayat Pembaruan Data / Delta Rilis (Accordion Tertutup Default di Bawah) */}
      <details className="group rounded-xl border border-slate-200 bg-white">
        <summary
          className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-900 ${focus}`}
        >
          <span className="tabular-nums">
            Riwayat Pembaruan Data{" "}
            <span className="font-medium text-slate-500">({evidence.deltas.length})</span>
          </span>
          <ChevronDown
            className="h-3.5 w-3.5 text-slate-400 transition-transform duration-150 group-open:rotate-180"
            strokeWidth={2}
            aria-hidden="true"
          />
        </summary>
        <div className="border-t border-slate-100 px-3.5 py-2.5">
          {evidence.deltas.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {evidence.deltas.map(({ id, summary, feed, detectedAt }, index) => {
                const cat = deltaLabel(feed);
                return (
                  <li key={typeof id === "number" ? id : index} className="space-y-1 py-2 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      {cat && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-700">
                          {cat}
                        </span>
                      )}
                      {detectedAt && <WibTime raw={detectedAt} />}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-700">{summary}</p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-xs text-slate-500">
              {evidence.hasDeltaHistory && hasFeeds
                ? "Belum ada perubahan yang tercatat di cache."
                : "Riwayat perubahan belum tersedia."}
            </p>
          )}
        </div>
      </details>

      {/* 5. Checklist Rektek (Accordion Tertutup Default di Bawah) */}
      <details className="group rounded-xl border border-slate-200 bg-white">
        <summary
          className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-900 ${focus}`}
        >
          <span className="tabular-nums">
            Checklist Rektek{" "}
            <span className="font-medium text-slate-500">({evidence.rektek.items.length})</span>
          </span>
          <ChevronDown
            className="h-3.5 w-3.5 text-slate-400 transition-transform duration-150 group-open:rotate-180"
            strokeWidth={2}
            aria-hidden="true"
          />
        </summary>
        <div className="space-y-2 border-t border-slate-100 px-3.5 py-2.5">
          {evidence.rektek.items.length > 0 ? (
            <>
              <p className="text-[11px] text-slate-500">
                Tandai rilis yang sudah dibaca. Tanda hanya berlaku di panel ini. Bukan rekomendasi khusus Semeru.
              </p>
              <ul className="divide-y divide-slate-100">
                {evidence.rektek.items.map(({ key, label, context, date, href }) => (
                  <li key={`${key}:${date}:${context}`} className="space-y-1 py-2 first:pt-0 last:pb-0">
                    <CheckboxField className="items-start border-0 bg-transparent px-0 py-1 hover:bg-transparent">
                      <span className="block text-[11px] font-semibold text-slate-500">{label}</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-slate-800">{context}</span>
                      {date && (
                        <span className="mt-0.5 block text-[10.5px] text-slate-500">
                          <WibTime raw={date} />
                        </span>
                      )}
                    </CheckboxField>
                    {href && (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`ml-7 inline-flex items-center text-[11px] font-medium text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-slate-950 ${focus}`}
                      >
                        Buka rilis {label} (tab baru)
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-xs text-slate-500">Rilis Rektek belum tersedia dari cache.</p>
          )}
        </div>
      </details>
    </div>
  );
}

export function PoskoPanel({
  priority,
  shelters,
  activeTab,
  onTabChange,
  overview,
  overviewMeta,
  assets,
  activeHotspot,
  isRegionFocused,
  nationalHotspots,
  hotspotAssets,
  onSelectRegion,
  onJumpToFullGraph,
  onFocusSimAsset,
  onSimulationPreview,
  onClearSimulationPreview,
}: PoskoPanelProps) {
  const [internalActive, setInternalActive] = useState<PoskoTabKey>("priority");
  const effectiveTabs = shelters ? fullTabs : baseTabs;
  const active: PoskoTabKey = activeTab ?? internalActive;
  const setActive = (next: PoskoTabKey) => {
    if (activeTab === undefined) setInternalActive(next);
    onTabChange?.(next);
  };

  return (
    <Tabs ariaLabel="Panel Posko" tabs={effectiveTabs} activeKey={active} onChange={setActive}>
      {({ tabId, panelId }) => (
        <>
          <div
            role="tabpanel"
            id={panelId("priority")}
            aria-labelledby={tabId("priority")}
            hidden={active !== "priority"}
            tabIndex={0}
            className={`min-h-0 flex-1 flex-col overflow-hidden ${focus} ${active === "priority" ? "flex" : "hidden"}`}
          >
            {priority}
          </div>
          {shelters && (
            <div
              role="tabpanel"
              id={panelId("shelters")}
              aria-labelledby={tabId("shelters")}
              hidden={active !== "shelters"}
              tabIndex={0}
              className={`min-h-0 flex-1 flex-col overflow-hidden ${focus} ${active === "shelters" ? "flex" : "hidden"}`}
            >
              {shelters}
            </div>
          )}
          <div
            role="tabpanel"
            id={panelId("evidence")}
            aria-labelledby={tabId("evidence")}
            hidden={active !== "evidence"}
            tabIndex={0}
            className={`ops-scroll min-h-0 flex-1 overflow-y-auto bg-white ${focus}`}
          >
            <PoskoEvidence
              overview={overview}
              overviewMeta={overviewMeta}
              activeHotspot={activeHotspot}
              isRegionFocused={isRegionFocused}
            />
          </div>
          <div
            role="tabpanel"
            id={panelId("what-if")}
            aria-labelledby={tabId("what-if")}
            hidden={active !== "what-if"}
            tabIndex={0}
            className={`ops-scroll min-h-0 flex-1 overflow-y-auto bg-white ${focus}`}
          >
            {active === "what-if" && (
              <WhatIfPanel
                assets={assets}
                activeHotspot={activeHotspot}
                nationalHotspots={nationalHotspots}
                hotspotAssets={hotspotAssets}
                onSelectRegion={onSelectRegion}
                onJumpToFullGraph={onJumpToFullGraph}
                onFocusAsset={onFocusSimAsset}
                onSimulationPreview={onSimulationPreview}
                onClearSimulationPreview={onClearSimulationPreview}
              />
            )}
          </div>
        </>
      )}
    </Tabs>
  );
}

export default PoskoPanel;
