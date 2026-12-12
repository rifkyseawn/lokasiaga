# Sprint 5: Alur Posko, Petugas, dan Warga

Pertahankan peta, panel 62/38, bottom sheet, font lokal dan atribusi Sprint 4. Page merangkai mode dan peta; panel mengelola interaksi masing-masing. Gunakan API same-origin yang tersedia, tanpa perubahan skema, seed, atau mesin rute.

- Posko: pertahankan prioritas dan inspektor; tambah observasi (teks PVMBG verbatim, timestamp dan cache per feed, Delta, CCTV/Helicorder melalui proxy, checklist Rektek) dan empat What-If dengan hasil terpisah dan banner kuning.
- Petugas: sesi UI hanya setelah respons login; logout, perubahan status/catatan/foto, dan tombol reset satu klik. Kirim CSRF untuk mutasi; aplikasi server tetap memutuskan apakah reset tersedia. Segarkan data dan invalidasi rute setelah mutasi berhasil.
- Warga: GPS opt-in dengan pembersihan watcher dan pemeriksaan zona same-origin; hasil di luar cakupan tidak menyatakan aman. Hanya hasil request aktif yang dapat mengganti peta. Permintaan pengalihan dan pengiriman sinyal warga punya hasil terpisah. Sinyal bukan verifikasi penutupan. Simpan Rute Offline tampil belum aktif sampai Sprint 6.

Verifikasi: tes regresi, produksi build, browser desktop dan 390x844 pada database demo terisolasi. Jalur yang sudah diblokir bukan bukti pengalihan baru. Serahkan hasil dan batas verifikasi melalui HANDOFF.md.
