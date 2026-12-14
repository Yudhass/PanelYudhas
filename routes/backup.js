const express = require('express');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const mysql = require('mysql2/promise');
const { spawn } = require('child_process');
const backupScheduler = require('../lib/backupScheduler');
const router = express.Router();

const BACKUP_ROOT = process.env.YUDHA_BACKUP_DIR || '/var/backups/yudhapanel';
const SC_BACKUP_DIR = path.join(BACKUP_ROOT, 'source-code');
const DB_BACKUP_DIR = path.join(BACKUP_ROOT, 'database');
const SYSTEM_DBS = ['information_schema', 'mysql', 'performance_schema', 'sys'];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function getTimestampTag() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function listBackupFiles(dir, ext) {
  ensureDir(dir);
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(ext))
    .map((e) => {
      const full = path.join(dir, e.name);
      const st = fs.statSync(full);
      return { name: e.name, path: full, size: st.size, mtime: st.mtime };
    })
    .sort((a, b) => new Date(b.mtime) - new Date(a.mtime));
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

function runMysqldumpToFile(dumpArgs, env, outFile) {
  return new Promise((resolve, reject) => {
    const outStream = fs.createWriteStream(outFile);
    const proc = spawn('mysqldump', dumpArgs, { env });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.stdout.pipe(outStream);

    proc.on('error', (err) => {
      try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
      reject(err);
    });
    outStream.on('error', (err) => {
      try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
      reject(err);
    });
    proc.on('close', (code) => {
      outStream.end(() => {
        if (code !== 0) {
          try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
          return reject(new Error(stderr.trim() || `mysqldump gagal (kode ${code})`));
        }
        resolve();
      });
    });
  });
}

/* ==================== BACKUP SOURCE CODE ==================== */

