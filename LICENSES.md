# LICENSES & DATA ATTRIBUTIONS — LokaSiaga

Dokumen ini mencatat lisensi proyek **LokaSiaga**, lisensi seluruh perangkat lunak open source yang digunakan di runtime & build, serta atribusi sumber data terbuka/resmi sebagai kepatuhan penuh terhadap **Pasal 8 dan Pasal 9** ketentuan MAGMA API Hackathon 2026.

---

## 1. Lisensi Proyek LokaSiaga — MIT License

Copyright (c) 2026 Tim LokaSiaga (MAGMA API Hackathon 2026)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

---

## 2. Sumber Data Geologi Resmi (Utama)

### MAGMA Indonesia — PVMBG, Badan Geologi, Kementerian ESDM RI
- **Sumber resmi:** `https://vsi.esdm.go.id/data` & `https://magma.esdm.go.id`
- **Cakupan data:** 4 Bencana Geologi Nasional Indonesia (Gunung Api, Gempa Bumi, Tsunami, dan Gerakan Tanah / Longsor).
- **30 Endpoint resmi yang digunakan (seluruhnya server-side cached, patuh rate-limit 60 req/menit & 5.000 req/hari):**
  - **Autentikasi stakeholder (1):** `POST /api/login/stakeholder` (penguncian atomik PostgreSQL, maks 1×/jam).
  - **Sinkronisasi berkala 5 menit via `pg_cron` → `POST /api/cron/sync-magma` (16):**
    - `/api/v2/volcano/list/status-date`, `/api/v2/volcano/var`, `/api/v2/volcano/ven/latest`, `/api/v2/volcano/vona/latest`
    - `/api/v2/volcano/visual`, `/api/v2/volcano/helicorder`
    - `/api/v2/earthquake-tsunami/latest`, `/api/v2/earthquake-tsunami`
    - `/api/v2/ground-movement/latest`, `/api/v2/ground-movement`
    - `/api/v2/home/esdm`, `/api/v2/geohazard-dashboard/gunung-api`, `/api/v2/geohazard-dashboard/statistics`, `/api/v2/geohazard-dashboard/rektek`
    - `/api/v2/press-release`, `/api/public/cap/feed`
  - **Katalog layer & geospasial (3):**
    - `/api/public/geohazard/map-layer/layers`
    - `/api/public/geohazard/map-layer/wms` (`GetMap`, `GetLegendGraphic`, `GetFeatureInfo`)
    - `/api/public/geohazard/my-location` (pre-build `scripts/build_data.py` + server grid cache `0,02°` via `/api/geohazard/check-location` & `/api/public/zone-check`)
  - **Permintaan *on-demand* dengan cache server — TIDAK masuk cron 5 menit (10):**
    - `/api/v2/area/provinces`, `/api/v2/area/cities`, `/api/v2/area/districts` (cache minimal **24 jam**)
    - `/api/v2/ground-movement/filter`, `/api/v2/earthquake-tsunami/filter` (cache 10 menit + fallback cache lokal)
    - `/api/v2/volcano/visual/:id/detail`, `/api/v2/volcano/helicorder/:scnl/detail` (cache 15 menit + proxy gambar server-side)
    - `/api/public/cap/vona/latest/:smithsonianId`, `/api/public/cap/vona/:noticeNumber`, `/api/public/cap/ven/:uuid` (parsing XML anti-XXE `processEntities: false`)
- **Ketentuan kepatuhan (Pasal 8):**
  - Seluruh teks status, tingkat aktivitas, dan rekomendasi PVMBG ditampilkan **utuh (verbatim)** dengan 0% AI/LLM di runtime.
  - Atribusi `"MAGMA Indonesia, PVMBG"`, waktu rilis (`released_at`), waktu pengambilan (`fetched_at`), indikator stale (`> 15 menit`), dan penyangkalan *"Bukan kanal peringatan resmi PVMBG. Rujuk magma.esdm.go.id untuk informasi resmi."* ditampilkan di Layar Posko, Layar Publik Warga, dan Cetak Brief 1 Halaman A4.
  - Tidak menggunakan logo PVMBG, Badan Geologi, maupun Kementerian ESDM.

---

## 3. Sumber Data Terbuka & Resmi Pendukung (Label Sumber Terpisah)

