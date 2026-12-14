# YudhaPanel

Panel kontrol server Ubuntu/Debian berbasis Node.js (Express + WebSocket) yang ringan untuk mengelola website PHP & Node.js, Nginx, SSL, MariaDB, File Manager, Terminal SSH, Backup, dan Monitoring Server dalam satu antarmuka.

---

## Instalasi Cepat (1 Baris)

Jalankan perintah berikut sebagai `root` (atau menggunakan `sudo`) di server Ubuntu/Debian yang masih bersih:

```bash
curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash
```

> **Ingin memakai domain pendek sendiri** (misalnya `curl -fsSL https://get.yudhapanel.my.id | sudo bash`)?
> Cukup arahkan subdomain tersebut ke GitHub Raw via Cloudflare Redirect Rule atau Nginx `return 302 https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh;`.

### Apa saja yang otomatis terpasang?
1. **Paket Dasar & Web Server**: `nginx`, `mariadb-server`, `certbot`, `python3-certbot-nginx`, `git`, `unzip`.
2. **Multi-Versi PHP (`8.0` – `8.5`)**: PHP-FPM & CLI beserta ekstensi umum (`mysql`, `mbstring`, `xml`, `curl`, `zip`, `gd`, `intl`, `bcmath`) tanpa folder/vhost default `/var/www/html`.
3. **NVM & Multi-Versi Node.js (`16`, `18`, `20`, `22`, `23`, `24`) + PM2**: Terpasang global dengan Node 22 sebagai default.
4. **phpMyAdmin**: Otomatis diunduh ke `/var/www/phpmyadmin`.
5. **YudhaPanel Service**: Di-clone ke `/opt/yudha-panel`, file `.env` dibuat otomatis dengan `SESSION_SECRET` acak, lalu dijalankan permanen via `pm2` + `pm2 startup`.

---

## Instalasi Manual

Jika ingin meng-clone repository secara manual terlebih dahulu:

```bash
git clone https://github.com/Yudhass/PanelYudhas.git /opt/yudha-panel
cd /opt/yudha-panel
sudo bash install.sh
```

---

## Persyaratan Sistem

- **OS**: Ubuntu 20.04 / 22.04 / 24.04 LTS atau Debian 11 / 12 (arsitektur `x86_64` / `arm64`).
- **Akses**: Root (`sudo`).
- **Port Default Panel**: `8888` (dapat diubah melalui menu **Pengaturan Panel** atau file `.env`).

---

## Fitur Utama (v1.11.0)

### Workspace & Monitoring
- **Dashboard & Monitor Real-Time**: Grafik CPU, RAM, Swap, Disk, Network I/O, trafik harian per projek (Nginx access log), serta **Status Uptime Domain** (indikator hijau/merah tiap beberapa menit).
- **Penganalisa Disk**: Memindai 10 folder terbesar di server untuk menemukan penyebab disk penuh.
- **File Manager & Kotak Sampah (`.trash`)**:
  - Editor kode, upload/ekstrak ZIP, `chmod`/`chown`, serta deep-link langsung dari Detail Projek.
  - Hapus biasa memindahkan file ke `trash://` (dibersihkan otomatis setelah 7 hari) atau pilih **Hapus Permanen**.
  - Perlindungan path kritis (`/`, `/etc`, `/var/www`, `/root`, dll.) agar tidak terhapus atau ter-`chmod` rekursif lewat UI.
- **Terminal & SSH**: Terminal interaktif berbasis `xterm.js` + `node-pty` langsung di browser.
- **Command Palette (`Ctrl+K`)**: Lompat cepat ke halaman, site Nginx, atau aplikasi Node.js.

### Manajemen Website & Runtime
- **Projek PHP**: Multi-versi PHP (8.0–8.5) per website, editor `php.ini`, kontrol service PHP-FPM, editor `.env`, dan **Catatan Projek**.
- **Projek Node.js (PM2)**:
  - Menjalankan entry file, script `package.json` (`npm run ...`), atau custom command.
  - Pengaturan versi Node.js per aplikasi, batas memori auto-restart (`max_memory_restart`), live log SSE, dan **Catatan Projek**.
  - **Deploy dari Git**: Tombol **Pull & Restart** (`git pull`, `npm install`, `pm2 restart`) serta **GitHub Webhook** auto-deploy.
