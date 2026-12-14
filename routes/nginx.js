const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const mysql = require('mysql2/promise');
const { logAudit } = require('../lib/auditLog');
const router = express.Router();

const availDir = process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
const enabledDir = process.env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';

const SAFE_SITE_NAME_RE = /^[a-zA-Z0-9._-]+$/;
const UNSAFE_NGINX_CHARS_RE = /[;{}\r\n\0]/;
const SAFE_PROXY_URL_RE = /^https?:\/\/[a-zA-Z0-9.:_-]+(\/[^\s;{}]*)?$/;

function isValidSiteName(name) {
  return typeof name === 'string' && name.length > 0 && name !== '.' && name !== '..' && SAFE_SITE_NAME_RE.test(name);
}

function hasUnsafeNginxChars(val) {
  return UNSAFE_NGINX_CHARS_RE.test(String(val || ''));
}

const runCmd = (cmd) => new Promise((resolve) => {
  exec(cmd, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout, stderr });
  });
});

router.get('/sites', (req, res) => {
  try {
    const avail = fs.existsSync(availDir) ? fs.readdirSync(availDir) : [];
    const enabled = fs.existsSync(enabledDir) ? fs.readdirSync(enabledDir) : [];
    const sites = avail.map((name) => ({
      name,
      enabled: enabled.includes(name)
    }));
    res.json({ sites });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/sites/:name', (req, res) => {
  if (!isValidSiteName(req.params.name)) {
    return res.status(400).json({ error: 'Nama file vhost tidak valid' });
  }
  const filePath = path.join(availDir, req.params.name);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Vhost tidak ditemukan' });
  res.json({ name: req.params.name, content: fs.readFileSync(filePath, 'utf8') });
});

const GZIP_AND_SECURITY = `    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml application/xml+rss text/javascript image/svg+xml;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;`;

function buildVhostConfig({ type, domain, target, rootPath, phpSocket }) {
  const cleanDomain = String(domain || '').trim();
  const safeRoot = String(rootPath || '/var/www/html').trim();
  const sock = String(phpSocket || '/run/php/php-fpm.sock').trim();

  if (type === 'proxy') {
    const proxyTarget = String(target || 'http://127.0.0.1:3000').trim();
    return `server {
    listen 80;
    listen [::]:80;
    server_name ${cleanDomain};

    client_max_body_size 100M;
${GZIP_AND_SECURITY}

    location / {
        proxy_pass ${proxyTarget};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
`;
  }

  if (type === 'spa') {
    return `server {
    listen 80;
    listen [::]:80;
    server_name ${cleanDomain};
    root ${safeRoot};
    index index.html index.htm;

    client_max_body_size 50M;
${GZIP_AND_SECURITY}

    location ~* \.(?:js|css|png|jpg|jpeg|gif|ico|svg|woff2?|ttf|eot)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }

    location = /index.html {
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }

    location / {
        try_files $uri $uri/ /index.html;
    }

    location ~ /\.(env|git|ht) {
        deny all;
    }
}
`;
  }

  if (type === 'wordpress') {
    return `server {
    listen 80;
    listen [::]:80;
    server_name ${cleanDomain};
    root ${safeRoot};
    index index.php index.html index.htm;

    client_max_body_size 100M;
${GZIP_AND_SECURITY}

    location / {
        try_files $uri $uri/ /index.php?$args;
    }

    location ~* \.(?:js|css|png|jpg|jpeg|gif|ico|svg|woff2?)$ {
        expires 30d;
        add_header Cache-Control "public";
        log_not_found off;
    }

    location = /xmlrpc.php {
        deny all;
    }

    location ~* /wp-content/uploads/.*\.php$ {
        deny all;
    }

    location ~ \.php$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:${sock};
    }

    location ~ /\.(env|git|ht) {
        deny all;
    }
}
`;
  }

  if (type === 'laravel') {
    return `server {
    listen 80;
    listen [::]:80;
    server_name ${cleanDomain};
    root ${safeRoot};
    index index.php index.html;

    client_max_body_size 100M;
${GZIP_AND_SECURITY}

    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }

    location ~* \.(?:js|css|png|jpg|jpeg|gif|ico|svg|woff2?)$ {
        expires 30d;
        add_header Cache-Control "public";
    }

    location ~ \.php$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:${sock};
    }

    location ~ /\.(env|git|ht) {
        deny all;
    }
}
`;
  }

  // Default PHP / static
  return `server {
    listen 80;
    listen [::]:80;
    server_name ${cleanDomain};
    root ${safeRoot};
    index index.php index.html index.htm;

    client_max_body_size 100M;
${GZIP_AND_SECURITY}

    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }

    location ~* \.(?:js|css|png|jpg|jpeg|gif|ico|svg|woff2?)$ {
        expires 30d;
        add_header Cache-Control "public";
    }

    location ~ \.php$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:${sock};
    }

    location ~ /\.(env|git|ht) {
        deny all;
    }
}
`;
}

function shellQuote(val) {
  return `'${String(val).replace(/'/g, `'\''`)}'`;
}

function detectPhpSocket(phpVersion) {
  const candidates = [];
  if (phpVersion) candidates.push(`/run/php/php${phpVersion}-fpm.sock`);
  ['8.3', '8.2', '8.4', '8.1', '8.0', '8.5'].forEach((v) => candidates.push(`/run/php/php${v}-fpm.sock`));
  candidates.push('/run/php/php-fpm.sock');
  for (const sock of candidates) {
    if (fs.existsSync(sock)) return sock;
  }
  return phpVersion ? `/run/php/php${phpVersion}-fpm.sock` : '/run/php/php-fpm.sock';
}

function extractDomainsFromVhost(content) {
  const m = String(content || '').match(/server_name\s+([^;]+);/i);
  if (!m) return [];
  return m[1]
    .trim()
    .split(/\s+/)
    .filter((d) => d && d !== '_' && d !== 'localhost' && /^[a-zA-Z0-9.-]+$/.test(d));
}

async function runCertbotForDomains(domains, email, redirectHttp = true) {
  const hasCertbot = await runCmd('which certbot');
  if (!hasCertbot.ok) {
    return { ok: false, error: 'Certbot belum terpasang di server. Install dengan: apt-get install -y certbot python3-certbot-nginx' };
  }
  const domainFlags = domains.map((d) => `-d ${shellQuote(d)}`).join(' ');
  const emailFlag = email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? `--email ${shellQuote(email)}`
    : '--register-unsafely-without-email';
  const redirectFlag = redirectHttp ? '--redirect' : '--no-redirect';
  const cmd = `certbot --nginx ${domainFlags} --non-interactive --agree-tos ${emailFlag} ${redirectFlag}`;
  const res = await runCmd(cmd);
  if (!res.ok) {
    return { ok: false, error: (res.stderr || res.stdout || 'Certbot gagal').trim() };
  }
  // Ensure auto-renewal
  await runCmd('systemctl enable --now certbot.timer || true');
  try {
    const cronFile = '/etc/cron.d/yudhapanel-certbot';
    if (!fs.existsSync(cronFile)) {
      fs.writeFileSync(cronFile, '0 3 * * * root certbot renew --quiet --deploy-hook "systemctl reload nginx"\n', { mode: 0o644 });
    }
  } catch {}
  return { ok: true, output: (res.stdout || '').trim() };
}

router.post('/sites', (req, res) => {
  const { name, type, domain, target, rootPath, phpSocket } = req.body;
  if (!name || !domain) return res.status(400).json({ error: 'Nama file & domain wajib diisi' });
  if (!isValidSiteName(name)) {
    return res.status(400).json({ error: 'Nama file vhost hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung' });
  }
  if (hasUnsafeNginxChars(domain)) {
    return res.status(400).json({ error: 'Domain mengandung karakter konfigurasi Nginx yang tidak valid' });
  }

  if (type === 'proxy') {
    const proxyTarget = String(target || 'http://127.0.0.1:3000').trim();
    if (hasUnsafeNginxChars(proxyTarget) || !SAFE_PROXY_URL_RE.test(proxyTarget)) {
      return res.status(400).json({ error: 'Target proxy harus berupa URL http:// atau https:// yang valid' });
    }
  } else {
    const safeRoot = String(rootPath || '/var/www/html').trim();
    const sock = String(phpSocket || detectPhpSocket()).trim();
    if (hasUnsafeNginxChars(safeRoot) || hasUnsafeNginxChars(sock)) {
      return res.status(400).json({ error: 'Root path atau PHP socket mengandung karakter tidak valid' });
    }
  }

  const config = buildVhostConfig({
    type,
    domain,
    target,
    rootPath,
    phpSocket: phpSocket || detectPhpSocket()
  });

  fs.mkdirSync(availDir, { recursive: true });
  fs.writeFileSync(path.join(availDir, name), config);
  logAudit({ req, action: 'nginx:create-vhost', target: name, detail: `${type} (${domain})` });
  res.json({ success: true, content: config });
});

router.put('/sites/:name', (req, res) => {
  if (!isValidSiteName(req.params.name)) {
    return res.status(400).json({ error: 'Nama file vhost tidak valid' });
  }
  fs.writeFileSync(path.join(availDir, req.params.name), req.body.content || '');
  res.json({ success: true });
});

router.post('/sites/:name/toggle', (req, res) => {
  if (!isValidSiteName(req.params.name)) {
    return res.status(400).json({ error: 'Nama file vhost tidak valid' });
  }
  const safeName = req.params.name;
  const availPath = path.join(availDir, safeName);
  const enabledPath = path.join(enabledDir, safeName);

  if (fs.existsSync(enabledPath)) {
    fs.unlinkSync(enabledPath);
  } else {
    fs.symlinkSync(availPath, enabledPath);
  }
  res.json({ success: true });
});

router.delete('/sites/:name', (req, res) => {
  if (!isValidSiteName(req.params.name)) {
    return res.status(400).json({ error: 'Nama file vhost tidak valid' });
  }
  const safeName = req.params.name;
  const availPath = path.join(availDir, safeName);
  const enabledPath = path.join(enabledDir, safeName);
  if (fs.existsSync(enabledPath)) fs.unlinkSync(enabledPath);
  if (fs.existsSync(availPath)) fs.unlinkSync(availPath);
  res.json({ success: true });
});

router.post('/action', async (req, res) => {
  const { action } = req.body;
  const map = {
    test: 'nginx -t',
    reload: 'systemctl reload nginx',
    restart: 'systemctl restart nginx',
    status: 'systemctl status nginx --no-pager'
  };
  if (!map[action]) return res.status(400).json({ error: 'Invalid action' });
  const result = await runCmd(map[action]);
  res.json(result);
});

router.post('/sites/:name/ssl', async (req, res) => {
  if (!isValidSiteName(req.params.name)) {
    return res.status(400).json({ error: 'Nama file vhost tidak valid' });
  }
  const filePath = path.join(availDir, req.params.name);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Vhost tidak ditemukan' });

  const content = fs.readFileSync(filePath, 'utf8');
  const requestedDomain = String(req.body?.domain || '').trim();
  const domains = requestedDomain
    ? requestedDomain.split(/\s+/).filter((d) => /^[a-zA-Z0-9.-]+$/.test(d) && d !== 'localhost')
    : extractDomainsFromVhost(content);

  if (!domains.length) {
    return res.status(400).json({ error: 'Domain valid tidak ditemukan pada vhost (tidak boleh "_" atau "localhost").' });
  }

  // Ensure enabled before certbot runs
  const enabledPath = path.join(enabledDir, req.params.name);
  if (!fs.existsSync(enabledPath)) {
    try { fs.symlinkSync(filePath, enabledPath); } catch {}
  }

  const certRes = await runCertbotForDomains(domains, req.body?.email || '', req.body?.redirectHttp !== false);
  if (!certRes.ok) return res.status(500).json({ error: certRes.error });

  logAudit({ req, action: 'nginx:ssl', target: req.params.name, detail: domains.join(', ') });
  res.json({ success: true, domains, output: certRes.output });
});

router.get('/ssl/status', async (req, res) => {
  const hasCertbot = await runCmd('which certbot');
  if (!hasCertbot.ok) {
    return res.json({ installed: false, output: 'Certbot belum terpasang.' });
  }
  const out = await runCmd('certbot certificates');
  res.json({ installed: true, output: (out.stdout || out.stderr || '').trim() });
});

router.post('/ssl/renew', async (req, res) => {
  const out = await runCmd('certbot renew --non-interactive');
  if (!out.ok) return res.status(500).json({ error: out.stderr || out.stdout || 'Gagal renew SSL' });
  res.json({ success: true, output: (out.stdout || '').trim() });
});

router.post('/wizard', async (req, res) => {
  const {
    domain,
    type = 'laravel',
    rootPath,
    target,
    phpVersion,
    createDb = false,
    dbName,
    dbUser,
    dbPass,
    enableSsl = false,
    sslEmail = ''
  } = req.body || {};

  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!cleanDomain || !/^[a-zA-Z0-9.-]+$/.test(cleanDomain) || cleanDomain === 'localhost') {
    return res.status(400).json({ error: 'Domain website tidak valid (contoh: domainanda.com)' });
  }

  const siteName = `${cleanDomain}.conf`;
  if (!isValidSiteName(siteName)) return res.status(400).json({ error: 'Nama file vhost tidak valid' });

  const defaultRoot = type === 'laravel' ? `/var/www/${cleanDomain}/public` : `/var/www/${cleanDomain}`;
  const resolvedRoot = String(rootPath || defaultRoot).trim();
  if (hasUnsafeNginxChars(resolvedRoot)) {
    return res.status(400).json({ error: 'Folder root mengandung karakter tidak valid' });
  }

  const steps = [];

  try {
    // 1. Folder setup
    if (type !== 'proxy') {
      fs.mkdirSync(resolvedRoot, { recursive: true });
      const entries = fs.readdirSync(resolvedRoot);
      if (!entries.length) {
        if (type === 'spa') {
          fs.writeFileSync(path.join(resolvedRoot, 'index.html'), `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${cleanDomain}</title></head><body><h1>${cleanDomain} aktif</h1></body></html>`);
        } else {
          fs.writeFileSync(path.join(resolvedRoot, 'index.php'), `<?php echo "Website ${cleanDomain} aktif (PHP " . PHP_VERSION . ")"; ?>`);
        }
      }
      steps.push(`Folder ${resolvedRoot} siap`);
    }

    // 2. Nginx Vhost + Enable + Reload
    const phpSocket = detectPhpSocket(phpVersion);
    const vhostContent = buildVhostConfig({ type, domain: cleanDomain, target, rootPath: resolvedRoot, phpSocket });
    fs.mkdirSync(availDir, { recursive: true });
    fs.mkdirSync(enabledDir, { recursive: true });
    const availPath = path.join(availDir, siteName);
    const enabledPath = path.join(enabledDir, siteName);
    fs.writeFileSync(availPath, vhostContent);
    if (!fs.existsSync(enabledPath)) {
      fs.symlinkSync(availPath, enabledPath);
    }
    const testRes = await runCmd('nginx -t');
    if (!testRes.ok) {
      return res.status(500).json({ error: 'Konfigurasi Nginx gagal validasi: ' + (testRes.stderr || testRes.stdout), steps });
    }
    await runCmd('systemctl reload nginx');
    steps.push(`Vhost ${siteName} aktif & Nginx direload`);

    // 3. Optional MariaDB Database
    if (createDb) {
      const cleanDb = String(dbName || cleanDomain.replace(/[^a-zA-Z0-9]/g, '_')).slice(0, 48);
      const cleanUser = String(dbUser || cleanDb).slice(0, 32);
      const cleanPass = String(dbPass || '');
      if (!/^[a-zA-Z0-9_]+$/.test(cleanDb) || !/^[a-zA-Z0-9_]+$/.test(cleanUser) || !cleanPass) {
        steps.push('Database dilewati: nama DB/user harus alfanumerik_ dan password wajib diisi');
      } else {
        let conn;
        try {
          const socketPath = process.env.DB_SOCKET;
          conn = (socketPath && fs.existsSync(socketPath))
            ? await mysql.createConnection({ socketPath, user: process.env.DB_ROOT_USER || 'root', password: process.env.DB_ROOT_PASS || '' })
            : await mysql.createConnection({ host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_ROOT_USER || 'root', password: process.env.DB_ROOT_PASS || '' });
          await conn.query(`CREATE DATABASE IF NOT EXISTS \`${cleanDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
          await conn.query(`CREATE USER IF NOT EXISTS ?@'localhost' IDENTIFIED BY ?`, [cleanUser, cleanPass]);
          await conn.query(`CREATE USER IF NOT EXISTS ?@'127.0.0.1' IDENTIFIED BY ?`, [cleanUser, cleanPass]);
          await conn.query(`GRANT ALL PRIVILEGES ON \`${cleanDb}\`.* TO ?@'localhost'`, [cleanUser]);
          await conn.query(`GRANT ALL PRIVILEGES ON \`${cleanDb}\`.* TO ?@'127.0.0.1'`, [cleanUser]);
          await conn.query('FLUSH PRIVILEGES');
          steps.push(`Database ${cleanDb} & user ${cleanUser} dibuat`);
        } catch (dbErr) {
          steps.push(`Database gagal: ${dbErr.message}`);
        } finally {
          if (conn) await conn.end().catch(() => {});
        }
      }
    }

    // 4. Optional SSL
    if (enableSsl) {
      const sslRes = await runCertbotForDomains([cleanDomain], sslEmail, true);
      steps.push(sslRes.ok ? `SSL HTTPS aktif untuk ${cleanDomain}` : `SSL gagal: ${sslRes.error}`);
    }

    logAudit({ req, action: 'nginx:wizard', target: cleanDomain, detail: steps.join(' | ') });
    res.json({ success: true, siteName, steps });
  } catch (err) {
    res.status(500).json({ error: err.message, steps });
  }
});

module.exports = router;
