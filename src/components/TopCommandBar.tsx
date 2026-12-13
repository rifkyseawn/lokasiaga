"use client";

import { Activity, Compass, LogIn, Printer, RotateCcw, ShieldCheck, Users } from "lucide-react";
import type { AppMode } from "./types";

export interface TopCommandBarProps {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  isSimulation: boolean;
  isStale: boolean;
  isOnline: boolean;
  officerUsername?: string | null;
  onPrintBrief: () => void;
  onOpenAuth: () => void;
  onResetDemo?: () => void;
  resetPending?: boolean;
}

export function TopCommandBar({
  mode,
  onModeChange,
  isSimulation,
  isStale,
  isOnline,
  officerUsername = null,
  onPrintBrief,
  onOpenAuth,
  onResetDemo,
  resetPending = false,
}: TopCommandBarProps) {
  const statusPill = isSimulation
    ? {
        label: "Simulasi",
        dotClass: "bg-amber-400",
        pillClass: "bg-amber-400/12 text-amber-200 ring-amber-400/30",
      }
    : !isOnline || isStale
      ? {
          label: !isOnline ? "Mode Offline" : "Cache >15m",
          dotClass: "bg-amber-400",
          pillClass: "bg-amber-400/12 text-amber-200 ring-amber-400/30",
        }
      : {
          label: "Live MAGMA",
          dotClass: "bg-emerald-400",
          pillClass: "bg-emerald-400/12 text-emerald-200 ring-emerald-400/30",
        };

  return (
    <header className="no-print relative z-40 h-[52px] shrink-0 border-b border-white/10 bg-topbar text-slate-50">
      <div className="flex h-full items-center justify-between gap-1.5 px-2.5 sm:gap-3 sm:px-5">
        {/* Kelompok 1 (Kiri): Brand LokaSiaga + 1 indikator status ringkas (NOL logo instansi) */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white ring-1 ring-white/15">
              <Compass className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            </span>
            <div className="flex items-baseline gap-2">
              <span className="whitespace-nowrap text-[13.5px] font-semibold tracking-[-0.02em] text-white sm:text-[15px]">
                LokaSiaga
              </span>
              <span className="hidden text-xs font-normal text-slate-400 xl:inline">
                Nasional · 4 Bencana Geologi
              </span>
            </div>
          </div>

          <span
            className={`hidden shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 sm:inline-flex ${statusPill.pillClass}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${statusPill.dotClass}`} aria-hidden="true" />
            <span className="mono-num">{statusPill.label}</span>
          </span>
        </div>

        {/* Kelompok 2 (Tengah): 2 Tombol Peran Tegas — Posko | Warga */}
        <nav
          aria-label="Pilih peran tampilan LokaSiaga"
          className="flex shrink-0 items-center rounded-full bg-white/8 p-0.5 ring-1 ring-white/12"
        >
          <button
            type="button"
            onClick={() => onModeChange("posko")}
            aria-pressed={mode === "posko"}
            title="Mode Posko — Prioritas inspeksi, pengungsian, observasi PVMBG & simulasi"
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-all sm:px-4 ${
              mode === "posko"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            <Activity className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>Posko</span>
          </button>
          <button
            type="button"
            onClick={() => onModeChange("public")}
            aria-pressed={mode === "public"}
            title="Mode Warga — Cek zona bahaya GPS & rute keluar aman"
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-all sm:px-4 ${
              mode === "public"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            <Users className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>Warga</span>
          </button>
        </nav>

        {/* Kelompok 3 (Kanan): Cetak Brief A4 + Login Petugas / Petugas Aktif */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onPrintBrief}
            aria-label="Cetak Brief A4"
            title="Cetak Brief Posko 1 Halaman A4"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-slate-200 ring-1 ring-white/15 transition-colors hover:bg-white/10 hover:text-white sm:px-3"
          >
            <Printer className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
            <span className="hidden lg:inline">Cetak Brief A4</span>
          </button>

          {officerUsername ? (
            <>
              <button
                type="button"
                onClick={onOpenAuth}
                aria-label={`Petugas Aktif ${officerUsername}`}
                title={`Petugas Aktif: ${officerUsername}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-400/30 sm:px-3"
              >
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                <span className="hidden md:inline">Petugas Aktif · {officerUsername}</span>
              </button>
              {onResetDemo && (
                <button
                  type="button"
                  onClick={onResetDemo}
                  disabled={resetPending}
                  aria-label="Reset Status Demo"
                  title="Reset Status Demo"
                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-1.5 text-xs font-medium text-amber-200 ring-1 ring-amber-400/30 transition-colors hover:bg-amber-500/25 sm:px-2.5"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                  <span className="hidden xl:inline">Reset Demo</span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              aria-label="Login Petugas"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-slate-100 sm:px-3.5"
            >
              <LogIn className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span className="hidden sm:inline">Login Petugas</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
