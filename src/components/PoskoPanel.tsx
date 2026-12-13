"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { formatWibTimestamp } from "@/lib/format";
import { extractPoskoEvidence, type EvidenceFeed, type EvidenceField } from "./posko-evidence";
import type { ApiMeta, PriorityAssetItem } from "./types";
import { Alert } from "./ui/alert";
import { Badge, type BadgeVariant } from "./ui/badge";
import { Card } from "./ui/card";
import { CheckboxField } from "./ui/checkbox";
import { Tabs } from "./ui/tabs";
import { WhatIfPanel } from "./WhatIfPanel";

interface EvidenceProps {
  overview: Record<string, unknown> | null;
  overviewMeta: ApiMeta | null;
}

export interface PoskoPanelProps extends EvidenceProps {
  priority: ReactNode;
  /** Tab Pengungsian & Logistik opsional (bila tidak dikirim, tetap 3 tab klasik agar kompatibel dengan tes Sprint 5) */
  shelters?: ReactNode;
  activeTab?: PoskoTabKey;
  onTabChange?: (next: PoskoTabKey) => void;
  assets?: PriorityAssetItem[];
}

export type PoskoTabKey = "priority" | "shelters" | "evidence" | "what-if";

const baseTabs: ReadonlyArray<{ key: PoskoTabKey; label: string }> = [
  { key: "priority", label: "Prioritas" },
  { key: "evidence", label: "Observasi" },
  { key: "what-if", label: "What-If" },
];

const fullTabs: ReadonlyArray<{ key: PoskoTabKey; label: string }> = [
  { key: "priority", label: "Prioritas" },
  { key: "shelters", label: "Pengungsian" },
  { key: "evidence", label: "Observasi" },
  { key: "what-if", label: "What-If" },
];

const secondary = "text-xs leading-relaxed text-slate-600";
const focus = "focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-p3-fg";
const official = "whitespace-pre-wrap wrap-anywhere text-[13px] leading-[1.6] text-slate-800";

const DELTA_FEED_LABELS: Record<string, { label: string; variant: BadgeVariant }> = {
  status: { label: "Status", variant: "critical" },
  var: { label: "VAR", variant: "info" },
  ven: { label: "VEN", variant: "critical" },
  vona: { label: "VONA", variant: "vona" },
  cap: { label: "CAP", variant: "warning" },
  earthquake_tsunami: { label: "Gempa", variant: "warning" },
  earthquake_tsunami_list: { label: "Gempa", variant: "warning" },
  ground_movement: { label: "Longsor", variant: "warning" },
  ground_movement_list: { label: "Longsor", variant: "warning" },
  rektek: { label: "Rektek", variant: "neutral" },
  press_release: { label: "Pers", variant: "neutral" },
};

function deltaCategory(feed: string | null): { label: string; variant: BadgeVariant } | null {
  if (!feed) return null;
  return DELTA_FEED_LABELS[feed] ?? { label: feed.toUpperCase(), variant: "neutral" };
}

function statusBadgeVariant(value: string): BadgeVariant {
  const lower = value.toLowerCase();
  if (lower.includes("awas") || lower.includes("siaga") || lower.includes("iv") || lower.includes("iii")) {
    return "critical";
  }
  if (lower.includes("waspada") || lower.includes("ii")) {
    return "warning";
  }
  if (lower.includes("normal")) {
    return "safe";
  }
  return "neutral";
}

function vonaBadgeVariant(value: string): BadgeVariant {
  const upper = value.toUpperCase();
  if (upper === "RED") return "critical";
  if (upper === "ORANGE" || upper === "YELLOW") return "vona";
  if (upper === "GREEN") return "safe";
  return "neutral";
}

function WibTime({ raw, className }: { raw: string | null | undefined; className?: string }) {
  if (!raw) return <span>Tidak tersedia</span>;
  return (
    <time dateTime={raw} title={raw} className={`tabular-nums ${className ?? ""}`}>
      {formatWibTimestamp(raw)}
    </time>
  );
}

