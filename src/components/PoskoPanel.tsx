"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { extractPoskoEvidence, type EvidenceFeed } from "./posko-evidence";
import type { ApiMeta, PriorityAssetItem } from "./types";
import { WhatIfPanel } from "./WhatIfPanel";

interface EvidenceProps {
  overview: Record<string, unknown> | null;
  overviewMeta: ApiMeta | null;
}

export interface PoskoPanelProps extends EvidenceProps {
  priority: ReactNode;
  assets?: PriorityAssetItem[];
}

const tabs = [
  { key: "priority", label: "Prioritas" },
  { key: "evidence", label: "Observasi" },
  { key: "what-if", label: "What-If" },
] as const;

const card = "min-w-0 rounded-2xl border border-border-subtle/70 bg-card p-4";
const secondary = "text-sm leading-relaxed text-ink-secondary";
const focus = "focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-p3-fg";
const official = "whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-ink-primary";

function FeedTimestamps({ feed, release }: { feed: EvidenceFeed; release?: string | null }) {
  const releasedAt = feed?.releasedAt ?? release;
  return (
    <div className="space-y-2 rounded-lg bg-panel px-3 py-2 text-xs text-ink-secondary">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt>Waktu rilis</dt>
        <dd className="mono-num wrap-anywhere">{releasedAt ? <time>{releasedAt}</time> : "Tidak tersedia"}</dd>
        <dt>Diambil</dt>
        <dd className="mono-num wrap-anywhere">{feed?.fetchedAt ? <time>{feed.fetchedAt}</time> : "Tidak tersedia"}</dd>
      </dl>
      {feed?.stale === true && (
        <p className="rounded-md border border-warn-border bg-warn-bg px-2 py-1 font-semibold text-warn-fg">
          Cache lebih dari 15 menit. Bukan data real-time.
        </p>
      )}
      {typeof feed?.stale !== "boolean" && <p>Status kesegaran cache tidak tersedia.</p>}
    </div>
  );
}

