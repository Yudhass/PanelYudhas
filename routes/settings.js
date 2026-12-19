const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const multer = require('multer');
const { exec } = require('child_process');
const trafficCollector = require('../lib/trafficCollector');
const { sendTelegramMessage, sendWebhookMessage, runHealthChecksOnce } = require('../lib/telegram');

const router = express.Router();

const ROOT_DIR = path.join(__dirname, '..');
const ENV_FILE = path.join(ROOT_DIR, '.env');
const AUTH_FILE = path.join(ROOT_DIR, 'config', 'auth.json');
const SETTINGS_FILE = path.join(ROOT_DIR, 'config', 'panel-settings.json');
const PKG_FILE = path.join(ROOT_DIR, 'package.json');
const IMG_DIR = path.join(ROOT_DIR, 'public', 'img');

const brandingUpload = multer({
  dest: '/tmp/yudha-panel-branding/',
  limits: { fileSize: 10 * 1024 * 1024 }
});

const DEFAULT_SETTINGS = {
  panelName: 'YudhaPanel',
  panelSubtitle: 'Ubuntu Server Control',
  panelDomain: '',
  sessionMaxAgeHours: 24,
  ipWhitelist: '',
  loginMaxAttempts: 5,
  loginLockoutMinutes: 15,
  secureCookies: false,
  uploadMaxSizeMb: 50,
  showHiddenFiles: true,
  terminalDefaultShell: 'bash',
  terminalDefaultCwd: '/var/www',
  terminalFontSize: 13,
  monitorDefaultIntervalMs: 2000,
  monitorHistoryPoints: 30,
  trafficRetentionDays: 180,
  telegramBotToken: '',
  telegramChatId: '',
  alertWebhookUrl: '',
  alertEnabled: false,
  alertDiskThreshold: 90,
  alertRamThreshold: 90,
  turnstileEnabled: false,
  turnstileSiteKey: '',
  turnstileSecretKey: ''
};

function readPanelSettings() {
  let parsed = {};
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) || {};
    }
  } catch {}
  const merged = { ...DEFAULT_SETTINGS, ...parsed };
  // Fallback to .env / process.env so Turnstile survives panel-settings.json overwrite/reset
  const envMap = readEnvFile().map;
  if (parsed.turnstileSiteKey === undefined && (envMap.TURNSTILE_SITE_KEY || process.env.TURNSTILE_SITE_KEY)) {
    merged.turnstileSiteKey = String(envMap.TURNSTILE_SITE_KEY || process.env.TURNSTILE_SITE_KEY || '').trim();
  }
  if (parsed.turnstileSecretKey === undefined && (envMap.TURNSTILE_SECRET_KEY || process.env.TURNSTILE_SECRET_KEY)) {
    merged.turnstileSecretKey = String(envMap.TURNSTILE_SECRET_KEY || process.env.TURNSTILE_SECRET_KEY || '').trim();
  }
  if (parsed.turnstileEnabled === undefined && (envMap.TURNSTILE_ENABLED !== undefined || process.env.TURNSTILE_ENABLED !== undefined)) {
    const raw = String(envMap.TURNSTILE_ENABLED ?? process.env.TURNSTILE_ENABLED).toLowerCase();
    merged.turnstileEnabled = raw === 'true' || raw === '1';
  }
  return merged;
}

