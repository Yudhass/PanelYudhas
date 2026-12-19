# YudhaPanel

Panel kontrol server Ubuntu/Debian berbasis **Node.js (Express + WebSocket)** yang ringan, modern, dan self-hosted untuk mengelola website PHP, Node.js & Python, Nginx, SSL, MariaDB, File Manager, Terminal SSH, Backup Terjadwal, Cloudflare Tunnel, Cloudflare Turnstile, Scanner Malware, serta Monitoring Server dalam satu antarmuka.

---

## Instalasi Cepat (1 Baris dari GitHub)

Jalankan perintah berikut sebagai `root` (atau dengan `sudo`) di server **Ubuntu 20.04 / 22.04 / 24.04** atau **Debian 11 / 12**:

```bash
curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash
```

### Instalasi dengan Opsi Kustom

Anda bisa menambahkan flag lewat `bash -s --`:

```bash
# Contoh: ganti port panel ke 9090
curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash -s -- --port 9090

# Contoh: lewati instalasi multi-PHP & phpMyAdmin (hanya Node.js + Nginx + MariaDB)
curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash -s -- --skip-php --skip-pma
```

| Opsi Installer | Keterangan | Default |
| :--- | :--- | :--- |
| `--repo <url>` | URL repository Git sumber | `https://github.com/Yudhass/PanelYudhas.git` |
| `--branch <nama>` | Branch Git yang di-clone | `main` |
| `--dir <path>` | Direktori instalasi panel | `/opt/yudha-panel` |
| `--port <port>` | Port web YudhaPanel | `8888` |
| `--skip-php` | Lewati instalasi multi-versi PHP (`8.0` – `8.5`) | Tidak dilewati |
| `--skip-node` | Hanya pasang Node.js `v22` + PM2 (tanpa `16/18/20/23/24`) | Pasang semua |
| `--skip-pma` | Lewati unduhan phpMyAdmin | Tidak dilewati |
| `--update` | Tarik pembaruan dari GitHub & restart PM2 | — |
| `--uninstall` | Hentikan & hapus service PM2 + CLI `yudhapanel` | — |

---

## Cara Membuat Short URL ala `get.garudapanel.my.id`

Jika ingin pengguna cukup menjalankan perintah singkat seperti:

```bash
curl -fsSL https://get.yudhapanel.my.id | sudo bash
```

Anda cukup mengarahkan subdomain `get.yudhapanel.my.id` ke file `install.sh` di GitHub menggunakan salah satu cara berikut:

1. **Cloudflare Redirect Rule** *(paling praktis)*:
   - Pastikan subdomain `get` di DNS Cloudflare berstatus **Proxied (awan oranye)**.
   - Buat **Redirect Rule** untuk `Hostname equals get.yudhapanel.my.id` → **Static Redirect `302`** ke:
     `https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh`
   - Karena `curl -fsSL` memakai flag `-L` (follow redirect), `curl` otomatis mengunduh dan mengeksekusi script dari GitHub.
2. **Nginx Redirect** (jika memakai VPS sendiri untuk domain `get.*`):
   ```nginx
   server {
       listen 80;
       listen 443 ssl;
       server_name get.yudhapanel.my.id;
       return 302 https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh;
   }
   ```

---

## Instalasi Manual

Jika ingin meng-clone repository secara manual terlebih dahulu:

```bash
git clone https://github.com/Yudhass/PanelYudhas.git /opt/yudha-panel
cd /opt/yudha-panel
sudo bash install.sh
```

---

## Apa Saja yang Otomatis Terpasang?

1. **Paket Sistem & Web Server**: `nginx`, `mariadb-server`, `certbot`, `python3-certbot-nginx`, `ufw`, `git`, `unzip`, `openssl`, `build-essential`, `python3`.
2. **Multi-Versi PHP (`8.0` – `8.5`)**: PHP-FPM & CLI beserta ekstensi umum (`mysql`, `mbstring`, `xml`, `curl`, `zip`, `gd`, `intl`, `bcmath`, `sqlite3`, `readline`) tanpa folder/vhost default `/var/www/html`.
3. **NVM & Multi-Versi Node.js (`16`, `18`, `20`, `22`, `23`, `24`) + PM2**: Terpasang global dengan Node `v22` sebagai default.
4. **phpMyAdmin**: Otomatis diunduh ke `/var/www/phpmyadmin`.
5. **YudhaPanel Service & CLI**: Di-clone ke `/opt/yudha-panel`, `.env` dibuat otomatis dengan `SESSION_SECRET` acak, dijalankan permanen via `pm2` (`yudha-panel`) + `pm2 startup`, serta tersedia perintah CLI `yudhapanel`.

