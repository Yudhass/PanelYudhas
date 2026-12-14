# Changelog YudhaPanel

## v1.11.0 (2026-12-14)
### Fitur Baru, Keamanan & Perawatan Server
- **SSL Satu Klik & Template Vhost**: Tombol "Aktifkan HTTPS" via Certbot + auto-renewal, serta template Nginx untuk Laravel, WordPress, SPA Statis, dan Reverse Proxy Node.js (gzip, cache aset, security headers).
- **Wizard Buat Website**: Buat folder, vhost Nginx, database MariaDB opsional, dan SSL sekaligus dalam satu form.
- **Deploy dari Git**: Tombol "Pull & Restart" (`git pull`, `npm install`, `pm2 restart`) dan GitHub Webhook auto-deploy di Detail Projek Node.js.
- **Telegram Bot & Alerting**: Notifikasi otomatis Disk/RAM/Nginx/MariaDB/PM2 dan OTP reset password admin via Telegram.
- **Backup Terjadwal & Retensi**: Penjadwalan backup Source Code & Database otomatis, simpan N backup terakhir, serta dukungan upload cloud via `rclone`.
- **Audit Log & Command Palette**: Pencatatan aktivitas ke `audit-log.jsonl` dan navigasi cepat `Ctrl+K` ke halaman, site Nginx, maupun app Node.js.
- **Kotak Sampah (Trash) & Path Guard**: Hapus biasa masuk ke `trash://` dengan pembersihan otomatis 7 hari, atau pilih Hapus Permanen. Path kritis (`/`, `/etc`, `/var/www`, `/root`, dll.) diblokir dari hapus atau `chmod` rekursif.
- **Keamanan Database & Login**: Backup `.sql` otomatis sebelum `DROP DATABASE` + konfirmasi ketik nama database, serta Riwayat Login (IP & waktu) dengan alert Telegram jika ada login dari IP baru.
- **Perawatan Server**: Rotasi/bersihkan log Nginx & PM2 beserta indikator ukuran, Penganalisa Disk (10 folder terbesar), Pembuat Swap 1-klik (`/swapfile`), dan batas memori PM2 (`max_memory_restart`).
- **Kenyamanan & Installer**: Cek uptime domain berkala (titik hijau/merah di Dashboard), tombol **Jalankan sekarang** & output terakhir di Cron Jobs, Ekspor/Impor Pengaturan Panel (`.json`), Catatan per Project, halaman **Apa yang baru (`/changelog`)**, `install.sh` 1-baris dari GitHub, dan `README.md` lengkap.

## v1.10.0 (2026-12-14)
- **Detail & Pengaturan Projek Node.js**: Halaman detail lengkap untuk tiap aplikasi PM2 mencakup tab Proses & Runtime, Script `package.json` & Custom Command, Editor `.env`, ganti versi Node.js, serta live log SSE.
- **Perbaikan File Manager & Installer**: Penyelarasan tinggi container Isi Folder dan File Aktif, serta dukungan instalasi multi-versi PHP (`8.0–8.5`) dan Node.js (`16–24`) tanpa folder default di `install.sh`.

## v1.9.0 (2026-12-12)
- **Dashboard & Traffic Collector**: Halaman `/dashboard` dengan `lib/trafficCollector.js` untuk grafik trafik harian per projek (Luar vs Lokal), distribusi status HTTP, dan pengaturan retensi data trafik.
- **Peningkatan Monitor Server**: Pemantauan CPU, RAM, Disk, Network I/O, layanan aktif, dan Top Proses secara real-time.

## v1.8.0 (2026-12-11)
- **Sinkronisasi Server**: Pembersihan dan penyesuaian kode pada modul File Manager dan MariaDB sesuai kondisi server produksi.

## v1.7.0 (2026-12-11)
- **Backup, Cron & Log Viewer**: Penambahan halaman Backup Source Code (`/backup-sc`), Backup Database (`/backup-db`), Cron Jobs (`/cron`), dan Log Viewer Terpusat (`/logs`).
- **Peningkatan File Manager & MariaDB**: Penambahan fitur import/export `.sql` dan manajemen hak akses MariaDB.

## v1.6.0 (2026-12-11)
- **Pembaruan File Manager**: Penyempurnaan tampilan dan aksi pengelolaan file di `files.html`, `files.css`, `files.js`, dan `routes/files.js`.

## v1.5.0 (2026-12-11)
- **Update Stabilitas Server**: Perbaikan dari server pada modul autentikasi, MariaDB, Nginx, PM2, dan `server.js`.

## v1.4.0 (2026-12-11)
- **Pengaturan Panel & Keamanan**: Penambahan halaman `/settings` untuk konfigurasi `.env`, `SESSION_SECRET`, durasi sesi, IP Whitelist, anti brute-force login, `TRUST_PROXY`, `Secure Cookie`, dan kontrol Port & Firewall (UFW).

## v1.3.0 (2026-12-11)
- **Perbaikan UI Panel**: Penyempurnaan tema gelap (`theme.css`), halaman login (`login.html`), dan konsistensi layout di seluruh halaman panel.

## v1.2.0 (2026-12-11)
- **Monitor Server, Projek PHP & Branding**: Penambahan halaman `/monitor`, halaman `/php-projects`, serta pembaruan logo dan banner resmi YudhaPanel.

## v1.1.0 (2026-12-11)
- **Cloudflare Tunnel & phpMyAdmin**: Integrasi manajemen Cloudflare Tunnel (`/cloudflare`) dan peningkatan modul phpMyAdmin.

## v1.0.0 (2026-12-11)
- **Rilis Awal YudhaPanel**: Core server Express + WebSocket (`server.js`), File Manager, Nginx Virtual Host, MariaDB, phpMyAdmin, Node.js Manager (PM2), PHP Manager, Terminal & SSH, dan `install.sh`.
