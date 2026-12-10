#!/usr/bin/env bash
set -e

apt-get update -y
apt-get install -y curl git build-essential python3 nginx mariadb-server php-fpm php-mysql php-mbstring php-zip php-gd php-json php-curl unzip

if ! command -v node &> /dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

npm install -g pm2

systemctl enable --now nginx
systemctl enable --now mariadb

mkdir -p /var/www/phpmyadmin
if [ ! -f /var/www/phpmyadmin/index.php ]; then
  curl -L https://www.phpmyadmin.net/downloads/phpMyAdmin-latest-all-languages.tar.gz -o /tmp/pma.tar.gz
  tar -xzf /tmp/pma.tar.gz --strip-components=1 -C /var/www/phpmyadmin
  rm -f /tmp/pma.tar.gz
  chown -R www-data:www-data /var/www/phpmyadmin
fi

cd /opt/yudha-panel
npm install

pm2 delete yudha-panel 2>/dev/null || true
pm2 start server.js --name yudha-panel
pm2 save
pm2 startup systemd -u root --hp /root | bash || true