### OpenStreetMap (OSM), Project OSRM, Overpass & Nominatim
- **Host resmi:** `https://tile.openstreetmap.org`, `https://router.project-osrm.org/route/v1/driving` (proxy server-side `/api/route/national` dengan `steps=true`), `https://nominatim.openstreetmap.org/search` (proxy server-side `/api/geocode` berbatas wilayah Indonesia `countrycodes=id`, timeout 4 detik, cache 30 menit, fallback indeks lokal offline), serta Overpass API (`https://overpass-api.de/api/interpreter` + mirror `https://overpass.kumi.systems/api/interpreter`) baik pada tahap *pre-build* (`scripts/fetch-hotspot-facilities.mjs`, `scripts/fetch-national-villages.mjs`, `scripts/fetch-national-road-geometries.ts`) maupun **On-Demand Lazy-Hydration** (`/api/area/hydrate`, timeout 6 detik, `redirect: "error"`, in-flight deduplication lock, cache PostgreSQL `dynamic_hotspot_cache` TTL 14 hari, cooldown 90 detik, fallback offline aman).
- **Lisensi:** **Open Database License (ODbL 1.0)** — `https://www.openstreetmap.org/copyright` (perangkat lunak OSRM: BSD-2-Clause; Nominatim: GPL-2.0).
- **Penggunaan:**
  - Peta dasar (*basemap* raster OSM), 660 fasilitas vital di 48/48 hotspot nasional lintas 5 sektor (`data/national-hotspot-facilities.json`), 281 desa/kelurahan nyata di 48/48 hotspot nasional (`data/national-hotspot-villages.json`), dan 2.648 segmen geometri jalan nyata (`data/national-road-geometries.json`).
  - Perhitungan rute jalan nasional beserta petunjuk arah belok-demi-belok (*turn-by-turn*) di luar Koridor Semeru via `/api/route/national` (cache 15 menit, timeout 4,5 detik, fallback otomatis jarak lurus Haversine saat offline). Koridor Semeru tetap memakai graf lokal Dijkstra (`data/semeru_graph.json`) 100% offline.
  - Pencarian wilayah/kecamatan/kota seluruh Indonesia via `/api/geocode` (indeks lokal MAGMA + `emsifa` + fallback Nominatim).
- **Label UI terpisah:** `"OpenStreetMap (ODbL 1.0) · OSRM · Nominatim"`.

### WorldPop & Referensi Populasi BPS
- **Sumber & Lisensi:** **WorldPop** — **Creative Commons Attribution 4.0 International (CC BY 4.0)** (`https://www.worldpop.org/about/`), dipadukan dengan angka referensi kependudukan desa **BPS Kabupaten Lumajang** pada tahap *pre-build* `scripts/build_data.py`.
- **Penggunaan:** Estimasi populasi 10 desa Koridor Semeru pada `data/semeru_graph.json` untuk bobot kritikalitas akses koridor dan simulasi *What-If* desa terisolasi.

### Open-Meteo Weather & Air Quality API
- **Host resmi:** `https://api.open-meteo.com`, `https://air-quality-api.open-meteo.com`
- **Lisensi:** **Creative Commons Attribution 4.0 International (CC BY 4.0)** — `https://open-meteo.com/en/terms`
- **Penggunaan:** Konteks curah hujan (pemicu lahar/longsor), kecepatan & arah angin (sebaran abu), serta kualitas udara (`PM2.5`, `PM10`) secara dinamis sesuai koordinat hotspot aktif (`/api/weather/context`, cache 15 menit per grid `0,05°` + fallback aman).
- **Label UI terpisah:** `"Sumber Konteks Cuaca & Udara: Open-Meteo (CC BY 4.0)"`.

### Data Terbuka BMKG (Badan Meteorologi, Klimatologi, dan Geofisika)
- **Host resmi:** `https://www.bmkg.go.id/alerts/nowcast/id`, `https://api.bmkg.go.id/publik/prakiraan-cuaca`
- **Ketentuan:** Data Terbuka BMKG (`https://data.bmkg.go.id`) dengan wajib mencantumkan BMKG sebagai sumber data.
- **Penggunaan:** Peringatan Dini Cuaca Ekstrem (Nowcast RSS & CAP 1.2 XML) lintas provinsi Indonesia yang diparse memakai `fast-xml-parser` (`processEntities: false`, anti-XXE) dan di-cache minimal 10 menit, plus dukungan opsional prakiraan cuaca desa (`adm4`) dengan fallback `null` aman.
- **Label UI terpisah:** `"Sumber Peringatan Cuaca: BMKG"`.

