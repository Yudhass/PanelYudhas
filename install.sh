#!/usr/bin/env bash
# ==============================================================================
#  YudhaPanel One-Line GitHub Installer (Ubuntu / Debian)
#  Repository : https://github.com/Yudhass/PanelYudhas.git
#  Usage      : curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash
# ==============================================================================
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive

# --- Colors & Styling ---
if [ -t 1 ] || [ "${FORCE_COLOR:-0}" = "1" ]; then
  RED='\033[0;31m'
  GREEN='\033[0;32m'
  YELLOW='\033[1;33m'
  BLUE='\033[0;34m'
  CYAN='\033[0;36m'
  BOLD='\033[1m'
  DIM='\033[2m'
  NC='\033[0m'
else
  RED='' GREEN='' YELLOW='' BLUE='' CYAN='' BOLD='' DIM='' NC=''
fi

info() { echo -e "${CYAN}[INFO]${NC} $*"; }
ok()   { echo -e "${GREEN}[OK]${NC} $*"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()  { echo -e "${RED}[ERROR]${NC} $*" >&2; }
step() { echo -e "\n${BOLD}${BLUE}==> $*${NC}"; }

# --- Default Configuration ---
PANEL_REPO="${PANEL_REPO:-https://github.com/Yudhass/PanelYudhas.git}"
PANEL_BRANCH="${PANEL_BRANCH:-main}"
PANEL_DIR="${PANEL_DIR:-/opt/yudha-panel}"
PANEL_PORT="${PANEL_PORT:-8888}"
SKIP_PHP="${SKIP_PHP:-0}"
SKIP_NODE="${SKIP_NODE:-0}"
SKIP_PMA="${SKIP_PMA:-0}"
ACTION="install"
START_TIME="$(date +%s)"

show_help() {
  cat <<EOF
YudhaPanel Installer & Manager

Penggunaan:
  curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash
  curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash -s -- [OPSI]

Opsi:
  --repo <url>      URL repository Git (default: https://github.com/Yudhass/PanelYudhas.git)
  --branch <nama>   Branch Git yang digunakan (default: main)
  --dir <path>      Direktori instalasi (default: /opt/yudha-panel)
  --port <port>     Port web YudhaPanel (default: 8888)
  --skip-php        Lewati instalasi multi-versi PHP (8.0 - 8.5)
  --skip-node       Lewati instalasi multi-versi Node.js (tetap pasang Node 22 + PM2)
  --skip-pma        Lewati instalasi phpMyAdmin
  --update          Perbarui YudhaPanel dari GitHub lalu restart PM2
  --uninstall       Hapus service PM2 YudhaPanel dan CLI helper
  -h, --help        Tampilkan bantuan ini
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --repo)      PANEL_REPO="${2:-}"; shift 2 ;;
    --branch)    PANEL_BRANCH="${2:-}"; shift 2 ;;
    --dir)       PANEL_DIR="${2:-}"; shift 2 ;;
    --port)      PANEL_PORT="${2:-}"; shift 2 ;;
    --skip-php)  SKIP_PHP=1; shift ;;
    --skip-node) SKIP_NODE=1; shift ;;
    --skip-pma)  SKIP_PMA=1; shift ;;
    --update)    ACTION="update"; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    -h|--help)   show_help; exit 0 ;;
    *)           err "Opsi tidak dikenal: $1"; show_help; exit 1 ;;
  esac
done

# --- Root Check ---
if [ "$(id -u)" -ne 0 ]; then
  err "Script ini harus dijalankan sebagai root!"
  echo -e "Gunakan: ${BOLD}curl -fsSL https://raw.githubusercontent.com/Yudhass/PanelYudhas/main/install.sh | sudo bash${NC}"
  exit 1
fi

# Detect local repo directory if executed from inside cloned folder
SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi
if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/server.js" ] && [ "$PANEL_DIR" = "/opt/yudha-panel" ]; then
  PANEL_DIR="$SCRIPT_DIR"
fi

