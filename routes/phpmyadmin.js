const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { exec } = require('child_process');
const router = express.Router();

const pmaDir = process.env.PMA_DIR || '/var/www/phpmyadmin';
const availDir = process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
const enabledDir = process.env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';

const detectPhpSock = () => {
  if (!fs.existsSync('/run/php')) return '/run/php/php-fpm.sock';
  const socks = fs.readdirSync('/run/php').filter((f) => f.endsWith('-fpm.sock'));
  return socks.length ? `/run/php/${socks[0]}` : '/run/php/php-fpm.sock';
};

router.get('/status', (req, res) => {
  const installed = fs.existsSync(path.join(pmaDir, 'index.php'));
  const vhostExists = fs.existsSync(path.join(availDir, 'phpmyadmin.conf'));
  const vhostEnabled = fs.existsSync(path.join(enabledDir, 'phpmyadmin.conf'));
  let currentPort = '8081';
  let currentDomain = '_';

  if (vhostExists) {
    const raw = fs.readFileSync(path.join(availDir, 'phpmyadmin.conf'), 'utf8');
    const portMatch = raw.match(/listen\s+(\d+);/);
    const domainMatch = raw.match(/server_name\s+([^;]+);/);
    if (portMatch) currentPort = portMatch[1];
    if (domainMatch) currentDomain = domainMatch[1].trim();
  }

  res.json({
    installed,
    pmaDir,
    vhostExists,
    vhostEnabled,
    currentPort,
    currentDomain,
    phpSocket: detectPhpSock()
  });
});

router.post('/install', (req, res) => {
  const cmd = `
    mkdir -p ${pmaDir} && \
    curl -sL https://www.phpmyadmin.net/downloads/phpMyAdmin-latest-all-languages.tar.gz -o /tmp/pma.tar.gz && \
    tar -xzf /tmp/pma.tar.gz --strip-components=1 -C ${pmaDir} && \
    rm -f /tmp/pma.tar.gz && \
    chown -R www-data:www-data ${pmaDir}
  `;
  exec(cmd, (err, stdout, stderr) => {
    if (err) return res.status(500).json({ error: stderr || err.message });
    res.json({ success: true });
  });
});

router.post('/configure', (req, res) => {
  const { port, domain, allowNoPassword, phpSocket } = req.body;
  const blowfish = crypto.randomBytes(16).toString('hex');
  const sock = phpSocket || detectPhpSock();

  const configInc = `<?php
declare(strict_types=1);
$cfg['blowfish_secret'] = '${blowfish}';
$i = 0;
$i++;
$cfg['Servers'][$i]['auth_type'] = 'cookie';
$cfg['Servers'][$i]['host'] = '127.0.0.1';
$cfg['Servers'][$i]['compress'] = false;
$cfg['Servers'][$i]['AllowNoPassword'] = ${allowNoPassword ? 'true' : 'false'};
$cfg['UploadDir'] = '';
$cfg['SaveDir'] = '';
`;

  if (fs.existsSync(pmaDir)) {
    fs.writeFileSync(path.join(pmaDir, 'config.inc.php'), configInc);
  }

  const nginxConf = `server {
    listen ${port || 8081};
    server_name ${domain || '_'};
    root ${pmaDir};
    index index.php index.html;

    client_max_body_size 256M;

    location / {
        try_files $uri $uri/ =404;
    }

    location ~ \\.php$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:${sock};
    }

    location ~ /\\.ht {
        deny all;
    }
}
`;

  const availPath = path.join(availDir, 'phpmyadmin.conf');
  const enabledPath = path.join(enabledDir, 'phpmyadmin.conf');
  fs.writeFileSync(availPath, nginxConf);
  if (!fs.existsSync(enabledPath)) fs.symlinkSync(availPath, enabledPath);

  exec('nginx -t && systemctl reload nginx', (err, stdout, stderr) => {
    if (err) return res.status(500).json({ error: stderr || err.message });
    res.json({ success: true });
  });
});

module.exports = router;