---

## Persyaratan Sistem

- **OS**: Ubuntu 20.04 / 22.04 / 24.04 LTS atau Debian 11 / 12 (`x86_64` / `arm64`).
- **Akses**: Root (`sudo`).
- **Port Default**: `8888` (dapat diubah via `--port`, menu **Pengaturan Panel**, atau file `.env`).

---

## Fitur Utama (v1.12.0)

### Workspace & Monitoring
- **Dashboard & Monitor Real-Time**: Grafik CPU, RAM, Swap, Disk, Network I/O, trafik harian per projek (Nginx access log), serta **Status Uptime Domain** berkala.
- **Penganalisa Disk & Swap 1-Klik**: Pindai 10 folder terbesar di server dan buat `/swapfile` langsung dari UI.
- **File Manager & Kotak Sampah (`.trash`)**:
  - Editor kode, upload/ekstrak ZIP, `chmod`/`chown`, dan deep-link langsung dari Detail Projek.
  - Hapus biasa memindahkan file ke `trash://` (dibersihkan otomatis setelah 7 hari) atau pilih **Hapus Permanen**.
  - Perlindungan path kritis (`/`, `/etc`, `/var/www`, `/root`, dll.) dari penghapusan atau `chmod` rekursif.
- **Terminal & SSH**: Terminal interaktif berbasis `xterm.js` + `node-pty` langsung di browser (lokal maupun SSH remote).
- **Command Palette (`Ctrl+K`)**: Navigasi cepat ke halaman panel, site Nginx, maupun aplikasi Node.js.

### Manajemen Website & Runtime
- **Projek PHP**: Multi-versi PHP (`8.0`–`8.5`) per website, editor `php.ini`, kontrol service PHP-FPM, editor `.env`, dan **Catatan Projek**.
- **Projek Node.js (PM2)**:
  - Menjalankan entry file, script `package.json` (`npm run ...`), atau custom command.
  - Pengaturan versi Node.js per aplikasi, batas memori auto-restart (`max_memory_restart`), live log SSE, dan **Catatan Projek**.
  - **Deploy dari Git**: Tombol **Pull & Restart** (`git pull`, `npm install`, `pm2 restart`) serta **GitHub Webhook** auto-deploy.
- **Projek Python (PM2)**:
  - Menjalankan script Python biasa, bot, maupun framework apa pun (FastAPI, Django, Flask, Streamlit, Gradio, atau custom command seperti `uvicorn`, `gunicorn`, `daphne`, `celery`).
  - Deteksi otomatis entry file/framework, pembuatan `.venv`, instalasi `requirements.txt` streaming (SSE), editor `.env`, manajemen paket `pip`, dan live log stdout/stderr.
- **Python Manager**:
  - Installer runtime Python versi stabil (**3.10.22** – **3.15.3**) via **`uv`** (prebuilt cepat, default), **`apt`** (deadsnakes), atau **`pyenv`** (source).
  - Pengaturan CLI default, uninstall runtime terkelola, serta manajemen paket `pip` global.