print_banner() {
  echo -e "${CYAN}${BOLD}"
  cat <<'EOF'
 __   __          _ _           ____                  _
 \ \ / /   _  ___| | |__   __ _|  _ \ __ _ _ __   ___| |
  \ V / | | |/ __| | '_ \ / _` | |_) / _` | '_ \ / _ \ |
   | || |_| | (__| | | | | (_| |  __/ (_| | | | |  __/ |
   |_| \__,_|\___|_|_| |_|\__,_|_|   \__,_|_| |_|\___|_|
EOF
  echo -e "${NC}${DIM}  Self-Hosted Server Control Panel • GitHub Installer${NC}"
  echo -e "  Repo   : ${BOLD}${PANEL_REPO}${NC} (${PANEL_BRANCH})"
  echo -e "  Dir    : ${BOLD}${PANEL_DIR}${NC}"
  echo -e "  Port   : ${BOLD}${PANEL_PORT}${NC}"
  echo "=========================================================="
}

# --- Uninstall Handler ---
if [ "$ACTION" = "uninstall" ]; then
  print_banner
  step "Menghapus YudhaPanel..."
  if command -v pm2 >/dev/null 2>&1; then
    pm2 delete yudha-panel 2>/dev/null || true
    pm2 save 2>/dev/null || true
  fi
  rm -f /usr/local/bin/yudhapanel
  if [ -d "$PANEL_DIR" ]; then
    warn "Direktori $PANEL_DIR tidak dihapus otomatis demi keamanan data/config."
    info "Jika ingin menghapus permanen, jalankan: rm -rf $PANEL_DIR"
  fi
  ok "Service YudhaPanel berhasil dihentikan dan dihapus dari PM2."
  exit 0
fi

# --- Update Handler ---
if [ "$ACTION" = "update" ]; then
  print_banner
  step "Memperbarui YudhaPanel dari GitHub..."
  if [ ! -d "$PANEL_DIR/.git" ]; then
    err "Direktori Git tidak ditemukan di $PANEL_DIR."
    exit 1
  fi
  git -C "$PANEL_DIR" fetch origin "$PANEL_BRANCH"
  git -C "$PANEL_DIR" pull --ff-only origin "$PANEL_BRANCH"
  cd "$PANEL_DIR"
  npm install --omit=dev || npm install
  pm2 restart yudha-panel || pm2 start server.js --name yudha-panel
  pm2 save
  ok "YudhaPanel berhasil diperbarui dan dijalankan ulang!"
  exit 0
fi

# --- OS & Architecture Validation ---
if [ ! -f /etc/os-release ]; then
  err "File /etc/os-release tidak ditemukan. OS tidak didukung."
  exit 1
fi

OS_ID="$(. /etc/os-release && echo "${ID:-}" | tr '[:upper:]' '[:lower:]')"
OS_CODENAME="$(. /etc/os-release && echo "${VERSION_CODENAME:-}" | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m)"

if [ "$OS_ID" != "ubuntu" ] && [ "$OS_ID" != "debian" ]; then
  err "OS '$OS_ID' tidak didukung. Gunakan Ubuntu (20.04/22.04/24.04) atau Debian (11/12)."
  exit 1
fi

print_banner
info "Terdeteksi OS: ${BOLD}${OS_ID} (${OS_CODENAME:-unknown})${NC} • Arsitektur: ${BOLD}${ARCH}${NC}"

# ==============================================================================
step "[1/7] Update sistem & instalasi paket dasar"
# ==============================================================================
apt-get update -y
apt-get install -y \
  curl wget git build-essential python3 ca-certificates gnupg lsb-release \
  unzip tar openssl nginx mariadb-server certbot python3-certbot-nginx ufw cron

if [ -z "$OS_CODENAME" ]; then
  OS_CODENAME="$(lsb_release -sc 2>/dev/null || echo '')"
fi
ok "Paket dasar berhasil dipasang."

# ==============================================================================
step "[2/7] Membersihkan vhost default Nginx & menyiapkan direktori web"
# ==============================================================================
rm -f /etc/nginx/sites-enabled/default /etc/nginx/sites-available/default
rm -rf /var/www/html
mkdir -p /var/www /run/php
chown www-data:www-data /run/php 2>/dev/null || true
ok "Direktori /var/www siap digunakan."

# ==============================================================================
step "[3/7] Instalasi multi-versi PHP (8.0 - 8.5)"
# ==============================================================================
if [ "$SKIP_PHP" = "1" ]; then
  warn "Instalasi multi-versi PHP dilewati (--skip-php)."
else
  if [ "$OS_ID" = "ubuntu" ]; then
    apt-get install -y software-properties-common
    if ! grep -rq "ondrej/php" /etc/apt/sources.list /etc/apt/sources.list.d/ 2>/dev/null; then
      add-apt-repository -y ppa:ondrej/php
    fi
  else
    if ! grep -rq "packages.sury.org/php" /etc/apt/sources.list /etc/apt/sources.list.d/ 2>/dev/null; then
      curl -fsSL https://packages.sury.org/debsuryorg-archive-keyring.deb -o /tmp/debsuryorg-archive-keyring.deb
      dpkg -i /tmp/debsuryorg-archive-keyring.deb
      rm -f /tmp/debsuryorg-archive-keyring.deb
      echo "deb [signed-by=/usr/share/keyrings/debsuryorg-archive-keyring.gpg] https://packages.sury.org/php/ ${OS_CODENAME} main" > /etc/apt/sources.list.d/php.list
    fi
  fi

  apt-get update -y

  PHP_VERSIONS=(8.0 8.1 8.2 8.3 8.4 8.5)
  PHP_EXTS=(cli fpm mysql mbstring xml curl zip gd intl bcmath sqlite3 readline)

  for ver in "${PHP_VERSIONS[@]}"; do
    if apt-cache show "php${ver}-fpm" >/dev/null 2>&1; then
      info "Menginstall PHP ${ver}..."
      PKGS=("php${ver}" "php${ver}-fpm" "php${ver}-cli")
      for ext in "${PHP_EXTS[@]}"; do
        if apt-cache show "php${ver}-${ext}" >/dev/null 2>&1; then
          PKGS+=("php${ver}-${ext}")
        fi
      done
      apt-get install -y "${PKGS[@]}" || warn "Sebagian paket PHP ${ver} gagal diinstall, melanjutkan..."
      systemctl enable "php${ver}-fpm" 2>/dev/null || true
      systemctl restart "php${ver}-fpm" 2>/dev/null || true
    else
      info "Melewati PHP ${ver} (tidak tersedia di repo ${OS_ID} ${OS_CODENAME})"
    fi
  done

  for pref in 8.3 8.4 8.2 8.5 8.1 8.0; do
    if [ -x "/usr/bin/php${pref}" ]; then
      update-alternatives --set php "/usr/bin/php${pref}" 2>/dev/null || true
      ok "PHP CLI default diatur ke PHP ${pref}."
      break
    fi
  done
fi

# ==============================================================================
step "[4/7] Instalasi NVM, Node.js & PM2"
# ==============================================================================
export NVM_DIR="${NVM_DIR:-/root/.nvm}"
if [ ! -s "$NVM_DIR/nvm.sh" ]; then
  curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
fi
# shellcheck source=/dev/null
. "$NVM_DIR/nvm.sh"

if [ "$SKIP_NODE" = "1" ]; then
  info "Mode --skip-node aktif: hanya memasang Node.js v22..."
  nvm install 22
else
  NODE_MAJORS=(16 18 20 22 23 24)
  for major in "${NODE_MAJORS[@]}"; do
    info "Menginstall Node.js v${major}..."
    nvm install "$major" || warn "Gagal install Node.js v${major}, melanjutkan..."
  done
fi

if nvm ls 22 >/dev/null 2>&1; then
  nvm alias default 22
  nvm use 22
fi

DEFAULT_NODE_BIN="$(dirname "$(nvm which default 2>/dev/null || command -v node)")"
if [ -d "$DEFAULT_NODE_BIN" ]; then
  ln -sf "${DEFAULT_NODE_BIN}/node" /usr/local/bin/node
  ln -sf "${DEFAULT_NODE_BIN}/npm" /usr/local/bin/npm
  ln -sf "${DEFAULT_NODE_BIN}/npx" /usr/local/bin/npx
fi

npm install -g pm2
if [ -x "${DEFAULT_NODE_BIN}/pm2" ]; then
  ln -sf "${DEFAULT_NODE_BIN}/pm2" /usr/local/bin/pm2
fi
ok "Node.js ($(node -v)) dan PM2 ($(pm2 -v)) siap digunakan."

# ==============================================================================
step "[5/7] Mengaktifkan Nginx, MariaDB & setup phpMyAdmin"
# ==============================================================================
nginx -t && systemctl enable --now nginx && systemctl reload nginx
systemctl enable --now mariadb

if [ "$SKIP_PMA" = "1" ]; then
  warn "Instalasi phpMyAdmin dilewati (--skip-pma)."
else
  mkdir -p /var/www/phpmyadmin
  if [ ! -f /var/www/phpmyadmin/index.php ]; then
    info "Mengunduh phpMyAdmin versi terbaru..."
    curl -fsSL https://www.phpmyadmin.net/downloads/phpMyAdmin-latest-all-languages.tar.gz -o /tmp/pma.tar.gz
    tar -xzf /tmp/pma.tar.gz --strip-components=1 -C /var/www/phpmyadmin
    rm -f /tmp/pma.tar.gz
  fi
  mkdir -p /var/www/phpmyadmin/tmp
  chown -R www-data:www-data /var/www/phpmyadmin
  chmod 770 /var/www/phpmyadmin/tmp
  ok "phpMyAdmin terpasang di /var/www/phpmyadmin."
fi

# ==============================================================================
step "[6/7] Clone / Update YudhaPanel dari GitHub & pasang dependensi"
# ==============================================================================
if [ ! -f "$PANEL_DIR/server.js" ]; then
  rm -rf "$PANEL_DIR"
  git clone --depth 1 -b "$PANEL_BRANCH" "$PANEL_REPO" "$PANEL_DIR"
elif [ -d "$PANEL_DIR/.git" ]; then
  info "Repository sudah ada di $PANEL_DIR, melakukan sinkronisasi..."
  git -C "$PANEL_DIR" fetch origin "$PANEL_BRANCH" || true
  git -C "$PANEL_DIR" pull --ff-only origin "$PANEL_BRANCH" || true
fi

cd "$PANEL_DIR"
mkdir -p config

if [ ! -f .env ]; then
  RAND_SECRET="$(openssl rand -hex 32 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(32))')"
  cat > .env <<EOF
PORT=${PANEL_PORT}
BIND_HOST=0.0.0.0
TRUST_PROXY=false
SESSION_SECRET=${RAND_SECRET}
DEFAULT_FILE_ROOT=/var/www
NGINX_SITES_AVAILABLE=/etc/nginx/sites-available
NGINX_SITES_ENABLED=/etc/nginx/sites-enabled
PMA_DIR=/var/www/phpmyadmin
DB_HOST=127.0.0.1
DB_PORT=3306
DB_SOCKET=/run/mysqld/mysqld.sock
DB_ROOT_USER=root
DB_ROOT_PASS=
EOF
  ok "File .env berhasil dibuat dengan SESSION_SECRET acak."
else
  info "File .env sudah ada, konfigurasi lama dipertahankan."
fi

info "Memasang dependensi Node.js YudhaPanel..."
npm install --omit=dev || npm install

# ==============================================================================
step "[7/7] Menjalankan YudhaPanel via PM2 & membuat CLI helper"
# ==============================================================================
pm2 delete yudha-panel 2>/dev/null || true
pm2 start "$PANEL_DIR/server.js" --name yudha-panel --cwd "$PANEL_DIR"
pm2 save
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true

cat > /usr/local/bin/yudhapanel <<EOF
#!/usr/bin/env bash
PANEL_DIR="${PANEL_DIR}"
case "\${1:-}" in
  status)  pm2 status yudha-panel ;;
  logs)    pm2 logs yudha-panel --lines "\${2:-100}" ;;
  restart) pm2 restart yudha-panel ;;
  stop)    pm2 stop yudha-panel ;;
  start)   pm2 start yudha-panel ;;
  update)
    cd "\$PANEL_DIR" || exit 1
    git pull origin "${PANEL_BRANCH}"
    npm install --omit=dev
    pm2 restart yudha-panel
    ;;
  info)
    SERVER_IP="\$(hostname -I 2>/dev/null | awk '{print \$1}')"
    PORT="\$(grep -E '^PORT=' "\$PANEL_DIR/.env" 2>/dev/null | cut -d= -f2 | tr -d '\r')"
    echo "YudhaPanel URL : http://\${SERVER_IP:-127.0.0.1}:\${PORT:-8888}"
    echo "Direktori      : \$PANEL_DIR"
    ;;
  *)
    echo "Penggunaan: yudhapanel {status|logs|restart|stop|start|update|info}"
    exit 1
    ;;
