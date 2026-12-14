const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { getAuditLogPath, logAudit } = require('../lib/auditLog');
const router = express.Router();

function readLastLines(filePath, maxLines = 200) {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  if (fileSize === 0) return '';

  const chunkSize = 64 * 1024;
  const fd = fs.openSync(filePath, 'r');
  try {
    let position = fileSize;
    let chunks = [];
    let newlineCount = 0;

    while (position > 0 && newlineCount <= maxLines) {
      const readLen = Math.min(chunkSize, position);
      position -= readLen;
      const buf = Buffer.allocUnsafe(readLen);
      fs.readSync(fd, buf, 0, readLen, position);
      chunks.unshift(buf);
      for (let i = 0; i < readLen; i++) {
        if (buf[i] === 10) newlineCount++;
      }
      if (chunks.reduce((acc, b) => acc + b.length, 0) > 4 * 1024 * 1024) break;
    }

    const text = Buffer.concat(chunks).toString('utf8');
    const lines = text.split(/\r?\n/);
    return lines.slice(-maxLines).join('\n');
  } finally {
    fs.closeSync(fd);
  }
}

function discoverLogSources() {
  const candidates = [
    { id: 'nginx-error', label: 'Nginx Error Log', category: 'Nginx', path: '/var/log/nginx/error.log' },
    { id: 'nginx-access', label: 'Nginx Access Log', category: 'Nginx', path: '/var/log/nginx/access.log' },
    { id: 'mysql-error', label: 'MariaDB / MySQL Error Log', category: 'Database', path: '/var/log/mysql/error.log' },
    { id: 'mariadb-log', label: 'MariaDB Log', category: 'Database', path: '/var/log/mariadb/mariadb.log' },
    { id: 'syslog', label: 'System Log (syslog)', category: 'Sistem', path: '/var/log/syslog' },
    { id: 'auth-log', label: 'Auth / SSH Log', category: 'Sistem', path: '/var/log/auth.log' },
    { id: 'yudhapanel-audit', label: 'Audit Log Panel (JSONL)', category: 'Audit', path: getAuditLogPath() }
  ];

  // Cari log PHP-FPM yang terpasang
  try {
    const logDir = '/var/log';
    if (fs.existsSync(logDir)) {
      const entries = fs.readdirSync(logDir);
      for (const name of entries) {
        if (/^php.*fpm.*\.log$/i.test(name)) {
          candidates.push({
            id: `php-${name.replace(/[^a-zA-Z0-9_-]/g, '-')}`,
            label: `PHP-FPM (${name})`,
            category: 'PHP',
            path: path.join(logDir, name)
          });
        }
      }
    }
  } catch {}

  return candidates.map((src) => {
    let exists = false;
    let size = 0;
    let mtime = null;
    try {
      if (fs.existsSync(src.path)) {
        const st = fs.statSync(src.path);
        exists = st.isFile();
        size = st.size;
        mtime = st.mtime;
      }
    } catch {}
    return { ...src, exists, size, mtime };
  });
}

router.get('/sources', (req, res) => {
  try {
    const sources = discoverLogSources();
    res.json({ sources });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/read', (req, res) => {
  const sourceId = String(req.query.id || '').trim();
  const linesCount = Math.min(Math.max(parseInt(req.query.lines, 10) || 200, 10), 2000);
  const search = String(req.query.search || '').trim().toLowerCase();

  const sources = discoverLogSources();
  const source = sources.find((s) => s.id === sourceId);
  if (!source) {
    return res.status(404).json({ error: 'Sumber log tidak ditemukan' });
  }
  if (!source.exists) {
    return res.json({
      source,
      content: '',
      matchedLines: 0,
      message: `File log belum ada di ${source.path}`
    });
  }

  try {
    let content = readLastLines(source.path, linesCount);
    let lineArr = content ? content.split(/\r?\n/) : [];
    if (search) {
      lineArr = lineArr.filter((line) => line.toLowerCase().includes(search));
      content = lineArr.join('\n');
    }
    res.json({
      source,
      content,
      matchedLines: lineArr.length
    });
  } catch (err) {
    res.status(500).json({ error: `Gagal membaca log: ${err.message}` });
  }
});


function getDirFilesTotalSize(dirPath, filterFn) {
  let total = 0;
  let count = 0;
  try {
    if (!fs.existsSync(dirPath)) return { total: 0, count: 0 };
    for (const name of fs.readdirSync(dirPath)) {
      if (filterFn && !filterFn(name)) continue;
      const fp = path.join(dirPath, name);
      try {
        const st = fs.statSync(fp);
        if (st.isFile()) {
          total += st.size;
          count++;
        }
      } catch {}
    }
  } catch {}
  return { total, count };
}

router.get('/summary', (req, res) => {
  const pm2Dir = path.join(process.env.HOME || '/root', '.pm2', 'logs');
  const nginx = getDirFilesTotalSize('/var/log/nginx', (n) => n.endsWith('.log') || n.includes('.log.'));
  const pm2 = getDirFilesTotalSize(pm2Dir, (n) => n.endsWith('.log'));
  res.json({ nginx, pm2, totalBytes: nginx.total + pm2.total });
});

router.post('/rotate', (req, res) => {
  const { target = 'all', sourceId = '' } = req.body || {};
  try {
    if (target === 'source' && sourceId) {
      if (sourceId === 'yudhapanel-audit') {
        return res.status(403).json({ error: 'Audit log tidak dapat dikosongkan dari sini.' });
      }
      const sources = discoverLogSources();
      const src = sources.find((s) => s.id === sourceId);
      if (!src || !src.exists) return res.status(404).json({ error: 'File log tidak ditemukan.' });
      fs.truncateSync(src.path, 0);
      logAudit({ req, action: 'logs:truncate', target: src.path });
      return res.json({ success: true, message: `Log ${src.label} berhasil dibersihkan.` });
    }

    const actions = [];
    if (target === 'nginx' || target === 'all') {
      const nginxDir = '/var/log/nginx';
      if (fs.existsSync(nginxDir)) {
        for (const name of fs.readdirSync(nginxDir)) {
          if (name.endsWith('.log')) {
            const fp = path.join(nginxDir, name);
            try {
              if (fs.statSync(fp).isFile()) {
                fs.copyFileSync(fp, fp + '.1');
                fs.truncateSync(fp, 0);
              }
            } catch {}
          }
        }
      }
      exec('nginx -s reopen', () => {});
      actions.push('Nginx');
    }

    if (target === 'pm2' || target === 'all') {
      exec('pm2 flush', () => {});
      const pm2Dir = path.join(process.env.HOME || '/root', '.pm2', 'logs');
      if (fs.existsSync(pm2Dir)) {
        for (const name of fs.readdirSync(pm2Dir)) {
          if (name.endsWith('.log')) {
            try { fs.truncateSync(path.join(pm2Dir, name), 0); } catch {}
          }
        }
      }
      actions.push('PM2');
    }

    logAudit({ req, action: 'logs:rotate', target: actions.join('+') || target });
    res.json({ success: true, message: `Rotasi & pembersihan log (${actions.join(', ')}) selesai.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
