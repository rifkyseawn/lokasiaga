"use client";

export interface ComplianceFooterProps {
  releasedAt: string | null;
  fetchedAt: string | null;
  weatherFetchedAt?: string | null;
  bmkgFetchedAt?: string | null;
  compact?: boolean;
  /** Mode ultra-ringkas (2 baris) untuk bar bawah HP saat panel dilipat penuh */
  slim?: boolean;
}

function formatTimestampWib(value: string | null, short = false): string {
  if (!value) return "--";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    if (short) {
      return `${new Intl.DateTimeFormat("id-ID", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Jakarta",
      }).format(parsed)} WIB`;
    }
    return `${new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Jakarta",
    }).format(parsed)} WIB`;
  } catch {
    return value;
  }
}

/**
 * Footer kepatuhan Pasal 8 (wajib tampil di Layar Posko, Layar Publik Warga, & Cetak Brief).
 * NOL logo PVMBG, Badan Geologi, atau Kementerian ESDM.
 */
export function ComplianceFooter({
  releasedAt,
  fetchedAt,
  weatherFetchedAt,
  bmkgFetchedAt,
  compact = false,
  slim = false,
}: ComplianceFooterProps) {
  if (slim) {
    return (
      <footer
        aria-label="Atribusi data dan penyangkalan resmi"
        className="shrink-0 border-t border-slate-200/80 bg-slate-50/95 px-3.5 py-1.5 text-[9.5px] leading-[1.3] text-slate-500"
      >
        <p className="truncate text-slate-700">
          <span className="font-semibold text-slate-900">MAGMA Indonesia, PVMBG</span>
          <span className="mx-1 text-slate-300">·</span>
          <span>
            Rilis <span className="mono-num">{formatTimestampWib(releasedAt, true)}</span>
          </span>
          <span className="mx-1 text-slate-300">·</span>
          <span>
            Diambil <span className="mono-num">{formatTimestampWib(fetchedAt, true)}</span>
          </span>
        </p>
        <p className="mt-0.5 text-[9px] leading-[1.25] text-slate-500">
          Bukan kanal peringatan resmi PVMBG (
          <a
            href="https://magma.esdm.go.id"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-slate-300 underline-offset-1 hover:text-slate-800"
          >
            magma.esdm.go.id
          </a>
          ) · Sumber Konteks Cuaca &amp; Udara: Open-Meteo (CC BY 4.0) · Sumber Peringatan Cuaca: BMKG
        </p>
      </footer>
    );
  }

  return (
    <footer
      aria-label="Atribusi data dan penyangkalan resmi"
      className={`shrink-0 border-t border-slate-200/80 bg-slate-50/90 text-slate-500 ${
        compact ? "px-4 py-2 text-[10px] leading-[1.35]" : "px-5 py-3 text-[11px] leading-[1.45]"
      }`}
    >
      <p className="text-slate-700">
        <span className="font-semibold text-slate-900">MAGMA Indonesia, PVMBG</span>
        <span className="mx-1.5 text-slate-300">·</span>
        <span>
          Rilis <span className="mono-num font-medium">{formatTimestampWib(releasedAt, compact)}</span>
        </span>
        <span className="mx-1.5 text-slate-300">·</span>
        <span>
          Diambil <span className="mono-num font-medium">{formatTimestampWib(fetchedAt, compact)}</span>
        </span>
      </p>
      <p className="mt-0.5 text-slate-500">
        <span>
          Bukan kanal peringatan resmi PVMBG (rujuk{" "}
          <a
            href="https://magma.esdm.go.id"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-slate-950"
          >
            magma.esdm.go.id
          </a>
          ).
        </span>
      </p>
      <p className="mt-0.5 text-slate-500">
        <span>
          Sumber Konteks Cuaca &amp; Udara: Open-Meteo (CC BY 4.0)
          {weatherFetchedAt && !compact ? (
            <>
              {" "}
              (<span className="mono-num">{formatTimestampWib(weatherFetchedAt)}</span>)
            </>
          ) : null}
        </span>
        <span className="mx-1.5 text-slate-300">·</span>
        <span>
          Sumber Peringatan Cuaca: BMKG
          {bmkgFetchedAt && !compact ? (
            <>
              {" "}
              (<span className="mono-num">{formatTimestampWib(bmkgFetchedAt)}</span>)
            </>
          ) : null}
        </span>
      </p>
    </footer>
  );
}