router.get('/sc/folders', (req, res) => {
  const rootDir = path.resolve(req.query.root || process.env.DEFAULT_FILE_ROOT || '/var/www');
  if (!fs.existsSync(rootDir)) {
    return res.status(404).json({ error: `Folder ${rootDir} tidak ditemukan` });
  }
  try {
    const entries = fs.readdirSync(rootDir, { withFileTypes: true });
    const folders = entries
      .filter((e) => e.isDirectory())
      .map((e) => {
        const full = path.join(rootDir, e.name);
        let mtime = null;
        try { mtime = fs.statSync(full).mtime; } catch {}
        return { name: e.name, path: full, mtime };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ root: rootDir, folders });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/sc/list', (req, res) => {
  try {
    res.json({ backupDir: SC_BACKUP_DIR, files: listBackupFiles(SC_BACKUP_DIR, '.zip') });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/sc/create', (req, res) => {
  const { paths, mode = 'single', zipName } = req.body || {};
  if (!Array.isArray(paths) || !paths.length) {
    return res.status(400).json({ error: 'Pilih minimal satu folder source code' });
  }

  try {
    ensureDir(SC_BACKUP_DIR);
    const ts = getTimestampTag();
    const validPaths = paths.map((p) => path.resolve(String(p))).filter((p) => fs.existsSync(p));
    if (!validPaths.length) {
      return res.status(404).json({ error: 'Folder source code yang dipilih tidak ditemukan' });
    }

    const created = [];
    if (mode === 'per-folder') {
      for (const srcPath of validPaths) {
        const base = path.basename(srcPath).replace(/[^a-zA-Z0-9._-]/g, '_');
        const outName = `${base}_${ts}.zip`;
        const outPath = path.join(SC_BACKUP_DIR, outName);
        const zip = new AdmZip();
        if (fs.statSync(srcPath).isDirectory()) {
          zip.addLocalFolder(srcPath, path.basename(srcPath));
        } else {
          zip.addLocalFile(srcPath);
        }
        zip.writeZip(outPath);
        created.push(outName);
      }
    } else {
      let cleanName = String(zipName || '').trim().replace(/[\\/]+/g, '');
      if (!cleanName) {
        cleanName = validPaths.length === 1
          ? `${path.basename(validPaths[0]).replace(/[^a-zA-Z0-9._-]/g, '_')}_${ts}.zip`
          : `backup-sc_${ts}.zip`;
      }
      if (!cleanName.toLowerCase().endsWith('.zip')) cleanName += '.zip';
      const outPath = path.join(SC_BACKUP_DIR, cleanName);
      const zip = new AdmZip();
      for (const srcPath of validPaths) {
        if (fs.statSync(srcPath).isDirectory()) {
          zip.addLocalFolder(srcPath, path.basename(srcPath));
        } else {
          zip.addLocalFile(srcPath);
        }
      }
      zip.writeZip(outPath);
      created.push(cleanName);
    }

    res.json({ success: true, files: created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/sc/download', (req, res) => {
  const fileName = path.basename(String(req.query.file || ''));
  if (!fileName) return res.status(400).send('Nama file tidak valid');
  const fullPath = path.join(SC_BACKUP_DIR, fileName);
  if (!fs.existsSync(fullPath)) return res.status(404).send('File backup tidak ditemukan');
  res.download(fullPath, fileName);
});

router.delete('/sc/:file', (req, res) => {
  const fileName = path.basename(String(req.params.file || ''));
  if (!fileName) return res.status(400).json({ error: 'Nama file tidak valid' });
  const fullPath = path.join(SC_BACKUP_DIR, fileName);
  if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'File backup tidak ditemukan' });
  try {
    fs.unlinkSync(fullPath);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ==================== BACKUP DATABASE ==================== */

router.get('/db/databases', async (req, res) => {
  let conn;
  try {
    conn = await getDbConn();
    const [rows] = await conn.query('SHOW DATABASES');
    const databases = rows.map((r) => r.Database).filter((d) => !SYSTEM_DBS.includes(d));
    res.json({ databases });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end();
  }
});

router.get('/db/list', (req, res) => {
  try {
    res.json({ backupDir: DB_BACKUP_DIR, files: listBackupFiles(DB_BACKUP_DIR, '.sql') });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/db/create', async (req, res) => {
  const { databases, mode = 'per-db' } = req.body || {};
  if (!Array.isArray(databases) || !databases.length) {
    return res.status(400).json({ error: 'Pilih minimal satu database' });
  }

  const validDbs = databases
    .map((d) => String(d || '').trim())
    .filter((d) => /^[a-zA-Z0-9_]+$/.test(d) && !SYSTEM_DBS.includes(d.toLowerCase()));

  if (!validDbs.length) {
    return res.status(400).json({ error: 'Nama database tidak valid' });
  }

  try {
    ensureDir(DB_BACKUP_DIR);
    const ts = getTimestampTag();
    const { args, env } = buildMysqlCliConfig();
    const created = [];

    if (mode === 'combined' && validDbs.length > 1) {
      const outName = `backup-all-db_${ts}.sql`;
      const outPath = path.join(DB_BACKUP_DIR, outName);
      const dumpArgs = [...args, '--single-transaction', '--routines', '--triggers', '--databases', ...validDbs];
      await runMysqldumpToFile(dumpArgs, env, outPath);
      created.push(outName);
    } else {
      for (const dbName of validDbs) {
        const outName = `${dbName}_${ts}.sql`;
        const outPath = path.join(DB_BACKUP_DIR, outName);
        const dumpArgs = [...args, '--single-transaction', '--routines', '--triggers', dbName];
        await runMysqldumpToFile(dumpArgs, env, outPath);
        created.push(outName);
      }
    }

    res.json({ success: true, files: created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/db/download', (req, res) => {
  const fileName = path.basename(String(req.query.file || ''));
  if (!fileName) return res.status(400).send('Nama file tidak valid');
  const fullPath = path.join(DB_BACKUP_DIR, fileName);
  if (!fs.existsSync(fullPath)) return res.status(404).send('File backup tidak ditemukan');
  res.download(fullPath, fileName);
});

router.delete('/db/:file', (req, res) => {
  const fileName = path.basename(String(req.params.file || ''));
  if (!fileName) return res.status(400).json({ error: 'Nama file tidak valid' });
  const fullPath = path.join(DB_BACKUP_DIR, fileName);
  if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'File backup tidak ditemukan' });
  try {
    fs.unlinkSync(fullPath);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ==================== SCHEDULED BACKUP & RETENTION ==================== */

router.get('/schedule', (req, res) => {
  res.json({ schedule: backupScheduler.readSchedule() });
});

router.post('/schedule', (req, res) => {
  const {
    enabled,
    intervalHours,
    retentionCount,
    includeSc,
    scPaths,
    includeDb,
    dbNames,
    rcloneRemote,
    notifyTelegram
  } = req.body || {};

  const saved = backupScheduler.writeSchedule({
    enabled: Boolean(enabled),
    intervalHours: Math.max(1, Math.min(720, Number(intervalHours) || 24)),
    retentionCount: Math.max(1, Math.min(100, Number(retentionCount) || 7)),
    includeSc: includeSc !== false,
    scPaths: Array.isArray(scPaths) ? scPaths.map((p) => String(p).trim()).filter(Boolean) : ['/var/www'],
    includeDb: includeDb !== false,
    dbNames: Array.isArray(dbNames) ? dbNames.map((d) => String(d).trim()).filter(Boolean) : [],
    rcloneRemote: String(rcloneRemote || '').trim(),
    notifyTelegram: notifyTelegram !== false
  });
  res.json({ success: true, schedule: saved });
});

router.post('/schedule/run-now', async (req, res) => {
  const result = await backupScheduler.runScheduledBackupNow();
  if (!result.ok) return res.status(500).json({ error: result.error || result.message || 'Backup otomatis gagal' });
  res.json({ success: true, ...result, schedule: backupScheduler.readSchedule() });
});

router.post('/rclone-test', async (req, res) => {
  const result = await backupScheduler.testRclone();
  if (!result.ok) return res.status(500).json({ error: result.error || 'rclone tidak tersedia atau belum dikonfigurasi' });
  res.json({ success: true, remotes: result.remotes });
});

module.exports = router;
