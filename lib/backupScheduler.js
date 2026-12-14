const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const mysql = require('mysql2/promise');
const { spawn, exec } = require('child_process');
const { sendAlertNotification } = require('./telegram');

const SCHEDULE_FILE = path.join(__dirname, '..', 'config', 'backup-schedule.json');
const BACKUP_ROOT = process.env.YUDHA_BACKUP_DIR || '/var/backups/yudhapanel';
const SC_BACKUP_DIR = path.join(BACKUP_ROOT, 'source-code');
const DB_BACKUP_DIR = path.join(BACKUP_ROOT, 'database');
const SYSTEM_DBS = ['information_schema', 'mysql', 'performance_schema', 'sys'];

const DEFAULT_SCHEDULE = {
  enabled: false,
  intervalHours: 24,
  retentionCount: 7,
  includeSc: true,
  scPaths: ['/var/www'],
  includeDb: true,
  dbNames: [],
  rcloneRemote: '',
  notifyTelegram: true,
  lastRunAt: null,
  lastStatus: 'never',
  lastMessage: ''
};

let schedulerTimer = null;
let isRunning = false;

function readSchedule() {
  try {
    if (fs.existsSync(SCHEDULE_FILE)) {
      return { ...DEFAULT_SCHEDULE, ...JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8')) };
    }
  } catch {}
  return { ...DEFAULT_SCHEDULE };
}

function writeSchedule(next) {
  fs.mkdirSync(path.dirname(SCHEDULE_FILE), { recursive: true });
  const merged = { ...readSchedule(), ...next };
  fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(merged, null, 2));
  return merged;
}

