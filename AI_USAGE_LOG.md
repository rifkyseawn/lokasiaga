# AI_USAGE_LOG — Catatan Transparansi Penggunaan AI (LokaSiaga)

Dokumen ini mencatat secara jujur dan transparan bagaimana alat bantu AI digunakan selama pengembangan **LokaSiaga** untuk **MAGMA API Hackathon 2026**, sekaligus menegaskan bahwa **0% AI/LLM digunakan pada runtime aplikasi**.

---

## 1. Pernyataan Kepatuhan Utama (0% AI/LLM pada Runtime)

- **Tidak ada panggilan AI/LLM saat aplikasi berjalan:** repositori tidak memiliki SDK LLM (OpenAI/Anthropic/Gemini/dsb.), tidak ada API key AI di `.env.example` maupun produksi, dan tidak ada proses generatif pada permintaan pengguna.
- **Teks PVMBG 100% Verbatim:** seluruh status tingkat aktivitas gunung api, rekomendasi resmi VAR/VEN/VONA, kajian gempa-tsunami, tanggapan gerakan tanah, Rektek, dan CAP 1.2 XML dari MAGMA Open API v2 ditampilkan apa adanya tanpa diringkas, diparafrase, atau diprediksi ulang oleh AI.
- **Seluruh Logika Operasional 100% Deterministik:**
  - **Prioritas Inspeksi Operasional (`P1/P2/P3`):** dihitung oleh formula deterministik 3 pilar di `src/lib/scoring-engine.ts` dan `src/lib/national-hotspot-facilities.ts`.
  - **Routing & Simulasi *What-If*:** dihitung oleh algoritma Dijkstra deterministik di `src/lib/graph-engine.ts` (`data/semeru_graph.json`), `src/lib/national-routing.ts`, dan proxy rute jalan OSRM (`src/lib/osrm-client.ts` + fallback Haversine).
  - **Kalkulator Logistik Pengungsian:** dihitung secara deterministik sesuai standar Sphere/BNPB (`pengungsi × hari × jenis bencana`) di `src/lib/logistics-engine.ts` berdasarkan input riil petugas posko (tanpa spekulasi otomatis).

---

## 2. Peran AI pada Tahap Pengembangan (Development-Time Only)

Alat bantu AI (**Google Antigravity** dan konsultasi arsitektur pengembangan) digunakan **hanya saat pengembangan kode (development-time)** oleh tim untuk:
1. **Perancangan & Scaffolding:** menyusun kerangka awal Next.js App Router, skema Drizzle PostgreSQL (`src/db/schema.ts`), script pra-komputasi graf (`scripts/build_data.py`), dan konfigurasi `Dockerfile` / `docker-compose.yml`.
2. **Implementasi & Refactoring Kode:** membantu penulisan Route Handlers, validasi skema `zod`, mesin Dijkstra TypeScript, integrasi 30 endpoint MAGMA Open API v2 + API pendukung (BMKG, Open-Meteo, OSRM), komponen UI MapLibre GL & Panel Posko/Warga, serta penyimpanan offline Dexie + Service Worker.
3. **Debugging & Perbaikan UI/UX:** mendiagnosis error build/TypeScript, bug stacking context (`z-index`) peta vs bottom-sheet mobile, perbaikan geometri jalan OSM, penyatuan sistem nasional 4 bencana, dan perombakan tampilan monokrom profesional.
4. **Penulisan Pengujian & Dokumentasi:** menyusun suite unit & security tests di Vitest (`tests/*.test.ts` — 12 file, 145 kasus uji) serta menyusun dokumentasi (`README.md`, `LICENSES.md`, `HANDOFF.md`, `AI_USAGE_LOG.md`).

---

## 3. Ringkasan Log Pengembangan & Verifikasi Tim (Sprint 0–8)

| Tahap | Ruang Lingkup Bantuan AI (Dev-Time) | Verifikasi Manusia & Pengujian Otomatis |
|---|---|---|
| **Sprint 0–1** | Fondasi Next.js/Drizzle/Docker, client MAGMA (`src/lib/magma-client.ts`), penguncian login 1×/jam, capture fixture, proxy media. | Verifikasi koneksi Supabase, token MAGMA asli, `tests/schema.test.ts` & `tests/magma-client.test.ts`. |
| **Sprint 2** | Script `scripts/build_data.py` (`networkx` + `httpx` jeda 3,2 dtk), `scripts/seed_db.ts`, `graph-engine.ts`, `scoring-engine.ts`. | Verifikasi koordinat 40 aset nyata Koridor Semeru, cek langsung baris DB Supabase, `tests/graph-engine.test.ts`. |
| **Sprint 3** | 12 Route Handlers operasional, auth `bcryptjs`+JWT `jose`, CSRF/Origin, rate limiter DB, 5-guard `sharp` upload. | Smoke HTTP penuh pada DB terisolasi + `tests/security.test.ts` (anti-XXE, SSRF, CSRF, 413/415 upload, EXIF strip). |
| **Sprint 4–5** | Peta MapLibre GL 2D/3D, Panel Posko 3/4 tab, modal petugas, alur Warga GPS, integrasi BMKG Nowcast CAP XML. | Uji klik manual desktop & mobile (`390×844`), `tests/sprint5-*.test.ts` & `tests/bmkg-client.test.ts`. |
| **Sprint 6–7** | Cetak Brief 1 halaman A4 (`PrintableBrief.tsx`), Dexie offline + `/sw.js`, deploy Vercel + Supabase `pg_cron`, uji Docker mandiri. | Verifikasi cetak tepat 1 halaman A4, reload offline di Chrome DevTools, `docker compose up --build`, audit `npm audit --omit=dev`. |
| **Revisi Nasional & API Lengkap** | Penyatuan 1 sistem nasional 4 bencana, pre-build 660 fasilitas di 48/48 hotspot lintas 5 sektor + 281 desa/kelurahan nyata OSM + 2.648 segmen jalan OSM, tab Pengungsian & Logistik, penyesuaian zona/bobot/panduan per 4 bencana, integrasi 30 endpoint MAGMA + OSRM/Open-Meteo/BMKG dinamis + WMS `GetLegendGraphic`/`GetFeatureInfo`. | Uji manual lintas wilayah (Semeru, Merapi, Marapi, Kerinci, Gunung Talang), `tests/national-hazards.test.ts`, `tests/shelter-logistics.test.ts`, `tests/external-integrations.test.ts`. |
| **Sprint 8 & Zero-Touch Hydration** | Finalisasi `README.md`, `LICENSES.md`, `AI_USAGE_LOG.md`, penyatuan UX (Search Bar, Layer & Peta, OSRM steps, QR A4), serta On-Demand Lazy-Hydration + PostgreSQL `dynamic_hotspot_cache` (`/api/area/hydrate`). | Audit 0 secret, audit 0 kata lama, `npx vitest run` (12/12 file, 145/145 tes lulus), dan `npm run build` lulus 100%. |

---

## 4. Tanggung Jawab Tim

Seluruh kode, data koordinat, keputusan arsitektur keamanan, dan hasil pengujian akhir telah ditinjau, diuji secara lokal dan produksi, serta disetujui sepenuhnya oleh anggota tim **LokaSiaga** sebelum pengumpulan.
