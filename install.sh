#!/usr/bin/env bash
set -e

export DEBIAN_FRONTEND=noninteractive

if [ "$(id -u)" -ne 0 ]; then
  echo "[error] Script ini harus dijalankan sebagai root (gunakan: curl -fsSL ... | sudo bash)"
  exit 1
fi

PANEL_REPO="${PANEL_REPO:-https://github.com/Yudhass/PanelYudhas.git}"
PANEL_BRANCH="${PANEL_BRANCH:-main}"
PANEL_DIR="${PANEL_DIR:-/opt/yudha-panel}"

SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/server.js" ]; then
  PANEL_DIR="$SCRIPT_DIR"
fi

echo "=================================================="
echo "  YudhaPanel Installer (Ubuntu / Debian)"
echo "  Repo : $PANEL_REPO ($PANEL_BRANCH)"
echo "  Dir  : $PANEL_DIR"
echo "=================================================="

echo "=== [1/6] Update sistem & install paket dasar ==="
apt-get update -y
apt-get install -y curl git build-essential python3 ca-certificates gnupg lsb-release unzip nginx mariadb-server certbot python3-certbot-nginx

echo "=== [2/6] Hapus folder & vhost default Nginx ==="
rm -f /etc/nginx/sites-enabled/default /etc/nginx/sites-available/default
rm -rf /var/www/html
mkdir -p /var/www /run/php
chown www-data:www-data /run/php 2>/dev/null || true

echo "=== [3/6] Setup repository & install multi-versi PHP (8.0 - 8.5) ==="
OS_ID="$(. /etc/os-release && echo "${ID:-debian}" | tr '[:upper:]' '[:lower:]')"
OS_CODENAME="$(. /etc/os-release && echo "${VERSION_CODENAME:-$(lsb_release -sc 2>/dev/null || echo '')}" | tr '[:upper:]' '[:lower:]')"

if [ "$OS_ID" = "ubuntu" ]; then
  apt-get install -y software-properties-common
  if ! grep -rq "ondrej/php" /etc/apt/sources.list /etc/apt/sources.list.d/ 2>/dev/null; then
    add-apt-repository -y ppa:ondrej/php
  fi
else
  if ! grep -rq "packages.sury.org/php" /etc/apt/sources.list /etc/apt/sources.list.d/ 2>/dev/null; then
    curl -sSLo /tmp/debsuryorg-archive-keyring.deb https://packages.sury.org/debsuryorg-archive-keyring.deb
    dpkg -i /tmp/debsuryorg-archive-keyring.deb
    rm -f /tmp/debsuryorg-archive-keyring.deb
    echo "deb [signed-by=/usr/share/keyrings/debsuryorg-archive-keyring.gpg] https://packages.sury.org/php/ ${OS_CODENAME} main" > /etc/apt/sources.list.d/php.list
  fi
fi

apt-get update -y

PHP_VERSIONS=(8.0 8.1 8.2 8.3 8.4 8.5)
PHP_EXTS=(cli fpm mysql mbstring xml curl zip gd intl bcmath)

for ver in "${PHP_VERSIONS[@]}"; do
  if apt-cache show "php${ver}-fpm" >/dev/null 2>&1; then
    echo "--> Menginstall PHP ${ver}..."
    PKGS=("php${ver}" "php${ver}-fpm" "php${ver}-cli")
    for ext in "${PHP_EXTS[@]}"; do
      if apt-cache show "php${ver}-${ext}" >/dev/null 2>&1; then
        PKGS+=("php${ver}-${ext}")
      fi
    done
    apt-get install -y "${PKGS[@]}" || echo "[warn] Sebagian paket PHP ${ver} gagal diinstall, lanjut..."
    systemctl enable "php${ver}-fpm" 2>/dev/null || true
    systemctl restart "php${ver}-fpm" 2>/dev/null || true
  else
    echo "[skip] php${ver}-fpm tidak tersedia di repo untuk ${OS_ID} ${OS_CODENAME}"
  fi