esac
EOF
chmod +x /usr/local/bin/yudhapanel

# Open UFW port only if UFW is already active
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow "${PANEL_PORT}/tcp" >/dev/null 2>&1 || true
fi

SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
ACTIVE_PORT="$(grep -E '^PORT=' "$PANEL_DIR/.env" | cut -d= -f2 | tr -d '\r')"
ACTIVE_PORT="${ACTIVE_PORT:-$PANEL_PORT}"
ELAPSED="$(( $(date +%s) - START_TIME ))"

echo ""
echo -e "${GREEN}${BOLD}==========================================================${NC}"
echo -e "${GREEN}${BOLD}  YudhaPanel berhasil terpasang & aktif! (${ELAPSED}s)${NC}"
echo -e "${GREEN}${BOLD}==========================================================${NC}"
echo -e "  Akses Panel : ${CYAN}${BOLD}http://${SERVER_IP:-<IP-SERVER>}:${ACTIVE_PORT}${NC}"
echo -e "  Direktori   : ${BOLD}${PANEL_DIR}${NC}"
echo -e "  Cek Status  : ${BOLD}yudhapanel status${NC}"
echo -e "  Cek Log     : ${BOLD}yudhapanel logs${NC}"
echo -e "  Update      : ${BOLD}yudhapanel update${NC}"
echo -e "${GREEN}${BOLD}==========================================================${NC}"