- **Nginx & SSL**:
  - **Wizard Buat Website**: Buat folder, vhost Nginx, database MariaDB opsional, dan SSL dalam satu form.
  - **Template Vhost**: Preset siap pakai untuk Laravel, WordPress, SPA Statis, dan Reverse Proxy Node.js (gzip, cache aset, security headers).
  - **SSL Satu Klik**: Aktivasi HTTPS gratis via Certbot (Let's Encrypt) beserta auto-renewal.
- **Cloudflare Tunnel**: Kelola instalasi dan status `cloudflared` langsung dari panel.

### Database, Backup & Keamanan
- **MariaDB & phpMyAdmin**: Kelola database, user, hak akses granular, import/export `.sql`, dan query runner. Penghapusan database dilindungi **auto-backup `.sql` sebelum `DROP DATABASE`** dan konfirmasi ketik nama database.
- **Backup Terjadwal**: Backup Source Code & Database otomatis (harian/mingguan) dengan retensi (simpan N backup terakhir) dan dukungan upload ke cloud via `rclone`.
- **Telegram Bot & Alerting**:
  - Notifikasi otomatis jika Disk/RAM melebihi ambang batas atau Nginx/MariaDB/PM2 mati.
  - **Lupa Password Admin**: Reset password admin melalui kode OTP yang dikirim ke Telegram.
  - **Riwayat Login**: Mencatat IP dan waktu login serta mengirim alert saat ada login dari IP baru.
- **Audit Log, Cron Jobs & Pengaturan**: Catatan aktivitas (`audit-log.jsonl`), rotasi log Nginx & PM2, penjadwal cron visual dengan tombol **Jalankan sekarang**, Firewall UFW, **Ekspor/Impor Pengaturan Panel (`.json`)**, serta halaman **Apa yang baru (`/changelog`)**.

---

## Perintah Pengelolaan (CLI `yudhapanel`)

Setelah instalasi selesai, Anda dapat menggunakan perintah singkat `yudhapanel` di terminal server:

```bash
yudhapanel status    # Cek status service PM2 YudhaPanel
yudhapanel logs      # Lihat log live (default 100 baris terakhir)
yudhapanel restart   # Restart YudhaPanel
yudhapanel update    # Pull versi terbaru dari GitHub & restart
yudhapanel info      # Tampilkan URL akses & direktori instalasi
```

Atau menggunakan PM2 secara langsung:

```bash
pm2 status yudha-panel
pm2 logs yudha-panel --lines 100
pm2 restart yudha-panel
```

### Update via One-Liner GitHub
```bash
curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash -s -- --update
```

### Uninstall Panel
```bash
curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash -s -- --uninstall
# Opsional, hapus seluruh folder panel:
sudo rm -rf /opt/yudha-panel
```

---

## Konfigurasi `.env`

File konfigurasi berada di `/opt/yudha-panel/.env` (juga dapat diedit langsung melalui menu **Pengaturan Panel**):

| Variabel | Default | Keterangan |
| :--- | :--- | :--- |
| `PORT` | `8888` | Port web YudhaPanel |
| `BIND_HOST` | `0.0.0.0` | IP bind (`127.0.0.1` jika diakses lewat reverse proxy/tunnel) |
| `TRUST_PROXY` | `false` | Set `true` jika berada di belakang Nginx SSL / Cloudflare Tunnel |
| `SESSION_SECRET` | *(acak)* | Kunci enkripsi sesi login |
| `DEFAULT_FILE_ROOT` | `/var/www` | Direktori awal File Manager |
| `NGINX_SITES_AVAILABLE` | `/etc/nginx/sites-available` | Direktori konfigurasi vhost Nginx |
| `NGINX_SITES_ENABLED` | `/etc/nginx/sites-enabled` | Direktori vhost Nginx aktif |
| `TURNSTILE_ENABLED` | `false` | Aktifkan verifikasi Cloudflare Turnstile di halaman login (`true`/`false`) |
| `TURNSTILE_SITE_KEY` | *(kosong)* | Site Key publik widget Cloudflare Turnstile |
| `TURNSTILE_SECRET_KEY` | *(kosong)* | Secret Key privat widget Cloudflare Turnstile |
| `PMA_DIR` | `/var/www/phpmyadmin` | Direktori instalasi phpMyAdmin |
| `DB_HOST` / `DB_PORT` | `127.0.0.1` / `3306` | Host & port MariaDB |
| `DB_SOCKET` | `/run/mysqld/mysqld.sock` | Socket lokal MariaDB |
| `DB_ROOT_USER` / `DB_ROOT_PASS` | `root` / *(kosong)* | Kredensial root MariaDB |

---

## Catatan Keamanan Awal

1. Segera buka `http://<IP-SERVER>:8888` setelah instalasi untuk login atau membuat/mengamankan akun **Super Admin**.
2. Aktifkan **Firewall (UFW)** melalui menu **Pengaturan Panel -> Port & Firewall**, atau arahkan panel melalui Reverse Proxy HTTPS / Cloudflare Tunnel dengan `BIND_HOST=127.0.0.1` dan `TRUST_PROXY=true`.
3. Konfigurasikan **Bot Telegram** di menu **Pengaturan Panel -> Notifikasi & Telegram** untuk mengaktifkan alert server, notifikasi login IP baru, dan OTP lupa password.