function MediaFigure({ src, title }: { src: string; title: string }) {
  const figureRef = useRef<HTMLElement>(null);
  const captionId = useId();
  const [state, setState] = useState<"initial" | "failed" | "retrying" | "loaded">("initial");
  const [retryAt, setRetryAt] = useState(0);
  const showFallback = state === "failed" || state === "retrying";
  const status = state === "failed" ? "Pratinjau tidak tersedia."
    : state === "retrying" ? "Memuat ulang gambar..."
    : state === "loaded" && retryAt ? "Gambar berhasil dimuat." : "";

  function retry() {
    // Keep keyboard focus in the figure when its retry button is removed.
    figureRef.current?.focus();
    const now = Date.now();
    setRetryAt((previous) => Math.max(previous + 1, now));
    setState("retrying");
  }

  return (
    <figure ref={figureRef} tabIndex={-1} aria-labelledby={captionId}
      className={`min-w-0 overflow-hidden rounded-lg border border-border-subtle/70 bg-panel ${focus}`}>
      <div className="relative aspect-video min-h-24">
        {state !== "failed" && (
          // Retry through the same allowlisted proxy with a fresh browser cache key.
          <img src={retryAt ? `${src}?retry=${retryAt}` : src} alt={title} loading={retryAt ? "eager" : "lazy"}
            decoding="async" onError={() => setState("failed")} onLoad={() => setState("loaded")}
            className="h-full w-full object-contain" />
        )}
        <div className={showFallback ? "absolute inset-0 flex flex-col items-center justify-center gap-1 bg-panel px-2 text-center" : "sr-only"}>
          <p role="status" className="text-xs text-ink-secondary">{status}</p>
          {state === "failed" && (
            <button type="button" onClick={retry} aria-describedby={captionId}
              className={`min-h-11 rounded-lg px-3 text-sm font-semibold text-p3-fg underline underline-offset-2 hover:bg-card ${focus}`}>
              Coba lagi
            </button>
          )}
        </div>
      </div>
      <figcaption id={captionId} className="wrap-anywhere px-3 py-2 text-xs font-medium">{title}</figcaption>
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
    <div className="space-y-3 p-3 sm:space-y-4 sm:p-5">
      <header>
        <h2 className="text-base font-semibold">Observasi PVMBG</h2>
        <p className={secondary}>Sumber: {overviewMeta?.source || "MAGMA Indonesia, PVMBG"}</p>
        <p className={secondary}>{overviewMeta?.disclaimer || "Bukan kanal peringatan resmi PVMBG"}</p>
        {overviewMeta?.is_simulation && <p className="mt-2 rounded-lg bg-warn-bg px-3 py-2 text-sm font-semibold text-warn-fg">Data contoh, bukan rilis live PVMBG.</p>}
        {!hasFeeds && <p className="mt-2 text-sm font-medium">Cache observasi belum tersedia.</p>}
      </header>

      <section className={`${card} space-y-2`}>
        <h3 className="font-semibold">Delta rilis</h3>
        {evidence.deltas.length ? (
          <ul className="divide-y divide-border-subtle/70">
            {evidence.deltas.map(({ id, summary, feed, detectedAt }, index) => (
              <li key={typeof id === "number" ? id : index} className="space-y-1 py-2 text-sm">
                {(feed || detectedAt) && <p className="wrap-anywhere text-xs text-ink-secondary">{feed}{feed && detectedAt ? " / " : ""}{detectedAt && <time className="mono-num">{detectedAt}</time>}</p>}
                <p className={official}>{summary}</p>
              </li>
            ))}
          </ul>
        ) : <p className={secondary}>{evidence.hasDeltaHistory && hasFeeds
          ? "Belum ada perubahan yang tercatat di cache."
          : "Riwayat perubahan belum tersedia."}</p>}
      </section>

      {evidence.official.map(({ name, feed, fields, release }) => (
        <section key={name} className={`${card} space-y-3`}>
          <h3 className="font-semibold">{name}</h3>
          <FeedTimestamps feed={feed} release={release} />
          {fields.some(({ value }) => value !== null) ? (
            <dl className="space-y-3">
              {fields.map(({ label, value }) => value !== null && (
                <div key={label}>
                  <dt className="text-xs font-semibold text-ink-secondary">{label}</dt>
                  <dd className={official}>{value}</dd>
                </div>
              ))}
            </dl>
          ) : <p className={secondary}>Data Semeru belum tersedia.</p>}
        </section>
      ))}

      {evidence.national.map(({ name, feed, fields, release }) => (
        <section key={name} className={`${card} space-y-3`}>
          <h3 className="font-semibold">{name}</h3>
          <FeedTimestamps feed={feed} release={release} />
          {fields.some(({ value }) => value !== null) ? (
            <dl className="space-y-3">
              {fields.map(({ label, value }) => value !== null && (
                <div key={label}>
                  <dt className="text-xs font-semibold text-ink-secondary">{label}</dt>
                  <dd className={official}>{value}</dd>
                </div>
              ))}
            </dl>
          ) : <p className={secondary}>Data nasional belum tersedia.</p>}
        </section>
      ))}

      {evidence.media.map(({ name, feed, items }) => (
        <section key={name} className={`${card} space-y-3`}>
          <h3 className="font-semibold">{name}</h3>
          <FeedTimestamps feed={feed} />
          {items.length ? (
            <details className="space-y-2">
              <summary className={`min-h-11 cursor-pointer rounded-lg bg-panel px-3 py-3 text-sm font-semibold ${focus}`}>Lihat {items.length} gambar {name}</summary>
              <p className="text-xs text-ink-secondary">Cuplikan feed PVMBG; lokasi tidak selalu Semeru.</p>
              <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                {items.map((item, index) => <MediaFigure key={item.id} src={item.src} title={item.title ?? `${name} ${index + 1}`} />)}
              </div>
            </details>
          ) : <p className={secondary}>Gambar {name} belum tersedia dari cache.</p>}
        </section>
      ))}

      <section className={`${card} space-y-3`}>
        <h3 className="font-semibold">Checklist Rektek</h3>
        <FeedTimestamps feed={evidence.rektek.feed} />
        {evidence.rektek.items.length ? (
          <>
            <p className={secondary}>Tandai rilis yang sudah dibaca. Tanda hanya berlaku di panel ini. Bukan rekomendasi khusus Semeru.</p>
            <ul className="divide-y divide-border-subtle/70">
              {evidence.rektek.items.map(({ key, label, context, date, href }) => (
                <li key={`${key}:${date}:${context}`} className="py-1 text-sm">
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
                    <input type="checkbox" className={`mt-0.5 size-4 shrink-0 accent-topbar ${focus}`} />
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-ink-secondary">{label}</span>
                      <span className={`block ${official}`}>{context}</span>
                      {date && <time className="mono-num block wrap-anywhere text-xs text-ink-secondary">{date}</time>}
                    </span>
                  </label>
                  {href && <a href={href} target="_blank" rel="noopener noreferrer" className={`ml-7 inline-flex min-h-11 items-center rounded px-1 text-sm font-medium text-p3-fg underline underline-offset-2 ${focus}`}>
                    Buka rilis {label} (tab baru)
                  </a>}
                </li>
              ))}
            </ul>
          </>
        ) : <p className={secondary}>Rilis Rektek belum tersedia dari cache.</p>}
      </section>
    </div>
  );
}

