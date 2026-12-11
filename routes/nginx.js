const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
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

router.post('/sites', (req, res) => {
  const { name, type, domain, target, rootPath, phpSocket } = req.body;
  if (!name || !domain) return res.status(400).json({ error: 'Nama file & domain wajib diisi' });
  if (!isValidSiteName(name)) {
    return res.status(400).json({ error: 'Nama file vhost hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung' });
  }
  if (hasUnsafeNginxChars(domain)) {
    return res.status(400).json({ error: 'Domain mengandung karakter konfigurasi Nginx yang tidak valid' });
  }

  const safeName = name;
  let config = '';

  if (type === 'proxy') {
    const proxyTarget = String(target || 'http://127.0.0.1:3000').trim();
    if (hasUnsafeNginxChars(proxyTarget) || !SAFE_PROXY_URL_RE.test(proxyTarget)) {
      return res.status(400).json({ error: 'Target proxy harus berupa URL http:// atau https:// yang valid' });
    }
    config = `server {
    listen 80;
    listen [::]:80;
    server_name ${domain.trim()};

    client_max_body_size 100M;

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
  } else {
    const safeRoot = String(rootPath || '/var/www/html').trim();
    const sock = String(phpSocket || '/run/php/php-fpm.sock').trim();
    if (hasUnsafeNginxChars(safeRoot) || hasUnsafeNginxChars(sock)) {
      return res.status(400).json({ error: 'Root path atau PHP socket mengandung karakter tidak valid' });
    }
    config = `server {
    listen 80;
    listen [::]:80;
    server_name ${domain.trim()};
    root ${safeRoot};
    index index.php index.html index.htm;

    client_max_body_size 100M;

    location / {
        try_files $uri $uri/ /index.php?$query_string;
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
  }

  fs.writeFileSync(path.join(availDir, safeName), config);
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

module.exports = router;