function writePanelSettings(nextSettings) {
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  const merged = { ...DEFAULT_SETTINGS, ...nextSettings };
  const tmpFile = `${SETTINGS_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(tmpFile, SETTINGS_FILE);
  return merged;
}

function parseEnvContent(content) {
  const map = {};
  const lines = String(content || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    map[key] = val;
  }
  return map;
}

function readEnvFile() {
  if (!fs.existsSync(ENV_FILE)) return { raw: '', map: {} };
  const raw = fs.readFileSync(ENV_FILE, 'utf8');
  return { raw, map: parseEnvContent(raw) };
}

function updateEnvKeys(updates) {
  const { raw } = readEnvFile();
  const lines = raw ? raw.split(/\r?\n/) : [];
  const remaining = { ...updates };
  const newLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) return line;
    const key = trimmed.slice(0, eqIdx).trim();
    if (Object.prototype.hasOwnProperty.call(remaining, key)) {
      const val = remaining[key] == null ? '' : String(remaining[key]);
      delete remaining[key];
      process.env[key] = val;
      return `${key}=${val}`;
    }
    return line;
  });

  for (const [key, value] of Object.entries(remaining)) {
    const val = value == null ? '' : String(value);
    process.env[key] = val;
    if (newLines.length && newLines[newLines.length - 1] !== '') {
      newLines.push(`${key}=${val}`);
    } else if (newLines.length) {
      newLines[newLines.length - 1] = `${key}=${val}`;
    } else {
      newLines.push(`${key}=${val}`);
    }
  }

  const finalContent = newLines.filter((l, idx) => idx < newLines.length - 1 || l !== '').join('\n') + '\n';
  fs.writeFileSync(ENV_FILE, finalContent);
}

function getAdminInfo() {
  try {
    if (fs.existsSync(AUTH_FILE)) {
      const data = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
      return { username: data.username || 'admin' };
    }
  } catch {}
  return { username: null };
}

function getRuntimeInfo() {
  let version = '1.12.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(PKG_FILE, 'utf8'));
    if (pkg && pkg.version) version = pkg.version;
  } catch {}
  const mem = process.memoryUsage();
  return {
    version,
    nodeVersion: process.version,
    platform: `${os.platform()} ${os.release()} (${os.arch()})`,
    hostname: os.hostname(),
    pid: process.pid,
    uptimeSec: Math.floor(process.uptime()),
    memoryMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
    cwd: ROOT_DIR
  };
}

function getPanelVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(PKG_FILE, 'utf8'));
    if (pkg && pkg.version) return pkg.version;
  } catch {}
  return '1.12.0';
}

function getPublicMeta() {
  const settings = readPanelSettings();
  const { map } = readEnvFile();
  return {
    version: getPanelVersion(),
    panelName: settings.panelName,
    panelSubtitle: settings.panelSubtitle,
    panelDomain: settings.panelDomain,
    port: map.PORT || process.env.PORT || '8888',
    pmaDomain: map.PMA_DOMAIN || process.env.PMA_DOMAIN || '',
    uploadMaxSizeMb: settings.uploadMaxSizeMb,
    showHiddenFiles: settings.showHiddenFiles,
    defaultFileRoot: map.DEFAULT_FILE_ROOT || process.env.DEFAULT_FILE_ROOT || '/var/www',
    terminalDefaultCwd: settings.terminalDefaultCwd,
    terminalDefaultShell: settings.terminalDefaultShell,
    terminalFontSize: settings.terminalFontSize,
    monitorDefaultIntervalMs: settings.monitorDefaultIntervalMs,
    monitorHistoryPoints: settings.monitorHistoryPoints,
    trafficRetentionDays: settings.trafficRetentionDays,
    turnstileEnabled: Boolean(settings.turnstileEnabled && settings.turnstileSiteKey && settings.turnstileSecretKey),
    turnstileSiteKey: settings.turnstileEnabled ? String(settings.turnstileSiteKey || '') : ''
  };
}

router.get('/', (req, res) => {
  const { raw, map } = readEnvFile();
  const settings = readPanelSettings();
  const admin = getAdminInfo();
  const runtime = getRuntimeInfo();

  res.json({
    settings,
    admin,
    runtime,
    rawEnv: raw,
    env: {
      PORT: map.PORT || process.env.PORT || '8888',
      BIND_HOST: map.BIND_HOST || process.env.BIND_HOST || '0.0.0.0',
      TRUST_PROXY: (map.TRUST_PROXY || process.env.TRUST_PROXY || 'false') === 'true',
      SESSION_SECRET_MASKED: map.SESSION_SECRET ? `${map.SESSION_SECRET.slice(0, 4)}••••${map.SESSION_SECRET.slice(-4)}` : '(default)',
      SESSION_SECRET_LEN: (map.SESSION_SECRET || '').length,
      DEFAULT_FILE_ROOT: map.DEFAULT_FILE_ROOT || process.env.DEFAULT_FILE_ROOT || '/var/www',
      NGINX_SITES_AVAILABLE: map.NGINX_SITES_AVAILABLE || process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available',
      NGINX_SITES_ENABLED: map.NGINX_SITES_ENABLED || process.env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled',
      PMA_DIR: map.PMA_DIR || process.env.PMA_DIR || '/var/www/phpmyadmin',
      PMA_DOMAIN: map.PMA_DOMAIN || process.env.PMA_DOMAIN || '',
      DB_HOST: map.DB_HOST || process.env.DB_HOST || '127.0.0.1',
      DB_PORT: map.DB_PORT || process.env.DB_PORT || '3306',
      DB_SOCKET: map.DB_SOCKET || process.env.DB_SOCKET || '/run/mysqld/mysqld.sock',
      DB_ROOT_USER: map.DB_ROOT_USER || process.env.DB_ROOT_USER || 'root',
      HAS_DB_ROOT_PASS: Boolean(map.DB_ROOT_PASS || process.env.DB_ROOT_PASS)
    }
  });
});

router.post('/general', (req, res) => {
  const {
    panelName,
    panelSubtitle,
    panelDomain,
    port,
    bindHost,
    defaultFileRoot,
    uploadMaxSizeMb,
    showHiddenFiles,
    terminalDefaultShell,
    terminalDefaultCwd,
    terminalFontSize,
    monitorDefaultIntervalMs,
    monitorHistoryPoints,
    trafficRetentionDays
  } = req.body;

  const portNum = Number(port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return res.status(400).json({ error: 'Port panel harus angka antara 1 - 65535.' });
  }
  const uploadNum = Number(uploadMaxSizeMb);
  if (!Number.isFinite(uploadNum) || uploadNum < 1 || uploadNum > 2048) {
    return res.status(400).json({ error: 'Batas upload harus antara 1 - 2048 MB.' });
  }
  const fontNum = Number(terminalFontSize || 13);
  const histNum = Number(monitorHistoryPoints || 30);
  const allowedRetention = trafficCollector.ALLOWED_RETENTION_DAYS;
  const rawRet = Number(trafficRetentionDays);
  const retentionNum = allowedRetention.includes(rawRet) ? rawRet : trafficCollector.DEFAULT_RETENTION_DAYS;

  const prevEnv = readEnvFile().map;
  const nextBind = (bindHost || '0.0.0.0').trim();
  const nextRoot = (defaultFileRoot || '/var/www').trim();
  const restartRequired =
    String(portNum) !== String(prevEnv.PORT || process.env.PORT || '8888') ||
    nextBind !== String(prevEnv.BIND_HOST || process.env.BIND_HOST || '0.0.0.0');

  updateEnvKeys({
    PORT: String(portNum),
    BIND_HOST: nextBind,
    DEFAULT_FILE_ROOT: nextRoot
  });

  const saved = writePanelSettings({
    ...readPanelSettings(),
    panelName: (panelName || 'YudhaPanel').trim(),
    panelSubtitle: (panelSubtitle || 'Ubuntu Server Control').trim(),
    panelDomain: (panelDomain || '').trim(),
    uploadMaxSizeMb: uploadNum,
    showHiddenFiles: showHiddenFiles !== false,
    terminalDefaultShell: ['bash', 'sh', 'zsh'].includes(terminalDefaultShell) ? terminalDefaultShell : 'bash',
    terminalDefaultCwd: (terminalDefaultCwd || '/var/www').trim(),
    terminalFontSize: Math.min(22, Math.max(10, fontNum)),
    monitorDefaultIntervalMs: Number(monitorDefaultIntervalMs) >= 0 ? Number(monitorDefaultIntervalMs) : 2000,
    monitorHistoryPoints: Math.min(120, Math.max(10, histNum)),
    trafficRetentionDays: retentionNum
  });

  trafficCollector.pruneTrafficData(retentionNum);

  res.json({ success: true, settings: saved, restartRequired });
});

router.post('/branding', brandingUpload.fields([{ name: 'logo', maxCount: 1 }, { name: 'banner', maxCount: 1 }]), (req, res) => {
  try {
    fs.mkdirSync(IMG_DIR, { recursive: true });
    const updated = [];
    if (req.files && req.files.logo && req.files.logo[0]) {
      const f = req.files.logo[0];
      fs.copyFileSync(f.path, path.join(IMG_DIR, 'logo.webp'));
      fs.unlinkSync(f.path);
      updated.push('logo');
    }
    if (req.files && req.files.banner && req.files.banner[0]) {
      const f = req.files.banner[0];
      fs.copyFileSync(f.path, path.join(IMG_DIR, 'banner.png'));
      fs.unlinkSync(f.path);
      updated.push('banner');
    }
    if (!updated.length) {
      return res.status(400).json({ error: 'Pilih file logo atau banner terlebih dahulu.' });
    }
    res.json({ success: true, updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


router.post('/turnstile', (req, res) => {
  const prevSettings = readPanelSettings();
  const nextEnabled = req.body?.turnstileEnabled === undefined ? Boolean(prevSettings.turnstileEnabled) : Boolean(req.body.turnstileEnabled);
  const nextSiteKey = req.body?.turnstileSiteKey === undefined ? String(prevSettings.turnstileSiteKey || '').trim() : String(req.body.turnstileSiteKey || '').trim();
  const nextSecretKey = req.body?.turnstileSecretKey === undefined ? String(prevSettings.turnstileSecretKey || '').trim() : String(req.body.turnstileSecretKey || '').trim();

  if (nextEnabled && (!nextSiteKey || !nextSecretKey)) {
    return res.status(400).json({ error: 'Site Key dan Secret Key Cloudflare Turnstile wajib diisi sebelum mengaktifkan fitur ini.' });
  }

  const saved = writePanelSettings({
    ...prevSettings,
    turnstileEnabled: nextEnabled,
    turnstileSiteKey: nextSiteKey,
    turnstileSecretKey: nextSecretKey
  });

  updateEnvKeys({
    TURNSTILE_ENABLED: nextEnabled ? 'true' : 'false',
    TURNSTILE_SITE_KEY: nextSiteKey,
    TURNSTILE_SECRET_KEY: nextSecretKey
  });

  res.json({
    success: true,
    settings: saved,
    turnstileEnabled: nextEnabled,
    ready: Boolean(nextEnabled && nextSiteKey && nextSecretKey)
  });
});

router.post('/security', (req, res) => {
  const { sessionSecret, generateSecret, sessionMaxAgeHours, trustProxy, ipWhitelist, loginMaxAttempts, loginLockoutMinutes, secureCookies, turnstileEnabled, turnstileSiteKey, turnstileSecretKey } = req.body;
  const hours = Number(sessionMaxAgeHours);
  if (!Number.isFinite(hours) || hours < 1 || hours > 8760) {
    return res.status(400).json({ error: 'Durasi sesi harus antara 1 - 8760 jam.' });
  }

  const envUpdates = {
    TRUST_PROXY: trustProxy ? 'true' : 'false'
  };
  let restartRequired = false;

  if (generateSecret) {
    envUpdates.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
    restartRequired = true;
  } else if (sessionSecret && String(sessionSecret).trim().length > 0) {
    if (String(sessionSecret).trim().length < 16) {
      return res.status(400).json({ error: 'SESSION_SECRET minimal 16 karakter.' });
    }
    envUpdates.SESSION_SECRET = String(sessionSecret).trim();
    restartRequired = true;
  }

  const prevTrust = (readEnvFile().map.TRUST_PROXY || 'false') === 'true';
  if (Boolean(trustProxy) !== prevTrust) restartRequired = true;

  updateEnvKeys(envUpdates);
  const prevSettings = readPanelSettings();
  const nextTurnstileEnabled = turnstileEnabled === undefined ? Boolean(prevSettings.turnstileEnabled) : Boolean(turnstileEnabled);
  const nextTurnstileSiteKey = turnstileSiteKey === undefined ? String(prevSettings.turnstileSiteKey || '').trim() : String(turnstileSiteKey || '').trim();
  const nextTurnstileSecretKey = turnstileSecretKey === undefined ? String(prevSettings.turnstileSecretKey || '').trim() : String(turnstileSecretKey || '').trim();

  if (nextTurnstileEnabled && (!nextTurnstileSiteKey || !nextTurnstileSecretKey)) {
    return res.status(400).json({ error: 'Site Key dan Secret Key Cloudflare Turnstile wajib diisi sebelum mengaktifkan fitur ini.' });
  }

  const saved = writePanelSettings({
    ...prevSettings,
    sessionMaxAgeHours: hours,
    ipWhitelist: String(ipWhitelist || '').trim(),
    loginMaxAttempts: Math.min(50, Math.max(1, Number(loginMaxAttempts) || 5)),
    loginLockoutMinutes: Math.min(1440, Math.max(1, Number(loginLockoutMinutes) || 15)),
    secureCookies: Boolean(secureCookies),
    turnstileEnabled: nextTurnstileEnabled,
    turnstileSiteKey: nextTurnstileSiteKey,
    turnstileSecretKey: nextTurnstileSecretKey
  });

  updateEnvKeys({
    TURNSTILE_ENABLED: nextTurnstileEnabled ? 'true' : 'false',
    TURNSTILE_SITE_KEY: nextTurnstileSiteKey,
    TURNSTILE_SECRET_KEY: nextTurnstileSecretKey
  });

  res.json({ success: true, settings: saved, restartRequired });
});

router.post('/admin', async (req, res) => {
  const { currentPassword, newUsername, newPassword } = req.body;
  if (!currentPassword) {
    return res.status(400).json({ error: 'Password saat ini wajib diisi untuk verifikasi.' });
  }
  if (!fs.existsSync(AUTH_FILE)) {
    return res.status(404).json({ error: 'File akun admin tidak ditemukan.' });
  }

  try {
    const authData = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    const valid = await bcrypt.compare(currentPassword, authData.passwordHash);
    if (!valid) {
      return res.status(401).json({ error: 'Password saat ini salah.' });
    }

    const updatedUsername = (newUsername || authData.username).trim();
    if (updatedUsername.length < 3) {
      return res.status(400).json({ error: 'Username minimal 3 karakter.' });
    }

    let updatedHash = authData.passwordHash;
    if (newPassword && newPassword.length > 0) {
      if (newPassword.length < 6) {
        return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
      }
      updatedHash = await bcrypt.hash(newPassword, 10);
    }

    fs.writeFileSync(AUTH_FILE, JSON.stringify({ username: updatedUsername, passwordHash: updatedHash }, null, 2));
    if (req.session) req.session.username = updatedUsername;

    res.json({ success: true, username: updatedUsername });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/services', (req, res) => {
  const {
    nginxSitesAvailable,
    nginxSitesEnabled,
    pmaDir,
    pmaDomain,
    dbHost,
    dbPort,
    dbSocket,
    dbRootUser,
    dbRootPass,
    clearDbPass
  } = req.body;

  const updates = {
    NGINX_SITES_AVAILABLE: (nginxSitesAvailable || '/etc/nginx/sites-available').trim(),
    NGINX_SITES_ENABLED: (nginxSitesEnabled || '/etc/nginx/sites-enabled').trim(),
    PMA_DIR: (pmaDir || '/var/www/phpmyadmin').trim(),
    PMA_DOMAIN: (pmaDomain || '').trim(),
    DB_HOST: (dbHost || '127.0.0.1').trim(),
    DB_PORT: String(Number(dbPort) || 3306),
    DB_SOCKET: (dbSocket || '').trim(),
    DB_ROOT_USER: (dbRootUser || 'root').trim()
  };

  if (clearDbPass) {
    updates.DB_ROOT_PASS = '';
  } else if (typeof dbRootPass === 'string' && dbRootPass.length > 0) {
    updates.DB_ROOT_PASS = dbRootPass;
  }

  updateEnvKeys(updates);
  res.json({ success: true });
});

router.post('/test-db', async (req, res) => {
  const { dbHost, dbPort, dbSocket, dbRootUser, dbRootPass } = req.body || {};
  const user = (dbRootUser || process.env.DB_ROOT_USER || 'root').trim();
  const password = typeof dbRootPass === 'string' && dbRootPass.length > 0 ? dbRootPass : (process.env.DB_ROOT_PASS || '');
  const socketPath = typeof dbSocket === 'string' ? dbSocket.trim() : (process.env.DB_SOCKET || '');
  const host = (dbHost || process.env.DB_HOST || '127.0.0.1').trim();
  const port = Number(dbPort || process.env.DB_PORT || 3306);

  const cfg = socketPath && fs.existsSync(socketPath)
    ? { socketPath, user, password }
    : { host, port, user, password };

  let conn;
  try {
    conn = await mysql.createConnection(cfg);
    const [rows] = await conn.query('SELECT VERSION() AS version');
    res.json({
      success: true,
      version: rows[0]?.version || 'Connected',
      mode: cfg.socketPath ? `Socket (${cfg.socketPath})` : `TCP (${host}:${port})`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
});

router.post('/raw-env', (req, res) => {
  const { rawEnv } = req.body;
  if (typeof rawEnv !== 'string' || !rawEnv.trim()) {
    return res.status(400).json({ error: 'Isi .env tidak boleh kosong.' });
  }
  fs.writeFileSync(ENV_FILE, rawEnv.endsWith('\n') ? rawEnv : rawEnv + '\n');
  const parsed = parseEnvContent(rawEnv);
  for (const [k, v] of Object.entries(parsed)) {
    process.env[k] = v;
  }
  res.json({ success: true, restartRequired: true });
});

router.get('/logs', (req, res) => {
  exec('pm2 logs yudha-panel --nostream --lines 80', { timeout: 5000 }, (err, stdout, stderr) => {
    const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
    if (!err && combined) {
      return res.json({ logs: combined });
    }
    const home = process.env.HOME || '/root';
    const outLog = path.join(home, '.pm2', 'logs', 'yudha-panel-out.log');
    const errLog = path.join(home, '.pm2', 'logs', 'yudha-panel-error.log');
    let fallback = '';
    try {
      if (fs.existsSync(outLog)) fallback += '=== STDOUT ===\n' + fs.readFileSync(outLog, 'utf8').split('\n').slice(-50).join('\n') + '\n';
      if (fs.existsSync(errLog)) fallback += '=== STDERR ===\n' + fs.readFileSync(errLog, 'utf8').split('\n').slice(-50).join('\n');
    } catch {}
    res.json({ logs: fallback.trim() || 'Log PM2 tidak ditemukan atau panel tidak berjalan via PM2.' });
  });
});

router.post('/restart-panel', (req, res) => {
  res.json({ success: true, message: 'Perintah restart panel dikirim.' });
  setTimeout(() => {
    exec('pm2 restart yudha-panel', (err) => {
      if (err) process.exit(0);
    });
  }, 400);
});


function execAsync(cmd, timeout = 10000) {
  const env = {
    ...process.env,
    PATH: `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${process.env.PATH || ''}`
  };
  return new Promise((resolve) => {
    exec(cmd, { timeout, env }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? err.code : 0, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

function parseListeningPorts(raw) {
  const lines = String(raw || '').split(/\r?\n/);
  const items = [];
  const seen = new Set();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^(Netid|Proto)\b/i.test(trimmed)) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 4) continue;
    const proto = cols[0].replace(/\d+$/, '').toLowerCase();
    // Find local address:port column (usually col 4 in ss, col 3 in netstat)
    let local = cols[4] && cols[4].includes(':') ? cols[4] : (cols[3] && cols[3].includes(':') ? cols[3] : '');
    if (!local) continue;
    const lastColon = local.lastIndexOf(':');
    if (lastColon === -1) continue;
    const addr = local.slice(0, lastColon).replace(/^\[|\]$/g, '') || '*';
    const port = local.slice(lastColon + 1);
    if (!port || port === '*') continue;
    const procMatch = trimmed.match(/users:\(\("([^"]+)"/) || trimmed.match(/\d+\/([^\s]+)/);
    const procName = procMatch ? procMatch[1] : '-';
    const isLocalOnly = addr === '127.0.0.1' || addr === '::1' || addr.startsWith('127.') || addr.startsWith('127.0.0.');
    const key = `${proto}|${addr}|${port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ proto, addr, port, process: procName, isLocalOnly });
  }
  items.sort((a, b) => Number(a.port) - Number(b.port));
  return items;
}

