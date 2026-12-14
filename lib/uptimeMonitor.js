const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const STATUS_FILE = path.join(__dirname, '..', 'config', 'uptime-status.json');
const CHECK_INTERVAL_MS = 3 * 60 * 1000;

let cachedResults = [];
let timer = null;

function readSavedUptime() {
  try {
    if (fs.existsSync(STATUS_FILE)) {
      const data = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8'));
      if (Array.isArray(data)) return data;
    }
  } catch {}
  return [];
}

function saveUptime(results) {
  try {
    fs.mkdirSync(path.dirname(STATUS_FILE), { recursive: true });
    fs.writeFileSync(STATUS_FILE, JSON.stringify(results, null, 2));
  } catch {}
}

function discoverDomains() {
  const enabledDir = process.env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';
  const availDir = process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
  const targetDir = fs.existsSync(enabledDir) ? enabledDir : availDir;
  const domains = [];
  const seen = new Set();

  if (!fs.existsSync(targetDir)) return domains;
  try {
    const files = fs.readdirSync(targetDir);
    for (const file of files) {
      if (file === 'default') continue;
      const fp = path.join(targetDir, file);
      try {
        const content = fs.readFileSync(fp, 'utf8');
        const hasSsl = /listen\s+443/i.test(content) || /ssl_certificate\s+/i.test(content);
        const matches = content.match(/^\s*server_name\s+([^;]+);/gm) || [];
        for (const line of matches) {
          const raw = line.replace(/^\s*server_name\s+/, '').replace(/;$/, '').trim();
          for (const token of raw.split(/\s+/)) {
            const d = token.trim().toLowerCase();
            if (!d || d === '_' || d === 'localhost' || d.startsWith('*.') || !d.includes('.')) continue;
            if (seen.has(d)) continue;
            seen.add(d);
            domains.push({
              domain: d,
              siteName: file,
              url: `${hasSsl ? 'https' : 'http'}://${d}/`
            });
          }
        }
      } catch {}
    }
  } catch {}
  return domains;
}

function pingUrl(targetUrl, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    try {
      const parsed = new URL(targetUrl);
      const client = parsed.protocol === 'https:' ? https : http;
      const req = client.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: parsed.pathname || '/',
          method: 'HEAD',
          timeout: timeoutMs,
          rejectUnauthorized: false
        },
        (res) => {
          const latencyMs = Date.now() - start;
          res.resume();
          const code = res.statusCode || 0;
          finish({ up: code > 0 && code < 500, statusCode: code, latencyMs, error: '' });
        }
      );
      req.on('timeout', () => {
        req.destroy();
        finish({ up: false, statusCode: 0, latencyMs: Date.now() - start, error: 'Timeout' });
      });
      req.on('error', (err) => {
        finish({ up: false, statusCode: 0, latencyMs: Date.now() - start, error: err.code || err.message || 'Error' });
      });
      req.end();
    } catch (err) {
      finish({ up: false, statusCode: 0, latencyMs: 0, error: err.message });
    }
  });
}

async function runUptimeChecksOnce() {
  const list = discoverDomains();
  const results = [];
  for (const item of list) {
    const ping = await pingUrl(item.url);
    results.push({
      domain: item.domain,
      siteName: item.siteName,
      url: item.url,
      up: ping.up,
      statusCode: ping.statusCode,
      latencyMs: ping.latencyMs,
      error: ping.error,
      checkedAt: new Date().toISOString()
    });
  }
  cachedResults = results;
  saveUptime(results);
  return results;
}

function getUptimeResults() {
  if (!cachedResults.length) {
    cachedResults = readSavedUptime();
  }
  return cachedResults;
}

function startUptimeMonitor() {
  if (timer) return;
  cachedResults = readSavedUptime();
  setTimeout(() => {
    runUptimeChecksOnce().catch(() => {});
  }, 5000).unref();
  timer = setInterval(() => {
    runUptimeChecksOnce().catch(() => {});
  }, CHECK_INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();
}

module.exports = {
  startUptimeMonitor,
  runUptimeChecksOnce,
  getUptimeResults
};
