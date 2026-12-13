# LICENSES & DATA ATTRIBUTIONS — LokaSiaga

Dokumen ini mencatat seluruh lisensi perangkat lunak open source dan atribusi sumber data eksternal yang digunakan oleh **LokaSiaga** (MAGMA API Hackathon 2026) sebagai kepatuhan penuh terhadap Pasal 8 dan Pasal 9 ketentuan hackathon.

---

## 1. Sumber Data Geologi Resmi (Utama)

### MAGMA Indonesia — PVMBG, Badan Geologi, Kementerian ESDM RI
- **Sumber resmi:** `https://vsi.esdm.go.id/data` & `https://magma.esdm.go.id`
- **Cakupan data:** 4 Bencana Geologi Nasional Indonesia (Gunung Api, Gempa Bumi, Tsunami, dan Gerakan Tanah / Longsor).
- **Endpoint resmi yang digunakan (seluruhnya server-side cached, patuh rate-limit 60 req/menit & 5.000 req/hari):**
  - Autentikasi stakeholder: `POST /api/login/stakeholder` (penguncian atomik PostgreSQL, maks 1×/jam).
  - Sinkronisasi berkala 5 menit (via `pg_cron` → `POST /api/cron/sync-magma`):
    - `/api/v2/volcano/list/status-date`, `/api/v2/volcano/var`, `/api/v2/volcano/ven/latest`, `/api/v2/volcano/vona/latest`
    - `/api/v2/volcano/visual`, `/api/v2/volcano/helicorder`
    - `/api/v2/earthquake-tsunami/latest`, `/api/v2/earthquake-tsunami`
    - `/api/v2/ground-movement/latest`, `/api/v2/ground-movement`
    - `/api/v2/home/esdm`, `/api/v2/geohazard-dashboard/gunung-api`, `/api/v2/geohazard-dashboard/statistics`, `/api/v2/geohazard-dashboard/rektek`
    - `/api/v2/press-release`, `/api/public/cap/feed`
  - Permintaan *on-demand* dengan cache server (TIDAK dimasukkan ke cron 5 menit):
    - `/api/v2/area/provinces`, `/api/v2/area/cities`, `/api/v2/area/districts` (cache minimal **24 jam**)
    - `/api/v2/ground-movement/filter`, `/api/v2/earthquake-tsunami/filter` (cache 10 menit + fallback cache lokal)
    - `/api/v2/volcano/visual/:id/detail`, `/api/v2/volcano/helicorder/:scnl/detail` (cache 15 menit + proxy gambar server-side)
    - `/api/public/cap/vona/latest/:smithsonianId`, `/api/public/cap/vona/:noticeNumber`, `/api/public/cap/ven/:uuid` (parsing XML anti-XXE `processEntities: false`)
    - `/api/public/geohazard/my-location` (pre-build `scripts/build_data.py` + server grid cache 0,02° via `/api/geohazard/check-location` & `/api/public/zone-check`)
    - `/api/public/geohazard/map-layer/wms` (`GetMap`, `GetLegendGraphic`, `GetFeatureInfo`)
- **Ketentuan kepatuhan (Pasal 8):**
  - Seluruh teks status, tingkat aktivitas, dan rekomendasi PVMBG ditampilkan **utuh (verbatim)** dengan 0% AI/LLM di runtime.
  - Atribusi `"MAGMA Indonesia, PVMBG"`, waktu rilis (`released_at`), waktu pengambilan (`fetched_at`), indikator stale (`> 15 menit`), dan penyangkalan *"Bukan kanal peringatan resmi PVMBG. Rujuk magma.esdm.go.id untuk informasi resmi."* ditampilkan di Layar Posko, Layar Publik Warga, dan Cetak Brief 1 Halaman A4.
  - Tidak menggunakan logo PVMBG, Badan Geologi, maupun Kementerian ESDM.

---

## 2. Sumber Data Eksternal Pendukung (Label Sumber Terpisah)

### Open-Meteo Weather & Air Quality API
- **Host resmi:** `https://api.open-meteo.com`, `https://air-quality-api.open-meteo.com`
- **Lisensi:** **Creative Commons Attribution 4.0 International (CC BY 4.0)** — `https://open-meteo.com/en/terms`
- **Penggunaan:** Konteks curah hujan (pemicu lahar/longsor), kecepatan & arah angin (sebaran abu), serta kualitas udara (`PM2.5`, `PM10`) secara dinamis sesuai koordinat hotspot aktif (`/api/weather/context`, cache 15 menit per grid 0,05° + fallback aman).
- **Label UI terpisah:** `"Sumber Konteks Cuaca & Udara: Open-Meteo (CC BY 4.0)"`.

