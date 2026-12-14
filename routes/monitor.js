const express = require('express');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const trafficCollector = require('../lib/trafficCollector');
const { getUptimeResults, runUptimeChecksOnce } = require('../lib/uptimeMonitor');
const router = express.Router();

const availDir = process.env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
const enabledDir = process.env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';
const PHP_VERSIONS = ['8.0', '8.1', '8.2', '8.3', '8.4', '8.5'];

let prevCpuTimes = null;
let prevNetStats = null;

const runCmd = (cmd) => new Promise((resolve) => {
  exec(cmd, { maxBuffer: 1024 * 1024 * 5 }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: stdout || '', stderr: stderr || '' });
  });
});

function getOsPrettyName() {
  try {
    const raw = fs.readFileSync('/etc/os-release', 'utf8');
    const m = raw.match(/^PRETTY_NAME=(.+)$/m);
    return m ? m[1].replace(/["']/g, '').trim() : os.type();
  } catch {
    return os.type();
  }
}

function readCpuPercent() {
  try {
    const stat = fs.readFileSync('/proc/stat', 'utf8');
    const line = stat.split('\n')[0];
    const parts = line.trim().split(/\s+/).slice(1).map(Number);
    const idle = (parts[3] || 0) + (parts[4] || 0);
    const total = parts.reduce((a, b) => a + (b || 0), 0);

    let pct = 0;
    if (prevCpuTimes && total > prevCpuTimes.total) {
      const diffTotal = total - prevCpuTimes.total;
      const diffIdle = idle - prevCpuTimes.idle;
      pct = Math.max(0, Math.min(100, ((diffTotal - diffIdle) / diffTotal) * 100));
    } else {
      const load1 = os.loadavg()[0] || 0;
      const cores = os.cpus().length || 1;
      pct = Math.min(100, (load1 / cores) * 100);
    }
    prevCpuTimes = { idle, total };
    return Number(pct.toFixed(1));
  } catch {
    const load1 = os.loadavg()[0] || 0;
    const cores = os.cpus().length || 1;
    return Number(Math.min(100, (load1 / cores) * 100).toFixed(1));
  }
}

function readMemoryInfo() {
  try {
    const raw = fs.readFileSync('/proc/meminfo', 'utf8');
    const pickKb = (key) => {
      const m = raw.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm'));
      return m ? Number(m[1]) * 1024 : 0;
    };
    const total = pickKb('MemTotal') || os.totalmem();
    const avail = pickKb('MemAvailable') || os.freemem();
    const used = Math.max(0, total - avail);
    const swapTotal = pickKb('SwapTotal');
    const swapFree = pickKb('SwapFree');
    const swapUsed = Math.max(0, swapTotal - swapFree);
    return {
      total,
      used,
      free: avail,
      percent: total ? Number(((used / total) * 100).toFixed(1)) : 0,
      swapTotal,
      swapUsed,
      swapPercent: swapTotal ? Number(((swapUsed / swapTotal) * 100).toFixed(1)) : 0
    };
  } catch {
    const total = os.totalmem();
    const free = os.freemem();
    const used = Math.max(0, total - free);
    return {
      total,
      used,
      free,
      percent: total ? Number(((used / total) * 100).toFixed(1)) : 0,
      swapTotal: 0,
      swapUsed: 0,
      swapPercent: 0
    };
  }
}

function readNetworkStats() {
  try {
    const raw = fs.readFileSync('/proc/net/dev', 'utf8');
    const lines = raw.split('\n').slice(2);
    let rxBytes = 0;
    let txBytes = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.includes(':')) continue;
      const [iface, rest] = trimmed.split(':');
      if (iface.trim() === 'lo') continue;
      const cols = rest.trim().split(/\s+/).map(Number);
      rxBytes += cols[0] || 0;
      txBytes += cols[8] || 0;
    }

    const now = Date.now();
    let rxRate = 0;
    let txRate = 0;
    if (prevNetStats && now > prevNetStats.ts) {
      const dt = (now - prevNetStats.ts) / 1000;
      rxRate = Math.max(0, (rxBytes - prevNetStats.rxBytes) / dt);
      txRate = Math.max(0, (txBytes - prevNetStats.txBytes) / dt);
    }
    prevNetStats = { rxBytes, txBytes, ts: now };
    return { rxBytes, txBytes, rxRate, txRate };
  } catch {
    return { rxBytes: 0, txBytes: 0, rxRate: 0, txRate: 0 };
  }
}

async function readDiskInfo() {
  const res = await runCmd('df -B1 / | tail -n 1');
  if (!res.ok || !res.stdout.trim()) {
    return { total: 0, used: 0, avail: 0, percent: 0 };
  }
  const cols = res.stdout.trim().split(/\s+/);
  const total = Number(cols[1]) || 0;
  const used = Number(cols[2]) || 0;
  const avail = Number(cols[3]) || 0;
  const percent = total ? Number(((used / total) * 100).toFixed(1)) : 0;
  return { total, used, avail, percent };
}

async function checkService(unit) {
  const res = await runCmd(`systemctl is-active ${unit} 2>/dev/null || true`);
  const status = res.stdout.trim() || 'inactive';
  return { unit, status, active: status === 'active' };
}

