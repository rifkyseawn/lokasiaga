# LokaSiaga Design System (`DESIGN.md`)

Sistem desain **Operational Command Cartography** untuk dashboard kebencanaan **LokaSiaga** (MAGMA Indonesia / PVMBG, BMKG, Open-Meteo). Fokus: kejelasan informasi dalam hitungan detik, mobile-first (`390×844` hingga desktop `1440+`), kontras tinggi WCAG AA, nol gradasi neon/ungu, nol emoji.

---

## 1. Skala Warna Semantik Kebencanaan (Live vs Simulasi)

Pemisahan visual antara **data operasional live** dan **mode simulasi / latihan posko** wajib tegas agar operator tidak pernah tertukar:

| Peran Semantik | Token / Kelas | Konteks Pemakaian |
| :--- | :--- | :--- |
| **Live Kritis (`P1` / Level III Siaga / IV Awas / Ditutup)** | `--color-p1-fg` (`#B91C1C`) / `bg-red-600 text-white` / `Badge variant="critical"` | Status darurat aktif PVMBG & aset prioritas inspeksi utama (`>=70`) |
| **Live Peringatan (`P2` / Level II Waspada)** | `--color-p2-fg` (`#C2410C`) / `bg-amber-50 text-amber-900 ring-amber-200` / `Badge variant="warning"` | Prioritas menengah (`40–69`) & gunung api Waspada |
| **Live VONA Abu Vulkanik** | `bg-orange-50 text-orange-900 ring-orange-200` / `Badge variant="vona"` | Konsisten di Tab Prioritas, Tab Observasi, dan Mode Warga (`VONA ORANGE`/`RED`) |
| **Live Aman / Kondusif** | `--color-safe-fg` (`#15803D`) / `bg-emerald-50 text-emerald-800` / `Badge variant="safe"` | Aset berstatus aman, tidak berpotensi tsunami, cuaca kondusif |
| **Live Informasi / `P3` / Rute Aman** | `--color-p3-fg` (`#1D4ED8`) / `bg-blue-50 text-blue-800` / `Badge variant="info"` | Pemantauan standar (`<40`), garis rute evakuasi aman |
| **Mode Simulasi / Latihan Posko (TERPISAH)** | `bg-amber-100 text-amber-950 border-amber-400` (`Badge variant="simulation"`, `Alert variant="simulation"`) | Khusus tab **What-If**, simulasi masuk zona, & data contoh — selalu disertai label eksplisit `MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG`, tidak pernah memakai merah solid live |

> **Aturan Aksesibilitas:** Jangan pernah mengandalkan titik warna saja; setiap indikator status menyertakan label teks yang jelas (`Siaga`, `Waspada`, `Aman`, `Aktif`, `Latihan`).

---

## 2. Tipografi & Penyelarasan Metrik (`tabular-nums`)

- **Font UI:** `IBM Plex Sans` (self-hosted SIL OFL 1.1 di `src/app/fonts/`).
- **Angka & Metrik:** Semua metrik operasional (`3 P1 / 12 P2`, skor `84`, populasi `28.290`, pengalihan `+158 km`, estimasi warga terisolasi `33.200 jiwa`, cuaca `0.8 mm/j`) wajib memakai `tabular-nums` dalam `IBM Plex Sans` agar satu baris metadata tidak bercampur antara monospace dan sans-serif secara acak.
- **Monospace (`JetBrains Mono` / `.mono-num`):** Dikhususkan untuk kode terstruktur (koordinat GPS `-8.1815, 113.0193`, kode wilayah `adm4`, ID/notice number, dan nilai skor terisolasi).
- **Normalisasi Teks Wilayah:** Nama wilayah ALL CAPS mentah dari feed (`MELONGUANE-SULUT`, `KABUPATEN MANDAILING NATAL, SUMATERA UTARA`) dinormalisasi secara deterministik ke Title Case yang rapi (`Melonguane, Sulut`, `Kab. Mandailing Natal, Sumatera Utara`) tanpa pernah mengubah teks rekomendasi resmi PVMBG (tetap 100% utuh/verbatim).

---

## 3. Standardisasi Format Waktu (WIB)

- Seluruh timestamp mentah (`2026-12-13T10:35:10.137Z`, `2026-11-22 14:54:39`, `2026-11-25T12:21:00+07:00`) ditampilkan seragam dalam **WIB** melalui `formatWibTimestamp()` (`13 Des, 17:35 WIB` atau tanggal rilis `10 Des 2026`).
- Timestamp mentah asli selalu disimpan pada atribut semantik `<time dateTime={raw} title={raw}>` sebagai tooltip/referensi audit.

---

## 4. Primitif Komponen (`src/components/ui/`)

Fondasi komponen seragam bergaya `shadcn` (zero-dependency, WAI-ARIA, target sentuh mobile minimal `44×44px`):

- `Button` (`src/components/ui/button.tsx`)
- `Badge` (`src/components/ui/badge.tsx`)
- `Card`, `CardHeader`, `CardTitle`, `CardDescription` (`src/components/ui/card.tsx`)
- `Alert` (`src/components/ui/alert.tsx`)
- `CheckboxField` (`src/components/ui/checkbox.tsx`) — menggantikan `<input type="checkbox">` native polos
- `Select` (`src/components/ui/select.tsx`) — menggantikan `<select>` native polos pada skenario What-If
- `CollapsibleCard` (`src/components/ui/collapsible.tsx`) — standar accordion untuk Rekomendasi PVMBG & Cuaca BMKG
- `Tabs` (`src/components/ui/tabs.tsx`) — tab Posko dengan navigasi keyboard & indikator geser compositor-only

---

## 5. Motion & Micro-Interactions (Compositor-Only)

- **Properti Animasi:** Hanya menganimasikan `transform` dan `opacity` (menghindari layout thrashing).
- **Durasi & Kurva:** Micro-interaction responsif `120ms–180ms` dengan kurva `cubic-bezier(0.22, 1, 0.36, 1)` (`ease-out`); hindari animasi lambat/berlebihan pada aksi berulang petugas.
- **Tactile Feedback:** `active:scale-[0.98]` pada tombol, chip, dan kartu interaktif.
- **Aksesibilitas Gerak:** Seluruh animasi/transisi non-esensial dimatikan otomatis di `@media (prefers-reduced-motion: reduce)`.