### Data Terbuka BMKG (Badan Meteorologi, Klimatologi, dan Geofisika)
- **Host resmi:** `https://www.bmkg.go.id/alerts/nowcast/id`, `https://api.bmkg.go.id/publik/prakiraan-cuaca`
- **Lisensi / Ketentuan:** Data Terbuka BMKG (`https://data.bmkg.go.id`) dengan wajib mencantumkan BMKG sebagai sumber data.
- **Penggunaan:** Peringatan Dini Cuaca Ekstrem (Nowcast RSS & CAP 1.2 XML) lintas provinsi Indonesia yang diparse dengan `fast-xml-parser` (`processEntities: false`, anti-XXE) dan di-cache minimal 10 menit, serta dukungan opsional prakiraan cuaca per kode desa Kemendagri (`adm4`) dengan fallback offline aman.
- **Label UI terpisah:** `"Sumber Peringatan Cuaca: BMKG"`.

### OpenStreetMap (OSM) & Project OSRM
- **Host resmi:** `https://tile.openstreetmap.org`, `https://router.project-osrm.org/route/v1/driving` (server-side proxy `/api/route/national`), serta pre-build Overpass API saat build data (`scripts/fetch-hotspot-facilities.mjs`, `scripts/fetch-national-road-geometries.ts`).
- **Lisensi:** **Open Database License (ODbL 1.0)** — `https://www.openstreetmap.org/copyright` (OSRM: BSD-2-Clause).
- **Penggunaan:**
  - Peta dasar (*basemap* raster OSM), geometri jalan nyata 48 wilayah nasional (`data/national-road-geometries.json`), dan fasilitas vital sekitar hotspot MAGMA (`data/national-hotspot-facilities.json`).
  - Perhitungan rute jalan nasional di luar Koridor Semeru melalui `/api/route/national` (cache 15 menit, timeout 4,5 detik, fallback otomatis ke estimasi jarak lurus Haversine saat offline). Koridor Semeru tetap menggunakan graf lokal Dijkstra (`data/semeru_graph.json`) agar 100% berjalan offline termasuk fitur blokir jembatan & simulasi What-If.
- **Label UI terpisah:** `"OpenStreetMap / OSRM (ODbL 1.0)"`.

### Referensi Kode Wilayah Kemendagri (`emsifa/api-wilayah-indonesia`)
- **Sumber:** `https://github.com/emsifa/api-wilayah-indonesia` (MIT License, merujuk kode wilayah administratif Kementerian Dalam Negeri RI).
- **Penggunaan:** Pemetaan statis kode desa `adm4` pada pilihan desa Koridor Semeru (Pronojiwo, Supiturang, Oro-Oro Ombo, Tempursari, Sumberwuluh, Jugosari, Penanggal, Candipuro, Pasirian, Pasrujambe) di antarmuka Mode Warga.

### Catatan Evaluasi Sumber Eksternal yang Tidak Dipaksakan Live
1. **SIGI-PU Kementerian PU (`https://sigi.pu.go.id/serverpu/rest/services`):**
   - Dilakukan uji konektivitas langsung pada endpoint ArcGIS REST `sigi.pu.go.id`: layanan `IGTPUPR` dan `jembatan_gantung2` tidak dapat diakses publik tanpa otorisasi, sedangkan query spasial `Map_Jalan_MIL1/MapServer/141/query?f=geojson` mengalami *timeout* (> 4,5 detik) dan hanya mencakup sebagian ruas Pulau Jawa.
   - Demi keandalan demo online & Docker offline, LokaSiaga **tidak memaksakan live proxy ke SIGI-PU** dan memakai data infrastruktur lokal pre-built berbasis OpenStreetMap (`data/semeru_assets.json` & `data/national-hotspot-facilities.json`) untuk seluruh Indonesia.
2. **PetaBencana.id:**
   - Sengaja **tidak diintegrasikan** agar fokus aplikasi tetap 100% pada 4 bencana geologi resmi PVMBG (Gunung Api, Gempa Bumi, Tsunami, dan Gerakan Tanah).

---

## 3. Lisensi Dependensi Open Source (Runtime & Build)

Seluruh stack runtime LokaSiaga 100% open source (Pasal 9):

| Paket | Lisensi | Fungsi Utama |
|---|---|---|
| `next`, `react`, `react-dom` | MIT | Framework full-stack Next.js App Router & UI |
| `maplibre-gl` | BSD-3-Clause | Mesin peta vektor/raster interaktif 2D & 3D (open source, tanpa Mapbox token) |
| `drizzle-orm`, `pg` | Apache-2.0 / MIT | ORM & driver PostgreSQL |
| `zod` | MIT | Validasi skema input API ketat |
| `fast-xml-parser` | MIT | Parser CAP 1.2 & RSS XML anti-XXE (`processEntities: false`) |
| `sharp` | Apache-2.0 | Re-encode & sanitasi 5-guard foto bukti lapangan petugas |
| `jose`, `bcryptjs` | MIT | Autentikasi JWT cookie `HttpOnly` & hashing kata sandi petugas |
| `dexie` | Apache-2.0 | Penyimpanan IndexedDB lokal untuk mode offline |
| `lucide-react` | ISC | Ikon vektor antarmuka |
| `tailwindcss` | MIT | Styling utilitas CSS |
| `vitest` | MIT | Pengujian otomatis unit & keamanan |
| `networkx`, `httpx` (Python build script) | BSD-3-Clause | Pra-komputasi graf jalan & sentralitas aset vital lokal (`scripts/build_data.py`) |