done

for pref in 8.3 8.4 8.2 8.5 8.1 8.0; do
  if [ -x "/usr/bin/php${pref}" ]; then
    update-alternatives --set php "/usr/bin/php${pref}" 2>/dev/null || true
    break
  fi
done

echo "=== [4/6] Install NVM & multi-versi Node.js (16, 18, 20, 22, 23, 24) ==="
export NVM_DIR="${NVM_DIR:-/root/.nvm}"
if [ ! -s "$NVM_DIR/nvm.sh" ]; then
  curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
fi
# shellcheck source=/dev/null
. "$NVM_DIR/nvm.sh"

NODE_MAJORS=(16 18 20 22 23 24)
for major in "${NODE_MAJORS[@]}"; do
  echo "--> Menginstall Node.js v${major}..."
  nvm install "$major" || echo "[warn] Gagal install Node.js v${major}, lanjut..."
done

if nvm ls 22 >/dev/null 2>&1; then
  nvm alias default 22
  nvm use 22
fi

DEFAULT_NODE_BIN="$(dirname "$(nvm which default 2>/dev/null || which node)")"
if [ -d "$DEFAULT_NODE_BIN" ]; then
  ln -sf "${DEFAULT_NODE_BIN}/node" /usr/local/bin/node
  ln -sf "${DEFAULT_NODE_BIN}/npm" /usr/local/bin/npm
  ln -sf "${DEFAULT_NODE_BIN}/npx" /usr/local/bin/npx
fi

npm install -g pm2
if [ -x "${DEFAULT_NODE_BIN}/pm2" ]; then
  ln -sf "${DEFAULT_NODE_BIN}/pm2" /usr/local/bin/pm2
fi

echo "=== [5/6] Aktifkan Nginx, MariaDB & setup phpMyAdmin ==="
nginx -t && systemctl enable --now nginx && systemctl reload nginx
systemctl enable --now mariadb

mkdir -p /var/www/phpmyadmin
if [ ! -f /var/www/phpmyadmin/index.php ]; then
  curl -L https://www.phpmyadmin.net/downloads/phpMyAdmin-latest-all-languages.tar.gz -o /tmp/pma.tar.gz
  tar -xzf /tmp/pma.tar.gz --strip-components=1 -C /var/www/phpmyadmin
  rm -f /tmp/pma.tar.gz
  chown -R www-data:www-data /var/www/phpmyadmin
fi

echo "=== [6/6] Clone/Update PanelYudhas & jalankan service ==="
if [ ! -f "$PANEL_DIR/server.js" ]; then
  rm -rf "$PANEL_DIR"
  git clone --depth 1 -b "$PANEL_BRANCH" "$PANEL_REPO" "$PANEL_DIR"
elif [ -d "$PANEL_DIR/.git" ]; then
  git -C "$PANEL_DIR" fetch origin "$PANEL_BRANCH" || true
  git -C "$PANEL_DIR" pull --ff-only origin "$PANEL_BRANCH" || true
fi

cd "$PANEL_DIR"
mkdir -p config

if [ ! -f .env ]; then
  RAND_SECRET="$(openssl rand -hex 32 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(32))')"
  cat > .env <<EOF
PORT=8888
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
fi

npm install --omit=dev || npm install

pm2 delete yudha-panel 2>/dev/null || true
pm2 start server.js --name yudha-panel
pm2 save
pm2 startup systemd -u root --hp /root | bash || true

SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
PANEL_PORT="$(grep -E '^PORT=' .env | cut -d= -f2 | tr -d '\r')"
PANEL_PORT="${PANEL_PORT:-8888}"

echo ""
echo "=================================================="
echo "  YudhaPanel berhasil terpasang & aktif!"
echo "  Akses Panel : http://${SERVER_IP:-<IP-SERVER>}:${PANEL_PORT}"
echo "  Direktori   : ${PANEL_DIR}"
echo "  Cek Log     : pm2 logs yudha-panel"
echo "=================================================="
