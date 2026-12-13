"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { watchPublicGps } from "./public-workflow";
import type { ApiMeta, UserGpsPosition, ZoneCheckData } from "./types";

export interface PublicVillageViewProps {
  children: ReactNode;
  onPosition: (position: UserGpsPosition, data: ZoneCheckData, meta: ApiMeta | null) => void;
  onUnavailable?: () => void;
  onStart?: () => void;
  onStop?: () => void;
  suspended?: boolean;
  roadReportStatus?: string | null;
  offlineRouteStatus?: string | null;
  onSaveOfflineRoute?: () => void;
}

export function usePublicGps({ onPosition, onUnavailable, onStart, onStop, suspended }: Omit<PublicVillageViewProps, "children" | "roadReportStatus" | "offlineRouteStatus" | "onSaveOfflineRoute">) {
  const watch = useRef<{ dispose?: () => void } | null>(null);
  const callbacks = useRef({ onPosition, onUnavailable, onStart, onStop });
  const [active, setActive] = useState(false);
  const [feedback, setFeedback] = useState("GPS nonaktif. Lokasi hanya dikirim saat GPS aktif untuk memeriksa zona.");

  useLayoutEffect(() => {
    callbacks.current = { onPosition, onUnavailable, onStart, onStop };
  }, [onPosition, onUnavailable, onStart, onStop]);

  const stop = useCallback((message = "GPS dihentikan.") => {
    const session = watch.current;
    if (!session) return;
    watch.current = null;
    session.dispose?.();
    setActive(false);
    setFeedback(message);
    callbacks.current.onStop?.();
  }, []);

  // Invalidate the watch during the commit, before it can publish over a new map owner.
  useLayoutEffect(() => {
    if (suspended) stop("GPS dihentikan selama simulasi atau pemilihan rute desa.");
  }, [suspended, stop]);

  useLayoutEffect(() => () => {
    const session = watch.current;
    watch.current = null;
    session?.dispose?.();
  }, []);

  function start() {
    if (suspended || watch.current) return;
    const geolocation = navigator.geolocation;
    if (!geolocation) {
      setFeedback("GPS tidak tersedia di browser ini. Anda masih bisa memilih desa.");
      return;
    }

    const session: { dispose?: () => void } = {};
    watch.current = session;
    setFeedback("Menunggu izin lokasi dan posisi GPS.");
    let lastFeedback = "";
    try {
      session.dispose = watchPublicGps(geolocation, {
        onPosition: (...args) => callbacks.current.onPosition(...args),
        onUnavailable: () => callbacks.current.onUnavailable?.(),
        onFeedback: (message) => { lastFeedback = message; setFeedback(message); },
        onPermissionDenied: () => stop(lastFeedback),
      });
    } catch {
      watch.current = null;
      setFeedback("GPS tidak dapat dimulai. Periksa izin lokasi dan pengaturan perangkat.");
      return;
    }
    if (watch.current !== session) {
      session.dispose();
      return;
    }
    setActive(true);
    callbacks.current.onStart?.();
  }

  return { active, feedback, start, stop };
}

export function PublicVillageView({ children, roadReportStatus, offlineRouteStatus, onSaveOfflineRoute, ...gps }: PublicVillageViewProps) {
  const { active, feedback, start, stop } = usePublicGps(gps);

  return (
    <>
      <section aria-label="Lokasi GPS" className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <button
          type="button"
          onClick={active ? () => stop() : start}
          disabled={!active && gps.suspended}
          className="min-h-11 rounded-lg bg-slate-900 px-3 text-sm font-semibold text-white hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:bg-slate-200 disabled:text-slate-600"
        >
          {active ? "Hentikan GPS" : "Aktifkan GPS"}
        </button>
        <p role="status" className="mt-2 text-sm text-slate-700">
          {gps.suspended ? "GPS tidak tersedia selama simulasi atau pemilihan rute desa." : feedback}
        </p>
      </section>
      {children}
      <div role="status" className={roadReportStatus ? "mt-3 text-sm text-slate-700" : undefined}>
        {roadReportStatus}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" disabled={!onSaveOfflineRoute} onClick={onSaveOfflineRoute}
          className="min-h-11 rounded-lg bg-slate-900 px-3 text-sm font-semibold text-white disabled:bg-slate-100 disabled:text-slate-600">
          Simpan Rute Offline
        </button>
        <p role="status" className="text-sm text-slate-600">{offlineRouteStatus ?? (!onSaveOfflineRoute ? "Muat rute desa saat online sebelum menyimpannya." : null)}</p>
      </div>
    </>
  );
}
