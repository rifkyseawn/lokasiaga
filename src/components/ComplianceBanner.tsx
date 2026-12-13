"use client";

import { AlertTriangle, Clock, WifiOff, X } from "lucide-react";

export interface ComplianceBannerProps {
  isSimulation: boolean;
  isStale: boolean;
  isOnline: boolean;
  fetchedAt: string | null;
  hasOfflineData?: boolean;
  simulationDetail?: string | null;
  onExitSimulation?: () => void;
}

function formatWibTime(isoString: string | null): string {
  if (!isoString) return "--:-- WIB";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return isoString;
  try {
    const time = new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Jakarta",
    }).format(parsed);
    return `${time} WIB`;
  } catch {
    return isoString;
  }
}

export function ComplianceBanner({
  isSimulation,
  isStale,
  isOnline,
  fetchedAt,
  hasOfflineData = false,
  simulationDetail,
  onExitSimulation,
}: ComplianceBannerProps) {
  const showStaleOrOffline = !isOnline || isStale;
  if (!isSimulation && !showStaleOrOffline) {
    return null;
  }

  const formattedTime = formatWibTime(fetchedAt);

  return (
    <div className="no-print shrink-0 divide-y divide-amber-300/60 border-b border-amber-300/80 bg-warn-bg text-warn-fg">
      {isSimulation && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-[11.5px] font-semibold sm:px-5"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" strokeWidth={2.2} aria-hidden="true" />
            <span>
              MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG
              {simulationDetail ? ` · ${simulationDetail}` : ""}
            </span>
          </div>
          {onExitSimulation && (
            <button
              type="button"
              onClick={onExitSimulation}
              className="no-print inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-amber-950 ring-1 ring-amber-400/70 transition-colors hover:bg-amber-100"
            >
              <X className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
              <span>Keluar simulasi</span>
            </button>
          )}
        </div>
      )}

      {showStaleOrOffline && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-1 text-[11px] font-medium sm:px-5"
        >
          <div className="flex items-center gap-1.5">
            {!isOnline ? (
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-700" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Clock className="h-3.5 w-3.5 shrink-0 text-amber-700" strokeWidth={2} aria-hidden="true" />
            )}
            <span>
              {!isOnline ? (
                <>
                  {hasOfflineData ? <>Data terakhir dari cache offline (Diambil{" "}
                    <span className="mono-num font-semibold">{formattedTime}</span>) · Bukan data real-time</>
                    : "Tidak tersambung. Muat data saat online agar tersedia di perangkat ini."}
                </>
              ) : (
                <>
                  Cache lebih dari 15 menit (Diambil{" "}
                  <span className="mono-num font-semibold">{formattedTime}</span>) · Bukan data real-time
                </>
              )}
            </span>
          </div>
          <a
            href="https://magma.esdm.go.id"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden text-[11px] font-semibold text-amber-950 underline decoration-amber-600/50 underline-offset-2 hover:decoration-amber-950 sm:inline"
          >
            Rujuk magma.esdm.go.id
          </a>
        </div>
      )}
    </div>
  );
}
