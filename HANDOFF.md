## Shift Handoff - 11 Desember 2026, 15:47 WIB - Orang 1
- **Sprint & Branch:** Sprint 0 (`main`, perubahan lokal; belum commit atau push).
- **Sudah Selesai & Lulus Uji:** `AGENTS.md` disalin persis dari Bagian 1. Next.js App Router, TypeScript, Tailwind CSS v4, dan semua dependensi Sprint 0 terpasang dengan `package-lock.json`. `.gitignore`, `.dockerignore`, `.env.example`, `next.config.ts`, `Dockerfile`, `docker-compose.yml`, `drizzle.config.ts`, dan `src/db/{index,schema}.ts` siap. `npm test` (1 uji skema), `npm run build`, `docker compose up -d db`, dan `npx drizzle-kit push` lulus; 9 tabel terbuat, dan kueri melalui `@/db` berhasil. Build Docker standalone melayani `/` dengan HTTP 200 dan header keamanan sesuai playbook. `npm audit --omit=dev` bersih.
- **Belum Selesai / Titik Berhenti:** Berhenti pada fondasi Sprint 0; belum ada capture fixture, client MAGMA/Open-Meteo, atau Route Handlers. Audit lengkap menemukan kerentanan tingkat moderate pada rantai dev dependency `drizzle-kit`/`esbuild`; hardening belum dilakukan. Kredensial bawaan Compose hanya untuk pengembangan lokal, bukan deploy.
- **Temuan Penting API/Data:** Belum ada panggilan API eksternal; `data/fixtures/` masih kosong. PostgreSQL lokal memakai port `5432`. `drizzle.config.ts` membaca `DATABASE_URL` dari `.env.local`; runtime mengekspor `db` dari `@/db` dengan prepared statements dinonaktifkan untuk Supabase Transaction Pooler.
- **Langkah Pertama Shift Berikutnya:** Orang 2: baca `AGENTS.md`, siapkan `.env.local` dari `.env.example` dengan kredensial MAGMA resmi, lalu mulai `scripts/capture_fixtures.ts` sesuai Sprint 1.

## Shift Handoff - 11 Desember 2026 - Orang 2
- **Sprint & Branch:** Sprint 1 (`main`, perubahan lokal).
- **Sudah Selesai & Lulus Uji:** Script capture, client MAGMA/CAP, cache dan delta PostgreSQL, Open-Meteo, proxy media, serta empat route handler Sprint 1. Tujuh tes MAGMA dan tes skema lulus. Build produksi lulus. Uji HTTP lokal memverifikasi autentikasi cron, validasi input, metadata, dan respons ketika cache/database tidak tersedia. Uji integrasi di PostgreSQL sementara dengan respons upstream mock memverifikasi satu login untuk tiga permintaan paralel, cache semua feed runtime, pencegahan delta duplikat, dan cache Open-Meteo 15 menit.
- **Belum Selesai / Titik Berhenti:** Fixture asli dan sinkronisasi live belum diverifikasi karena `.env.local` belum tersedia. PostgreSQL di port 5432 menolak kredensial contoh. Docker Desktop Linux Engine belum aktif. Perubahan belum di-push.
- **Temuan Penting API/Data:** Capture mengambil respons GET yang dapat dijadikan fixture termasuk CAP dan WMS. Respons login tidak disimpan karena mengandung token. Endpoint `my-location` dikhususkan untuk `scripts/build_data.py` sesuai AGENTS.md.
- **Langkah Pertama Shift Berikutnya:** Lengkapi `MAGMA_APP_ID`, `MAGMA_SECRET_KEY`, `DATABASE_URL`, dan `CRON_SECRET` di `.env.local`, lalu jalankan capture dan verifikasi sinkronisasi serta proxy terhadap data asli sebelum oper ke Orang 3.

### Pembaruan verifikasi live Sprint 1
- Kredensial MAGMA tim tersedia melalui file lingkungan yang diabaikan Git. Verifikasi memakai PostgreSQL lokal terisolasi, dengan konfigurasi database terpisah dari file lingkungan tim.
- Feed CAP dan katalog layer peta publik berhasil ditangkap dari MAGMA. Login 11 Desember 2026 pukul 20:18:38 WIB tidak menghasilkan token yang dapat digunakan. Percobaan tercatat di PostgreSQL agar batas satu login per jam tetap berlaku. Fixture terautentikasi, sinkronisasi live, serta push ke main masih menunggu.
- Open-Meteo Weather dan Air Quality berhasil diambil secara live dan tersimpan di PostgreSQL; baris cache diverifikasi lagi setelah database dinyalakan ulang. Script capture sekarang menutup koneksi PostgreSQL secara normal.
- Sinkronisasi publik CAP tetap berjalan ketika login MAGMA belum tersedia. Uji live menarik CAP tanpa kredensial dan memverifikasi hasilnya di PostgreSQL.

### Verifikasi akhir Sprint 1
- Skema Drizzle berhasil diterapkan ke PostgreSQL Supabase. Token yang disimpan tim digunakan kembali tanpa login baru. Entri impor belum memiliki waktu kedaluwarsa, jadi masa berlaku token perlu diperbarui oleh tim apabila MAGMA mulai menolaknya.
- Seluruh 12 fixture berhasil ditangkap. Uji integrasi live menghasilkan HTTP 200 pada sinkronisasi (11 feed MAGMA serta Open-Meteo), overview, health, proxy CCTV, dan proxy helicorder. Katalog layer peta saat penangkapan memuat daftar layer kosong.
- Oper ke Orang 3 untuk Sprint 2 sesuai Estafet PDF. Gunakan fixture di data/fixtures. Endpoint my-location tetap dijalankan melalui build_data.py.