export function PoskoPanel({ priority, overview, overviewMeta, assets }: PoskoPanelProps) {
  const id = useId();
  const [active, setActive] = useState<(typeof tabs)[number]["key"]>("priority");
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = event.key === "Home" ? 0
      : event.key === "End" ? tabs.length - 1
      : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
      : event.key === "ArrowRight" ? (index + 1) % tabs.length : null;
    if (next === null) return;
    event.preventDefault();
    setActive(tabs[next].key);
    refs.current[next]?.focus();
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div role="tablist" aria-label="Panel Posko" className="grid shrink-0 grid-cols-3 gap-2 border-b border-border-subtle/70 bg-card px-3 sm:px-5">
        {tabs.map(({ key, label }, index) => (
          <button
            key={key}
            ref={(node) => { refs.current[index] = node; }}
            type="button"
            role="tab"
            id={`${id}-tab-${key}`}
            aria-controls={`${id}-panel-${key}`}
            aria-selected={active === key}
            tabIndex={active === key ? 0 : -1}
            onClick={() => setActive(key)}
            onKeyDown={(event) => moveTab(event, index)}
            className={`min-h-11 min-w-0 cursor-pointer wrap-anywhere border-b-2 px-1 text-sm font-semibold active:bg-panel ${focus} ${
              active === key ? "border-topbar text-ink-primary" : "border-transparent text-ink-secondary hover:bg-panel"
            }`}
          >{label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel-priority`} aria-labelledby={`${id}-tab-priority`}
        hidden={active !== "priority"} tabIndex={0} className={`min-h-0 flex-1 flex-col overflow-hidden ${focus} ${active === "priority" ? "flex" : "hidden"}`}>
        {priority}
      </div>
      <div role="tabpanel" id={`${id}-panel-evidence`} aria-labelledby={`${id}-tab-evidence`}
        hidden={active !== "evidence"} tabIndex={0} className={`ops-scroll min-h-0 flex-1 overflow-y-auto bg-panel ${focus}`}>
        <PoskoEvidence overview={overview} overviewMeta={overviewMeta} />
      </div>
      <div role="tabpanel" id={`${id}-panel-what-if`} aria-labelledby={`${id}-tab-what-if`}
        hidden={active !== "what-if"} tabIndex={0} className={`ops-scroll min-h-0 flex-1 overflow-y-auto bg-panel ${focus}`}>
        {active === "what-if" && <WhatIfPanel assets={assets} />}
      </div>
    </div>
  );
}

export default PoskoPanel;
