/**
 * Lightweight class name combiner (zero external dependencies, Tailwind v4 compatible).
 */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

/**
 * Standardizes raw PVMBG/ISO timestamps into scannable local WIB format:
 * - "2026-12-13T10:35:10.137Z"     -> "13 Des, 17:35 WIB"
 * - "2026-11-22 14:54:39"          -> "22 Nov, 14:54 WIB"
 * - "2026-11-25T12:21:00+07:00"    -> "25 Nov, 12:21 WIB"
 * - "2026-12-10"                   -> "10 Des 2026"
 */
export function formatWibTimestamp(raw: string | null | undefined, options?: { compact?: boolean }): string {
  if (!raw || !raw.trim()) return "Tidak tersedia";
  const value = raw.trim();

  // Pure YYYY-MM-DD release date (no time component)
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T00:00:00+07:00`);
    if (!Number.isNaN(parsed.getTime())) {
      try {
        return new Intl.DateTimeFormat("id-ID", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          timeZone: "Asia/Jakarta",
        }).format(parsed);
      } catch {
        return value;
      }
    }
    return value;
  }

  // Space-separated WIB datetime without timezone offset (e.g. "2026-11-22 14:54:39")
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(value)
    ? `${value.replace(" ", "T")}+07:00`
    : value;

  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return value;

  try {
    if (options?.compact) {
      const parts = new Intl.DateTimeFormat("id-ID", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Jakarta",
      }).formatToParts(parsed);
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
      return `${get("day")}/${get("month")} ${get("hour")}:${get("minute")} WIB`;
    }
    const parts = new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Jakarta",
    }).formatToParts(parsed);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${get("day")} ${get("month")}, ${get("hour")}:${get("minute")} WIB`;
  } catch {
    return value;
  }
}

const INDONESIAN_ABBREVIATIONS: Record<string, string> = {
  DKI: "DKI",
  DIY: "DIY",
  NTB: "NTB",
  NTT: "NTT",
  PVMBG: "PVMBG",
  BMKG: "BMKG",
  PLN: "PLN",
  KAI: "KAI",
  RSUD: "RSUD",
  RSU: "RSU",
  VONA: "VONA",
  VEN: "VEN",
  VAR: "VAR",
  CAP: "CAP",
  KRB: "KRB",
  SULUT: "Sulut",
  SULTENG: "Sulteng",
  SULSEL: "Sulsel",
  SULTRA: "Sultra",
  SULBAR: "Sulbar",
  SUMUT: "Sumut",
  SUMBAR: "Sumbar",
  SUMSEL: "Sumsel",
  JABAR: "Jabar",
  JATENG: "Jateng",
  JATIM: "Jatim",
  KALBAR: "Kalbar",
  KALTENG: "Kalteng",
  KALSEL: "Kalsel",
  KALTIM: "Kaltim",
  KALTARA: "Kaltara",
  MALUT: "Malut",
  PAPUABRT: "Papua Barat",
  MALUKUBRTDAYA: "Maluku Barat Daya",
  GORONTALOUTARA: "Gorontalo Utara",
};

const LOWERCASE_WORDS = new Set(["di", "ke", "dari", "dan", "yang", "pada", "untuk", "kab.", "kec."]);

/**
 * Deterministically normalizes noisy ALL-CAPS administrative names from PVMBG feeds
 * into clean Title Case (e.g. "KABUPATEN MANDAILING NATAL, SUMATERA UTARA" -> "Kab. Mandailing Natal, Sumatera Utara").
 */
export function normalizeIndonesianRegionText(input: string): string {
  if (!input.trim()) return input;
  const cleaned = input
    .trim()
    .replace(/\bKABUPATEN\b/gi, "Kab.")
    .replace(/\bPROVINSI\b/gi, "Prov.")
    .replace(/\bKECAMATAN\b/gi, "Kec.")
    .replace(/-/g, ", ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s+/g, " ");

  const words = cleaned.split(" ");
  return words
    .map((word, index) => {
      const trailingPunct = word.match(/[.,;:!?)]+$/)?.[0] ?? "";
      const leadingPunct = word.match(/^[(]+/)?.[0] ?? "";
      const core = word.slice(leadingPunct.length, word.length - trailingPunct.length);
      if (!core) return word;
      const upper = core.toUpperCase();
      if (INDONESIAN_ABBREVIATIONS[upper]) {
        return `${leadingPunct}${INDONESIAN_ABBREVIATIONS[upper]}${trailingPunct}`;
      }
      const lower = core.toLowerCase();
      if (index > 0 && LOWERCASE_WORDS.has(lower)) {
        return `${leadingPunct}${lower}${trailingPunct}`;
      }
      if (core === upper || core === lower) {
        return `${leadingPunct}${lower.charAt(0).toUpperCase()}${lower.slice(1)}${trailingPunct}`;
      }
      return word;
    })
    .join(" ");
}

/**
 * Truncates long prose strictly on a word boundary so text never breaks mid-word (fixes "Berdasarkan h").
 */
export function truncateAtWord(input: string, maxChars: number): string {
  const trimmed = input.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  const boundary = lastSpace > Math.floor(maxChars * 0.65) ? slice.slice(0, lastSpace) : slice;
  return `${boundary.replace(/[,;:\-–—]+$/, "").trimEnd()}…`;
}
