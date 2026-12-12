const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const ROOT_DIR = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data', 'traffic');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const SETTINGS_FILE = path.join(ROOT_DIR, 'config', 'panel-settings.json');
const NGINX_TRAFFIC_CONF = '/etc/nginx/conf.d/yudha-traffic.conf';
const NGINX_TRAFFIC_LOG = '/var/log/nginx/yudha-traffic.log';
const NGINX_FALLBACK_LOG = '/var/log/nginx/access.log';

const ALLOWED_RETENTION_DAYS = [7, 30, 180, 365];
const DEFAULT_RETENTION_DAYS = 180; // 6 bulan default

let ingestTimer = null;
let nodeConnTimer = null;
let pruneTimer = null;
let isIngesting = false;
let pm2Cache = { ts: 0, apps: [] };
const seenNodeSockets = new Map(); // key -> timestamp

function runCmd(cmd) {
  return new Promise((resolve) => {
    exec(cmd, { maxBuffer: 1024 * 1024 * 2 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function getConfiguredRetentionDays() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const cfg = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      const val = Number(cfg.trafficRetentionDays);
      if (ALLOWED_RETENTION_DAYS.includes(val)) return val;
    }
  } catch {}
  return DEFAULT_RETENTION_DAYS;
}

function toLocalDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toLocalIsoStr(d = new Date()) {
  const ds = toLocalDateStr(d);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${ds}T${hh}:${mm}:${ss}`;
}

function shiftDateStr(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalDateStr(dt);
}

function isLocalIp(rawIp) {
  const ip = String(rawIp || '').trim().replace(/^::ffff:/i, '');
  if (!ip || ip === '-') return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  const lower = ip.toLowerCase();
  if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
  return false;
}

function classifyAccessType(remoteAddr, xff, cfIp) {
  if (cfIp && cfIp !== '-') {
    return isLocalIp(cfIp) ? 'local' : 'external';
  }
  if (xff && xff !== '-') {
    const firstIp = xff.split(',')[0].trim();
    if (firstIp && firstIp !== '-') {
      return isLocalIp(firstIp) ? 'local' : 'external';
    }
  }
  return isLocalIp(remoteAddr) ? 'local' : 'external';
}

function readPortFromEnvFile(cwd) {
  if (!cwd) return '';
  try {
    const envPath = path.join(cwd, '.env');
    if (!fs.existsSync(envPath)) return '';
    const raw = fs.readFileSync(envPath, 'utf8');
    const m = raw.match(/^\s*PORT\s*=\s*["']?(\d{1,5})["']?/m);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

async function discoverPm2NodeProjects(force = false) {
  const now = Date.now();
  if (!force && now - pm2Cache.ts < 15000 && pm2Cache.apps.length) {
    return pm2Cache.apps;
  }
  const apps = [];
  try {
    const [pm2Res, ssRes] = await Promise.all([
      runCmd('pm2 jlist 2>/dev/null || echo "[]"'),
      runCmd('ss -tulnp 2>/dev/null || true')
    ]);

    const pidPortMap = new Map();
    for (const line of (ssRes.stdout || '').split(/\r?\n/)) {
      const pidMatch = line.match(/pid=(\d+)/);
      const colMatch = line.match(/:(\d{1,5})\s/);
      if (pidMatch && colMatch) {
        pidPortMap.set(String(pidMatch[1]), colMatch[1]);
      }
    }

    const parsed = JSON.parse(pm2Res.stdout || '[]');
    if (Array.isArray(parsed)) {
      for (const p of parsed) {
        if (!p || !p.name || p.name === 'yudha-panel') continue;
        const cwd = p.pm2_env?.pm_cwd || '';
        const pid = p.pid ? String(p.pid) : '';
        const port =
          (pid && pidPortMap.get(pid)) ||
          readPortFromEnvFile(cwd) ||
          (p.pm2_env?.PORT ? String(p.pm2_env.PORT) : '');
        apps.push({
          name: p.name,
          type: 'node',
          status: p.pm2_env?.status || 'unknown',
          cwd,
          port: port || '',
          domain: port ? `localhost:${port}` : '-'
        });
      }
    }
  } catch {}
  pm2Cache = { ts: now, apps };
  return apps;
}

function buildVhostIndex() {
  const availDir = process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
  const enabledDir = process.env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';
  const vhosts = [];

  try {
    if (!fs.existsSync(availDir)) return vhosts;
    const files = fs.readdirSync(availDir);
    const enabled = fs.existsSync(enabledDir) ? fs.readdirSync(enabledDir) : [];

    for (const file of files) {
      const fullPath = path.join(availDir, file);
      try {
        if (!fs.statSync(fullPath).isFile()) continue;
        const content = fs.readFileSync(fullPath, 'utf8');

        const ports = [];
        const listenRe = /^\s*listen\s+(?:\[::\]:)?(\d+)/gm;
        let lm;
        while ((lm = listenRe.exec(content)) !== null) {
          if (!ports.includes(lm[1])) ports.push(lm[1]);
        }
        if (!ports.length) ports.push('80');

        const domains = [];
        const snRe = /^\s*server_name\s+([^;]+);/gm;
        let sm;
        while ((sm = snRe.exec(content)) !== null) {
          sm[1].trim().split(/\s+/).forEach((d) => {
            if (d && !domains.includes(d)) domains.push(d);
          });
        }

        let type = 'static';
        let proxyPort = '';
        if (/fastcgi_pass/i.test(content) || /\.php/i.test(content)) {
          type = 'php';
        } else {
          const proxyMatch = content.match(/proxy_pass\s+https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)/i);
          if (proxyMatch) {
            type = 'node';
            proxyPort = proxyMatch[1];
          } else if (/proxy_pass/i.test(content)) {
            type = 'node';
          }
        }

        vhosts.push({
          name: file,
          enabled: enabled.includes(file),
          ports,
          domains,
          type,
          proxyPort
        });
      } catch {}
    }
  } catch {}

  return vhosts;
}

function matchProject(hostHeader, serverPort, vhosts, nodeApps = []) {
  const cleanHost = String(hostHeader || '').split(':')[0].trim().toLowerCase();
  const port = String(serverPort || '80').trim();

  let matched = null;

  if (cleanHost && cleanHost !== '_' && cleanHost !== 'localhost') {
    matched = vhosts.find(
      (v) => v.domains.some((d) => d.toLowerCase() === cleanHost) && v.ports.includes(port)
    ) || vhosts.find(
      (v) => v.domains.some((d) => d.toLowerCase() === cleanHost)
    ) || vhosts.find((v) =>
      v.domains.some((d) => d.startsWith('*.') && cleanHost.endsWith(d.slice(1).toLowerCase()))
    );
  }

  if (!matched && port && port !== '80' && port !== '443') {
    matched = vhosts.find((v) => v.ports.includes(port));
  }

  if (!matched) {
    matched = vhosts.find((v) => v.domains.includes('_') && v.ports.includes(port));
  }

  if (matched) {
    if (matched.type === 'node' && matched.proxyPort) {
      const pm2Match = nodeApps.find((a) => a.port && String(a.port) === String(matched.proxyPort));
      if (pm2Match) {
        const dom = (matched.domains || []).filter((d) => d !== '_')[0] || `localhost:${pm2Match.port}`;
        return { name: pm2Match.name, type: 'node', domains: [dom] };
      }
    }
    return matched;
  }

  if (port && port !== '80' && port !== '443') {
    const pm2Direct = nodeApps.find((a) => a.port && String(a.port) === port);
    if (pm2Direct) {
      return { name: pm2Direct.name, type: 'node', domains: [cleanHost || `localhost:${port}`] };
    }
  }

  return {
    name: cleanHost && cleanHost !== '-' ? cleanHost : `port-${port}`,
    type: 'other',
    domains: [cleanHost || '_']
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    }
  } catch {}
  return { sources: {}, lastPruneAt: 0 };
}

function saveState(state) {
  ensureDataDir();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function loadMonthFile(ym, cache) {
  if (cache[ym]) return cache[ym];
  const filePath = path.join(DATA_DIR, `${ym}.json`);
  let data = {};
  try {
    if (fs.existsSync(filePath)) {
      data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {
    data = {};
  }
  cache[ym] = data;
  return data;
}

function saveMonthCache(cache) {
  ensureDataDir();
  for (const [ym, data] of Object.entries(cache)) {
    const filePath = path.join(DATA_DIR, `${ym}.json`);
    fs.writeFileSync(filePath, JSON.stringify(data));
  }
}

function parseCombinedDate(timeLocal) {
  const months = {
    Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
    Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12'
  };
  const m = String(timeLocal || '').match(/^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}:\d{2}:\d{2})/);
  if (!m) return null;
  const mon = months[m[2]];
  if (!mon) return null;
  return {
    date: `${m[3]}-${mon}-${m[1]}`,
    iso: `${m[3]}-${mon}-${m[1]}T${m[4]}`
  };
}

function parseLogLine(line, format) {
  if (!line || !line.trim()) return null;

  if (format === 'yudha') {
    const parts = line.split('|');
    if (parts.length < 10) return null;
    const [remoteAddr, xff, cfIp, host, serverPort, timeIso, _method, _uri, statusStr, bytesStr] = parts;
    const dateMatch = String(timeIso || '').match(/^(\d{4}-\d{2}-\d{2})/);
    if (!dateMatch) return null;
    return {
      date: dateMatch[1],
      timestamp: timeIso.trim(),
      remoteAddr: (remoteAddr || '').trim(),
      xff: (xff || '').trim(),
      cfIp: (cfIp || '').trim(),
      host: (host || '').trim(),
      serverPort: (serverPort || '80').trim(),
      status: Number(statusStr) || 0,
      bytes: Number(bytesStr) || 0
    };
  }

  const m = line.match(/^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"([^"]*)"\s+(\d{3})\s+(\d+|-)/);
  if (!m) return null;
  const parsedDate = parseCombinedDate(m[2]);
  if (!parsedDate) return null;
  return {
    date: parsedDate.date,
    timestamp: parsedDate.iso,
    remoteAddr: m[1],
    xff: '-',
    cfIp: '-',
    host: '-',
    serverPort: '80',
    status: Number(m[4]) || 0,
    bytes: m[5] === '-' ? 0 : (Number(m[5]) || 0)
  };
}

function readNewLogLines(filePath, stateEntry) {
  if (!fs.existsSync(filePath)) return { lines: [], nextEntry: stateEntry || { inode: 0, offset: 0 } };
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) {
    return { lines: [], nextEntry: { inode: stat.ino, offset: 0 } };
  }

  let offset = 0;
  if (stateEntry && stateEntry.inode === stat.ino && stateEntry.offset <= stat.size) {
    offset = stateEntry.offset;
  } else if (!stateEntry || stateEntry.inode === 0) {
    const maxInitial = 2 * 1024 * 1024;
    offset = stat.size > maxInitial ? stat.size - maxInitial : 0;
  }

  if (offset >= stat.size) {
    return { lines: [], nextEntry: { inode: stat.ino, offset: stat.size } };
  }

  const bytesToRead = stat.size - offset;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(bytesToRead);
    fs.readSync(fd, buf, 0, bytesToRead, offset);
    const text = buf.toString('utf8');
    const lastNl = text.lastIndexOf('\n');
    if (lastNl === -1) {
      return { lines: [], nextEntry: { inode: stat.ino, offset } };
    }
    const completeText = text.slice(0, lastNl);
    const consumedBytes = Buffer.byteLength(text.slice(0, lastNl + 1), 'utf8');
    const lines = completeText.split(/\r?\n/).filter(Boolean);
    return {
      lines,
      nextEntry: { inode: stat.ino, offset: offset + consumedBytes }
    };
  } finally {
    fs.closeSync(fd);
  }
}

function recordHit(monthCache, { dateStr, timestamp, project, type, domain, accessType, bytes = 0, status = 200 }) {
  const ym = dateStr.slice(0, 7);
  const monthData = loadMonthFile(ym, monthCache);
  if (!monthData[dateStr]) monthData[dateStr] = {};
  const dayBucket = monthData[dateStr];

  if (!dayBucket[project]) {
    dayBucket[project] = {
      project,
      type: type || 'other',
      domain: domain || '-',
      total: 0,
      local: 0,
      external: 0,
      bytes: 0,
      status2xx: 0,
      status3xx: 0,
      status4xx: 0,
      status5xx: 0,
      lastAccess: timestamp
    };
  }

  const rec = dayBucket[project];
  if (type && rec.type === 'other') rec.type = type;
  if (domain && domain !== '-' && rec.domain === '-') rec.domain = domain;
  rec.total += 1;
  if (accessType === 'local') rec.local += 1;
  else rec.external += 1;
  rec.bytes += bytes;
  if (status >= 200 && status < 300) rec.status2xx += 1;
  else if (status >= 300 && status < 400) rec.status3xx += 1;
  else if (status >= 400 && status < 500) rec.status4xx += 1;
  else if (status >= 500) rec.status5xx += 1;
  if (!rec.lastAccess || timestamp > rec.lastAccess) {
    rec.lastAccess = timestamp;
  }
}

function decodeHexIp4(hex) {
  const b = String(hex || '').match(/../g);
  if (!b || b.length !== 4) return '0.0.0.0';
  return b.reverse().map((x) => parseInt(x, 16)).join('.');
}

function decodeHexIp6(hex) {
  if (!hex || hex.length !== 32) return '::';
  if (hex === '00000000000000000000000000000000') return '::';
  if (hex === '00000000000000000000000001000000') return '::1';
  if (hex.startsWith('0000000000000000FFFF0000') || hex.startsWith('0000000000000000ffff0000')) {
    return decodeHexIp4(hex.slice(24));
  }
  return hex;
}

async function ingestDirectNodeConnections() {
  try {
    const nodeApps = await discoverPm2NodeProjects();
    const portToApp = new Map();
    for (const app of nodeApps) {
      if (app.port) portToApp.set(String(app.port), app);
    }
    if (!portToApp.size) return { added: 0 };

    const vhosts = buildVhostIndex();
    const proxiedPorts = new Set(vhosts.filter((v) => v.proxyPort).map((v) => String(v.proxyPort)));

    const now = Date.now();
    for (const [k, ts] of seenNodeSockets.entries()) {
      if (now - ts > 120000) seenNodeSockets.delete(k);
    }

    const monthCache = {};
    const dateStr = toLocalDateStr();
    const timestamp = toLocalIsoStr();
    let added = 0;

    const procFiles = [
      { file: '/proc/net/tcp', is6: false },
      { file: '/proc/net/tcp6', is6: true }
    ];

    for (const { file, is6 } of procFiles) {
      if (!fs.existsSync(file)) continue;
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(1);
      for (const line of lines) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 4) continue;
        const st = cols[3];
        if (st !== '01' && st !== '06') continue; // ESTABLISHED or TIME_WAIT
        const [lHexIp, lHexPort] = (cols[1] || '').split(':');
        const [rHexIp, rHexPort] = (cols[2] || '').split(':');
        if (!lHexPort || !rHexPort) continue;

        const localPort = String(parseInt(lHexPort, 16));
        const app = portToApp.get(localPort);
        if (!app) continue;

        const remIp = is6 ? decodeHexIp6(rHexIp) : decodeHexIp4(rHexIp);
        const remPort = String(parseInt(rHexPort, 16));
        if (!remIp || remIp === '0.0.0.0' || remIp === '::') continue;

        // Avoid double-counting Nginx -> Node loopback proxy traffic if Nginx already logs this port
        const isLoopback = remIp === '127.0.0.1' || remIp === '::1' || remIp.startsWith('127.');
        if (isLoopback && proxiedPorts.has(localPort)) continue;

        const sockKey = `${localPort}|${remIp}|${remPort}`;
        if (seenNodeSockets.has(sockKey)) {
          seenNodeSockets.set(sockKey, now);
          continue;
        }
        seenNodeSockets.set(sockKey, now);

        recordHit(monthCache, {
          dateStr,
          timestamp,
          project: app.name,
          type: 'node',
          domain: app.domain || `localhost:${localPort}`,
          accessType: isLocalIp(remIp) ? 'local' : 'external',
          bytes: 0,
          status: 200
        });
        added += 1;
      }
    }

    if (added > 0) {
      saveMonthCache(monthCache);
    }
    return { added };
  } catch {
    return { added: 0 };
  }
}

async function ingestLogs() {
  if (isIngesting) return { added: 0 };
  isIngesting = true;
  try {
    ensureDataDir();
    const state = loadState();
    const hasYudhaLog = fs.existsSync(NGINX_TRAFFIC_LOG);
    const targetLog = hasYudhaLog ? NGINX_TRAFFIC_LOG : NGINX_FALLBACK_LOG;
    const format = hasYudhaLog ? 'yudha' : 'combined';

    if (!fs.existsSync(targetLog)) {
      return { added: 0 };
    }

    const { lines, nextEntry } = readNewLogLines(targetLog, state.sources[targetLog]);
    state.sources[targetLog] = nextEntry;

    if (!lines.length) {
      saveState(state);
      return { added: 0 };
    }

    const retentionDays = getConfiguredRetentionDays();
    const cutoffDate = shiftDateStr(toLocalDateStr(), -retentionDays);
    const vhosts = buildVhostIndex();
    const nodeApps = await discoverPm2NodeProjects();
    const monthCache = {};
    let added = 0;

    for (const line of lines) {
      const entry = parseLogLine(line, format);
      if (!entry || entry.date < cutoffDate) continue;

      const proj = matchProject(entry.host, entry.serverPort, vhosts, nodeApps);
      const accessType = classifyAccessType(entry.remoteAddr, entry.xff, entry.cfIp);
      const domain = (proj.domains || []).filter((d) => d !== '_')[0] || entry.host || '-';

      recordHit(monthCache, {
        dateStr: entry.date,
        timestamp: entry.timestamp,
        project: proj.name,
        type: proj.type || 'other',
        domain,
        accessType,
        bytes: entry.bytes,
        status: entry.status
      });
      added += 1;
    }

    if (added > 0) {
      saveMonthCache(monthCache);
    }
    saveState(state);
    return { added };
  } catch {
    return { added: 0 };
  } finally {
    isIngesting = false;
  }
}

function pruneTrafficData(daysOverride) {
  ensureDataDir();
  const retentionDays = ALLOWED_RETENTION_DAYS.includes(Number(daysOverride))
    ? Number(daysOverride)
    : getConfiguredRetentionDays();
  const cutoffDate = shiftDateStr(toLocalDateStr(), -retentionDays);
  let removedDays = 0;

  try {
    const files = fs.readdirSync(DATA_DIR).filter((f) => /^\d{4}-\d{2}\.json$/.test(f));
    for (const file of files) {
      const fullPath = path.join(DATA_DIR, file);
      try {
        const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        let modified = false;
        for (const dateKey of Object.keys(data)) {
          if (dateKey < cutoffDate) {
            delete data[dateKey];
            removedDays += 1;
            modified = true;
          }
        }
        if (Object.keys(data).length === 0) {
          fs.unlinkSync(fullPath);
        } else if (modified) {
          fs.writeFileSync(fullPath, JSON.stringify(data));
        }
      } catch {}
    }

    const state = loadState();
    state.lastPruneAt = Date.now();
    saveState(state);
  } catch {}

  return { retentionDays, cutoffDate, removedDays };
}

function listMonthKeysBetween(startDate, endDate) {
  const keys = [];
  let [sy, sm] = startDate.slice(0, 7).split('-').map(Number);
  const [ey, em] = endDate.slice(0, 7).split('-').map(Number);
  while (sy < ey || (sy === ey && sm <= em)) {
    keys.push(`${sy}-${String(sm).padStart(2, '0')}`);
    sm += 1;
    if (sm > 12) {
      sm = 1;
      sy += 1;
    }
  }
  return keys;
}

async function queryTraffic({ startDate, endDate, project = '', accessType = 'all', projectType = 'all' } = {}) {
  await ingestLogs();
  await ingestDirectNodeConnections();

  const today = toLocalDateStr();
  const safeEnd = /^\d{4}-\d{2}-\d{2}$/.test(String(endDate || '')) ? endDate : today;
  const safeStart = /^\d{4}-\d{2}-\d{2}$/.test(String(startDate || ''))
    ? startDate
    : shiftDateStr(safeEnd, -29);

  const actualStart = safeStart <= safeEnd ? safeStart : safeEnd;
  const actualEnd = safeStart <= safeEnd ? safeEnd : safeStart;

  const monthKeys = listMonthKeysBetween(actualStart, actualEnd);
  const projectMap = new Map();
  const dailyMap = new Map();
  const projectDailyMap = new Map(); // projName -> Map(dateKey -> hitCount)
  const allProjectsSet = new Set();

  const vhosts = buildVhostIndex();
  const nodeApps = await discoverPm2NodeProjects();

  // Seed Nginx vhosts & PM2 Node.js apps so both PHP and Node.js projects appear in monitoring
  for (const v of vhosts) {
    if (v.type === 'node' && v.proxyPort) {
      const pm2Match = nodeApps.find((a) => a.port && String(a.port) === String(v.proxyPort));
      if (pm2Match) continue;
    }
    const dom = (v.domains || []).filter((d) => d !== '_')[0] || '-';
    allProjectsSet.add(v.name);
    if ((!project || project === 'all' || project === v.name) && (projectType === 'all' || projectType === v.type)) {
      projectMap.set(v.name, {
        project: v.name,
        type: v.type || 'other',
        domain: dom,
        total: 0,
        local: 0,
        external: 0,
        bytes: 0,
        status2xx: 0,
        status3xx: 0,
        status4xx: 0,
        status5xx: 0,
        lastAccess: ''
      });
    }
  }

  for (const app of nodeApps) {
    allProjectsSet.add(app.name);
    const matchingVhost = app.port ? vhosts.find((v) => String(v.proxyPort) === String(app.port)) : null;
    const dom = matchingVhost
      ? ((matchingVhost.domains || []).filter((d) => d !== '_')[0] || app.domain)
      : (app.domain || '-');
    if ((!project || project === 'all' || project === app.name) && (projectType === 'all' || projectType === 'node')) {
      projectMap.set(app.name, {
        project: app.name,
        type: 'node',
        domain: dom,
        total: 0,
        local: 0,
        external: 0,
        bytes: 0,
        status2xx: 0,
        status3xx: 0,
        status4xx: 0,
        status5xx: 0,
        lastAccess: ''
      });
    }
  }

  for (const ym of monthKeys) {
    const filePath = path.join(DATA_DIR, `${ym}.json`);
    if (!fs.existsSync(filePath)) continue;
    let monthData = {};
    try {
      monthData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      continue;
    }

    for (const [dateKey, dayBucket] of Object.entries(monthData)) {
      if (dateKey < actualStart || dateKey > actualEnd) continue;
      for (const [projName, rec] of Object.entries(dayBucket || {})) {
        allProjectsSet.add(projName);
        if (project && project !== 'all' && projName !== project) continue;
        const recType = rec.type || 'other';
        if (projectType && projectType !== 'all' && recType !== projectType) continue;

        const localCount = accessType === 'external' ? 0 : (rec.local || 0);
        const extCount = accessType === 'local' ? 0 : (rec.external || 0);
        const hitCount = accessType === 'local'
          ? localCount
          : accessType === 'external'
            ? extCount
            : (rec.total || 0);

        if (!dailyMap.has(dateKey)) {
          dailyMap.set(dateKey, { date: dateKey, total: 0, local: 0, external: 0, bytes: 0 });
        }
        const dEntry = dailyMap.get(dateKey);
        dEntry.total += hitCount;
        dEntry.local += localCount;
        dEntry.external += extCount;
        dEntry.bytes += rec.bytes || 0;

        if (!projectDailyMap.has(projName)) projectDailyMap.set(projName, new Map());
        const pd = projectDailyMap.get(projName);
        pd.set(dateKey, (pd.get(dateKey) || 0) + hitCount);

        if (!projectMap.has(projName)) {
          projectMap.set(projName, {
            project: projName,
            type: recType,
            domain: rec.domain || '-',
            total: 0,
            local: 0,
            external: 0,
            bytes: 0,
            status2xx: 0,
            status3xx: 0,
            status4xx: 0,
            status5xx: 0,
            lastAccess: rec.lastAccess || ''
          });
        }
        const pEntry = projectMap.get(projName);
        pEntry.total += hitCount;
        pEntry.local += localCount;
        pEntry.external += extCount;
        pEntry.bytes += rec.bytes || 0;
        pEntry.status2xx += rec.status2xx || 0;
        pEntry.status3xx += rec.status3xx || 0;
        pEntry.status4xx += rec.status4xx || 0;
        pEntry.status5xx += rec.status5xx || 0;
        if (rec.lastAccess && (!pEntry.lastAccess || rec.lastAccess > pEntry.lastAccess)) {
          pEntry.lastAccess = rec.lastAccess;
        }
      }
    }
  }

  const timeline = [];
  const startDt = new Date(actualStart + 'T00:00:00');
  const endDt = new Date(actualEnd + 'T00:00:00');
  const spanDays = Math.round((endDt - startDt) / 86400000) + 1;

  if (spanDays <= 95) {
    for (let i = 0; i < spanDays; i++) {
      const ds = shiftDateStr(actualStart, i);
      timeline.push(dailyMap.get(ds) || { date: ds, total: 0, local: 0, external: 0, bytes: 0 });
    }
  } else {
    const sortedDates = Array.from(dailyMap.keys()).sort();
    for (const ds of sortedDates) {
      timeline.push(dailyMap.get(ds));
    }
  }

  const projects = Array.from(projectMap.values()).sort((a, b) => b.total - a.total || a.project.localeCompare(b.project));
  const summary = projects.reduce(
    (acc, p) => {
      acc.total += p.total;
      acc.local += p.local;
      acc.external += p.external;
      acc.bytes += p.bytes;
      acc.status2xx += p.status2xx;
      acc.status3xx += p.status3xx;
      acc.status4xx += p.status4xx;
      acc.status5xx += p.status5xx;
      return acc;
    },
    { total: 0, local: 0, external: 0, bytes: 0, status2xx: 0, status3xx: 0, status4xx: 0, status5xx: 0 }
  );

  const timelineDates = timeline.map((t) => t.date);
  const projectSeries = projects.slice(0, 15).map((p) => {
    const pd = projectDailyMap.get(p.project) || new Map();
    return {
      project: p.project,
      type: p.type,
      total: p.total,
      local: p.local,
      external: p.external,
      data: timelineDates.map((ds) => pd.get(ds) || 0)
    };
  });

  return {
    startDate: actualStart,
    endDate: actualEnd,
    retentionDays: getConfiguredRetentionDays(),
    nginxConfigured: fs.existsSync(NGINX_TRAFFIC_CONF),
    summary,
    timeline,
    projectSeries,
    projects,
    availableProjects: Array.from(allProjectsSet).sort()
  };
}

async function ensureNginxTrafficConfig() {
  const confDir = path.dirname(NGINX_TRAFFIC_CONF);
  if (!fs.existsSync(confDir)) {
    return { ok: false, error: 'Direktori /etc/nginx/conf.d tidak ditemukan.' };
  }

  const snippet = [
    '# YudhaPanel Project Traffic Logger (Auto-managed)',
    "log_format yudha_traffic '$remote_addr|$http_x_forwarded_for|$http_cf_connecting_ip|$host|$server_port|$time_iso8601|$request_method|$request_uri|$status|$body_bytes_sent';",
    `access_log ${NGINX_TRAFFIC_LOG} yudha_traffic;`
  ].join('\n') + '\n';

  let prevContent = null;
  if (fs.existsSync(NGINX_TRAFFIC_CONF)) {
    prevContent = fs.readFileSync(NGINX_TRAFFIC_CONF, 'utf8');
    if (prevContent === snippet) {
      return { ok: true, alreadyConfigured: true };
    }
  }

  try {
    fs.writeFileSync(NGINX_TRAFFIC_CONF, snippet, 'utf8');
    const testRes = await runCmd('nginx -t 2>&1');
    if (!testRes.ok) {
      if (prevContent !== null) fs.writeFileSync(NGINX_TRAFFIC_CONF, prevContent, 'utf8');
      else if (fs.existsSync(NGINX_TRAFFIC_CONF)) fs.unlinkSync(NGINX_TRAFFIC_CONF);
      return { ok: false, error: testRes.stdout || testRes.stderr || 'nginx -t gagal' };
    }
    const reloadRes = await runCmd('systemctl reload nginx 2>&1');
    if (!reloadRes.ok) {
      return { ok: false, error: reloadRes.stdout || reloadRes.stderr || 'Gagal reload nginx' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function initTrafficCollector() {
  ensureDataDir();
  if (fs.existsSync('/etc/nginx/conf.d') && !fs.existsSync(NGINX_TRAFFIC_CONF)) {
    await ensureNginxTrafficConfig().catch(() => {});
  }
  pruneTrafficData();
  await ingestLogs();
  await ingestDirectNodeConnections();

  if (!ingestTimer) {
    ingestTimer = setInterval(() => {
      ingestLogs().catch(() => {});
    }, 15000);
    if (ingestTimer.unref) ingestTimer.unref();
  }

  if (!nodeConnTimer) {
    nodeConnTimer = setInterval(() => {
      ingestDirectNodeConnections().catch(() => {});
    }, 5000);
    if (nodeConnTimer.unref) nodeConnTimer.unref();
  }

  if (!pruneTimer) {
    pruneTimer = setInterval(() => {
      pruneTrafficData();
    }, 6 * 60 * 60 * 1000);
    if (pruneTimer.unref) pruneTimer.unref();
  }
}

module.exports = {
  ALLOWED_RETENTION_DAYS,
  DEFAULT_RETENTION_DAYS,
  initTrafficCollector,
  ingestLogs,
  ingestDirectNodeConnections,
  pruneTrafficData,
  queryTraffic,
  ensureNginxTrafficConfig,
  getConfiguredRetentionDays
};
