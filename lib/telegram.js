const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const { exec } = require('child_process');

const SETTINGS_FILE = path.join(__dirname, '..', 'config', 'panel-settings.json');
const ALERT_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes
const activeAlerts = new Map(); // key -> { ts, message }
let monitorTimer = null;

function readSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    }
  } catch {}
  return {};
}

function httpPostJson(targetUrl, bodyObj, timeoutMs = 10000) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(targetUrl);
      const isHttps = parsed.protocol === 'https:';
      const mod = isHttps ? https : http;
      const payload = JSON.stringify(bodyObj);
      const req = mod.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (isHttps ? 443 : 80),
          path: parsed.pathname + parsed.search,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload)
          },
          timeout: timeoutMs
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => { raw += c; });
          res.on('end', () => {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body: raw });
          });
        }
      );
      req.on('error', (err) => resolve({ ok: false, error: err.message }));
      req.on('timeout', () => {
        try { req.destroy(); } catch {}
        resolve({ ok: false, error: 'Request timeout' });
      });
      req.write(payload);
      req.end();
    } catch (err) {
      resolve({ ok: false, error: err.message });
    }
  });
}

async function sendTelegramMessage(text, overrideToken = '', overrideChatId = '') {
  const cfg = readSettings();
  const token = String(overrideToken || cfg.telegramBotToken || '').trim();
  const chatId = String(overrideChatId || cfg.telegramChatId || '').trim();
  if (!token || !chatId) {
    return { ok: false, error: 'Telegram Bot Token atau Chat ID belum dikonfigurasi' };
  }
  const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
  const res = await httpPostJson(url, {
    chat_id: chatId,
    text: String(text),
    parse_mode: 'HTML',
    disable_web_page_preview: true
  });
  if (!res.ok) {
    let errMsg = res.error || `HTTP ${res.status}`;
    try {
      const j = JSON.parse(res.body || '{}');
      if (j.description) errMsg = j.description;
    } catch {}
    return { ok: false, error: errMsg };
  }
  return { ok: true };
}

async function sendWebhookMessage(title, message, level = 'warn', overrideUrl = '') {
  const cfg = readSettings();
  const webhookUrl = String(overrideUrl || cfg.alertWebhookUrl || '').trim();
  if (!webhookUrl) return { ok: false, skipped: true };
  const host = os.hostname();
  const payload = {
    source: cfg.panelName || 'YudhaPanel',
    hostname: host,
    level,
    title,
    message,
    content: `[${level.toUpperCase()}] ${title} (${host}): ${message}`,
    text: `[${level.toUpperCase()}] ${title} (${host}): ${message}`,
    timestamp: new Date().toISOString()
  };
  return httpPostJson(webhookUrl, payload);
}

async function sendAlertNotification(title, message, level = 'warn') {
  const host = os.hostname();
  const icon = level === 'recovery' ? '✅' : (level === 'critical' ? '🚨' : '⚠️');
  const tgText = `${icon} <b>${title}</b>\nServer: <code>${host}</code>\n${message}`;
  const results = {};
  const cfg = readSettings();
  if (cfg.telegramBotToken && cfg.telegramChatId) {
    results.telegram = await sendTelegramMessage(tgText);
  }
  if (cfg.alertWebhookUrl) {
    results.webhook = await sendWebhookMessage(title, message, level);
  }
  return results;
}

const execCmd = (cmd) => new Promise((resolve) => {
  exec(cmd, { timeout: 6000 }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() });
  });
});