function getTimestampTag() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function applyRetention(dir, ext, keepCount) {
  const keep = Math.max(1, Number(keepCount) || 7);
  if (!fs.existsSync(dir)) return 0;
  const files = fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(ext))
    .map((e) => {
      const full = path.join(dir, e.name);
      return { path: full, mtimeMs: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  let removed = 0;
  for (const old of files.slice(keep)) {
    try {
      fs.unlinkSync(old.path);
      removed++;
    } catch {}
  }
  return removed;
}

function syncToRclone(filePath, remote) {
  return new Promise((resolve) => {
    const cleanRemote = String(remote || '').trim();
    if (!cleanRemote) return resolve({ ok: true, skipped: true });
    if (/[;&|`$><\r\n\0]/.test(cleanRemote)) {
      return resolve({ ok: false, error: 'Nama remote rclone tidak valid' });
    }
    const proc = spawn('rclone', ['copy', filePath, cleanRemote], { timeout: 5 * 60 * 1000 });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', (err) => resolve({ ok: false, error: err.message }));
    proc.on('close', (code) => {
      resolve(code === 0 ? { ok: true } : { ok: false, error: stderr.trim() || `rclone exit ${code}` });
    });
  });
}

async function getDbConn() {
  const socketPath = process.env.DB_SOCKET;
  if (socketPath && fs.existsSync(socketPath)) {
    return mysql.createConnection({
      socketPath,
      user: process.env.DB_ROOT_USER || 'root',
      password: process.env.DB_ROOT_PASS || ''
    });
  }
  return mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_ROOT_USER || 'root',
    password: process.env.DB_ROOT_PASS || ''
  });
}

function buildMysqlCliConfig() {
  const args = [];
  const socketPath = process.env.DB_SOCKET;
  if (socketPath && fs.existsSync(socketPath)) {
    args.push(`--socket=${socketPath}`);
  } else {
    args.push(`--host=${process.env.DB_HOST || '127.0.0.1'}`);
    args.push(`--port=${Number(process.env.DB_PORT || 3306)}`);
  }
  args.push(`--user=${process.env.DB_ROOT_USER || 'root'}`);
  const env = { ...process.env };
  if (process.env.DB_ROOT_PASS) env.MYSQL_PWD = process.env.DB_ROOT_PASS;
  return { args, env };
}

function dumpDb(dumpArgs, env, outFile) {
  return new Promise((resolve, reject) => {
    const outStream = fs.createWriteStream(outFile);
    const proc = spawn('mysqldump', dumpArgs, { env });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.stdout.pipe(outStream);
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      outStream.end(() => {
        if (code !== 0) {
          try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
          return reject(new Error(stderr.trim() || `mysqldump exit ${code}`));
        }
        resolve();
      });
    });
  });
}

async function runScheduledBackupNow() {
  if (isRunning) return { ok: false, error: 'Backup terjadwal sedang berjalan' };
  isRunning = true;
  const cfg = readSchedule();
  const ts = getTimestampTag();
  const createdFiles = [];
  const errors = [];

  try {
    // 1. Source Code Backup
    if (cfg.includeSc && Array.isArray(cfg.scPaths) && cfg.scPaths.length) {
      fs.mkdirSync(SC_BACKUP_DIR, { recursive: true });
      const validPaths = cfg.scPaths.map((p) => path.resolve(String(p))).filter((p) => fs.existsSync(p));
      if (validPaths.length) {
        const outName = `auto-sc_${ts}.zip`;
        const outPath = path.join(SC_BACKUP_DIR, outName);
        const zip = new AdmZip();
        for (const p of validPaths) {
          if (fs.statSync(p).isDirectory()) zip.addLocalFolder(p, path.basename(p));
          else zip.addLocalFile(p);
        }
        zip.writeZip(outPath);
        createdFiles.push(outPath);
        applyRetention(SC_BACKUP_DIR, '.zip', cfg.retentionCount);
      }
    }

    // 2. Database Backup
    if (cfg.includeDb) {
      fs.mkdirSync(DB_BACKUP_DIR, { recursive: true });
      let dbs = Array.isArray(cfg.dbNames) ? cfg.dbNames.filter(Boolean) : [];
      if (!dbs.length) {
        let conn;
        try {
          conn = await getDbConn();
          const [rows] = await conn.query('SHOW DATABASES');
          dbs = rows.map((r) => r.Database).filter((d) => !SYSTEM_DBS.includes(d));
        } catch (err) {
          errors.push(`DB list: ${err.message}`);
        } finally {
          if (conn) await conn.end().catch(() => {});
        }
      }
      if (dbs.length) {
        const { args, env } = buildMysqlCliConfig();
        const outName = `auto-db_${ts}.sql`;
        const outPath = path.join(DB_BACKUP_DIR, outName);
        try {
          await dumpDb([...args, '--single-transaction', '--quick', '--databases', ...dbs], env, outPath);
          createdFiles.push(outPath);
          applyRetention(DB_BACKUP_DIR, '.sql', cfg.retentionCount);
        } catch (err) {
          errors.push(`DB dump: ${err.message}`);
        }
      }
    }

    // 3. Rclone Sync
    if (cfg.rcloneRemote && createdFiles.length) {
      for (const file of createdFiles) {
        const rcRes = await syncToRclone(file, cfg.rcloneRemote);
        if (!rcRes.ok) errors.push(`rclone (${path.basename(file)}): ${rcRes.error}`);
      }
    }

    const status = errors.length ? (createdFiles.length ? 'partial' : 'error') : 'success';
    const message = createdFiles.length
      ? `${createdFiles.length} file dibuat${errors.length ? ` (${errors.join('; ')})` : ''}`
      : (errors.join('; ') || 'Tidak ada target backup');

    writeSchedule({
      lastRunAt: new Date().toISOString(),
      lastStatus: status,
      lastMessage: message
    });

    if (cfg.notifyTelegram && (status === 'error' || status === 'partial')) {
      await sendAlertNotification('Backup Terjadwal Bermasalah', message, 'warn');
    }

    return { ok: status !== 'error', status, message, files: createdFiles.map((f) => path.basename(f)) };
  } catch (err) {
    writeSchedule({
      lastRunAt: new Date().toISOString(),
      lastStatus: 'error',
      lastMessage: err.message
    });
    return { ok: false, error: err.message };
  } finally {
    isRunning = false;
  }
}

function testRclone() {
  return new Promise((resolve) => {
    exec('rclone listremotes', { timeout: 8000 }, (err, stdout, stderr) => {
      if (err) return resolve({ ok: false, error: stderr.trim() || err.message });
      const remotes = String(stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      resolve({ ok: true, remotes });
    });
  });
}

function startBackupScheduler() {
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = setInterval(async () => {
    const cfg = readSchedule();
    if (!cfg.enabled) return;
    const intervalMs = Math.max(1, Number(cfg.intervalHours) || 24) * 3600 * 1000;
    const lastTs = cfg.lastRunAt ? new Date(cfg.lastRunAt).getTime() : 0;
    if (!lastTs || (Date.now() - lastTs) >= intervalMs) {
      await runScheduledBackupNow();
    }
  }, 5 * 60 * 1000); // check every 5 minutes
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
}

module.exports = {
  readSchedule,
  writeSchedule,
  runScheduledBackupNow,
  testRclone,
  startBackupScheduler
};