function parseUfwStatus(raw) {
  const lines = String(raw || '').split(/\r?\n/);
  let active = false;
  let defaultIncoming = 'unknown';
  let defaultOutgoing = 'unknown';
  const rules = [];
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith('Status:')) {
      active = t.toLowerCase().includes('active') && !t.toLowerCase().includes('inactive');
    } else if (t.startsWith('Default:')) {
      const inc = t.match(/(\w+)\s*\(incoming\)/i);
      const out = t.match(/(\w+)\s*\(outgoing\)/i);
      if (inc) defaultIncoming = inc[1];
      if (out) defaultOutgoing = out[1];
    } else {
      const rm = t.match(/^\[\s*(\d+)\]\s+(.+?)\s{2,}(ALLOW IN|DENY IN|LIMIT IN|REJECT IN|ALLOW OUT|DENY OUT|ALLOW|DENY|LIMIT|REJECT)\s+(.*)$/i);
      if (rm) {
        rules.push({
          num: Number(rm[1]),
          to: rm[2].trim(),
          action: rm[3].trim(),
          from: rm[4].trim(),
          raw: t
        });
      }
    }
  }
  return { active, defaultIncoming, defaultOutgoing, rules };
}


function parseProcNetPorts() {
  const results = [];
  const seen = new Set();
  const decodeHexIp4 = (hex) => {
    const b = hex.match(/../g);
    if (!b || b.length !== 4) return '0.0.0.0';
    return b.reverse().map((x) => parseInt(x, 16)).join('.');
  };
  const files = [
    { file: '/proc/net/tcp', proto: 'tcp', is6: false },
    { file: '/proc/net/tcp6', proto: 'tcp', is6: true }
  ];
  for (const { file, proto, is6 } of files) {
    try {
      if (!fs.existsSync(file)) continue;
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(1);
      for (const line of lines) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 4) continue;
        const st = cols[3];
        if (st !== '0A') continue; // 0A = TCP_LISTEN
        const [hexIp, hexPort] = cols[1].split(':');
        const port = String(parseInt(hexPort, 16));
        let addr = is6 ? (hexIp === '00000000000000000000000000000000' ? '::' : (hexIp.endsWith('01000000') || hexIp === '00000000000000000000000001000000' ? '::1' : '::')) : decodeHexIp4(hexIp);
        const isLocalOnly = addr === '127.0.0.1' || addr === '::1' || addr.startsWith('127.');
        const key = `${proto}|${addr}|${port}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({ proto, addr, port, process: '-', isLocalOnly });
      }
    } catch {}
  }
  return results;
}

function buildPortCatalog(listening, ufwRules, panelPort, pmaPort) {
  const known = {
    '22': { label: 'SSH Server', category: 'Kritis', risk: 'high', advice: 'Gunakan LIMIT untuk cegah brute-force' },
    '80': { label: 'HTTP Web (Nginx)', category: 'Web', risk: 'normal', advice: 'Buka untuk trafik web publik' },
    '443': { label: 'HTTPS Web (SSL)', category: 'Web', risk: 'normal', advice: 'Buka untuk trafik HTTPS publik' },
    '3306': { label: 'MariaDB / MySQL', category: 'Database (Kritis)', risk: 'critical', advice: 'Sebaiknya hanya Lokal (127.0.0.1) atau blokir dari luar!' },
    '6379': { label: 'Redis', category: 'Database (Kritis)', risk: 'critical', advice: 'Sebaiknya hanya Lokal / blokir publik' },
    '5432': { label: 'PostgreSQL', category: 'Database (Kritis)', risk: 'critical', advice: 'Sebaiknya hanya Lokal / blokir publik' },
    '27017': { label: 'MongoDB', category: 'Database (Kritis)', risk: 'critical', advice: 'Sebaiknya hanya Lokal / blokir publik' },
    [String(panelPort)]: { label: 'YudhaPanel (Panel Kontrol)', category: 'Panel (Kritis)', risk: 'critical', advice: 'Tutup publik jika sudah pakai Domain Tunnel / IP Whitelist' },
    [String(pmaPort)]: { label: 'phpMyAdmin', category: 'Database UI (Kritis)', risk: 'critical', advice: 'Tutup publik jika sudah pakai Domain Tunnel (db.domain)' }
  };

  const byPort = new Map();
  for (const item of listening) {
    const p = String(item.port);
    if (!byPort.has(p)) {
      byPort.set(p, {
        port: p,
        protos: new Set([item.proto]),
        addrs: new Set([item.addr]),
        processes: new Set(item.process && item.process !== '-' ? [item.process] : []),
        isLocalOnly: item.isLocalOnly,
        active: true
      });
    } else {
      const ex = byPort.get(p);
      ex.protos.add(item.proto);
      ex.addrs.add(item.addr);
      if (item.process && item.process !== '-') ex.processes.add(item.process);
      if (!item.isLocalOnly) ex.isLocalOnly = false;
    }
  }

  for (const [kp, meta] of Object.entries(known)) {
    if (!byPort.has(kp)) {
      byPort.set(kp, {
        port: kp,
        protos: new Set(['tcp']),
        addrs: new Set([]),
        processes: new Set([]),
        isLocalOnly: true,
        active: false
      });
    }
  }

  const catalog = [];
  for (const [p, info] of byPort.entries()) {
    const meta = known[p] || {
      label: Array.from(info.processes)[0] || `Service Port ${p}`,
      category: 'Layanan',
      risk: 'normal',
      advice: 'Atur akses sesuai kebutuhan aplikasi'
    };
    const matchedRules = ufwRules.filter((r) => {
      const toPart = String(r.to || '').split('/')[0].trim();
      return toPart === p || toPart.startsWith(p + ' ');
    });
    catalog.push({
      port: p,
      label: meta.label,
      category: meta.category,
      risk: meta.risk,
      advice: meta.advice,
      active: info.active,
      protos: Array.from(info.protos),
      addrs: Array.from(info.addrs),
      processes: Array.from(info.processes),
      isLocalOnly: info.isLocalOnly,
      ufwRules: matchedRules
    });
  }

  catalog.sort((a, b) => {
    const order = { critical: 0, high: 1, normal: 2 };
    const ra = order[a.risk] ?? 2;
    const rb = order[b.risk] ?? 2;
    if (ra !== rb) return ra - rb;
    return Number(a.port) - Number(b.port);
  });
  return catalog;
}

router.get('/firewall', async (req, res) => {
  let [ssRes, whichUfw] = await Promise.all([
    execAsync('ss -tulnp'),
    execAsync('which ufw')
  ]);
  if (!ssRes.stdout.trim()) ssRes = await execAsync('ss -tuln');
  if (!ssRes.stdout.trim()) ssRes = await execAsync('netstat -tulnp');
  let listening = parseListeningPorts(ssRes.stdout);
  if (!listening.length) {
    listening = parseProcNetPorts();
  }

  const ufwInstalled = Boolean((whichUfw.ok && whichUfw.stdout.trim()) || fs.existsSync('/usr/sbin/ufw') || fs.existsSync('/sbin/ufw'));
  let ufw = { installed: ufwInstalled, active: false, defaultIncoming: '-', defaultOutgoing: '-', rules: [], raw: '' };

  if (ufwInstalled) {
    const st = await execAsync('ufw status numbered');
    const stVerb = await execAsync('ufw status verbose');
    const parsed = parseUfwStatus(st.stdout + '\n' + stVerb.stdout);
    const rulesParsed = parseUfwStatus(st.stdout);
    ufw = {
      installed: true,
      active: parsed.active,
      defaultIncoming: parsed.defaultIncoming,
      defaultOutgoing: parsed.defaultOutgoing,
      rules: rulesParsed.rules,
      raw: st.stdout.trim()
    };
  }

  const envMap = readEnvFile().map;
  const panelPort = envMap.PORT || process.env.PORT || '8888';
  const bindHost = envMap.BIND_HOST || process.env.BIND_HOST || '0.0.0.0';
  let pmaPort = '8081';
  try {
    const availDir = envMap.NGINX_SITES_AVAILABLE || process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
    const pmaConf = path.join(availDir, 'phpmyadmin.conf');
    if (fs.existsSync(pmaConf)) {
      const m = fs.readFileSync(pmaConf, 'utf8').match(/listen\s+(\d+);/);
      if (m) pmaPort = m[1];
    }
  } catch {}

  const settings = readPanelSettings();
  const catalog = buildPortCatalog(listening, ufw.rules, panelPort, pmaPort);

  res.json({
    listening,
    catalog,
    ufw,
    panelPort,
    pmaPort,
    bindHost,
    ipWhitelist: settings.ipWhitelist || ''
  });
});

router.post('/firewall/quick-port', async (req, res) => {
  const { port, action, fromIp } = req.body;
  const cleanPort = String(port || '').trim();
  if (!/^\d{1,5}$/.test(cleanPort)) {
    return res.status(400).json({ error: 'Port tidak valid.' });
  }
  const whichUfw = await execAsync('which ufw');
  if (!whichUfw.ok && !fs.existsSync('/usr/sbin/ufw')) {
    return res.status(400).json({ error: 'UFW belum terinstal di server (apt-get install -y ufw).' });
  }

  let cmd = '';
  if (action === 'allow') cmd = `ufw allow ${cleanPort}/tcp`;
  else if (action === 'deny') cmd = `ufw deny ${cleanPort}/tcp`;
  else if (action === 'limit') cmd = `ufw limit ${cleanPort}/tcp`;
  else if (action === 'allow-ip') {
    const cleanIp = String(fromIp || '').trim();
    if (!cleanIp || !/^[0-9a-fA-F.:/]+$/.test(cleanIp)) {
      return res.status(400).json({ error: 'Format IP/CIDR tidak valid.' });
    }
    cmd = `ufw allow from ${cleanIp} to any port ${cleanPort} proto tcp`;
  } else {
    return res.status(400).json({ error: 'Aksi tidak valid.' });
  }

  const r = await execAsync(cmd);
  if (!r.ok) return res.status(500).json({ error: r.stderr || r.stdout || 'Gagal menerapkan aturan UFW' });
  res.json({ success: true, output: r.stdout.trim() });
});

router.post('/firewall/access-mode', async (req, res) => {
  const { mode, ipWhitelist } = req.body;
  const envMap = readEnvFile().map;
  const panelPort = envMap.PORT || process.env.PORT || '8888';

  if (mode === 'local-tunnel') {
    updateEnvKeys({ BIND_HOST: '127.0.0.1', TRUST_PROXY: 'true' });
    await execAsync(`ufw deny ${panelPort}/tcp`);
    return res.json({
      success: true,
      restartRequired: true,
      message: `Mode Lokal / Tunnel aktif: BIND_HOST=127.0.0.1, TRUST_PROXY=true, port ${panelPort} ditutup dari publik.`
    });
  }

  if (mode === 'ip-only') {
    const wl = String(ipWhitelist || '').trim();
    if (!wl) {
      return res.status(400).json({ error: 'Masukkan minimal 1 IP / prefix IP (misal: 192.168.2. atau 103.x.x.x).' });
    }
    updateEnvKeys({ BIND_HOST: '0.0.0.0' });
    writePanelSettings({ ...readPanelSettings(), ipWhitelist: wl });
    return res.json({
      success: true,
      restartRequired: true,
      message: `Mode Khusus IP aktif: hanya IP (${wl}) dan localhost yang diizinkan mengakses panel.`
    });
  }

  if (mode === 'public') {
    updateEnvKeys({ BIND_HOST: '0.0.0.0' });
    writePanelSettings({ ...readPanelSettings(), ipWhitelist: '' });
    return res.json({
      success: true,
      restartRequired: true,
      message: 'Mode Publik aktif: panel dapat diakses dari semua IP (0.0.0.0).'
    });
  }

  return res.status(400).json({ error: 'Mode akses tidak dikenal.' });
});


router.post('/firewall/install', async (req, res) => {
  const hasApt = fs.existsSync('/usr/bin/apt-get');
  const hasDnf = fs.existsSync('/usr/bin/dnf');
  const hasYum = fs.existsSync('/usr/bin/yum');
  let cmd = '';
  if (hasApt) {
    cmd = 'DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y ufw';
  } else if (hasDnf) {
    cmd = 'dnf install -y ufw';
  } else if (hasYum) {
    cmd = 'yum install -y ufw';
  } else {
    return res.status(400).json({ error: 'Package manager tidak dikenali untuk install UFW otomatis.' });
  }
  const r = await execAsync(cmd, 120000);
  if (!r.ok) {
    return res.status(500).json({ error: r.stderr || r.stdout || 'Gagal menginstall UFW' });
  }
  res.json({ success: true, output: r.stdout.trim() });
});

router.post('/firewall/toggle', async (req, res) => {
  const { enable } = req.body;
  const whichUfw = await execAsync('which ufw');
  if (!whichUfw.ok || !whichUfw.stdout.trim()) {
    return res.status(400).json({ error: 'UFW belum terinstal di server. Jalankan: apt-get install -y ufw' });
  }
  if (enable) {
    // Safety: always ensure SSH 22 is allowed before enabling UFW
    await execAsync('ufw allow 22/tcp');
    const r = await execAsync('ufw --force enable');
    if (!r.ok) return res.status(500).json({ error: r.stderr || r.stdout || 'Gagal mengaktifkan UFW' });
  } else {
    const r = await execAsync('ufw disable');
    if (!r.ok) return res.status(500).json({ error: r.stderr || r.stdout || 'Gagal menonaktifkan UFW' });
  }
  res.json({ success: true });
});

router.post('/firewall/rule', async (req, res) => {
  const { port, proto, action, fromIp, comment } = req.body;
  const cleanPort = String(port || '').trim();
  if (!/^\d{1,5}(:\d{1,5})?$/.test(cleanPort)) {
    return res.status(400).json({ error: 'Format port tidak valid. Contoh: 80, 443, atau 3000:3010' });
  }
  const cleanAction = ['allow', 'deny', 'limit', 'reject'].includes(action) ? action : 'allow';
  const cleanProto = ['tcp', 'udp', 'any'].includes(proto) ? proto : 'tcp';
  const cleanFrom = String(fromIp || '').trim();
  if (cleanFrom && !/^[0-9a-fA-F.:/]+$/.test(cleanFrom)) {
    return res.status(400).json({ error: 'Format IP/CIDR sumber tidak valid.' });
  }
  const cleanComment = String(comment || '').replace(/["'`$\\]/g, '').trim();

  let cmd = '';
  const portSpec = cleanProto === 'any' ? cleanPort : `${cleanPort}/${cleanProto}`;
  if (cleanFrom) {
    cmd = `ufw ${cleanAction} from ${cleanFrom} to any port ${cleanPort}${cleanProto === 'any' ? '' : ' proto ' + cleanProto}`;
  } else {
    cmd = `ufw ${cleanAction} ${portSpec}`;
  }
  if (cleanComment) {
    cmd += ` comment "${cleanComment}"`;
  }

  const r = await execAsync(cmd);
  if (!r.ok) return res.status(500).json({ error: r.stderr || r.stdout || 'Gagal menambah aturan firewall' });
  res.json({ success: true, output: r.stdout.trim() });
});

