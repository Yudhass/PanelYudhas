const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { logAudit } = require('../lib/auditLog');

const router = express.Router();

const ROOT_DIR = path.join(__dirname, '..');
const HISTORY_FILE = path.join(ROOT_DIR, 'config', 'security-scans.json');
const QUARANTINE_DIR = path.join(ROOT_DIR, 'config', 'quarantine');
const QUARANTINE_META_FILE = path.join(ROOT_DIR, 'config', 'quarantine.json');

const SCANNABLE_EXTS = new Set([
  '.php', '.phtml', '.php3', '.php4', '.php5', '.php7', '.php8', '.phps', '.phar', '.inc',
  '.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx',
  '.py', '.pyw',
  '.sh', '.bash', '.zsh', '.pl', '.rb',
  '.htaccess', '.user.ini', '.env', '.svg', '.html', '.htm'
]);

const EXECUTABLE_WEB_EXTS = new Set([
  '.php', '.phtml', '.php3', '.php4', '.php5', '.php7', '.php8', '.phar', '.sh', '.py', '.pl'
]);

const UPLOAD_DIR_NAMES = new Set(['upload', 'uploads', 'media', 'storage', 'attachments', 'tmp', 'cache', 'avatars', 'images', 'img']);
const SKIP_DIRS_DEFAULT = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.next', 'dist', 'build', 'quarantine']);