- **Nginx & SSL**:
  - **Wizard Buat Website**: Buat folder, vhost Nginx, database MariaDB opsional, dan SSL dalam satu form.
  - **Template Vhost**: Preset siap pakai untuk Laravel, WordPress, SPA Statis, dan Reverse Proxy Node.js (gzip, cache aset, security headers).
  - **SSL Satu Klik**: Aktivasi HTTPS gratis via Certbot (Let's Encrypt) beserta auto-renewal.

### Database, Backup & Keamanan
- **MariaDB & phpMyAdmin**: Kelola database, user, hak akses granular, import/export `.sql`, dan query runner. Penghapusan database dilindungi **auto-backup `.sql` sebelum `DROP DATABASE`** dan konfirmasi ketik nama database.
- **Backup Terjadwal**: Backup Source Code & Database otomatis (harian/mingguan) dengan retensi (simpan N backup terakhir) dan dukungan upload ke cloud via `rclone`.
- **Telegram Bot & Alerting**:
  - Notifikasi otomatis jika Disk/RAM melebihi ambang batas atau Nginx/MariaDB/PM2 mati.
  - **Lupa Password Admin**: Reset password admin melalui kode OTP yang dikirim ke Telegram.
  - **Riwayat Login**: Mencatat IP dan waktu login serta mengirim alert saat ada login dari IP baru.
- **Audit Log & Rotasi Log**: Catatan aktivitas penting (`audit-log.jsonl`), pembersihan/rotasi log Nginx & PM2, dan **Pembuat Swap 1-Klik** (`/swapfile`).
- **Cron Jobs & Pengaturan**: Penjadwal cron visual lengkap dengan tombol **Jalankan sekarang** + output terakhir, Firewall UFW, **Ekspor/Impor Pengaturan Panel (`.json`)**, serta halaman **Apa yang baru (`/changelog`)**.

---

## Perintah Pengelolaan & Update

### Cek Status & Log Panel
```bash
pm2 status yudha-panel
pm2 logs yudha-panel --lines 100
```

### Restart Panel
```bash
pm2 restart yudha-panel
```

### Update YudhaPanel ke Versi Terbaru
```bash
cd /opt/yudha-panel
git pull origin main
npm install --omit=dev
pm2 restart yudha-panel
```

### Uninstall Panel
```bash
pm2 delete yudha-panel && pm2 save
rm -rf /opt/yudha-panel
```

---

## Konfigurasi `.env`

File konfigurasi berada di `/opt/yudha-panel/.env` (juga dapat diedit langsung dari menu **Pengaturan Panel**):

| Variabel | Default | Keterangan |
| :--- | :--- | :--- |
| `PORT` | `8888` | Port web YudhaPanel |
| `BIND_HOST` | `0.0.0.0` | IP bind (`127.0.0.1` jika diakses lewat reverse proxy/tunnel) |
| `TRUST_PROXY` | `false` | Set `true` jika berada di belakang Nginx SSL / Cloudflare Tunnel |
| `SESSION_SECRET` | *(acak)* | Kunci enkripsi sesi login |
| `DEFAULT_FILE_ROOT` | `/var/www` | Direktori awal File Manager |
| `DB_HOST` / `DB_PORT` | `127.0.0.1` / `3306` | Koneksi MariaDB |
| `DB_SOCKET` | `/run/mysqld/mysqld.sock` | Socket lokal MariaDB |
| `DB_ROOT_USER` / `DB_ROOT_PASS` | `root` / *(kosong)* | Kredensial root MariaDB |

---

## Catatan Keamanan Awal
1. Segera buka `http://<IP-SERVER>:8888` setelah instalasi untuk membuat akun **Super Admin** pertama kali.
2. Aktifkan **Firewall (UFW)** di menu **Pengaturan Panel -> Port & Firewall** atau arahkan panel melalui Reverse Proxy HTTPS / Cloudflare Tunnel dengan `BIND_HOST=127.0.0.1`.
3. Konfigurasikan **Bot Telegram** di menu **Pengaturan Panel -> Notifikasi & Telegram** untuk mengaktifkan alert server dan fitur OTP lupa password.