router.post('/firewall/delete', async (req, res) => {
  const num = Number(req.body.ruleNum);
  if (!Number.isInteger(num) || num < 1) {
    return res.status(400).json({ error: 'Nomor rule tidak valid.' });
  }
  const r = await execAsync(`ufw --force delete ${num}`);
  if (!r.ok) return res.status(500).json({ error: r.stderr || r.stdout || 'Gagal menghapus rule' });
  res.json({ success: true });
});

router.post('/firewall/preset', async (req, res) => {
  const { preset } = req.body;
  const port = readEnvFile().map.PORT || process.env.PORT || '8888';

  if (preset === 'web-ssh') {
    await execAsync('ufw default deny incoming');
    await execAsync('ufw default allow outgoing');
    await execAsync('ufw limit 22/tcp');
    await execAsync('ufw allow 80/tcp');
    await execAsync('ufw allow 443/tcp');
    return res.json({ success: true, message: 'Rule aman diterapkan: SSH (22 limit), HTTP (80), HTTPS (443), default incoming deny.' });
  }

  if (preset === 'lock-panel-external') {
    updateEnvKeys({ BIND_HOST: '127.0.0.1' });
    await execAsync(`ufw deny ${port}/tcp`);
    return res.json({
      success: true,
      restartRequired: true,
      message: `BIND_HOST diubah ke 127.0.0.1 dan port ${port}/tcp diblokir dari luar. Panel hanya bisa diakses lewat reverse proxy / Cloudflare Tunnel.`
    });
  }

  return res.status(400).json({ error: 'Preset tidak dikenal.' });
});