async function collectHealthIssues(cfg) {
  const diskThresh = Math.min(Math.max(Number(cfg.alertDiskThreshold) || 90, 50), 99);
  const ramThresh = Math.min(Math.max(Number(cfg.alertRamThreshold) || 90, 50), 99);
  const issues = [];

  // 1. Disk usage (/)
  const dfRes = await execCmd("df -P / | awk 'NR==2 {print $5}'");
  if (dfRes.ok && dfRes.stdout) {
    const pct = parseInt(dfRes.stdout.replace('%', ''), 10);
    if (!Number.isNaN(pct) && pct >= diskThresh) {
      issues.push({ key: 'disk_root', title: 'Disk Hampir Penuh', message: `Penggunaan disk / mencapai ${pct}% (batas ${diskThresh}%).`, level: 'critical' });
    }
  }

  // 2. RAM usage
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  if (totalMem > 0) {
    const usedPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
    if (usedPct >= ramThresh) {
      issues.push({ key: 'ram_high', title: 'RAM Kritis', message: `Penggunaan RAM mencapai ${usedPct}% (batas ${ramThresh}%).`, level: 'critical' });
    }
  }

  // 3. Nginx
  const nxRes = await execCmd('systemctl is-active nginx');
  if (nxRes.stdout && nxRes.stdout !== 'active' && nxRes.stdout !== 'inactive') {
    issues.push({ key: 'svc_nginx', title: 'Nginx Bermasalah', message: `Status service Nginx: ${nxRes.stdout}.`, level: 'critical' });
  } else if (!nxRes.ok && nxRes.stdout === 'inactive') {
    // Only alert if nginx is installed
    const hasNx = await execCmd('which nginx');
    if (hasNx.ok) {
      issues.push({ key: 'svc_nginx', title: 'Nginx Mati', message: 'Service Nginx dalam kondisi inactive/mati.', level: 'critical' });
    }
  }

  // 4. MariaDB
  const dbRes = await execCmd('systemctl is-active mariadb || systemctl is-active mysql');
  if (!dbRes.ok) {
    const hasDb = await execCmd('which mysqld || which mariadbd');
    if (hasDb.ok) {
      issues.push({ key: 'svc_mariadb', title: 'MariaDB Mati', message: `Service MariaDB tidak aktif (${dbRes.stdout || 'inactive'}).`, level: 'critical' });
    }
  }

  // 5. PM2 apps
  const pm2Res = await execCmd('pm2 jlist');
  if (pm2Res.ok && pm2Res.stdout) {
    try {
      const list = JSON.parse(pm2Res.stdout);
      for (const app of list) {
        const st = app.pm2_env?.status || 'unknown';
        if (st === 'errored' || st === 'stopped') {
          issues.push({
            key: `pm2_${app.name}`,
            title: `PM2 App "${app.name}" ${st}`,
            message: `Proses PM2 ${app.name} berstatus ${st}.`,
            level: 'critical'
          });
        }
      }
    } catch {}
  }

  return issues;
}

async function runHealthChecksOnce({ manual = false } = {}) {
  const cfg = readSettings();
  const issues = await collectHealthIssues(cfg);
  const now = Date.now();
  const currentKeys = new Set(issues.map((i) => i.key));
  const sent = [];

  for (const issue of issues) {
    const prev = activeAlerts.get(issue.key);
    if (manual || !prev || (now - prev.ts) >= ALERT_COOLDOWN_MS) {
      await sendAlertNotification(issue.title, issue.message, issue.level);
      activeAlerts.set(issue.key, { ts: now, title: issue.title });
      sent.push(issue);
    }
  }

  // Recovery notifications
  for (const [key, prev] of activeAlerts.entries()) {
    if (!currentKeys.has(key)) {
      await sendAlertNotification(`Pemulihan: ${prev.title}`, 'Status kembali normal.', 'recovery');
      activeAlerts.delete(key);
    }
  }

  return { issues, sentCount: sent.length };
}

function startHealthMonitor() {
  if (monitorTimer) clearInterval(monitorTimer);
  const tick = async () => {
    const cfg = readSettings();
    if (!cfg.alertEnabled) return;
    if (!cfg.telegramBotToken && !cfg.alertWebhookUrl) return;
    try {
      await runHealthChecksOnce({ manual: false });
    } catch {}
  };
  monitorTimer = setInterval(tick, 60 * 1000);
  if (typeof monitorTimer.unref === 'function') monitorTimer.unref();
}

module.exports = {
  sendTelegramMessage,
  sendWebhookMessage,
  sendAlertNotification,
  runHealthChecksOnce,
  startHealthMonitor
};
