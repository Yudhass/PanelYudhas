const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { exec } = require('child_process');
const router = express.Router();

const pmaDir = process.env.PMA_DIR || '/var/www/phpmyadmin';
const availDir = process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
const enabledDir = process.env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';

const runCmd = (cmd) => new Promise((resolve) => {
  exec(cmd, { maxBuffer: 1024 * 1024 * 5 }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: stdout || '', stderr: stderr || '' });
  });
});

const isFpmInstalled = (ver) => {
  return fs.existsSync(`/usr/sbin/php-fpm${ver}`) || fs.existsSync(`/etc/php/${ver}/fpm`);
};

const hasAnyFpmInstalled = () => {
  if (fs.existsSync('/run/php')) {
    const socks = fs.readdirSync('/run/php').filter((f) => f.endsWith('-fpm.sock'));
    if (socks.length) return true;
  }
  if (fs.existsSync('/etc/php')) {
    const dirs = fs.readdirSync('/etc/php');
    if (dirs.some((d) => fs.existsSync(`/etc/php/${d}/fpm`))) return true;
  }
  return false;
};

const detectPhpSock = () => {
  if (fs.existsSync('/run/php')) {
    const socks = fs.readdirSync('/run/php').filter((f) => f.endsWith('-fpm.sock'));
    if (socks.length) return `/run/php/${socks[0]}`;
  }
  if (fs.existsSync('/etc/php')) {
    const dirs = fs.readdirSync('/etc/php').filter((d) => fs.existsSync(`/etc/php/${d}/fpm`));
    if (dirs.length) return `/run/php/php${dirs[0]}-fpm.sock`;
  }
  return '/run/php/php-fpm.sock';
};

router.get('/status', (req, res) => {
  const installed = fs.existsSync(path.join(pmaDir, 'index.php'));
  const vhostExists = fs.existsSync(path.join(availDir, 'phpmyadmin.conf'));
  const vhostEnabled = fs.existsSync(path.join(enabledDir, 'phpmyadmin.conf'));
  let currentPort = '8081';
  let currentDomain = '_';
  let currentSocket = '';
  let allowNoPassword = false;

  if (vhostExists) {
    const raw = fs.readFileSync(path.join(availDir, 'phpmyadmin.conf'), 'utf8');
    const portMatch = raw.match(/listen\s+(\d+);/);
    const domainMatch = raw.match(/server_name\s+([^;]+);/);
    const sockMatch = raw.match(/fastcgi_pass\s+unix:([^;]+);/);
    if (portMatch) currentPort = portMatch[1];
    if (domainMatch) currentDomain = domainMatch[1].trim();
    if (sockMatch) currentSocket = sockMatch[1].trim();
  }

  const cfgPath = path.join(pmaDir, 'config.inc.php');
  if (fs.existsSync(cfgPath)) {
    try {
      const cfgRaw = fs.readFileSync(cfgPath, 'utf8');
      allowNoPassword = /\['AllowNoPassword'\]\s*=\s*true/i.test(cfgRaw);
    } catch {}
  }

  res.json({
    installed,
    pmaDir,
    vhostExists,
    vhostEnabled,
    currentPort,
    currentDomain,
    phpSocket: currentSocket || detectPhpSock(),
    allowNoPassword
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

router.post('/configure', async (req, res) => {
  const { port, domain, allowNoPassword, phpSocket, phpVersion } = req.body || {};
  const cleanVer = String(phpVersion || '').trim();
  const sock = cleanVer
    ? `/run/php/php${cleanVer}-fpm.sock`
    : (String(phpSocket || '').trim() || detectPhpSock());

  const verMatch = sock.match(/php(\d+\.\d+)-fpm\.sock/);
  if (verMatch) {
    const targetVer = verMatch[1];
    if (!isFpmInstalled(targetVer) && !fs.existsSync(sock)) {
      return res.status(400).json({
        error: `PHP ${targetVer}-FPM belum terinstal. Silakan install terlebih dahulu di menu PHP Manager.`,
        code: 'PHP_NOT_INSTALLED'
      });
    }
    await runCmd(`mkdir -p /run/php && chown www-data:www-data /run/php 2>/dev/null || true; systemctl start php${targetVer}-fpm 2>/dev/null || true`);
  } else if (!fs.existsSync(sock) && !hasAnyFpmInstalled()) {
    return res.status(400).json({
      error: 'Belum ada versi PHP-FPM yang terinstal. Silakan install PHP di menu PHP Manager terlebih dahulu.',
      code: 'PHP_NOT_INSTALLED'
    });
  }

  const blowfish = crypto.randomBytes(16).toString('hex');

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
    listen [::]:${port || 8081};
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

  fs.mkdirSync(availDir, { recursive: true });
  fs.mkdirSync(enabledDir, { recursive: true });

  const availPath = path.join(availDir, 'phpmyadmin.conf');
  const enabledPath = path.join(enabledDir, 'phpmyadmin.conf');
  fs.writeFileSync(availPath, nginxConf);
  if (!fs.existsSync(enabledPath)) fs.symlinkSync(availPath, enabledPath);

  exec('nginx -t && systemctl reload nginx', (err, stdout, stderr) => {
    if (err) return res.status(500).json({ error: stderr || err.message });
    res.json({ success: true, phpSocket: sock });
  });
});

module.exports = router;