// Detection signatures organized by severity & category
const RULES = [
  // CRITICAL: Known webshells & obvious backdoor shells
  {
    id: 'webshell-signature',
    severity: 'critical',
    category: 'Webshell',
    title: 'Signature Webshell / Backdoor Terkenal',
    desc: 'Terdeteksi nama atau penanda khas webshell/backdoor PHP yang sering dipakai hacker untuk menguasai server.',
    exts: ['.php', '.phtml', '.php5', '.php7', '.inc', '.txt'],
    regex: /\b(c99shell|r57shell|b374k|FilesMan|WSO_VERSION|IndoXploit|Alfa\s*Shell|Mini\s*Shell|phpSpy|Gel4y|Marijuana\s*Shell|p0wny-shell|weevely)\b/i
  },
  {
    id: 'php-eval-encoded',
    severity: 'critical',
    category: 'Backdoor PHP',
    title: 'Eksekusi Kode Terenkripsi (eval + decode)',
    desc: 'Pola klasik backdoor PHP yang menyembunyikan payload berbahaya di dalam base64/gzinflate/rot13 lalu mengeksekusinya dengan eval/assert.',
    exts: ['.php', '.phtml', '.php3', '.php4', '.php5', '.php7', '.php8', '.inc'],
    regex: /\b(eval|assert|create_function)\s*\(\s*(?:@\s*)?(base64_decode|gzinflate|gzuncompress|str_rot13|hex2bin|zlib_decode|rawurldecode)\s*\(/i
  },
  {
    id: 'php-input-rce',
    severity: 'critical',
    category: 'RCE / Backdoor',
    title: 'Remote Code Execution dari Input User (PHP)',
    desc: 'Input HTTP ($_GET/$_POST/$_REQUEST/$_COOKIE/$_SERVER) langsung dikirim ke fungsi eksekusi kode atau command shell.',
    exts: ['.php', '.phtml', '.php3', '.php4', '.php5', '.php7', '.php8', '.inc'],
    regex: /\b(eval|assert|system|shell_exec|passthru|exec|proc_open|popen|pcntl_exec)\s*\(\s*(?:@\s*)?(?:trim\s*\(\s*)?\$_(GET|POST|REQUEST|COOKIE|FILES|SERVER|HTTP_)/i
  },
  {
    id: 'php-preg-replace-e',
    severity: 'critical',
    category: 'Backdoor PHP',
    title: 'preg_replace() dengan Modifier /e Berbahaya',
    desc: 'Modifier /e mengeksekusi hasil replace sebagai kode PHP (sering disalahgunakan untuk backdoor).',
    exts: ['.php', '.phtml', '.php5', '.inc'],
    regex: /preg_replace\s*\(\s*['"][^'"]*\/[imsxADSUXJu]*e[imsxADSUXJu]*['"]/i
  },
  {
    id: 'reverse-shell',
    severity: 'critical',
    category: 'Reverse Shell',
    title: 'Pola Reverse Shell Terdeteksi',
    desc: 'Skrip berpotensi membuka koneksi shell balik ke server penyerang.',
    exts: ['.php', '.js', '.mjs', '.cjs', '.py', '.sh', '.bash', '.pl', '.rb'],
    regex: /(\/bin\/(?:ba)?sh\s+-i\s+>&\s*\/dev\/tcp\/|nc\s+(?:-\w+\s+)*-e\s+\/bin\/(?:ba)?sh|mkfifo\s+\/tmp\/[^\n]*nc\s+|fsockopen\s*\([^)]+\).*?(?:proc_open|shell_exec|system|\/bin\/sh)|pty\.spawn\s*\(\s*['"]\/bin\/(?:ba)?sh['"]\s*\))/i
  },
  {
    id: 'crypto-miner',
    severity: 'critical',
    category: 'Crypto Miner',
    title: 'Indikasi Malware Crypto Miner',
    desc: 'Terdeteksi penanda mining kripto ilegal yang dapat menguras CPU server hingga 100%.',
    exts: null,
    regex: /(stratum\+tcp:\/\/|stratum\+ssl:\/\/|\bxmrig\b|\bminerd\b|\bcpuminer\b|\bcoinhive\b|\bcryptonight\b|moneroocean)/i
  },
  {
    id: 'js-eval-buffer',
    severity: 'critical',
    category: 'Backdoor Node.js',
    title: 'Eksekusi Payload Base64 (Node.js/JS)',
    desc: 'Pola evaluasi kode tersembunyi menggunakan Buffer/atob yang umum dipakai dropper atau backdoor JavaScript.',
    exts: ['.js', '.mjs', '.cjs', '.ts'],
    regex: /\b(eval|new\s+Function)\s*\(\s*(?:Buffer\.from\s*\([^)]*base64|atob\s*\()/i
  },
  {
    id: 'py-exec-encoded',
    severity: 'critical',
    category: 'Backdoor Python',
    title: 'Eksekusi Kode Terenkripsi (Python)',
    desc: 'Pola exec/eval dengan base64/zlib/marshal yang sering digunakan menyembunyikan backdoor atau malware Python.',
    exts: ['.py', '.pyw'],
    regex: /\b(exec|eval)\s*\(\s*(?:compile\s*\(\s*)?(?:base64\.b64decode|zlib\.decompress|marshal\.loads|codecs\.decode)\s*\(/i
  },

  // HIGH: Dangerous primitives & obfuscation
  {
    id: 'php-dynamic-func',
    severity: 'high',
    category: 'Obfuscation',
    title: 'Pemanggilan Fungsi Dinamis dari Input ($_GET/$_POST)',
    desc: 'Skrip memanggil nama fungsi secara dinamis dari parameter HTTP, teknik umum untuk mem-bypass scanner antivirus.',
    exts: ['.php', '.phtml', '.php5', '.php7', '.php8', '.inc'],
    regex: /\$_(GET|POST|REQUEST|COOKIE)\s*\[[^\]]+\]\s*\(\s*\$_(GET|POST|REQUEST|COOKIE)/i
  },
  {
    id: 'php-goto-obfuscation',
    severity: 'high',
    category: 'Obfuscation',
    title: 'Obfuscation Goto/Hex PHP',
    desc: 'Penggunaan goto berulang atau string hex panjang biasanya menandakan malware PHP yang sengaja disamarkan.',
    exts: ['.php', '.phtml', '.php5', '.php7', '.php8', '.inc'],
    regex: /(\\x[0-9a-fA-F]{2}){12,}/
  },
  {
    id: 'php-remote-include',
    severity: 'high',
    category: 'Remote File Inclusion',
    title: 'Remote Include / Dropper dari URL Eksternal',
    desc: 'Skrip mengunduh dan langsung mengeksekusi kode PHP dari URL luar.',
    exts: ['.php', '.phtml', '.php5', '.php7', '.php8', '.inc'],
    regex: /(?:include|require)(?:_once)?\s*\(\s*['"]https?:\/\/|\beval\s*\(\s*(?:file_get_contents|curl_exec)\s*\(/i
  },
  {
    id: 'node-child-req',
    severity: 'high',
    category: 'Command Injection',
    title: 'Eksekusi Shell dari Request HTTP (Node.js)',
    desc: 'Input request (req.query/req.body/req.params) berpotensi masuk ke child_process exec/spawn.',
    exts: ['.js', '.mjs', '.cjs', '.ts'],
    regex: /\b(exec|execSync|spawn|spawnSync)\s*\([^)]*(req\.(query|body|params|headers))/i
  },
  {
    id: 'py-shell-req',
    severity: 'high',
    category: 'Command Injection',
    title: 'Eksekusi OS/Subprocess dari Input Web (Python)',
    desc: 'Input request (Flask/Django/FastAPI) berpotensi masuk ke os.system atau subprocess dengan shell=True.',
    exts: ['.py', '.pyw'],
    regex: /\b(os\.system|os\.popen|subprocess\.(?:Popen|run|call|check_output))\s*\([^)]*(request\.(args|form|json|GET|POST|data)|shell\s*=\s*True)/i
  },
  {
    id: 'sh-curl-pipe-sh',
    severity: 'high',
    category: 'Dropper',
    title: 'Unduh & Eksekusi Skrip Otomatis (curl/wget | sh)',
    desc: 'Mengunduh skrip dari internet dan langsung menjalankannya ke shell berisiko tinggi bila URL tidak tepercaya.',
    exts: ['.sh', '.bash', '.zsh', '.php', '.py', '.js'],
    regex: /(curl|wget)\s+[^\n|]{0,160}\|\s*(?:sudo\s+)?(ba)?sh\b/i
  },
  {
    id: 'htaccess-php-override',
    severity: 'high',
    category: 'Konfigurasi Berbahaya',
    title: 'Override Eksekusi PHP di File Gambar/Lainnya (.htaccess)',
    desc: 'Membuat file non-PHP (misalnya .jpg/.png) dapat dieksekusi sebagai skrip PHP oleh web server.',
    exts: ['.htaccess', '.user.ini'],
    regex: /(AddType\s+application\/x-httpd-php|SetHandler\s+application\/x-httpd-php|auto_prepend_file|auto_append_file)/i
  },
  {
    id: 'py-pickle-untrusted',
    severity: 'high',
    category: 'Insecure Deserialization',
    title: 'Penggunaan pickle.loads / yaml.load Tidak Aman',
    desc: 'Deserialisasi pickle atau yaml.load tanpa SafeLoader dapat dimanfaatkan untuk Remote Code Execution (RCE).',
    exts: ['.py', '.pyw'],
    regex: /\b(pickle\.loads?|cPickle\.loads?|marshal\.loads?)\s*\(/i
  },

  // MEDIUM: Risky functions or suspicious obfuscation needing manual review
  {
    id: 'php-base64-long',
    severity: 'medium',
    category: 'Obfuscation',
    title: 'String Base64 Panjang di Dalam Kode',
    desc: 'String base64 sangat panjang (>350 karakter) sering dipakai untuk menyembunyikan payload atau webshell.',
    exts: ['.php', '.phtml', '.js', '.py'],
    regex: /['"][A-Za-z0-9+/]{350,}={0,2}['"]/
  },
  {
    id: 'php-file-write-input',
    severity: 'medium',
    category: 'File Dropper',
    title: 'Penulisan File Langsung dari Input HTTP',
    desc: 'Skrip menulis file ke disk dari data HTTP ($_POST/$_GET) — periksa apakah ada validasi nama & isi file.',
    exts: ['.php', '.phtml', '.php5', '.php7', '.php8'],
    regex: /file_put_contents\s*\([^)]*\$_(POST|GET|REQUEST)/i
  },
  {
    id: 'php-raw-shell-exec',
    severity: 'medium',
    category: 'Fungsi Berisiko',
    title: 'Pemanggilan Fungsi Shell Sistem (PHP)',
    desc: 'Terdapat fungsi eksekusi OS (shell_exec/passthru/proc_open/popen). Pastikan bukan berasal dari script asing.',
    exts: ['.php', '.phtml', '.php5', '.php7', '.php8'],
    regex: /\b(shell_exec|passthru|proc_open|popen|pcntl_exec)\s*\(/i
  },
  {
    id: 'svg-xss-script',
    severity: 'medium',
    category: 'XSS / Dropper',
    title: 'Script Berbahaya di Dalam File SVG',
    desc: 'File SVG mengandung tag <script> atau handler JavaScript yang dapat memicu XSS saat dibuka di browser.',
    exts: ['.svg'],
    regex: /(<script\b|onload\s*=|onerror\s*=|javascript:)/i
  },
  {
    id: 'js-obfuscated-charcode',
    severity: 'medium',
    category: 'Obfuscation',
    title: 'Obfuscation JavaScript (String.fromCharCode / unescape)',
    desc: 'Pola penyamaran kode JS yang umum dipakai skrip injeksi/skimmer.',
    exts: ['.js', '.mjs', '.cjs', '.html', '.htm'],
    regex: /(eval\s*\(\s*unescape\s*\(|String\.fromCharCode\s*\(\s*(?:\d+\s*,\s*){10,})/i
  }
];

function readJsonSafe(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return parsed ?? fallback;
    }
  } catch {}
  return fallback;
}

function writeJsonSafe(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function findLineInfo(content, matchIndex) {
  const before = content.slice(0, matchIndex);
  const lines = before.split('\n');
  const line = lines.length;
  const allLines = content.split('\n');
  const snippet = String(allLines[line - 1] || '').trim().slice(0, 220);
  return { line, snippet };
}

function isInsideUploadDir(filePath) {
  const parts = filePath.toLowerCase().split(path.sep);
  return parts.some((p) => UPLOAD_DIR_NAMES.has(p));
}

function checkFileNameAndPermissions(filePath, stat, checkPermissions) {
  const issues = [];
  const base = path.basename(filePath);
  const lower = base.toLowerCase();
  const ext = path.extname(lower);

  // 1. Double extension backdoor (e.g., shell.php.jpg or photo.jpg.php)
  if (/\.(jpg|jpeg|png|gif|webp|pdf|doc|docx|txt)\.(php|phtml|php5|php7|php8|phar|sh|py)$/i.test(lower) ||
      /\.(php|phtml|php5|php7|phar)\.(jpg|jpeg|png|gif|webp|txt)$/i.test(lower)) {
    issues.push({
      id: 'double-extension',
      severity: 'critical',
      category: 'File Mencurigakan',
      title: 'Ekstensi Ganda Berbahaya (Double Extension)',
      desc: 'Nama file menyamarkan ekstensi skrip eksekusi bersama ekstensi gambar/dokumen — teknik umum upload webshell.',
      line: 1,
      snippet: base
    });
  }

  // 2. Executable script inside upload/media/tmp folder
  if (EXECUTABLE_WEB_EXTS.has(ext) && isInsideUploadDir(filePath)) {
    const inTmp = filePath.startsWith('/tmp/') || filePath.startsWith('/dev/shm/') || filePath.startsWith('/var/tmp/');
    issues.push({
      id: inTmp ? 'script-in-tmp' : 'script-in-upload',
      severity: 'high',
      category: 'Lokasi Berbahaya',
      title: inTmp ? 'Skrip Eksekusi di Folder Temporary (/tmp)' : 'Skrip Eksekusi di Folder Upload/Media',
      desc: inTmp
        ? 'Skrip yang tersimpan di /tmp atau /dev/shm sering kali merupakan dropper atau backdoor yang diunggah penyerang.'
        : 'Folder upload/media seharusnya hanya berisi file statis (gambar/dokumen), bukan skrip yang bisa dieksekusi server.',
      line: 1,
      snippet: filePath
    });
  }

  // 3. Hidden PHP/Shell script (dotfile)
  if (base.startsWith('.') && EXECUTABLE_WEB_EXTS.has(ext) && !['.htaccess', '.user.ini'].includes(lower)) {
    issues.push({
      id: 'hidden-script',
      severity: 'high',
      category: 'File Tersembunyi',
      title: 'Skrip Tersembunyi (Dotfile Executable)',
      desc: 'File skrip diawali titik (.) agar tidak terlihat saat inspeksi normal — sering dipakai menyembunyikan backdoor.',
      line: 1,
      snippet: base
    });
  }

  // 4. Dangerous file permissions
  if (checkPermissions && stat) {
    const mode = stat.mode & 0o777;
    if (lower === '.env' && (mode & 0o044) !== 0) {
      issues.push({
        id: 'env-world-readable',
        severity: 'high',
        category: 'Izin File (Permission)',
        title: `File .env Terlalu Terbuka (chmod ${mode.toString(8)})`,
        desc: 'File .env berisi kredensial penting. Disarankan mengubah izin menjadi 0600 agar hanya pemilik yang bisa membaca.',
        line: 1,
        snippet: `chmod ${mode.toString(8)} ${base}`,
        fixablePermission: '0600'
      });
    } else if (mode === 0o777 && EXECUTABLE_WEB_EXTS.has(ext)) {
      issues.push({
        id: 'chmod-777-script',
        severity: 'medium',
        category: 'Izin File (Permission)',
        title: 'Skrip Memiliki Izin chmod 777',
        desc: 'Siapa pun dapat mengubah dan mengeksekusi file ini. Disarankan ubah ke 0644.',
        line: 1,
        snippet: `chmod 777 ${base}`,
        fixablePermission: '0644'
      });
    }
  }

  return issues;
}

function scanSingleFile(filePath, opts) {
  const findings = [];
  let stat;
  try {
    stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) return findings;
  } catch {
    return findings;
  }

  // Check filename, location & permissions
  const metaIssues = checkFileNameAndPermissions(filePath, stat, opts.checkPermissions);
  for (const iss of metaIssues) {
    findings.push({ ...iss, file: filePath, size: stat.size, mtime: stat.mtime.toISOString() });
  }

  const base = path.basename(filePath).toLowerCase();
  const ext = base === '.htaccess' || base === '.user.ini' || base === '.env' ? base : path.extname(base);
  if (!SCANNABLE_EXTS.has(ext)) return findings;

  // Skip files > 2 MB for content regex scanning
  if (stat.size > 2 * 1024 * 1024 || stat.size === 0) return findings;

  let content = '';
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return findings;
  }

  // Skip minified JS/CSS assets noise unless critical signature
  const isMinified = /\.min\.js$/i.test(base);

  for (const rule of RULES) {
    if (rule.exts && !rule.exts.includes(ext)) continue;
    if (isMinified && rule.severity !== 'critical') continue;

    const match = rule.regex.exec(content);
    if (match) {
      const { line, snippet } = findLineInfo(content, match.index);
      findings.push({
        id: rule.id,
        severity: rule.severity,
        category: rule.category,
        title: rule.title,
        desc: rule.desc,
        file: filePath,
        line,
        snippet,
        size: stat.size,
        mtime: stat.mtime.toISOString()
      });
    }
  }

  return findings;
}

function collectFiles(targetDir, opts, maxFiles = 15000) {
  const skipSet = new Set(SKIP_DIRS_DEFAULT);
  if (!opts.skipDeps) {
    skipSet.delete('node_modules');
    skipSet.delete('vendor');
  } else {
    skipSet.add('vendor');
  }
  const files = [];
  const stack = [targetDir];

  while (stack.length > 0 && files.length < maxFiles) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (skipSet.has(ent.name)) continue;
        // Never scan our own quarantine folder
        if (full === QUARANTINE_DIR) continue;
        stack.push(full);
      } else if (ent.isFile()) {
        files.push(full);
        if (files.length >= maxFiles) break;
      }
    }
  }
  return files;
}

// ==================== SSE Scan Endpoint ====================

router.get('/scan/stream', (req, res) => {
  const targetRaw = String(req.query.target || '/var/www').trim();
  const skipDeps = req.query.skipDeps !== 'false';
  const checkPermissions = req.query.checkPermissions !== 'false';
  const includeTmp = req.query.includeTmp === 'true';

  const targets = targetRaw
    .split(',')
    .map((t) => path.resolve(t.trim()))
    .filter((t) => t && fs.existsSync(t) && fs.statSync(t).isDirectory());

  if (includeTmp) {
    for (const tmpDir of ['/tmp', '/var/tmp', '/dev/shm']) {
      if (fs.existsSync(tmpDir) && !targets.includes(tmpDir)) targets.push(tmpDir);
    }
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const send = (obj) => {
    try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch {}
  };

  if (!targets.length) {
    send({ done: true, ok: false, error: 'Tidak ada direktori valid yang bisa discan.' });
    return res.end();
  }

  let closed = false;
  req.on('close', () => { closed = true; });

  const startedAt = Date.now();
  send({ status: 'collecting', message: `Mengumpulkan daftar file di ${targets.join(', ')}...` });

  setImmediate(() => {
    try {
      let allFiles = [];
      for (const dir of targets) {
        if (closed) return;
        allFiles = allFiles.concat(collectFiles(dir, { skipDeps }, 15000));
      }

      const total = allFiles.length;
      const findings = [];
      let idx = 0;

      send({ status: 'scanning', total, scanned: 0, threats: 0, message: `Ditemukan ${total} file. Memulai analisis...` });

      const stepBatch = () => {
        if (closed) return;
        const batchEnd = Math.min(idx + 80, total);
        for (; idx < batchEnd; idx++) {
          const f = allFiles[idx];
          const resList = scanSingleFile(f, { checkPermissions });
          if (resList.length) findings.push(...resList);
        }

        if (idx % 160 === 0 || idx >= total) {
          send({
            status: 'scanning',
            total,
            scanned: idx,
            threats: findings.length,
            currentFile: allFiles[Math.max(0, idx - 1)] || ''
          });
        }

        if (idx < total) {
          setImmediate(stepBatch);
        } else {
          // Sort findings by severity
          const order = { critical: 0, high: 1, medium: 2, low: 3 };
          findings.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));

          const summary = {
            critical: findings.filter((f) => f.severity === 'critical').length,
            high: findings.filter((f) => f.severity === 'high').length,
            medium: findings.filter((f) => f.severity === 'medium').length,
            low: findings.filter((f) => f.severity === 'low').length
          };

          const scanRecord = {
            id: crypto.randomBytes(6).toString('hex'),
            timestamp: new Date().toISOString(),
            durationMs: Date.now() - startedAt,
            targets,
            totalFiles: total,
            totalFindings: findings.length,
            summary,
            findings: findings.slice(0, 500)
          };

          const history = readJsonSafe(HISTORY_FILE, []);
          history.unshift(scanRecord);
          writeJsonSafe(HISTORY_FILE, history.slice(0, 20));

          logAudit({
            req,
            user: req.session?.username || 'admin',
            action: 'security:scan',
            target: `${targets.join(', ')} (${findings.length} temuan)`
          });

          send({ done: true, ok: true, scan: scanRecord });
          res.end();
        }
      };

      stepBatch();
    } catch (err) {
      send({ done: true, ok: false, error: err.message });
      res.end();
    }
  });
});

// ==================== History Endpoints ====================

router.get('/history', (req, res) => {
  const history = readJsonSafe(HISTORY_FILE, []);
  res.json({ history });
});

router.delete('/history/:id', (req, res) => {
  const id = String(req.params.id || '');
  const history = readJsonSafe(HISTORY_FILE, []).filter((h) => h.id !== id);
  writeJsonSafe(HISTORY_FILE, history);
  res.json({ success: true });
});

// ==================== File Inspection & Remediation ====================

router.post('/file/preview', (req, res) => {
  const filePath = path.resolve(String(req.body?.file || ''));
  const targetLine = Number(req.body?.line) || 1;
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return res.status(404).json({ error: 'File tidak ditemukan' });
  }
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content.split('\n');
    const start = Math.max(0, targetLine - 15);
    const end = Math.min(lines.length, targetLine + 15);
    const excerpt = lines.slice(start, end).map((text, i) => ({
      line: start + i + 1,
      text: text.slice(0, 300),
      highlight: (start + i + 1) === targetLine
    }));
    res.json({ file: filePath, targetLine, excerpt, totalLines: lines.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/file/fix-permission', (req, res) => {
  const filePath = path.resolve(String(req.body?.file || ''));
  const modeStr = String(req.body?.mode || '0600').trim();
  if (!/^0?[0-7]{3}$/.test(modeStr)) {
    return res.status(400).json({ error: 'Mode permission tidak valid' });
  }
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'File tidak ditemukan' });
  }
  try {
    fs.chmodSync(filePath, parseInt(modeStr, 8));
    logAudit({ req, user: req.session?.username || 'admin', action: 'security:chmod', target: `${modeStr} ${filePath}` });
    res.json({ success: true, mode: modeStr });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/file/quarantine', (req, res) => {
  const filePath = path.resolve(String(req.body?.file || ''));
  const reason = String(req.body?.reason || 'Temuan scanner keamanan').slice(0, 200);
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return res.status(404).json({ error: 'File tidak ditemukan' });
  }
  try {
    fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
    const id = crypto.randomBytes(6).toString('hex');
    const origMode = (fs.statSync(filePath).mode & 0o777).toString(8);
    const dest = path.join(QUARANTINE_DIR, `${id}.quarantined`);

    try {
      fs.renameSync(filePath, dest);
    } catch {
      fs.copyFileSync(filePath, dest);
      fs.unlinkSync(filePath);
    }
    try { fs.chmodSync(dest, 0o000); } catch {}

    const list = readJsonSafe(QUARANTINE_META_FILE, []);
    list.unshift({
      id,
      originalPath: filePath,
      quarantineFile: dest,
      originalMode: origMode,
      reason,
      quarantinedAt: new Date().toISOString()
    });
    writeJsonSafe(QUARANTINE_META_FILE, list);

    logAudit({ req, user: req.session?.username || 'admin', action: 'security:quarantine', target: filePath });
    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/file/delete', (req, res) => {
  const filePath = path.resolve(String(req.body?.file || ''));
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return res.status(404).json({ error: 'File tidak ditemukan' });
  }
  try {
    fs.unlinkSync(filePath);
    logAudit({ req, user: req.session?.username || 'admin', action: 'security:delete-file', target: filePath });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Quarantine Management ====================

router.get('/quarantine', (req, res) => {
  const items = readJsonSafe(QUARANTINE_META_FILE, []);
  res.json({ items });
});

router.post('/quarantine/restore', (req, res) => {
  const id = String(req.body?.id || '');
  const list = readJsonSafe(QUARANTINE_META_FILE, []);
  const item = list.find((x) => x.id === id);
  if (!item) return res.status(404).json({ error: 'Item karantina tidak ditemukan' });

  try {
    fs.mkdirSync(path.dirname(item.originalPath), { recursive: true });
    try { fs.chmodSync(item.quarantineFile, 0o600); } catch {}
    try {
      fs.renameSync(item.quarantineFile, item.originalPath);
    } catch {
      fs.copyFileSync(item.quarantineFile, item.originalPath);
      fs.unlinkSync(item.quarantineFile);
    }
    if (item.originalMode) {
      try { fs.chmodSync(item.originalPath, parseInt(item.originalMode, 8)); } catch {}
    }
    writeJsonSafe(QUARANTINE_META_FILE, list.filter((x) => x.id !== id));
    logAudit({ req, user: req.session?.username || 'admin', action: 'security:restore', target: item.originalPath });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/quarantine/delete', (req, res) => {
  const id = String(req.body?.id || '');
  const list = readJsonSafe(QUARANTINE_META_FILE, []);
  const item = list.find((x) => x.id === id);
  if (!item) return res.status(404).json({ error: 'Item karantina tidak ditemukan' });

  try {
    if (fs.existsSync(item.quarantineFile)) fs.unlinkSync(item.quarantineFile);
    writeJsonSafe(QUARANTINE_META_FILE, list.filter((x) => x.id !== id));
    logAudit({ req, user: req.session?.username || 'admin', action: 'security:quarantine-delete', target: item.originalPath });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