function FeedTimestamps({ feed, release }: { feed: EvidenceFeed; release?: string | null }) {
  const releasedAt = feed?.releasedAt ?? release;
  return (
    <div className="space-y-1.5 rounded-xl bg-slate-50/90 px-3 py-2 text-[11.5px] text-slate-600 ring-1 ring-slate-200/70">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
        <dt className="text-slate-500">Waktu rilis</dt>
        <dd className="wrap-anywhere font-medium text-slate-800">
          <WibTime raw={releasedAt} />
        </dd>
        <dt className="text-slate-500">Diambil</dt>
        <dd className="wrap-anywhere font-medium text-slate-800">
          <WibTime raw={feed?.fetchedAt} />
        </dd>
      </dl>
      {feed?.stale === true && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-950">
          Cache lebih dari 15 menit. Bukan data real-time.
        </p>
      )}
      {typeof feed?.stale !== "boolean" && <p className="text-[11px] text-slate-500">Status kesegaran cache tidak tersedia.</p>}
    </div>
  );
}

function EvidenceFieldItem({ field }: { field: EvidenceField }) {
  if (field.value === null) return null;
  const startsWithRekomendasi =
    field.kind === "recommendation" && /^rekomendasi\b/i.test(field.value.trimStart());

  return (
    <div className="space-y-1">
      <dt className={startsWithRekomendasi ? "sr-only" : "text-[11px] font-semibold text-slate-500"}>
        {field.label}
      </dt>
      <dd>
        {field.kind === "status" ? (
          <Badge variant={statusBadgeVariant(field.value)} className="px-2.5 py-1 text-xs">
            {field.value}
          </Badge>
        ) : field.kind === "vona" ? (
          <Badge variant={vonaBadgeVariant(field.value)} className="px-2.5 py-1 text-xs">
            VONA {field.value}
          </Badge>
        ) : (
          <div className={official}>{field.value}</div>
        )}
      </dd>
    </div>
  );
}

function MediaFigure({ src, title }: { src: string; title: string }) {
  const figureRef = useRef<HTMLElement>(null);
  const captionId = useId();
  const [state, setState] = useState<"initial" | "failed" | "retrying" | "loaded">("initial");
  const [retryAt, setRetryAt] = useState(0);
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

  return (
    <figure
      ref={figureRef}
      tabIndex={-1}
      aria-labelledby={captionId}
      className={`min-w-0 overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50 ${focus}`}
    >
      <div className="relative aspect-video min-h-24">
        {state !== "failed" && (
          // Retry through the same allowlisted proxy with a fresh browser cache key.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={retryAt ? `${src}?retry=${retryAt}` : src}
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
              className={`min-h-11 rounded-lg px-3 text-xs font-semibold text-p3-fg underline underline-offset-2 hover:bg-white ${focus}`}
            >
              Coba lagi
            </button>
          )}
        </div>
      </div>
      <figcaption id={captionId} className="wrap-anywhere px-3 py-2 text-xs font-medium text-slate-800">
        {title}
      </figcaption>
    </figure>
  );
}

