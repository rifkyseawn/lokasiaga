# AGENTS.md - LokaSiaga Project Rules (Next.js + Supabase/Postgres + Vercel + Dexie)

## A. Kepatuhan API MAGMA (Pasal 2-5 - TIDAK BISA DITAWAR)
1. Base URL resmi: `https://vsi.esdm.go.id/data`. Dilarang scraping atau akses endpoint di luar dokumentasi resmi Postman.
2. Login `POST /api/login/stakeholder?app_id=...&secret_key=...` HANYA di server (`src/lib/magma-client.ts`) dengan penguncian atomik di tabel `api_tokens` PostgreSQL (maksimal 1 kali login per jam; jangan pakai file lock karena Vercel serverless).
3. Semua respons MAGMA WAJIB di-cache di PostgreSQL. Sinkronisasi dipicu oleh Supabase `pg_cron + pg_net` tiap 5 menit ke `POST /api/cron/sync-magma` (dilindungi `CRON_SECRET`), BUKAN Vercel Cron dan BUKAN panggilan langsung dari browser. Terapkan exponential backoff (2s, 4s, 8s, max 60s) pada HTTP 429/5xx.
4. `GET /api/public/geohazard/my-location?lat=...&lng=...` HANYA dipanggil oleh script build lokal `scripts/build_data.py` dengan `time.sleep(3.2)` antar request, lalu disimpan ke `data/semeru_assets.json` & tabel `asset_hazard_profiles`. DILARANG KERAS memanggil `my-location` saat runtime live routing atau saat GPS geofence bergerak.
5. Proxy gambar CCTV (`/api/media/visual/[id]`) WAJIB mengecek domain allowlist ketat (`vsi.esdm.go.id`, `magma.esdm.go.id`) untuk mencegah SSRF.

## B. Keamanan 7% Bobot Nilai (Pasal 7)
1. NOL kredensial/token/password di kode maupun riwayat `.git`. Wajib pakai `.env.local` (masuk `.gitignore`) + `.env.example`.
2. NOL upload berkas publik (warga tanpa login). Warga hanya mengirim sinyal teks terstruktur (`POST /api/public/road-signal`) yang dibatasi rate limiter.
3. Upload 1 foto bukti lapangan KHUSUS petugas login (opsional) WAJIB dijalankan di Node.js runtime (`export const runtime = "nodejs"`) dengan 5 pagar `sharp`:
   (a) Auth wajib (401 tanpa login) + cek Origin/CSRF, (b) maks 2 MB (413 jika lebih), (c) validasi isi via `sharp(buf).metadata()` hanya `jpeg`, `png`, `webp` (tolak `.svg`), (d) re-encode ulang ke JPEG baru (`quality: 82`, otomatis hapus EXIF & skrip), (e) nama acak `<uuid>.jpg`, simpan ke Supabase Storage (atau folder lokal saat Docker) + sajikan dengan `X-Content-Type-Options: nosniff`.
4. Parsing CAP 1.2 XML WAJIB memakai `fast-xml-parser` dengan `processEntities: false` (anti-XXE).
5. Semua endpoint mutasi (`PATCH /api/assets/[id]/status`, `POST /api/admin/reset-demo`) WAJIB terautentikasi (`bcryptjs` + JWT `jose` di cookie `HttpOnly; SameSite=Strict` + header `X-CSRF-Token`).
6. Semua input WAJIB divalidasi `zod` ketat. Pasang security headers (`CSP`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`) di `next.config.ts`.

## C. Akurasi, Anti-Gado-Gado & Atribusi (Pasal 8)
1. Teks status, tingkat aktivitas, dan rekomendasi PVMBG WAJIB tampil UTUH persis dari API. DILARANG memakai AI/LLM di runtime untuk memprediksi/mengubah status PVMBG.
2. Gunakan istilah "Prioritas Inspeksi Operasional" (P1/P2/P3), BUKAN prediksi kerusakan fisik struktur.
3. DILARANG membuat modul gudang/inventaris logistik (tumpang tindih INALOGPAL). Gunakan `computeMinLogistics()` (~10 baris deterministik).
4. Wajib tampil di SEMUA 3 permukaan (Layar Posko, Layar Publik Warga, & Cetak Brief 1 Halaman): atribusi `"MAGMA Indonesia, PVMBG"`, waktu rilis, `fetched_at`, banner kuning `is_stale` (> 15 menit), disclaimer (*"Bukan kanal peringatan resmi PVMBG"*), dan NOL logo PVMBG/Badan Geologi/ESDM.
5. Mode Simulasi What-If & Simulasi Masuk Zona WAJIB menampilkan banner mencolok: `"MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG"`.
6. Data Open-Meteo WAJIB berlabel sumber terpisah: `"Sumber Konteks Cuaca & Udara: Open-Meteo (CC BY 4.0)"`.

## D. Open Source, Docker Lokal & Prinsip Karpathy
1. Runtime 100% open source. Wajib sediakan `docker-compose.yml` agar aplikasi + PostgreSQL lokal jalan penuh dengan data simulasi tanpa akun Supabase, Vercel, atau kredensial MAGMA (Pasal 9).
2. Think Before Coding, Simplicity First, Surgical Changes (ubah HANYA file milik peran/sprint aktif), Goal-Driven Execution (lulus test/build/audit).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
