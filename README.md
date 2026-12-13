# LokaSiaga — Prioritas Cek Fasilitas Vital, Pengungsian & Rute Aman 4 Bencana Geologi

**Live Demo:** [https://lokasiaga-tau.vercel.app](https://lokasiaga-tau.vercel.app)  
**Kategori:** MAGMA API Hackathon 2026 (PVMBG — Badan Geologi, Kementerian ESDM RI)  
**Lisensi Proyek:** MIT License (lihat [LICENSES.md](LICENSES.md))  
**Catatan Penggunaan AI:** 0% AI/LLM di runtime (lihat [AI_USAGE_LOG.md](AI_USAGE_LOG.md))

> **Penyangkalan Resmi (Pasal 8):** LokaSiaga adalah alat bantu operasional dan kesiapsiagaan lapangan berbasis data terbuka, **bukan kanal peringatan resmi PVMBG**. Seluruh status dan rekomendasi resmi geologi tetap merujuk pada [magma.esdm.go.id](https://magma.esdm.go.id) serta arahan BPBD setempat.

---

## 1. Masalah di Lapangan & Solusi LokaSiaga

Saat aktivitas gunung api meningkat, gempa bumi/potensi tsunami terjadi, atau gerakan tanah (longsor) melanda suatu wilayah, **petugas posko** dan **warga** sering menghadapi jarak antara rilis informasi geologi dan keputusan operasional cepat:
- **Bagi Petugas Posko:** jembatan, ruas arteri, gardu listrik, atau fasilitas kesehatan mana yang paling mendesak diinspeksi lebih dulu (`P1`/`P2`/`P3`)? Desa dan titik pengungsian mana yang jalurnya terputus jika satu jembatan kritis ditutup? Berapa kebutuhan logistik dasar berdasarkan data pengungsi aktual di posko?
- **Bagi Warga:** apakah posisi GPS saat ini masuk zona rawan geologi? Ke titik pengungsian aman atau RS rujukan mana rute keluar terbaik, dan bagaimana mencari jalur alternatif jika satu ruas terputus saat jaringan tidak stabil?

**LokaSiaga** menjawab kebutuhan tersebut dalam **satu sistem peta nasional Indonesia terpadu** (tanpa memisahkan mode wilayah) yang melayani dua peran sekaligus:

1. **Mode Posko (Petugas & Pengambil Keputusan):**
   - **Peta Terpadu 4 Bencana Geologi Nasional:** menampilkan 69 gunung api aktif (Level I–IV), kajian gempa bumi & potensi tsunami, serta tanggapan gerakan tanah se-Indonesia dengan *quick-jump* wilayah aktif dan layer **WMS resmi PVMBG** (`GetMap`, `GetLegendGraphic`, `GetFeatureInfo`).
   - **Tab Prioritas (Deterministik P1/P2/P3):** antrean **Prioritas Inspeksi Operasional** untuk **40 aset vital Koridor Semeru–Lumajang–Malang** (graf jalan penuh 63 ruas & 10 desa) dan **660 fasilitas vital di 48/48 wilayah bahaya nasional** lintas seluruh 5 sektor (`225` jembatan, `137` RS/Puskesmas, `127` titik pengungsian, `93` bandara/stasiun/pelabuhan, `80` gardu/pembangkit PLN), dilengkapi **281 desa/kelurahan nyata OSM** di seluruh 48 wilayah dan **2.648 segmen jalan OSM** *pre-snapped*. Petugas login dapat memperbarui status aset (`aman`/`waspada`/`ditutup`), mencatat temuan, dan mengunggah 1 foto bukti lapangan yang disanitasi oleh 5 pagar `sharp`.
   - **Tab Pengungsian & Logistik:** pendataan 6 titik pengungsian Koridor Semeru serta titik evakuasi di 48 hotspot nasional. Petugas login memegang kendali penuh atas kapasitas, jumlah pengungsi aktual, kelompok rentan, status keterisian, dan permintaan mendesak (tanpa spekulasi angka awal); estimasi kebutuhan multi-hari (1/3/7/14 hari) dihitung deterministik sesuai standar Sphere/BNPB lintas 4 jenis bencana (tanpa modul gudang/inventaris agar tidak tumpang tindih dengan INALOGPAL).
   - **Tab Observasi:** menyajikan teks status, VAR, VONA, VEN, kajian gempa-tsunami, gerakan tanah, Rektek, dan delta perubahan secara **utuh (verbatim)**, lengkap dengan penampil detail *on-demand* untuk foto CCTV, seismogram Helicorder, dan dokumen CAP 1.2 XML.
   - **Tab What-If (Simulasi Latihan):** skenario simulasi lintas 4 bencana dan penutupan jembatan untuk menghitung desa/warga terisolasi dan tambahan jarak pengalihan **tanpa mengubah status data live**, dilengkapi banner wajib `"MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG"`.
   - **Cetak Brief 1 Halaman A4:** ringkasan siap cetak (`GET /api/brief`) memuat 4 bencana nasional, status & rekomendasi PVMBG utuh, daftar P1, logistik, dan atribusi Pasal 8.

2. **Mode Warga (Publik — Read-Only, Tanpa Login):**
   - **Alur Linear 3 Langkah:** (1) Cek posisi via **Aktifkan GPS Saya** (real-time follow) atau pilih desa/wilayah di seluruh Indonesia untuk melihat status bahaya & rekomendasi PVMBG utuh; (2) Lihat rute keluar aman ke **Titik Pengungsian Aman** (default) atau **RS Rujukan** lengkap dengan navigasi peta 2D/3D stabil dan tombol **Simpan Rute Offline**; (3) Tandai **"Jalur Ini Terputus? Cari Rute Lain"** langsung dari panel maupun kartu jembatan di peta untuk menghitung ulang rute alternatif di sesi lokal serta mengirim sinyal teks terstruktur (tanpa upload berkas publik).

---

## 2. Integrasi 30 Endpoint Resmi MAGMA Open API v2 & Sumber Pendukung

Seluruh pemanggilan ke MAGMA (`https://vsi.esdm.go.id/data`) berjalan **100% di sisi server** dengan cache PostgreSQL/memori (patuh batas 60 req/menit & 5.000 req/hari; nol panggilan langsung dari browser).

### A. MAGMA Open API v2 & Public CAP/Geohazard (30 Endpoint)

| Kategori | Endpoint Resmi MAGMA | Strategi Cache & Sinkronisasi |
|---|---|---|
| **Autentikasi (1)** | `POST /api/login/stakeholder` | Penguncian atomik PostgreSQL (`pg_advisory_xact_lock`), **maks 1×/jam**, token disimpan di tabel `api_tokens`. |
| **Gunung Api (6)** | `/api/v2/volcano/list/status-date`, `/api/v2/volcano/var`, `/api/v2/volcano/ven/latest`, `/api/v2/volcano/vona/latest`, `/api/v2/volcano/visual`, `/api/v2/volcano/helicorder` | Sinkronisasi berkala 5 menit via Supabase `pg_cron + pg_net` → `POST /api/cron/sync-magma` (berlindung `CRON_SECRET`), disimpan di `magma_releases` + deteksi `release_deltas`. |
| **Gempa, Tsunami & Gerakan Tanah (4)** | `/api/v2/earthquake-tsunami/latest`, `/api/v2/earthquake-tsunami`, `/api/v2/ground-movement/latest`, `/api/v2/ground-movement` | Cache PostgreSQL via cron 5 menit; fallback otomatis ke fixture lokal di `data/fixtures/` saat mode offline/Docker. |
| **Ringkasan, Dashboard & Rilis Publik (6)** | `/api/v2/home/esdm`, `/api/v2/geohazard-dashboard/gunung-api`, `/api/v2/geohazard-dashboard/statistics`, `/api/v2/geohazard-dashboard/rektek`, `/api/v2/press-release`, `/api/public/cap/feed` | Cache PostgreSQL via cron 5 menit; CAP XML diparse dengan `fast-xml-parser` (`processEntities: false`). |
| **Katalog Layer & WMS (2)** | `/api/public/geohazard/map-layer/layers`, `/api/public/geohazard/map-layer/wms` (`GetMap`, `GetLegendGraphic`, `GetFeatureInfo`) | Proxy same-origin tervalidasi Zod (`/api/media/wms`) dengan fallback tile transparan/204 bersih jika di luar cakupan atau timeout. |
| **Profil Bahaya Lokasi (1)** | `/api/public/geohazard/my-location` | Pre-build 40 aset Semeru (`scripts/build_data.py`, jeda `time.sleep(3.2)`) + cache server grid `0,02°` (memori + PostgreSQL, jeda ≥3,5 dtk) via `/api/geohazard/check-location` & `/api/public/zone-check`. |
| **Referensi Wilayah On-Demand (3)** | `/api/v2/area/provinces`, `/api/v2/area/cities`, `/api/v2/area/districts` | **On-demand ONLY** (tidak di cron 5 menit) dengan cache server **minimal 24 jam** (`/api/magma/filter`). |
| **Filter & Detail On-Demand (7)** | `/api/v2/ground-movement/filter`, `/api/v2/earthquake-tsunami/filter`, `/api/v2/volcano/visual/:id/detail`, `/api/v2/volcano/helicorder/:scnl/detail`, `/api/public/cap/vona/latest/:smithsonianId`, `/api/public/cap/vona/:noticeNumber`, `/api/public/cap/ven/:uuid` | **On-demand ONLY** via `/api/magma/filter` & `/api/magma/detail` (cache 10–15 menit); media diproksi aman lewat `/api/media/visual/[id]` tanpa membocorkan token/URL upstream. |

### B. Sumber Data Pendukung Resmi & Terbuka (Berlabel Terpisah)

- **Data Terbuka BMKG:** Peringatan Dini Cuaca Ekstrem (Nowcast RSS/CAP 1.2 XML lintas provinsi, cache ≥10 menit, anti-XXE) & dukungan opsional prakiraan desa `adm4` (`/api/weather/bmkg-nowcast`). Label UI: `"Sumber Peringatan Cuaca: BMKG"`.
- **Open-Meteo Weather & Air Quality API (`CC BY 4.0`):** curah hujan, kecepatan/arah angin, `PM2.5`, dan `PM10` dinamis mengikuti koordinat hotspot aktif (`/api/weather/context`, cache grid `0,05°` 15 menit). Label UI: `"Sumber Konteks Cuaca & Udara: Open-Meteo (CC BY 4.0)"`.
- **OpenStreetMap, Project OSRM, Overpass & Nominatim (`ODbL 1.0`):** peta dasar (*basemap*), 660 fasilitas vital lintas 5 sektor, 281 desa/kelurahan nyata di 48/48 hotspot nasional & 2.648 segmen geometri jalan nyata *pre-built*, **Zero-Touch On-Demand Lazy-Hydration** (`/api/area/hydrate`) via Overpass (`overpass-api.de` + mirror `overpass.kumi.systems`, cache PostgreSQL 14 hari per grid ~11 km, in-flight deduplication lock, cooldown 90 detik) untuk wilayah bencana baru mana pun di Indonesia, routing jalan nasional dengan petunjuk arah *turn-by-turn* (`/api/route/national`, `steps=true`, fallback Haversine offline), serta pencarian lokasi nasional (`/api/geocode` dengan indeks lokal + Nominatim).
- **WorldPop (`CC BY 4.0`) & BPS:** estimasi populasi 10 desa Koridor Semeru pada pra-komputasi graf (`data/semeru_graph.json`).
- **`emsifa/api-wilayah-indonesia` (MIT):** pemetaan statis kode wilayah Kemendagri (`adm4`) untuk desa-desa Koridor Semeru pada UI Mode Warga.

---

## 3. Arsitektur Sistem (100% Open Source, 0% AI di Runtime)

```text
[Browser: Desktop 62/38 & Mobile Bottom-Sheet]
  ├── MapLibre GL (2D Posko / 3D Stabil Warga, GeoJSON lokal + OSM + WMS PVMBG)
  ├── Dexie (IndexedDB) + Service Worker (/sw.js) untuk baca & rute offline
  └── Same-Origin API Routes (Next.js 16 App Router, Node.js runtime)
        ├── Scoring & Graph Engine (100% Deterministik, 0% AI/LLM):
        │     ├── Pre-build Python (NetworkX + httpx) -> data/semeru_{assets,graph}.json
        │     ├── Runtime TS Dijkstra (src/lib/graph-engine.ts) -> Koridor Semeru 100% offline
        │     ├── National Routing & OSRM Proxy (/api/route/national) -> 48 hotspot & nasional
        │     └── Priority P1/P2/P3 + Sphere/BNPB Logistics (scoring-engine.ts, logistics-engine.ts)
        ├── PostgreSQL + Drizzle ORM (Supabase Transaction Pooler 6543 / Docker Postgres)
        │     └── 11 tabel (termasuk shelter_states & dynamic_hotspot_cache TTL 14 hari; pg_cron 5 menit)
        └── Strict Outbound Proxy (src/lib/external-allowlist.ts)
              ├── MAGMA Open API v2 (https://vsi.esdm.go.id/data)
              ├── BMKG Open Data (https://www.bmkg.go.id, https://api.bmkg.go.id)
              ├── Open-Meteo (https://api.open-meteo.com, https://air-quality-api.open-meteo.com)
              ├── OSRM & Nominatim (https://router.project-osrm.org, https://nominatim.openstreetmap.org)
              └── Overpass On-Demand Hydration (https://overpass-api.de, https://overpass.kumi.systems)
```

- **Stack Utama:** Next.js 16.5 (App Router, React 19, TypeScript), Tailwind CSS v4, MapLibre GL 6.22, Drizzle ORM + `postgres`, Dexie 4, Zod 4, `fast-xml-parser`, `sharp`, `jose`, `bcryptjs`, dan Vitest 5.
- **Kesiapan Offline:** Service Worker men-cache shell aplikasi, Web Worker MapLibre (`/maplibre-gl-worker.js`), dan font self-hosted (`IBM Plex Sans` & `JetBrains Mono`); Dexie menyimpan snapshot overview, prioritas, pengungsian, zona geofence, dan rute desa yang pernah dibuka.

---

## 4. Panduan Menjalankan Lokal & Self-Host Docker

### A. Menjalankan Lokal (Node.js 22+ & PostgreSQL)

1. Instal dependensi:
   ```bash
   npm install
   ```
2. Salin template konfigurasi lingkungan dan isi nilainya (jangan pernah commit `.env.local`):
   ```bash
   cp .env.example .env.local
   ```
   Variabel penting di `.env.local`:
   - `DATABASE_URL`: koneksi PostgreSQL lokal atau Supabase Transaction Pooler (`:6543?sslmode=require` untuk produksi).
   - `MAGMA_APP_ID`, `MAGMA_SECRET_KEY`: kredensial MAGMA server-side (opsional bila menjalankan mode demo fixture `USE_FIXTURES_FALLBACK=true`).
   - `SESSION_SECRET`, `CRON_SECRET`: minimal 32 byte acak hex.
   - `ADMIN_USERNAME`, `ADMIN_INIT_PASSWORD`: akun petugas awal untuk seed.
   - `ALLOWED_ORIGIN`: `http://localhost:3000` (lokal) atau origin HTTPS produksi.
3. Dorong skema database & isi data awal (40 aset Semeru, 40 profil bahaya, dan akun petugas):
   ```bash
   npx drizzle-kit push
   npx tsx scripts/seed_db.ts
   ```
4. Jalankan server pengembangan:
   ```bash
   npm run dev
   ```
   Buka `http://localhost:3000`.
5. Jalankan verifikasi uji & build produksi:
   ```bash
   npx vitest run
   npm run build
   ```

### B. Self-Host Penuh via Docker Compose (Tanpa Akun Supabase, Vercel, atau Kredensial MAGMA)

Seluruh aplikasi dan PostgreSQL lokal dapat berjalan mandiri dengan data fixture offline bawaan:

```bash
docker compose up --build
```

- Buka `http://localhost:3000` setelah container `db` dan `web` sehat.
- Skema database dan seed 40 aset + 1 akun petugas demo (`operator_pu`) dijalankan otomatis.
- Untuk membaca password demo lokal yang dibuat container:
  ```bash
  docker compose exec web cat /run/lokasiaga-demo/password
  ```
- Panduan deploy produksi Vercel + Supabase Vault/`pg_cron` tersedia lengkap di [docs/deploy-sprint7.md](docs/deploy-sprint7.md) dan [docs/supabase-cron.sql](docs/supabase-cron.sql).

---

## 5. Keamanan & Kepatuhan Hackathon (Pasal 7 & Pasal 8)

### Keamanan (Pasal 7)
- **Nol Kredensial di Kode/Git:** seluruh secret hanya di `.env.local` (masuk `.gitignore`) dan Environment Variables produksi server-side; tidak ada prefix `NEXT_PUBLIC_` untuk rahasia.
- **Anti-SSRF Ketat:** [src/lib/external-allowlist.ts](src/lib/external-allowlist.ts) membatasi seluruh panggilan keluar hanya ke host HTTPS resmi (MAGMA, BMKG, Open-Meteo, OSRM, Nominatim, Overpass `overpass-api.de` & `overpass.kumi.systems`), menolak IP literal/port kustom/kredensial URL, meng-hardcode seluruh base URL di server (nol parameter URL mentah dari klien), memakai `redirect: "error"` dan timeout ketat (`4,5–6 detik`).
- **Anti-XXE:** seluruh parsing CAP 1.2 & RSS XML (PVMBG & BMKG) memakai `fast-xml-parser` dengan `processEntities: false` serta menolak deklarasi `<!DOCTYPE`/`<!ENTITY`.
- **Autentikasi, CSRF & Rate Limit:** seluruh endpoint mutasi (`PATCH /api/assets/[id]/status`, `PATCH /api/shelters/[id]`, `POST /api/admin/reset-demo`) mewajibkan cookie JWT `HttpOnly; SameSite=Strict` (`jose` + `bcryptjs`), pengecekan `Origin`, dan header `X-CSRF-Token`. Endpoint login dan sinyal jalan publik dibatasi rate limiter PostgreSQL (`rate_limits`).
- **Upload Foto 5 Pagar `sharp` (Khusus Petugas Login — Nol Upload Publik):** berjalan di Node.js runtime (`export const runtime = "nodejs"`): (1) wajib login + CSRF, (2) maks 2 MB (HTTP 413), (3) validasi magic-byte/metadata via `sharp(buf).metadata()` hanya `jpeg`/`png`/`webp` (menolak `.svg`), (4) re-encode ulang ke JPEG baru (`quality: 82`, menghapus seluruh EXIF & potensi skrip), (5) nama acak `<uuid>.jpg` disajikan dengan `X-Content-Type-Options: nosniff`.
- **Security Headers & Input Validation:** semua query & body API divalidasi ketat dengan `zod`; `next.config.ts` menerapkan `CSP`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, dan `Strict-Transport-Security` (produksi). Laporan audit dependensi terbaru tersimpan di [docs/npm_audit_report.json](docs/npm_audit_report.json) (`0` kerentanan pada dependensi produksi `--omit=dev`).

### Akurasi & Atribusi (Pasal 8)
- **Teks PVMBG Utuh (Verbatim):** 0% AI/LLM di runtime; tidak mengubah atau menafsirkan ulang status/rekomendasi resmi PVMBG.
- **Atribusi Lengkap di 3 Permukaan (Posko, Warga, Cetak Brief A4):** menampilkan `"MAGMA Indonesia, PVMBG"`, `released_at`, `fetched_at`, banner kuning `is_stale` (>15 menit) dan `MODE SIMULASI`, label sumber terpisah untuk Open-Meteo (`CC BY 4.0`), BMKG, dan OpenStreetMap/OSRM (`ODbL 1.0`), serta **nol logo PVMBG, Badan Geologi, atau Kementerian ESDM**.

---

## 6. Diferensiasi Ringkas vs Sistem yang Sudah Ada

LokaSiaga dirancang sebagai **pelengkap operasional** yang menjembatani data bahaya resmi dengan kesiapsiagaan jalur & posko, bukan pengganti kanal resmi pemerintah:

| Sistem | Fokus Utama | Peran Pelengkap LokaSiaga |
|---|---|---|
| **MAGMA Indonesia (PVMBG)** | Kanal resmi nasional pemantauan & peringatan 4 bencana geologi (status, VAR/VEN/VONA, gempa, gerakan tanah, WMS, CAP). | Mengonsumsi 30 endpoint MAGMA secara verbatim lalu memetakannya ke **antrean prioritas inspeksi fasilitas vital (`P1/P2/P3`)**, dampak putus jembatan, dan rute keluar aman berbasis graf jalan. |
| **InaRISK (BNPB)** | Peta indeks risiko multi-bencana strategis & kajian risiko jangka menengah–panjang. | Berfokus pada **keputusan taktis harian/darurat** (simulasi *What-If* jembatan putus, kondisi ruas terbaru dari petugas/warga, status keterisian posko, dan brief 1 halaman A4). |
| **SITABA / SIGI-PU (KemenPU)** | Inventarisasi aset jalan/jembatan dan tanggap darurat infrastruktur PU. | Menyediakan **lapisan triase cepat lintas sektor** (jembatan, RS/Puskesmas, gardu PLN, rel/bandara, dan pengungsian) yang langsung terkait ke rilis aktif MAGMA serta bisa dipakai warga tanpa login. |
| **PetaBencana.id** | Crowdsourcing laporan banjir/bencana warga berbasis peta media sosial. | Fokus 100% pada **4 bencana geologi PVMBG** (sengaja tidak mencampur feed media sosial), dengan pemisahan tegas antara sinyal teks warga (belum terverifikasi) dan keputusan penutupan resmi petugas posko. |

---

## 7. Keterbatasan Jujur di Lapangan & Roadmap Keberlanjutan

### Keterbatasan Saat Ini
1. **Kedalaman Graf Jalan:** analisis graf Dijkstra *cut-vertex* penuh (isolasi populasi desa & *What-If* blokir multi-jembatan 100% offline) saat ini baru dikurasi penuh pada **Koridor Semeru–Lumajang–Malang** (40 aset, 63 ruas, 10 desa). Sementara **48/48 wilayah bahaya nasional lainnya** menggunakan mode `"Analisis Radius Bahaya MAGMA"` (660 fasilitas vital OSM lintas 5 sektor + 281 desa nyata OSM + 2.648 segmen jalan *pre-snapped* + OSRM nasional dengan fallback Haversine).
2. **Data Kerentanan Struktur Aset:** field kerentanan fisik struktur jembatan/gedung (`structural_vulnerability`) sengaja dibiarkan `"belum_diisi_pu"` karena data uji struktur teknis resmi berada di otoritas Kementerian PU; skor LokaSiaga secara eksplisit adalah **Prioritas Inspeksi Operasional**, bukan prediksi kerusakan fisik struktur.
3. **Keterbatasan Geofence & Peta Dasar Offline:** poligon geofence lokal Koridor Semeru adalah pendekatan radius operasional untuk mode offline (bukan pengganti batas KRB poligon resmi PVMBG), dan tile peta dasar raster OSM/WMS/GPS tetap memerlukan koneksi internet (layer GeoJSON rute, zona, dan marker tetap tergambar tajam secara offline).
4. **Akses Layanan SIGI-PU Publik:** uji langsung ke ArcGIS REST `sigi.pu.go.id` menunjukkan sebagian layer jembatan memerlukan otorisasi dan query jalan mengalami timeout (>4,5 dtk), sehingga LokaSiaga memakai data pre-built OpenStreetMap agar 100% andal saat demo maupun offline.

### Roadmap Keberlanjutan
- **Ekspansi Graf Jalan Penuh Multi-Kabupaten:** memperluas pipeline `scripts/build_data.py` (NetworkX + `my-location` + WorldPop/BPS) ke koridor gunung api & sesar prioritas nasional lainnya (Merapi–Sleman/Boyolali/Magelang, Lewotobi–Flores Timur, Marapi–Agam/Tanah Datar, serta koridor sesar Cianjur dan Palu).
- **Integrasi Resmi Infrastruktur & Peta Dasar Nasional:** konektor resmi ke **SIGI-PU Kementerian PU** (saat akses layanan/API resmi dibuka antar-instansi) untuk atribut kondisi struktur jembatan, serta peta dasar **BIG (Rupa Bumi Indonesia / RBI)** dan data desa BPS/Dukcapil terbaru.
- **Sinkronisasi Multi-Posko & Audit Lapangan:** dukungan peran bertingkat (Operator Posko Kabupaten, Petugas Lapangan PU/BPBD) dengan riwayat sinkronisasi antrean offline-first ke server posko daerah.
