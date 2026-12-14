# Changelog YudhaPanel

## v1.2.0 (2026-12-14)
### Fitur Baru & Keamanan
- **SSL Satu Klik & Template Vhost**: Tombol "Aktifkan HTTPS" via Certbot + auto-renewal, serta template Nginx untuk Laravel, WordPress, SPA Statis, dan Node.js Proxy (gzip, cache aset, security header).
- **Wizard Buat Website**: Buat folder, vhost Nginx, database MariaDB opsional, dan SSL sekaligus dalam satu form.
- **Deploy dari Git**: Tombol "Pull & Restart" dan GitHub Webhook auto-deploy di Detail Projek Node.js.
- **Telegram Bot & Alerting**: Notifikasi otomatis Disk/RAM/Nginx/MariaDB/PM2 dan OTP reset password admin via Telegram.
- **Kotak Sampah (Trash) File Manager**: Hapus biasa masuk ke `trash://` dengan pembersihan otomatis 7 hari, atau pilih Hapus Permanen. Path kritis (`/`, `/etc`, `/var/www`, `/root`) diblokir dari hapus/chmod rekursif.
- **Keamanan Database & Login**: Backup otomatis sebelum `DROP DATABASE` + konfirmasi ketik nama database, serta Riwayat Login dengan notifikasi IP baru.
- **Perawatan Server**: Rotasi/bersihkan log Nginx & PM2, Penganalisa Disk (10 folder terbesar), Pembuat Swap 1-klik, dan batas memori PM2 (`max_memory_restart`).
- **Kenyamanan**: Cek uptime domain (titik hijau/merah di Dashboard), tombol "Jalankan sekarang" & output terakhir di Cron Jobs, Ekspor/Impor Pengaturan Panel, Catatan per Project, Command Palette (`Ctrl+K`), dan halaman **Apa yang baru** ini.

## v1.1.0 (2026-12-12)
- **Detail & Pengaturan Projek Node.js**: Tampilan detail lengkap untuk setiap aplikasi PM2, termasuk script `package.json`, custom command, editor `.env`, ganti versi Node.js, dan live log SSE.
- **Dashboard & Monitor Trafik**: Halaman `/dashboard` dengan grafik trafik harian per projek & agregat serta dukungan PHP 8.0–8.5 dan Node.js 16–24 di `install.sh`.
