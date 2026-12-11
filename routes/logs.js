const express = require('express');
const fs = require('fs');
const path = require('path');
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
    { id: 'auth-log', label: 'Auth / SSH Log', category: 'Sistem', path: '/var/log/auth.log' }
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

module.exports = router;
