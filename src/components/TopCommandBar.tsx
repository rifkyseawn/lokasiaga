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
          label: !isOnline ? "Offline" : "Cache >15m",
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
      <div className="flex h-full items-center justify-between gap-1.5 px-2 sm:gap-3 sm:px-5">
        {/* Kiri: Brand LokaSiaga bersih + konteks koridor + status koneksi (NOL logo instansi) */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white ring-1 ring-white/15">
              <Compass className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            </span>
            <div className="flex items-baseline gap-2">
              <span className="whitespace-nowrap text-[13px] font-semibold tracking-[-0.02em] text-white sm:text-[15px]">
                LokaSiaga
              </span>
              <span className="hidden text-xs font-normal text-slate-400 lg:inline">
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

        {/* Tengah: Segmented Pill Switcher halus ala Linear / Airbnb */}
        <nav
          aria-label="Pilih mode tampilan LokaSiaga"
          className="flex shrink-0 items-center rounded-full bg-white/8 p-0.5 ring-1 ring-white/12"
        >
          <button
            type="button"
            onClick={() => onModeChange("posko")}
            aria-pressed={mode === "posko"}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-all sm:gap-1.5 sm:px-3.5 sm:text-xs ${
              mode === "posko"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            <Activity className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span><span className="hidden sm:inline">Mode </span>Posko</span>
          </button>
          <button
            type="button"
            onClick={() => onModeChange("public")}
            aria-pressed={mode === "public"}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-all sm:gap-1.5 sm:px-3.5 sm:text-xs ${
              mode === "public"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            <Users className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span className="hidden sm:inline">Cek Rute &amp; Zona Warga</span>
            <span className="sm:hidden">Warga</span>
          </button>
        </nav>

        {/* Kanan: Aksi bersih dengan target sentuh nyaman */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={onPrintBrief}
            aria-label="Cetak Brief"
            title="Cetak Brief Posko 1 Halaman A4"
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-slate-200 ring-1 ring-white/15 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Printer className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
            <span className="hidden xl:inline">Cetak Brief</span>
          </button>

          {officerUsername ? (
            <>
              <button type="button" onClick={onOpenAuth} aria-label={`Sesi petugas ${officerUsername}`} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-1.5 text-xs font-medium text-emerald-200 ring-1 ring-emerald-400/30 sm:px-3">
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                <span className="hidden md:inline">{officerUsername}</span>
              </button>
              {onResetDemo && (
                <button
                  type="button"
                  onClick={onResetDemo}
                  disabled={resetPending}
                  aria-label="Reset Status Demo"
                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-200 ring-1 ring-amber-400/30 transition-colors hover:bg-amber-500/25"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                  <span className="hidden lg:inline">Reset Status Demo</span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              aria-label="Login Petugas"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-slate-100"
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