export function PoskoEvidence({ overview, overviewMeta }: EvidenceProps) {
  const evidence = extractPoskoEvidence(overview);
  const hasFeeds =
    evidence.official.some(({ feed }) => feed) ||
    evidence.national.some(({ feed }) => feed) ||
    evidence.media.some(({ feed }) => feed) ||
    evidence.rektek.feed;

  return (
    <div className="space-y-3 p-3 pb-10 sm:space-y-4 sm:p-5 sm:pb-10">
      <header className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold tracking-[-0.01em] text-slate-950">Observasi PVMBG</h2>
          <Badge variant="neutral">{overviewMeta?.source || "MAGMA Indonesia, PVMBG"}</Badge>
        </div>
        <p className="text-[11px] leading-snug text-slate-500">
          {overviewMeta?.disclaimer || "Bukan kanal peringatan resmi PVMBG"}
        </p>
        {overviewMeta?.is_simulation && (
          <Alert variant="simulation" className="mt-2 font-semibold">
            Data contoh, bukan rilis live PVMBG.
          </Alert>
        )}
        {!hasFeeds && <p className="pt-1 text-sm font-medium text-slate-800">Cache observasi belum tersedia.</p>}
      </header>

      <Card className="space-y-2.5">
        <h3 className="text-sm font-semibold text-slate-950">Delta rilis</h3>
        {evidence.deltas.length ? (
          <ul className="divide-y divide-slate-100">
            {evidence.deltas.map(({ id, summary, feed, detectedAt }, index) => {
              const cat = deltaCategory(feed);
              return (
                <li key={typeof id === "number" ? id : index} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
                  {(cat || detectedAt) && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      {cat && <Badge variant={cat.variant}>{cat.label}</Badge>}
                      {detectedAt && <WibTime raw={detectedAt} />}
                    </div>
                  )}
                  <p className={official}>{summary}</p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={secondary}>
            {evidence.hasDeltaHistory && hasFeeds
              ? "Belum ada perubahan yang tercatat di cache."
              : "Riwayat perubahan belum tersedia."}
          </p>
        )}
      </Card>

      {evidence.official.map(({ name, feed, fields, release }) => (
        <Card key={name} className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-950">{name}</h3>
          <FeedTimestamps feed={feed} release={release} />
          {fields.some(({ value }) => value !== null) ? (
            <dl className="space-y-3">
              {fields.map((field) => (
                <EvidenceFieldItem key={field.label} field={field} />
              ))}
            </dl>
          ) : (
            <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-xs leading-relaxed text-slate-600 ring-1 ring-slate-200/70">
              Data Semeru belum tersedia. Rilis aktif terakhir pada feed ini berasal dari gunung api lain atau belum masuk ke cache.
            </p>
          )}
        </Card>
      ))}

      {evidence.national.map(({ name, feed, fields, release }) => (
        <Card key={name} className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-950">{name}</h3>
          <FeedTimestamps feed={feed} release={release} />
          {fields.some(({ value }) => value !== null) ? (
            <dl className="space-y-3">
              {fields.map((field) => (
                <EvidenceFieldItem key={field.label} field={field} />
              ))}
            </dl>
          ) : (
            <p className={secondary}>Data nasional belum tersedia.</p>
          )}
        </Card>
      ))}

      {evidence.media.map(({ name, feed, items }) => (
        <Card key={name} className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-950">{name}</h3>
          <FeedTimestamps feed={feed} />
          {items.length ? (
            <details className="space-y-2.5">
              <summary
                className={`min-h-11 cursor-pointer rounded-xl bg-slate-50 px-3 py-3 text-xs font-semibold text-slate-800 ring-1 ring-slate-200/70 transition-colors hover:bg-slate-100 ${focus}`}
              >
                Lihat {items.length} gambar {name}
              </summary>
              <p className="text-[11px] text-slate-500">Cuplikan feed PVMBG; lokasi tidak selalu Semeru.</p>
              <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                {items.map((item, index) => (
                  <MediaFigure key={item.id} src={item.src} title={item.title ?? `${name} ${index + 1}`} />
                ))}
              </div>
            </details>
          ) : (
            <p className={secondary}>Gambar {name} belum tersedia dari cache.</p>
          )}
        </Card>
      ))}

      <Card className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-950">Checklist Rektek</h3>
        <FeedTimestamps feed={evidence.rektek.feed} />
        {evidence.rektek.items.length ? (
          <>
            <p className={secondary}>
              Tandai rilis yang sudah dibaca. Tanda hanya berlaku di panel ini. Bukan rekomendasi khusus Semeru.
            </p>
            <ul className="space-y-2">
              {evidence.rektek.items.map(({ key, label, context, date, href }) => (
                <li key={`${key}:${date}:${context}`} className="space-y-1">
                  <CheckboxField className="items-start">
                    <span className="block text-[11px] font-semibold text-slate-500">{label}</span>
                    <span className={`mt-0.5 block ${official}`}>{context}</span>
                    {date && (
                      <span className="mt-1 block text-[11px] text-slate-500">
                        <WibTime raw={date} />
                      </span>
                    )}
                  </CheckboxField>
                  {href && (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`ml-1 inline-flex min-h-10 items-center rounded-lg px-2 text-xs font-semibold text-p3-fg underline underline-offset-2 hover:bg-slate-50 ${focus}`}
                    >
                      Buka rilis {label} (tab baru)
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className={secondary}>Rilis Rektek belum tersedia dari cache.</p>
        )}
      </Card>
    </div>
  );
}

export function PoskoPanel({ priority, shelters, activeTab, onTabChange, overview, overviewMeta, assets }: PoskoPanelProps) {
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
            className={`ops-scroll min-h-0 flex-1 overflow-y-auto bg-panel ${focus}`}
          >
            <PoskoEvidence overview={overview} overviewMeta={overviewMeta} />
          </div>
          <div
            role="tabpanel"
            id={panelId("what-if")}
            aria-labelledby={tabId("what-if")}
            hidden={active !== "what-if"}
            tabIndex={0}
            className={`ops-scroll min-h-0 flex-1 overflow-y-auto bg-panel ${focus}`}
          >
            {active === "what-if" && <WhatIfPanel assets={assets} />}
          </div>
        </>
      )}
    </Tabs>
  );
}

export default PoskoPanel;