router.post('/notifications', (req, res) => {
  const {
    telegramBotToken,
    telegramChatId,
    alertWebhookUrl,
    alertEnabled,
    alertDiskThreshold,
    alertRamThreshold
  } = req.body || {};

  const saved = writePanelSettings({
    ...readPanelSettings(),
    telegramBotToken: String(telegramBotToken || '').trim(),
    telegramChatId: String(telegramChatId || '').trim(),
    alertWebhookUrl: String(alertWebhookUrl || '').trim(),
    alertEnabled: Boolean(alertEnabled),
    alertDiskThreshold: Math.min(99, Math.max(50, Number(alertDiskThreshold) || 90)),
    alertRamThreshold: Math.min(99, Math.max(50, Number(alertRamThreshold) || 90))
  });
  res.json({ success: true, settings: saved });
});

router.post('/notifications/test', async (req, res) => {
  const { telegramBotToken, telegramChatId, alertWebhookUrl } = req.body || {};
  const results = {};
  if (telegramBotToken || telegramChatId || readPanelSettings().telegramBotToken) {
    results.telegram = await sendTelegramMessage(
      '✅ <b>Tes Notifikasi YudhaPanel</b>\nBot Telegram terhubung dengan sukses!',
      telegramBotToken,
      telegramChatId
    );
  }
  const whUrl = String(alertWebhookUrl || readPanelSettings().alertWebhookUrl || '').trim();
  if (whUrl) {
    results.webhook = await sendWebhookMessage('Tes Notifikasi YudhaPanel', 'Webhook alert terhubung dengan sukses!', 'info', whUrl);
  }
  if (!results.telegram && !results.webhook) {
    return res.status(400).json({ error: 'Isi Telegram Bot Token & Chat ID atau URL Webhook terlebih dahulu.' });
  }
  const anyOk = (results.telegram && results.telegram.ok) || (results.webhook && results.webhook.ok);
  if (!anyOk) {
    return res.status(500).json({ error: results.telegram?.error || results.webhook?.error || 'Gagal mengirim notifikasi tes', results });
  }
  res.json({ success: true, results });
});