async function getPhpProjectsList(fpmMap) {
  const projects = [];
  if (!fs.existsSync(availDir)) return projects;
  const avail = fs.readdirSync(availDir);
  const enabled = fs.existsSync(enabledDir) ? fs.readdirSync(enabledDir) : [];

  for (const file of avail) {
    const fullPath = path.join(availDir, file);
    try {
      if (!fs.statSync(fullPath).isFile()) continue;
      const content = fs.readFileSync(fullPath, 'utf8');
      if (!/fastcgi_pass/i.test(content) && !/\.php/i.test(content)) continue;

      const listenMatch = content.match(/^\s*listen\s+(\d+)/m);
      const domainMatch = content.match(/^\s*server_name\s+([^;]+);/m);
      const rootMatch = content.match(/^\s*root\s+([^;]+);/m);
      const phpMatch = content.match(/php(\d+\.\d+)-fpm\.sock/);
      const phpVersion = phpMatch ? phpMatch[1] : '';

      projects.push({
        name: file,
        port: listenMatch ? listenMatch[1] : '80',
        domain: domainMatch ? domainMatch[1].trim() : '_',
        rootPath: rootMatch ? rootMatch[1].trim() : '/var/www',
        phpVersion,
        enabled: enabled.includes(file),
        fpmActive: phpVersion ? !!fpmMap[phpVersion] : false
      });
    } catch {}
  }
  return projects;
}

router.get('/overview', async (req, res) => {
  try {
    const cpuPercent = readCpuPercent();
    const memory = readMemoryInfo();
    const network = readNetworkStats();
    const cpus = os.cpus() || [];

    const installedPhpVers = PHP_VERSIONS.filter(
      (v) => fs.existsSync(`/usr/bin/php${v}`) || fs.existsSync(`/etc/php/${v}/fpm`)
    );

    const [
      disk,
      nginxSvc,
      mariadbSvc,
      cloudflareSvc,
      pm2Res,
      psRes,
      ...phpFpmResults
    ] = await Promise.all([
      readDiskInfo(),
      checkService('nginx'),
      checkService('mariadb'),
      checkService('cloudflared'),
      runCmd('pm2 jlist 2>/dev/null || echo "[]"'),
      runCmd('ps -eo pid,comm,%cpu,%mem --sort=-%cpu | head -n 8'),
      ...installedPhpVers.map((v) => checkService(`php${v}-fpm`))
    ]);

    const fpmMap = {};
    const phpServices = installedPhpVers.map((v, i) => {
      const svc = phpFpmResults[i];
      fpmMap[v] = svc.active;
      return { version: v, ...svc };
    });

    let nodeApps = [];
    try {
      const parsed = JSON.parse(pm2Res.stdout || '[]');
      if (Array.isArray(parsed)) {
        nodeApps = parsed.map((p) => ({
          pm_id: p.pm_id,
          name: p.name,
          status: p.pm2_env?.status || 'unknown',
          cpu: Number(p.monit?.cpu || 0),
          memory: Number(p.monit?.memory || 0),
          uptime: p.pm2_env?.pm_uptime || 0,
          restarts: p.pm2_env?.restart_time || 0,
          cwd: p.pm2_env?.pm_cwd || ''
        }));
      }
    } catch {}

    const phpProjects = await getPhpProjectsList(fpmMap);

    const topProcesses = [];
    const psLines = (psRes.stdout || '').trim().split('\n').slice(1);
    for (const line of psLines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 4) {
        topProcesses.push({
          pid: parts[0],
          name: parts[1],
          cpu: Number(parts[2]) || 0,
          mem: Number(parts[3]) || 0
        });
      }
    }

    res.json({
      timestamp: Date.now(),
      server: {
        hostname: os.hostname(),
        os: getOsPrettyName(),
        arch: os.arch(),
        kernel: os.release(),
        uptime: os.uptime(),
        cpuModel: cpus[0]?.model || 'CPU',
        cpuCores: cpus.length || 1,
        cpuPercent,
        loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
        memory,
        disk,
        network
      },
      services: {
        nginx: nginxSvc,
        mariadb: mariadbSvc,
        cloudflared: cloudflareSvc,
        phpFpm: phpServices
      },
      nodeApps,
      phpProjects,
      topProcesses
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/traffic', async (req, res) => {
  try {
    const { startDate, endDate, project, accessType, projectType } = req.query || {};
    const data = await trafficCollector.queryTraffic({ startDate, endDate, project, accessType, projectType });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/traffic/setup-nginx', async (req, res) => {
  try {
    const result = await trafficCollector.ensureNginxTrafficConfig();
    if (!result.ok) {
      return res.status(500).json({ error: result.error || 'Gagal mengaktifkan pencatat trafik Nginx.' });
    }
    res.json({ success: true, alreadyConfigured: Boolean(result.alreadyConfigured) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/traffic/prune', (req, res) => {
  try {
    const result = trafficCollector.pruneTrafficData();
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


router.get('/disk-top', async (req, res) => {
  const target = String(req.query.path || '/').trim() || '/';
  const resolved = path.resolve(target);
  const exclude = ['/proc', '/sys', '/dev', '/run'];
  const r = await runCmd(`du -B1 --max-depth=2 --exclude=/proc --exclude=/sys --exclude=/dev --exclude=/run "${resolved.replace(/"/g, '')}" 2>/dev/null | sort -rn | head -n 25`);
  const folders = [];
  for (const line of String(r.stdout || '').split(/\r?\n/)) {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!m) continue;
    const size = Number(m[1]) || 0;
    const dir = m[2].trim();
    if (dir === resolved || exclude.some((ex) => dir === ex || dir.startsWith(ex + '/'))) continue;
    folders.push({ path: dir, size });
    if (folders.length >= 10) break;
  }
  res.json({ root: resolved, folders });
});


router.get('/uptime', (req, res) => {
  res.json({ domains: getUptimeResults() });
});

router.post('/uptime/check-now', async (req, res) => {
  try {
    const domains = await runUptimeChecksOnce();
    res.json({ success: true, domains });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