### Referensi Kode Wilayah Kemendagri (`emsifa/api-wilayah-indonesia`)
- **Sumber & Lisensi:** `https://github.com/emsifa/api-wilayah-indonesia` (**MIT License**, merujuk kode wilayah administratif Kementerian Dalam Negeri RI).
- **Penggunaan:** Pemetaan statis kode desa `adm4` untuk 10 desa Koridor Semeru (Pronojiwo, Supiturang, Oro-Oro Ombo, Tempursari, Sumberwuluh, Jugosari, Penanggal, Candipuro, Pasirian, Pasrujambe) di antarmuka Mode Warga.

### Catatan Evaluasi Sumber Eksternal yang Tidak Dipaksakan Live
1. **SIGI-PU Kementerian PU (`https://sigi.pu.go.id/serverpu/rest/services`):** uji konektivitas menunjukkan layanan `IGTPUPR` & `jembatan_gantung2` tidak dapat diakses publik tanpa otorisasi dan query `Map_Jalan_MIL1/MapServer/141/query?f=geojson` mengalami timeout (>4,5 detik). Demi keandalan online & Docker offline, LokaSiaga tidak memaksakan live proxy SIGI-PU dan memakai dataset lokal OpenStreetMap nasional (SIGI-PU masuk roadmap kolaborasi resmi).
2. **PetaBencana.id:** sengaja tidak diintegrasikan agar fokus aplikasi tetap 100% pada 4 bencana geologi resmi PVMBG.

---

## 4. Lisensi Dependensi Open Source (`package.json`, Font & Build Scripts)

Seluruh stack runtime dan build LokaSiaga 100% open source (Pasal 9):

| Paket / Aset | Versi (`package.json`) | Lisensi | Fungsi Utama |
|---|---|---|---|
| `next` | `^16.5.1` | MIT | Framework full-stack App Router & Route Handlers |
| `react`, `react-dom` | `^19.3.1` | MIT | Library antarmuka pengguna |
| `maplibre-gl` | `^6.22.0` | BSD-3-Clause | Mesin peta interaktif 2D/3D (tanpa Mapbox token) |
| `drizzle-orm` | `^0.45.4` | Apache-2.0 | ORM PostgreSQL type-safe |
| `postgres` | `^4.3.0` | MIT | Driver PostgreSQL (`postgres.js`) |
| `zod` | `^4.6.7` | MIT | Validasi skema input API & konfigurasi ketat |
| `fast-xml-parser` | `^5.12.1` | MIT | Parser CAP 1.2 & RSS XML anti-XXE (`processEntities: false`) |
| `sharp` | `^0.35.6` | Apache-2.0 | Sanitasi & re-encode 5-guard foto bukti lapangan petugas |
| `jose` | `^6.3.1` | MIT | Signing & verifikasi JWT sesi petugas (`HttpOnly`) |
| `bcryptjs` | `^3.0.3` | MIT | Hashing kata sandi petugas |
| `dexie` | `^4.4.7` | Apache-2.0 | Penyimpanan IndexedDB lokal untuk mode offline |
| `qrcode` | `^1.5.4` | MIT | Generator QR Code SVG lokal (100% offline, tanpa API eksternal) pada Cetak Brief A4 |
| `lucide-react` | `^1.90.0` | ISC | Ikon vektor UI |
| `tailwindcss`, `@tailwindcss/postcss` | `^4.3.5` | MIT | Utilitas styling CSS |
| `typescript`, `tsx`, `vitest`, `drizzle-kit` *(dev)* | `^5.9` / `^4.23` / `^5.1` / `^0.31` | Apache-2.0 / MIT | Kompiler TypeScript, runner seed/script, unit & security testing, migrasi skema |
| Font `IBM Plex Sans` & `JetBrains Mono` *(self-hosted)* | Lokal `.woff2` | SIL OFL 1.1 | Tipografi UI & angka tabular bebas CDN eksternal |
| `networkx`, `httpx` *(Python pre-build)* | `scripts/build_data.py` | BSD-3-Clause | Pra-komputasi graf jalan & sentralitas aset vital lokal |