router.post('/notifications/check-now', async (req, res) => {
  try {
    const out = await runHealthChecksOnce({ manual: true });
    res.json({ success: true, ...out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


const LOGIN_HISTORY_FILE = path.join(ROOT_DIR, 'config', 'login-history.json');
const PROJECT_NOTES_FILE = path.join(ROOT_DIR, 'config', 'project-notes.json');

function readProjectNotes() {
  try {
    if (fs.existsSync(PROJECT_NOTES_FILE)) {
      const data = JSON.parse(fs.readFileSync(PROJECT_NOTES_FILE, 'utf8'));
      return data && typeof data === 'object' ? data : {};
    }
  } catch {}
  return {};
}

router.get('/changelog', (req, res) => {
  const clFile = path.join(ROOT_DIR, 'CHANGELOG.md');
  let content = '';
  try {
    if (fs.existsSync(clFile)) content = fs.readFileSync(clFile, 'utf8');
  } catch {}
  res.json({ version: getPanelVersion(), content });
});

router.get('/login-history', (req, res) => {
  try {
    const history = fs.existsSync(LOGIN_HISTORY_FILE)
      ? JSON.parse(fs.readFileSync(LOGIN_HISTORY_FILE, 'utf8'))
      : [];
    res.json({ history: Array.isArray(history) ? history : [] });
  } catch {
    res.json({ history: [] });
  }
});

router.get('/project-notes', (req, res) => {
  const key = String(req.query.key || '').trim();
  const notes = readProjectNotes();
  if (key) return res.json({ key, ...(notes[key] || { note: '', updatedAt: null }) });
  res.json({ notes });
});

router.post('/project-notes', (req, res) => {
  const { key, note } = req.body || {};
  const cleanKey = String(key || '').trim();
  if (!cleanKey || cleanKey.length > 120) {
    return res.status(400).json({ error: 'Key projek tidak valid.' });
  }
  const notes = readProjectNotes();
  const cleanNote = String(note || '').slice(0, 2000);
  if (!cleanNote.trim()) {
    delete notes[cleanKey];
  } else {
    notes[cleanKey] = { note: cleanNote, updatedAt: new Date().toISOString() };
  }
  fs.mkdirSync(path.dirname(PROJECT_NOTES_FILE), { recursive: true });
  fs.writeFileSync(PROJECT_NOTES_FILE, JSON.stringify(notes, null, 2));
  res.json({ success: true, key: cleanKey, entry: notes[cleanKey] || { note: '', updatedAt: null } });
});

router.get('/swap', async (req, res) => {
  const [swRes, freeRes] = await Promise.all([
    execAsync('swapon --show=NAME,SIZE,USED --bytes --noheadings'),
    execAsync('free -b')
  ]);
  const swaps = [];
  for (const line of String(swRes.stdout || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const cols = t.split(/\s+/);
    if (cols.length >= 3) {
      swaps.push({
        name: cols[0],
        sizeMb: Math.round((Number(cols[1]) || 0) / 1024 / 1024),
        usedMb: Math.round((Number(cols[2]) || 0) / 1024 / 1024)
      });
    }
  }
  let totalMb = 0;
  let usedMb = 0;
  const swapLine = String(freeRes.stdout || '').split(/\r?\n/).find((l) => /^Swap:/i.test(l.trim()));
  if (swapLine) {
    const cols = swapLine.trim().split(/\s+/);
    totalMb = Math.round((Number(cols[1]) || 0) / 1024 / 1024);
    usedMb = Math.round((Number(cols[2]) || 0) / 1024 / 1024);
  }
  res.json({
    active: totalMb > 0 || swaps.length > 0,
    totalMb,
    usedMb,
    swaps,
    hasSwapfile: fs.existsSync('/swapfile')
  });
});

router.post('/swap', async (req, res) => {
  const { action = 'create', sizeGb = 2 } = req.body || {};
  if (action === 'remove') {
    if (!fs.existsSync('/swapfile')) {
      return res.status(400).json({ error: 'File /swapfile tidak ditemukan.' });
    }
    await execAsync('swapoff /swapfile', 30000);
    await execAsync('rm -f /swapfile', 10000);
    await execAsync("sed -i '\|/swapfile|d' /etc/fstab", 10000);
    return res.json({ success: true, message: 'Swapfile berhasil dihapus.' });
  }

  const gb = Number(sizeGb);
  if (![1, 2, 4, 8].includes(gb)) {
    return res.status(400).json({ error: 'Ukuran swap harus 1, 2, 4, atau 8 GB.' });
  }
  if (fs.existsSync('/swapfile')) {
    return res.status(400).json({ error: '/swapfile sudah ada. Hapus swapfile lama terlebih dahulu jika ingin mengubah ukuran.' });
  }

  const mb = gb * 1024;
  const createCmd = `fallocate -l ${gb}G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=${mb}`;
  const r1 = await execAsync(createCmd, 120000);
  if (!r1.ok) return res.status(500).json({ error: r1.stderr || r1.stdout || 'Gagal membuat /swapfile' });

  const r2 = await execAsync('chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile', 30000);
  if (!r2.ok) {
    await execAsync('rm -f /swapfile');
    return res.status(500).json({ error: r2.stderr || r2.stdout || 'Gagal mengaktifkan swap' });
  }
  await execAsync("grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab");
  res.json({ success: true, message: `Swap ${gb} GB berhasil dibuat dan diaktifkan!` });
});

router.post('/import', (req, res) => {
  const payload = req.body || {};
  if (!payload || typeof payload !== 'object' || (!payload.settings && !payload.env)) {
    return res.status(400).json({ error: 'Format JSON konfigurasi tidak valid.' });
  }
  if (payload.settings && typeof payload.settings === 'object') {
    const allowedKeys = Object.keys(DEFAULT_SETTINGS);
    const filtered = {};
    for (const k of allowedKeys) {
      if (Object.prototype.hasOwnProperty.call(payload.settings, k)) {
        filtered[k] = payload.settings[k];
      }
    }
    writePanelSettings({ ...readPanelSettings(), ...filtered });
  }
  let restartRequired = false;
  if (payload.env && typeof payload.env === 'object') {
    const allowedEnv = [
      'PORT', 'BIND_HOST', 'TRUST_PROXY', 'DEFAULT_FILE_ROOT',
      'NGINX_SITES_AVAILABLE', 'NGINX_SITES_ENABLED', 'PMA_DIR',
      'PMA_DOMAIN', 'DB_HOST', 'DB_PORT', 'DB_SOCKET', 'DB_ROOT_USER'
    ];
    const envUpdates = {};
    for (const k of allowedEnv) {
      if (Object.prototype.hasOwnProperty.call(payload.env, k) && payload.env[k] !== undefined) {
        envUpdates[k] = typeof payload.env[k] === 'boolean' ? (payload.env[k] ? 'true' : 'false') : String(payload.env[k]);
      }
    }
    if (Object.keys(envUpdates).length) {
      updateEnvKeys(envUpdates);
      restartRequired = true;
    }
  }
  res.json({ success: true, restartRequired, message: 'Konfigurasi panel berhasil diimpor.' });
});

module.exports = router;
module.exports.getPublicMeta = getPublicMeta;
module.exports.readPanelSettings = readPanelSettings;
