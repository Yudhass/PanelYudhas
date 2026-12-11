const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec, spawn } = require('child_process');
const router = express.Router();

const SUPPORTED_VERSIONS = ['8.0', '8.1', '8.2', '8.3', '8.4', '8.5'];
const DEFAULT_EXTENSIONS = ['cli', 'fpm', 'mysql', 'mbstring', 'xml', 'curl', 'zip', 'gd', 'intl', 'bcmath'];
const COMMON_EXTENSIONS = [
  'cli', 'fpm', 'mysql', 'pgsql', 'sqlite3', 'mbstring', 'xml', 'curl',
  'zip', 'gd', 'imagick', 'intl', 'bcmath', 'soap', 'redis', 'memcached',
  'opcache', 'readline', 'bz2', 'gmp', 'ldap', 'imap'
];

const availDir = process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
const enabledDir = process.env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';

const runCmd = (cmd) => new Promise((resolve) => {
  exec(cmd, { maxBuffer: 1024 * 1024 * 10 }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: stdout || '', stderr: stderr || '' });
  });
});

function isValidVersion(v) {
  return SUPPORTED_VERSIONS.includes(String(v || '').trim());
}

function getOsInfo() {
  try {
    const raw = fs.readFileSync('/etc/os-release', 'utf8');
    const idMatch = raw.match(/^ID=(.+)$/m);
    const codenameMatch = raw.match(/^VERSION_CODENAME=(.+)$/m);
    const id = (idMatch ? idMatch[1] : '').replace(/["']/g, '').trim().toLowerCase();
    const codename = (codenameMatch ? codenameMatch[1] : '').replace(/["']/g, '').trim().toLowerCase();
    return { id, codename };
  } catch {
    return { id: 'debian', codename: '' };
  }
}

function hasPhpRepo() {
  try {
    const dir = '/etc/apt/sources.list.d';
    if (!fs.existsSync(dir)) return false;
    const files = fs.readdirSync(dir);
    for (const f of files) {
      if (/ondrej|sury/i.test(f)) return true;
      try {
        const content = fs.readFileSync(path.join(dir, f), 'utf8');
        if (/ondrej|packages\.sury\.org\/php/i.test(content)) return true;
      } catch {}
    }
    return false;
  } catch {
    return false;
  }
}

function getVersionInfo(ver) {
  const binPath = `/usr/bin/php${ver}`;
  const fpmBinPath = `/usr/sbin/php-fpm${ver}`;
  const sockPath = `/run/php/php${ver}-fpm.sock`;
  const installed = fs.existsSync(binPath);
  const fpmInstalled = fs.existsSync(fpmBinPath) || fs.existsSync(`/etc/php/${ver}/fpm`);
  const socketExists = fs.existsSync(sockPath);
  return {
    version: ver,
    installed,
    fpmInstalled,
    socketExists,
    sockPath,
    binPath
  };
}

async function getFpmDiagnostics(version) {
  const testRes = await runCmd(`php-fpm${version} -t 2>&1 || true`);
  const journalRes = await runCmd(`journalctl -u php${version}-fpm -n 25 --no-pager 2>&1 || true`);
  const statusRes = await runCmd(`systemctl status php${version}-fpm --no-pager -l 2>&1 || true`);

  const sections = [];
  if (testRes.stdout.trim()) sections.push(`=== Config Test (php-fpm${version} -t) ===\n${testRes.stdout.trim()}`);
  if (journalRes.stdout.trim()) sections.push(`=== Journalctl (php${version}-fpm) ===\n${journalRes.stdout.trim()}`);
  if (!journalRes.stdout.trim() && statusRes.stdout.trim()) sections.push(`=== Systemctl Status ===\n${statusRes.stdout.trim()}`);
  return sections.join('\n\n');
}

router.get('/versions', async (req, res) => {
  try {
    const defaultRes = await runCmd('readlink -f /usr/bin/php || true');
    const defaultBin = defaultRes.stdout.trim();
    const defaultMatch = defaultBin.match(/php(\d+\.\d+)$/);
    const defaultCli = defaultMatch ? defaultMatch[1] : '';

    const versions = [];
    for (const ver of SUPPORTED_VERSIONS) {
      const info = getVersionInfo(ver);
      let fullVersion = '';
      let fpmStatus = info.fpmInstalled ? 'inactive' : 'not-installed';

      if (info.installed) {
        const vRes = await runCmd(`php${ver} -r "echo PHP_VERSION;" 2>/dev/null || true`);
        fullVersion = vRes.stdout.trim();
      }
      if (info.fpmInstalled) {
        const sRes = await runCmd(`systemctl is-active php${ver}-fpm 2>/dev/null || true`);
        const state = sRes.stdout.trim();
        fpmStatus = state || 'inactive';
      }

      versions.push({
        ...info,
        fullVersion,
        fpmStatus,
        isDefaultCli: defaultCli === ver
      });
    }

    res.json({
      versions,
      defaultCli,
      ppaReady: hasPhpRepo(),
      defaultExtensions: DEFAULT_EXTENSIONS
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/install/stream', (req, res) => {
  const version = String(req.query.version || '').trim();
  if (!isValidVersion(version)) {
    return res.status(400).end('Versi PHP tidak valid');
  }

  const rawExt = String(req.query.extensions || '').trim();
  const extList = (rawExt ? rawExt.split(',') : DEFAULT_EXTENSIONS)
    .map((e) => e.trim().replace(/[^a-z0-9_-]/gi, ''))
    .filter(Boolean);

  const pkgs = Array.from(new Set([
    `php${version}`,
    `php${version}-fpm`,
    `php${version}-cli`,
    ...extList.map((e) => `php${version}-${e}`)
  ])).join(' ');

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const send = (obj) => {
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  const osInfo = getOsInfo();
  let repoStep = '';
  if (!hasPhpRepo()) {
    if (osInfo.id === 'ubuntu') {
      repoStep = 'apt-get update && apt-get install -y software-properties-common && add-apt-repository -y ppa:ondrej/php && ';
    } else {
      repoStep = [
        'apt-get update',
        'apt-get install -y ca-certificates curl lsb-release',
        'curl -sSLo /tmp/debsuryorg-archive-keyring.deb https://packages.sury.org/debsuryorg-archive-keyring.deb',
        'dpkg -i /tmp/debsuryorg-archive-keyring.deb',
        'rm -f /tmp/debsuryorg-archive-keyring.deb',
        'CODENAME=$(. /etc/os-release && echo "${VERSION_CODENAME:-$(lsb_release -sc)}")',
        'echo "deb [signed-by=/usr/share/keyrings/debsuryorg-archive-keyring.gpg] https://packages.sury.org/php/ ${CODENAME} main" > /etc/apt/sources.list.d/php.list'
      ].join(' && ') + ' && ';
    }
  }

  const fullScript = `export DEBIAN_FRONTEND=noninteractive; ${repoStep}apt-get update && apt-get install -y ${pkgs} && mkdir -p /run/php && chown www-data:www-data /run/php 2>/dev/null || true; systemctl daemon-reload && systemctl enable php${version}-fpm && systemctl restart php${version}-fpm`;

  send({ text: `Menyiapkan instalasi PHP ${version} (${osInfo.id || 'linux'} ${osInfo.codename || ''})...\nPaket: ${pkgs}\n` });

  const child = spawn('bash', ['-lc', fullScript], {
    env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' }
  });

  const onData = (chunk) => {
    const text = chunk.toString('utf8').replace(/\r\n/g, '\n');
    if (text) send({ text });
  };

  child.stdout.on('data', onData);
  child.stderr.on('data', onData);

  child.on('close', (code) => {
    send({ done: true, ok: code === 0, code });
    res.end();
  });

  child.on('error', (err) => {
    send({ text: `\n[error] ${err.message}\n`, done: true, ok: false });
    res.end();
  });

  req.on('close', () => {
    try { child.kill('SIGTERM'); } catch {}
  });
});

router.get('/:version/extensions', async (req, res) => {
  const version = String(req.params.version || '').trim();
  if (!isValidVersion(version)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }
  const binPath = `/usr/bin/php${version}`;
  if (!fs.existsSync(binPath)) {
    return res.status(404).json({ error: `PHP ${version} belum terpasang` });
  }

  try {
    const modRes = await runCmd(`php${version} -m 2>/dev/null || true`);
    const loadedModules = modRes.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('['));

    const pkgRes = await runCmd(`dpkg-query -W -f='\${Package}\n' "php${version}-*" 2>/dev/null || true`);
    const installedPackages = pkgRes.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const prefix = `php${version}-`;
    const installedExtNames = installedPackages.map((p) => (p.startsWith(prefix) ? p.slice(prefix.length) : p));

    res.json({
      version,
      loadedModules,
      installedPackages,
      installedExtNames,
      commonExtensions: COMMON_EXTENSIONS
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:version/extensions/install', async (req, res) => {
  const version = String(req.params.version || '').trim();
  const rawExt = String(req.body?.extension || '').trim().toLowerCase();
  if (!isValidVersion(version)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }
  const extList = rawExt
    .split(/[\s,]+/)
    .map((e) => e.replace(/[^a-z0-9_-]/g, ''))
    .filter(Boolean);
  if (!extList.length) {
    return res.status(400).json({ error: 'Nama ekstensi tidak valid' });
  }

  const pkgs = extList.map((e) => (e.startsWith(`php${version}-`) ? e : `php${version}-${e}`)).join(' ');
  const result = await runCmd(`DEBIAN_FRONTEND=noninteractive apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y ${pkgs} && systemctl restart php${version}-fpm 2>/dev/null || true`);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menginstall ${pkgs}` });
  }
  res.json({ success: true, installed: pkgs });
});

router.post('/:version/extensions/remove', async (req, res) => {
  const version = String(req.params.version || '').trim();
  const ext = String(req.body?.extension || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!isValidVersion(version)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }
  if (!ext) {
    return res.status(400).json({ error: 'Nama ekstensi tidak valid' });
  }
  if (['cli', 'fpm', 'common'].includes(ext)) {
    return res.status(400).json({ error: `Paket inti php${version}-${ext} tidak boleh dihapus dari menu ekstensi` });
  }

  const pkg = `php${version}-${ext}`;
  const result = await runCmd(`DEBIAN_FRONTEND=noninteractive apt-get remove -y ${pkg} && systemctl restart php${version}-fpm 2>/dev/null || true`);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menghapus ${pkg}` });
  }
  res.json({ success: true, removed: pkg });
});

router.get('/:version/fpm-status', async (req, res) => {
  const version = String(req.params.version || '').trim();
  if (!isValidVersion(version)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }
  const details = await getFpmDiagnostics(version);
  res.json({ version, details: details || `Tidak ada log untuk php${version}-fpm.` });
});

router.post('/uninstall', async (req, res) => {
  const version = String(req.body?.version || '').trim();
  if (!isValidVersion(version)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }
  const cmd = `DEBIAN_FRONTEND=noninteractive systemctl stop php${version}-fpm 2>/dev/null || true; DEBIAN_FRONTEND=noninteractive apt-get remove -y "php${version}-*" php${version} && apt-get autoremove -y`;
  const result = await runCmd(cmd);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menghapus PHP ${version}` });
  }
  res.json({ success: true, output: result.stdout });
});

router.post('/service', async (req, res) => {
  const version = String(req.body?.version || '').trim();
  const action = String(req.body?.action || '').trim();
  if (!isValidVersion(version)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }
  if (!['start', 'stop', 'restart', 'reload'].includes(action)) {
    return res.status(400).json({ error: 'Aksi service tidak valid' });
  }

  if (action === 'start' || action === 'restart') {
    await runCmd('mkdir -p /run/php && chown www-data:www-data /run/php 2>/dev/null || true');
  }

  const result = await runCmd(`systemctl ${action} php${version}-fpm`);
  if (!result.ok) {
    const details = await getFpmDiagnostics(version);
    return res.status(500).json({
      error: result.stderr || result.stdout || `Gagal ${action} php${version}-fpm`,
      details
    });
  }
  res.json({ success: true });
});

router.post('/set-default-cli', async (req, res) => {
  const version = String(req.body?.version || '').trim();
  if (!isValidVersion(version)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }
  const binPath = `/usr/bin/php${version}`;
  if (!fs.existsSync(binPath)) {
    return res.status(400).json({ error: `PHP ${version} belum terpasang` });
  }
  const result = await runCmd(`update-alternatives --set php ${binPath}`);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || 'Gagal mengatur CLI default' });
  }
  res.json({ success: true });
});

function parsePhpVhost(filePath, enabledList) {
  const name = path.basename(filePath);
  const content = fs.readFileSync(filePath, 'utf8');
  if (!/fastcgi_pass/i.test(content) && !/\.php/i.test(content)) return null;

  const listenMatch = content.match(/^\s*listen\s+(\d+)/m);
  const domainMatch = content.match(/^\s*server_name\s+([^;]+);/m);
  const rootMatch = content.match(/^\s*root\s+([^;]+);/m);
  const phpMatch = content.match(/php(\d+\.\d+)-fpm\.sock/);

  return {
    name,
    port: listenMatch ? listenMatch[1] : '80',
    domain: domainMatch ? domainMatch[1].trim() : '_',
    rootPath: rootMatch ? rootMatch[1].trim() : '/var/www',
    phpVersion: phpMatch ? phpMatch[1] : '',
    enabled: enabledList.includes(name)
  };
}

function buildPhpVhostConfig({ domain, port, rootPath, phpVersion }) {
  const safePort = String(port || '80').replace(/[^0-9]/g, '') || '80';
  const safeDomain = String(domain || '_').trim() || '_';
  const safeRoot = path.resolve(String(rootPath || '/var/www/html').trim());
  const sock = `/run/php/php${phpVersion}-fpm.sock`;

  return `server {
    listen ${safePort};
    listen [::]:${safePort};
    server_name ${safeDomain};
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

router.get('/projects', (req, res) => {
  try {
    const avail = fs.existsSync(availDir) ? fs.readdirSync(availDir) : [];
    const enabled = fs.existsSync(enabledDir) ? fs.readdirSync(enabledDir) : [];
    const projects = [];
    for (const file of avail) {
      const fullPath = path.join(availDir, file);
      try {
        if (!fs.statSync(fullPath).isFile()) continue;
        const parsed = parsePhpVhost(fullPath, enabled);
        if (parsed) projects.push(parsed);
      } catch {}
    }
    res.json({ projects });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/projects', async (req, res) => {
  const { name, domain, port, rootPath, phpVersion } = req.body || {};
  if (!name || !rootPath || !phpVersion) {
    return res.status(400).json({ error: 'Nama konfigurasi, Folder root, dan Versi PHP wajib diisi' });
  }
  if (!isValidVersion(phpVersion)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }

  let safeName = path.basename(String(name).trim()).replace(/[^a-zA-Z0-9._-]/g, '-');
  if (!safeName.endsWith('.conf')) safeName += '.conf';

  const resolvedRoot = path.resolve(String(rootPath).trim());
  try {
    fs.mkdirSync(resolvedRoot, { recursive: true });
    fs.mkdirSync(availDir, { recursive: true });
    fs.mkdirSync(enabledDir, { recursive: true });

    const config = buildPhpVhostConfig({ domain, port, rootPath: resolvedRoot, phpVersion });
    const availPath = path.join(availDir, safeName);
    const enabledPath = path.join(enabledDir, safeName);

    fs.writeFileSync(availPath, config, 'utf8');
    if (!fs.existsSync(enabledPath)) {
      fs.symlinkSync(availPath, enabledPath);
    }

    await runCmd(`systemctl start php${phpVersion}-fpm 2>/dev/null || true`);
    const testRes = await runCmd('nginx -t');
    if (!testRes.ok) {
      return res.status(500).json({ error: testRes.stderr || testRes.stdout || 'Konfigurasi Nginx tidak valid' });
    }
    await runCmd('systemctl reload nginx');
    res.json({ success: true, name: safeName });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/projects/:name/version', async (req, res) => {
  const safeName = path.basename(req.params.name);
  const phpVersion = String(req.body?.phpVersion || '').trim();
  if (!isValidVersion(phpVersion)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }

  const availPath = path.join(availDir, safeName);
  if (!fs.existsSync(availPath)) {
    return res.status(404).json({ error: 'Konfigurasi projek tidak ditemukan' });
  }

  try {
    let content = fs.readFileSync(availPath, 'utf8');
    const newSock = `unix:/run/php/php${phpVersion}-fpm.sock`;
    if (/unix:\/run\/php\/php[^;]*\.sock/.test(content)) {
      content = content.replace(/unix:\/run\/php\/php[^;]*\.sock/g, newSock);
    } else if (/fastcgi_pass\s+[^;]+;/.test(content)) {
      content = content.replace(/fastcgi_pass\s+[^;]+;/g, `fastcgi_pass ${newSock};`);
    } else {
      return res.status(400).json({ error: 'Baris fastcgi_pass tidak ditemukan di konfigurasi' });
    }

    fs.writeFileSync(availPath, content, 'utf8');
    await runCmd(`systemctl start php${phpVersion}-fpm 2>/dev/null || true`);
    const testRes = await runCmd('nginx -t');
    if (!testRes.ok) {
      return res.status(500).json({ error: testRes.stderr || testRes.stdout || 'Konfigurasi Nginx gagal diuji' });
    }
    await runCmd('systemctl reload nginx');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/projects/:name/toggle', async (req, res) => {
  const safeName = path.basename(req.params.name);
  const availPath = path.join(availDir, safeName);
  const enabledPath = path.join(enabledDir, safeName);
  if (!fs.existsSync(availPath)) {
    return res.status(404).json({ error: 'Konfigurasi projek tidak ditemukan' });
  }
  try {
    if (fs.existsSync(enabledPath)) {
      fs.unlinkSync(enabledPath);
    } else {
      fs.symlinkSync(availPath, enabledPath);
    }
    await runCmd('systemctl reload nginx');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/projects/:name', async (req, res) => {
  const safeName = path.basename(req.params.name);
  const availPath = path.join(availDir, safeName);
  const enabledPath = path.join(enabledDir, safeName);
  try {
    if (fs.existsSync(enabledPath)) fs.unlinkSync(enabledPath);
    if (fs.existsSync(availPath)) fs.unlinkSync(availPath);
    await runCmd('systemctl reload nginx');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


function readIniDirectives(iniPath) {
  const defaults = {
    upload_max_filesize: '2M',
    post_max_size: '8M',
    memory_limit: '128M',
    max_execution_time: '30',
    display_errors: 'Off'
  };
  if (!iniPath || !fs.existsSync(iniPath)) return defaults;
  try {
    const raw = fs.readFileSync(iniPath, 'utf8');
    const out = { ...defaults };
    for (const key of Object.keys(defaults)) {
      const m = raw.match(new RegExp(`^\\s*${key}\\s*=\\s*([^;\r\n]+)`, 'm'));
      if (m) out[key] = m[1].trim();
    }
    return out;
  } catch {
    return defaults;
  }
}

function updateIniDirectives(iniPath, updates) {
  let raw = fs.readFileSync(iniPath, 'utf8');
  for (const [key, val] of Object.entries(updates)) {
    const cleanVal = String(val || '').replace(/[\r\n;]/g, '').trim();
    if (!cleanVal) continue;
    const re = new RegExp(`^\\s*;?\\s*${key}\\s*=.*$`, 'm');
    if (re.test(raw)) {
      raw = raw.replace(re, `${key} = ${cleanVal}`);
    } else {
      raw += `\n${key} = ${cleanVal}\n`;
    }
  }
  fs.writeFileSync(iniPath, raw, 'utf8');
}

function resolveProjectDirs(rootPath) {
  const resolvedRoot = path.resolve(rootPath || '/var/www');
  let baseDir = resolvedRoot;
  if (path.basename(resolvedRoot) === 'public') {
    const parent = path.dirname(resolvedRoot);
    if (
      fs.existsSync(path.join(parent, 'composer.json')) ||
      fs.existsSync(path.join(parent, 'artisan')) ||
      fs.existsSync(path.join(parent, '.env'))
    ) {
      baseDir = parent;
    }
  }
  return { rootPath: resolvedRoot, baseDir };
}

router.get('/projects/:name/detail', async (req, res) => {
  const safeName = path.basename(req.params.name);
  const availPath = path.join(availDir, safeName);
  if (!fs.existsSync(availPath)) {
    return res.status(404).json({ error: 'Konfigurasi projek tidak ditemukan' });
  }

  try {
    const rawConfig = fs.readFileSync(availPath, 'utf8');
    const enabled = fs.existsSync(path.join(enabledDir, safeName));
    const listenMatch = rawConfig.match(/^\s*listen\s+(\d+)/m);
    const domainMatch = rawConfig.match(/^\s*server_name\s+([^;]+);/m);
    const rootMatch = rawConfig.match(/^\s*root\s+([^;]+);/m);
    const phpMatch = rawConfig.match(/php(\d+\.\d+)-fpm\.sock/);
    const bodyMatch = rawConfig.match(/^\s*client_max_body_size\s+([^;]+);/m);

    const rootPath = rootMatch ? rootMatch[1].trim() : '/var/www';
    const phpVersion = phpMatch ? phpMatch[1] : '';
    const { baseDir } = resolveProjectDirs(rootPath);

    let envPath = path.join(baseDir, '.env');
    if (!fs.existsSync(envPath) && fs.existsSync(path.join(rootPath, '.env'))) {
      envPath = path.join(rootPath, '.env');
    }
    const envExists = fs.existsSync(envPath);
    let envContent = '';
    if (envExists) {
      try { envContent = fs.readFileSync(envPath, 'utf8'); } catch {}
    }

    const iniPath = phpVersion ? `/etc/php/${phpVersion}/fpm/php.ini` : '';
    const phpIni = readIniDirectives(iniPath);
    let fpmStatus = 'not-installed';
    if (phpVersion) {
      const sRes = await runCmd(`systemctl is-active php${phpVersion}-fpm 2>/dev/null || true`);
      fpmStatus = sRes.stdout.trim() || 'inactive';
    }

    res.json({
      name: safeName,
      enabled,
      port: listenMatch ? listenMatch[1] : '80',
      domain: domainMatch ? domainMatch[1].trim() : '_',
      rootPath,
      baseDir,
      phpVersion,
      fpmStatus,
      clientMaxBodySize: bodyMatch ? bodyMatch[1].trim() : '100M',
      rawConfig,
      iniPath,
      phpIni,
      hasComposer: fs.existsSync(path.join(baseDir, 'composer.json')),
      hasArtisan: fs.existsSync(path.join(baseDir, 'artisan')),
      env: {
        exists: envExists,
        path: envPath,
        content: envContent
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/projects/:name/nginx', async (req, res) => {
  const safeName = path.basename(req.params.name);
  const availPath = path.join(availDir, safeName);
  if (!fs.existsSync(availPath)) {
    return res.status(404).json({ error: 'Konfigurasi projek tidak ditemukan' });
  }

  const prevConfig = fs.readFileSync(availPath, 'utf8');
  try {
    let nextConfig = '';
    if (typeof req.body?.rawConfig === 'string' && req.body.rawConfig.trim()) {
      nextConfig = req.body.rawConfig;
    } else {
      const { domain, port, rootPath, phpVersion, clientMaxBodySize } = req.body || {};
      const safePort = String(port || '80').replace(/[^0-9]/g, '') || '80';
      const safeDomain = String(domain || '_').trim() || '_';
      const safeRoot = path.resolve(String(rootPath || '/var/www/html').trim());
      const safeBody = String(clientMaxBodySize || '100M').replace(/[^a-zA-Z0-9]/g, '') || '100M';
      const sock = phpVersion ? `/run/php/php${phpVersion}-fpm.sock` : '/run/php/php-fpm.sock';
      fs.mkdirSync(safeRoot, { recursive: true });
      nextConfig = `server {
    listen ${safePort};
    listen [::]:${safePort};
    server_name ${safeDomain};
    root ${safeRoot};
    index index.php index.html index.htm;

    client_max_body_size ${safeBody};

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

    fs.writeFileSync(availPath, nextConfig, 'utf8');
    const testRes = await runCmd('nginx -t');
    if (!testRes.ok) {
      fs.writeFileSync(availPath, prevConfig, 'utf8');
      return res.status(400).json({ error: testRes.stderr || testRes.stdout || 'Konfigurasi Nginx tidak valid (dikembalikan ke konfigurasi sebelumnya)' });
    }
    await runCmd('systemctl reload nginx');
    res.json({ success: true });
  } catch (err) {
    try { fs.writeFileSync(availPath, prevConfig, 'utf8'); } catch {}
    res.status(500).json({ error: err.message });
  }
});

router.post('/projects/:name/php-ini', async (req, res) => {
  const { version, upload_max_filesize, post_max_size, memory_limit, max_execution_time, display_errors } = req.body || {};
  if (!isValidVersion(version)) {
    return res.status(400).json({ error: 'Versi PHP tidak valid' });
  }
  const iniPath = `/etc/php/${version}/fpm/php.ini`;
  if (!fs.existsSync(iniPath)) {
    return res.status(404).json({ error: `File ${iniPath} tidak ditemukan` });
  }
  try {
    updateIniDirectives(iniPath, {
      upload_max_filesize,
      post_max_size,
      memory_limit,
      max_execution_time,
      display_errors
    });
    const r = await runCmd(`systemctl restart php${version}-fpm`);
    if (!r.ok) {
      return res.status(500).json({ error: r.stderr || r.stdout || `php.ini tersimpan, namun gagal restart php${version}-fpm` });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/projects/:name/env', (req, res) => {
  const safeName = path.basename(req.params.name);
  const availPath = path.join(availDir, safeName);
  if (!fs.existsSync(availPath)) {
    return res.status(404).json({ error: 'Konfigurasi projek tidak ditemukan' });
  }
  try {
    const rawConfig = fs.readFileSync(availPath, 'utf8');
    const rootMatch = rawConfig.match(/^\s*root\s+([^;]+);/m);
    const rootPath = rootMatch ? rootMatch[1].trim() : '/var/www';
    const { baseDir } = resolveProjectDirs(rootPath);
    const envPath = path.join(baseDir, '.env');
    fs.writeFileSync(envPath, String(req.body?.content || ''), 'utf8');
    res.json({ success: true, path: envPath });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/projects/:name/fix-permissions', async (req, res) => {
  const safeName = path.basename(req.params.name);
  const availPath = path.join(availDir, safeName);
  if (!fs.existsSync(availPath)) {
    return res.status(404).json({ error: 'Konfigurasi projek tidak ditemukan' });
  }
  try {
    const rawConfig = fs.readFileSync(availPath, 'utf8');
    const rootMatch = rawConfig.match(/^\s*root\s+([^;]+);/m);
    const rootPath = rootMatch ? rootMatch[1].trim() : '/var/www';
    const { baseDir } = resolveProjectDirs(rootPath);
    const cmd = `chown -R www-data:www-data "${baseDir}" && ([ -d "${baseDir}/storage" ] && chmod -R 775 "${baseDir}/storage" || true) && ([ -d "${baseDir}/bootstrap/cache" ] && chmod -R 775 "${baseDir}/bootstrap/cache" || true)`;
    const r = await runCmd(cmd);
    if (!r.ok) return res.status(500).json({ error: r.stderr || r.stdout || 'Gagal mengatur permission' });
    res.json({ success: true, baseDir });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/projects/:name/run-cmd', async (req, res) => {
  const safeName = path.basename(req.params.name);
  const availPath = path.join(availDir, safeName);
  if (!fs.existsSync(availPath)) {
    return res.status(404).json({ error: 'Konfigurasi projek tidak ditemukan' });
  }
  const command = String(req.body?.command || '').trim();
  if (!command) return res.status(400).json({ error: 'Perintah tidak boleh kosong' });

  try {
    const rawConfig = fs.readFileSync(availPath, 'utf8');
    const rootMatch = rawConfig.match(/^\s*root\s+([^;]+);/m);
    const phpMatch = rawConfig.match(/php(\d+\.\d+)-fpm\.sock/);
    const rootPath = rootMatch ? rootMatch[1].trim() : '/var/www';
    const { baseDir } = resolveProjectDirs(rootPath);
    const phpBin = (phpMatch && fs.existsSync(`/usr/bin/php${phpMatch[1]}`)) ? `php${phpMatch[1]}` : 'php';

    let finalCmd = command;
    if (finalCmd.startsWith('php ')) finalCmd = `${phpBin} ${finalCmd.slice(4)}`;
    const r = await runCmd(`cd "${baseDir}" && COMPOSER_ALLOW_SUPERUSER=1 ${finalCmd} 2>&1`);
    res.json({ ok: r.ok, output: r.stdout || r.stderr || '(Selesai tanpa output)' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/projects/:name/logs', async (req, res) => {
  const safeName = path.basename(req.params.name);
  const availPath = path.join(availDir, safeName);
  let errorLogFile = '/var/log/nginx/error.log';
  let accessLogFile = '/var/log/nginx/access.log';
  let phpVersion = '';
  let rootPath = '/var/www';

  if (fs.existsSync(availPath)) {
    const raw = fs.readFileSync(availPath, 'utf8');
    const errMatch = raw.match(/^\s*error_log\s+([^;\s]+)/m);
    const accMatch = raw.match(/^\s*access_log\s+([^;\s]+)/m);
    const phpMatch = raw.match(/php(\d+\.\d+)-fpm\.sock/);
    const rootMatch = raw.match(/^\s*root\s+([^;]+);/m);
    if (errMatch && errMatch[1] !== 'off' && fs.existsSync(errMatch[1])) errorLogFile = errMatch[1];
    if (accMatch && accMatch[1] !== 'off' && fs.existsSync(accMatch[1])) accessLogFile = accMatch[1];
    if (phpMatch) phpVersion = phpMatch[1];
    if (rootMatch) rootPath = rootMatch[1].trim();
  }

  const { baseDir } = resolveProjectDirs(rootPath);
  const appLogCandidates = [
    path.join(baseDir, 'storage', 'logs', 'laravel.log'),
    path.join(baseDir, 'error_log'),
    path.join(rootPath, 'error_log')
  ];
  const appLogFile = appLogCandidates.find((p) => fs.existsSync(p)) || '';

  const [errRes, accRes, fpmRes, appRes] = await Promise.all([
    runCmd(`tail -n 80 "${errorLogFile}" 2>&1 || true`),
    runCmd(`tail -n 80 "${accessLogFile}" 2>&1 || true`),
    phpVersion
      ? runCmd(`journalctl -u php${phpVersion}-fpm -n 60 --no-pager 2>&1 || true`)
      : Promise.resolve({ stdout: '' }),
    appLogFile
      ? runCmd(`tail -n 80 "${appLogFile}" 2>&1 || true`)
      : Promise.resolve({ stdout: '' })
  ]);

  res.json({
    errorLogFile,
    errorLogs: errRes.stdout.trim(),
    accessLogFile,
    accessLogs: accRes.stdout.trim(),
    fpmUnit: phpVersion ? `php${phpVersion}-fpm` : '',
    fpmLogs: fpmRes.stdout.trim(),
    appLogFile,
    appLogs: appRes.stdout.trim()
  });
});

module.exports = router;
