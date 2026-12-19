const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec, spawn } = require('child_process');
const dotenv = require('dotenv');
const { logAudit } = require('../lib/auditLog');
const { sendAlertNotification } = require('../lib/telegram');

const router = express.Router();

const APPS_REGISTRY_FILE = path.join(__dirname, '..', 'config', 'python-apps.json');
const PYENV_ROOT = process.env.PYENV_ROOT || path.join(process.env.HOME || '/root', '.pyenv');
const UV_BIN_CANDIDATES = [
  path.join(process.env.HOME || '/root', '.local', 'bin', 'uv'),
  path.join(process.env.HOME || '/root', '.cargo', 'bin', 'uv'),
  '/usr/local/bin/uv',
  '/usr/bin/uv'
];

// Stable CPython minor releases (verified Dec 2026 from python.org)
const SUPPORTED_VERSIONS = [
  { minor: '3.15', latest: '3.15.3', label: 'Python 3.15', badge: 'Latest Stable', note: 'Rilis stabil terbaru dengan optimasi & profiler baru.' },
  { minor: '3.14', latest: '3.14.11', label: 'Python 3.14', badge: 'Stable', note: 'Stabil modern dengan dukungan ekosistem luas.' },
  { minor: '3.13', latest: '3.13.18', label: 'Python 3.13', badge: 'Stable', note: 'Cocok untuk aplikasi web, API, dan bot modern.' },
  { minor: '3.12', latest: '3.12.16', label: 'Python 3.12', badge: 'Rekomendasi', note: 'Paling kompatibel untuk Django, FastAPI, Flask, AI/ML.' },
  { minor: '3.11', latest: '3.11.18', label: 'Python 3.11', badge: 'Stable', note: 'Cepat dan sangat stabil untuk proyek produksi.' },
  { minor: '3.10', latest: '3.10.22', label: 'Python 3.10', badge: 'Legacy Stable', note: 'Untuk proyek lama yang masih membutuhkan 3.10.' }
];

const PANEL_ENV_KEYS = ['PORT', 'ADMIN_USER', 'ADMIN_PASS', 'SESSION_SECRET', 'DEFAULT_FILE_ROOT', 'DB_ROOT_PASS'];
const SAFE_APP_NAME_RE = /^[a-zA-Z0-9._-]+$/;
const SAFE_MINOR_RE = /^3\.(8|9|10|11|12|13|14|15)$/;
const UNSAFE_SHELL_RE = /[;&|`$><\r\n\0]/;

function shellQuote(val) {
  return `'${String(val).replace(/'/g, `'\\''`)}'`;
}

function isValidAppName(val) {
  return typeof val === 'string' && val.length > 0 && val !== '.' && val !== '..' && SAFE_APP_NAME_RE.test(val);
}

function isValidMinor(v) {
  return SAFE_MINOR_RE.test(String(v || '').trim());
}

function cleanLogText(str) {
  return String(str || '')
    .replace(/\x1B\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\x1B\][^\x07]*\x07/g, '')
    .replace(/\[(?:0|1|2|4|7|22|3[0-9]|4[0-9]|9[0-7])m/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '');
}

function buildAppEnv(cwd) {
  const env = { ...process.env };
  for (const key of PANEL_ENV_KEYS) {
    delete env[key];
  }
  const extraPaths = [
    path.join(process.env.HOME || '/root', '.local', 'bin'),
    path.join(PYENV_ROOT, 'shims'),
    path.join(PYENV_ROOT, 'bin'),
    '/usr/local/bin'
  ];
  env.PATH = [...extraPaths, env.PATH || '/usr/bin:/bin'].join(':');
  if (cwd) {
    const envPath = path.join(cwd, '.env');
    if (fs.existsSync(envPath)) {
      try {
        const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
        Object.assign(env, parsed);
      } catch {}
    }
  }
  return env;
}

const runCmd = (cmd, options = {}) => new Promise((resolve) => {
  const execOpts = {
    maxBuffer: 1024 * 1024 * 10,
    shell: '/bin/bash',
    cwd: options.cwd || undefined,
    env: options.env || buildAppEnv(options.cwd)
  };
  exec(cmd, execOpts, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: stdout || '', stderr: stderr || '' });
  });
});

function readRegistry() {
  try {
    if (fs.existsSync(APPS_REGISTRY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(APPS_REGISTRY_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function writeRegistry(list) {
  try {
    fs.mkdirSync(path.dirname(APPS_REGISTRY_FILE), { recursive: true });
    fs.writeFileSync(APPS_REGISTRY_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch {}
}

function upsertRegistry(entry) {
  const list = readRegistry();
  const idx = list.findIndex((a) => a.name === entry.name);
  const now = new Date().toISOString();
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...entry, updatedAt: now };
  } else {
    list.push({ ...entry, createdAt: now, updatedAt: now });
  }
  writeRegistry(list);
}

function removeFromRegistry(name) {
  const list = readRegistry().filter((a) => a.name !== name);
  writeRegistry(list);
}

function findUvBin() {
  for (const p of UV_BIN_CANDIDATES) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {}
  }
  return null;
}

function hasPyenv() {
  return fs.existsSync(path.join(PYENV_ROOT, 'bin', 'pyenv'));
}

function getPyenvInstalled() {
  const verDir = path.join(PYENV_ROOT, 'versions');
  if (!fs.existsSync(verDir)) return [];
  const results = [];
  try {
    for (const d of fs.readdirSync(verDir)) {
      if (!/^3\.\d+/.test(d)) continue;
      const bin = path.join(verDir, d, 'bin', 'python3');
      if (fs.existsSync(bin)) {
        const m = d.match(/^(3\.\d+)/);
        results.push({
          minor: m ? m[1] : d,
          fullVersion: d,
          source: 'pyenv',
          binPath: bin
        });
      }
    }
  } catch {}
  return results;
}

async function getUvInstalled() {
  const uv = findUvBin();
  if (!uv) return [];
  const res = await runCmd(`${shellQuote(uv)} python list --only-installed 2>/dev/null || true`);
  if (!res.ok || !res.stdout) return [];
  const results = [];
  const lines = res.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    // Typical line: cpython-3.12.8-linux-x86_64-gnu    /root/.local/share/uv/python/.../bin/python3.12
    const m = line.match(/cpython-(3\.\d+\.\d+)[^\s]*\s+(\/[^\s]+python3(?:\.\d+)?)/i);
    if (m) {
      const fullVer = m[1];
      const binPath = m[2];
      if (!binPath.includes('/uv/')) continue;
      const minor = fullVer.split('.').slice(0, 2).join('.');
      if (!results.some((r) => r.binPath === binPath)) {
        results.push({
          minor,
          fullVersion: fullVer,
          source: 'uv',
          binPath
        });
      }
    }
  }
  return results;
}

async function getSystemInstalled() {
  const results = [];
  for (const v of SUPPORTED_VERSIONS) {
    const candidates = [
      `/usr/local/bin/python${v.minor}`,
      `/usr/bin/python${v.minor}`
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        const verRes = await runCmd(`${shellQuote(c)} --version 2>&1 || true`);
        const m = verRes.stdout.match(/Python\s+(3\.\d+\.\d+)/i);
        const fullVersion = m ? m[1] : v.minor;
        if (!results.some((r) => r.minor === v.minor && r.binPath === c)) {
          results.push({
            minor: v.minor,
            fullVersion,
            source: 'system',
            binPath: c
          });
        }
        break;
      }
    }
  }
  return results;
}

async function detectAllRuntimes() {
  const [sysList, uvList, activePyRes, activePipRes, whichPyRes, pm2VerRes] = await Promise.all([
    getSystemInstalled(),
    getUvInstalled(),
    runCmd('python3 --version 2>&1 || true'),
    runCmd('python3 -m pip --version 2>&1 || pip3 --version 2>&1 || true'),
    runCmd('which python3 2>/dev/null || true'),
    runCmd('pm2 -v 2>/dev/null || true')
  ]);
  const pyenvList = getPyenvInstalled();

  const activePython = (activePyRes.stdout.match(/Python\s+([0-9.]+)/i) || [])[1] || '';
  const activeMinor = activePython ? activePython.split('.').slice(0, 2).join('.') : '';
  const activePip = (activePipRes.stdout.match(/pip\s+([0-9.]+)/i) || [])[1] || '';
  const activePath = whichPyRes.stdout.trim() || '';

  const allInstalled = [...uvList, ...pyenvList, ...sysList];

  const versions = SUPPORTED_VERSIONS.map((v) => {
    const matches = allInstalled.filter((item) => item.minor === v.minor);
    const uvMatch = matches.find((m) => m.source === 'uv');
    const pyenvMatch = matches.find((m) => m.source === 'pyenv');
    const sysMatch = matches.find((m) => m.source === 'system');
    const chosen = uvMatch || pyenvMatch || sysMatch || null;

    const isDefault = Boolean(activeMinor === v.minor);
    return {
      minor: v.minor,
      latest: v.latest,
      label: v.label,
      badge: v.badge,
      note: v.note,
      installed: Boolean(chosen),
      fullVersion: chosen ? chosen.fullVersion : '',
      source: chosen ? chosen.source : 'none',
      binPath: chosen ? chosen.binPath : '',
      isDefault,
      installations: matches
    };
  });

  return {
    versions,
    allInstalled,
    activePython: activePython || '-',
    activeMinor: activeMinor || '',
    activePip: activePip || '-',
    activePath: activePath || '-',
    activePm2: pm2VerRes.stdout.trim() || '-',
    uvReady: Boolean(findUvBin()),
    uvPath: findUvBin() || '',
    pyenvReady: hasPyenv()
  };
}

function findProjectVenv(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return null;
  const candidates = ['.venv', 'venv', 'env', '.env-py'];
  for (const name of candidates) {
    const dir = path.join(cwd, name);
    const py = path.join(dir, 'bin', 'python3');
    const pyAlt = path.join(dir, 'bin', 'python');
    if (fs.existsSync(py)) {
      return { name, path: dir, pythonBin: py, pipBin: path.join(dir, 'bin', 'pip') };
    }
    if (fs.existsSync(pyAlt)) {
      return { name, path: dir, pythonBin: pyAlt, pipBin: path.join(dir, 'bin', 'pip') };
    }
  }
  return null;
}

function readTextSafe(filePath, maxBytes = 1024 * 200) {
  try {
    if (!fs.existsSync(filePath)) return '';
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return '';
    if (stat.size > maxBytes) {
      return fs.readFileSync(filePath, 'utf8').slice(0, maxBytes);
    }
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function detectPortFromEnv(envContent, pm2Env) {
  if (envContent) {
    try {
      const parsed = dotenv.parse(envContent);
      if (parsed.PORT) return String(parsed.PORT).trim();
      if (parsed.APP_PORT) return String(parsed.APP_PORT).trim();
      if (parsed.SERVER_PORT) return String(parsed.SERVER_PORT).trim();
    } catch {}
  }
  if (pm2Env && pm2Env.env && pm2Env.env.PORT) {
    return String(pm2Env.env.PORT).trim();
  }
  return '';
}

function detectPythonFramework(cwd, files) {
  const reqText = readTextSafe(path.join(cwd, 'requirements.txt')).toLowerCase();
  const pyprojectText = readTextSafe(path.join(cwd, 'pyproject.toml')).toLowerCase();
  const pipfileText = readTextSafe(path.join(cwd, 'Pipfile')).toLowerCase();
  const depsText = `${reqText}\n${pyprojectText}\n${pipfileText}`;

  const presets = [];
  let detectedFramework = 'Python Script';

  const hasFile = (name) => files.includes(name);

  // Django detection
  if (hasFile('manage.py') || /\bdjango\b/.test(depsText)) {
    detectedFramework = 'Django';
    let wsgiModule = 'project.wsgi:application';
    try {
      const entries = fs.readdirSync(cwd, { withFileTypes: true });
      for (const e of entries) {
        if (e.isDirectory() && fs.existsSync(path.join(cwd, e.name, 'wsgi.py'))) {
          wsgiModule = `${e.name}.wsgi:application`;
          break;
        }
      }
    } catch {}
    presets.push({
      id: 'django-gunicorn',
      label: 'Django (Gunicorn - Produksi)',
      mode: 'command',
      command: `gunicorn ${wsgiModule} --bind 0.0.0.0:8000 --workers 2`,
      port: '8000'
    });
    if (hasFile('manage.py')) {
      presets.push({
        id: 'django-runserver',
        label: 'Django (runserver - Dev)',
        mode: 'script',
        script: 'manage.py',
        args: 'runserver 0.0.0.0:8000',
        port: '8000'
      });
    }
  }

  // FastAPI detection
  const mainContent = readTextSafe(path.join(cwd, 'main.py'));
  const appContent = readTextSafe(path.join(cwd, 'app.py'));
  if (/\bfastapi\b/.test(depsText) || /FastAPI\s*\(/.test(mainContent + appContent)) {
    if (detectedFramework === 'Python Script') detectedFramework = 'FastAPI';
    const targetFile = /FastAPI\s*\(/.test(appContent) ? 'app' : 'main';
    const appVarMatch = (targetFile === 'app' ? appContent : mainContent).match(/(\w+)\s*=\s*FastAPI\s*\(/);
    const appVar = appVarMatch ? appVarMatch[1] : 'app';
    presets.push({
      id: 'fastapi-uvicorn',
      label: 'FastAPI (Uvicorn)',
      mode: 'command',
      command: `uvicorn ${targetFile}:${appVar} --host 0.0.0.0 --port 8000`,
      port: '8000'
    });
    presets.push({
      id: 'fastapi-gunicorn',
      label: 'FastAPI (Gunicorn + Uvicorn)',
      mode: 'command',
      command: `gunicorn ${targetFile}:${appVar} -k uvicorn.workers.UvicornWorker --bind 0.0.0.0:8000 --workers 2`,
      port: '8000'
    });
  }

  // Flask detection
  if (/\bflask\b/.test(depsText) || /Flask\s*\(/.test(mainContent + appContent)) {
    if (detectedFramework === 'Python Script') detectedFramework = 'Flask';
    const targetFile = /Flask\s*\(/.test(appContent) ? 'app' : (hasFile('wsgi.py') ? 'wsgi' : 'main');
    const targetSrc = targetFile === 'app' ? appContent : (targetFile === 'wsgi' ? readTextSafe(path.join(cwd, 'wsgi.py')) : mainContent);
    const appVarMatch = targetSrc.match(/(\w+)\s*=\s*Flask\s*\(/);
    const appVar = appVarMatch ? appVarMatch[1] : 'app';
    presets.push({
      id: 'flask-gunicorn',
      label: 'Flask (Gunicorn - Produksi)',
      mode: 'command',
      command: `gunicorn ${targetFile}:${appVar} --bind 0.0.0.0:8000 --workers 2`,
      port: '8000'
    });
    presets.push({
      id: 'flask-script',
      label: `Flask (python ${targetFile}.py)`,
      mode: 'script',
      script: `${targetFile}.py`,
      args: '',
      port: '5000'
    });
  }

  // Streamlit detection
  if (/\bstreamlit\b/.test(depsText)) {
    if (detectedFramework === 'Python Script') detectedFramework = 'Streamlit';
    const entry = hasFile('app.py') ? 'app.py' : (hasFile('main.py') ? 'main.py' : 'app.py');
    presets.push({
      id: 'streamlit',
      label: 'Streamlit Web App',
      mode: 'command',
      command: `streamlit run ${entry} --server.port 8501 --server.address 0.0.0.0 --server.headless true`,
      port: '8501'
    });
  }

  // Gradio detection
  if (/\bgradio\b/.test(depsText)) {
    if (detectedFramework === 'Python Script') detectedFramework = 'Gradio';
    const entry = hasFile('app.py') ? 'app.py' : 'main.py';
    presets.push({
      id: 'gradio',
      label: 'Gradio Web UI',
      mode: 'script',
      script: entry,
      args: '',
      port: '7860'
    });
  }

  // Bot detection
  if (/python-telegram-bot|aiogram|pytelegrambotapi|telebot|discord\.py|pyrogram|telethon/.test(depsText)) {
    if (detectedFramework === 'Python Script') detectedFramework = 'Bot Python';
  }

  // Generic script presets
  if (/\baiohttp\b|\bsanic\b|\bquart\b|\bstarlette\b|\btornado\b|\bbottle\b/.test(depsText)) {
    if (detectedFramework === 'Python Script') {
      const m = depsText.match(/\b(aiohttp|sanic|quart|starlette|tornado|bottle)\b/);
      if (m) detectedFramework = m[1].charAt(0).toUpperCase() + m[1].slice(1);
    }
  }

  return { framework: detectedFramework, presets };
}

function getPm2AppsRaw() {
  return runCmd('pm2 jlist 2>/dev/null || true').then((res) => {
    try {
      const parsed = JSON.parse(res.stdout || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
}

function isPythonPm2App(p, regNames) {
  if (!p) return false;
  if (regNames.has(p.name)) return true;
  const interp = String(p.pm2_env?.exec_interpreter || '').toLowerCase();
  const script = String(p.pm2_env?.pm_exec_path || '').toLowerCase();
  if (interp.includes('python') || interp.includes('/venv/') || interp.includes('/.venv/')) return true;
  if (script.endsWith('.py') || script.includes('uvicorn') || script.includes('gunicorn') || script.includes('streamlit') || script.includes('hypercorn') || script.includes('daphne') || script.includes('celery')) {
    return true;
  }
  return false;
}

// ==================== Runtime Management Endpoints ====================

router.get('/versions', async (req, res) => {
  try {
    const info = await detectAllRuntimes();
    const reg = readRegistry();
    const regNames = new Set(reg.map((r) => r.name));
    const pm2List = await getPm2AppsRaw();
    const pyApps = pm2List
      .filter((p) => isPythonPm2App(p, regNames))
      .map((p) => {
        const meta = reg.find((r) => r.name === p.name) || {};
        return {
          pm_id: p.pm_id,
          name: p.name,
          status: p.pm2_env?.status || 'unknown',
          cwd: p.pm2_env?.pm_cwd || meta.cwd || '',
          framework: meta.framework || 'Python',
          interpreter: p.pm2_env?.exec_interpreter || meta.interpreter || 'python3',
          cpu: p.monit?.cpu ?? 0,
          memory: p.monit?.memory ?? 0
        };
      });

    res.json({
      ...info,
      pythonApps: pyApps,
      pythonAppsCount: pyApps.length,
      pythonOnlineCount: pyApps.filter((a) => a.status === 'online').length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/install/stream', (req, res) => {
  const minor = String(req.query.version || '').trim();
  const method = ['uv', 'pyenv', 'apt'].includes(req.query.method) ? req.query.method : 'uv';

  if (!isValidMinor(minor)) {
    return res.status(400).end('Versi Python tidak valid');
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const send = (obj) => {
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  let scriptLines = [];
  if (method === 'uv') {
    scriptLines = [
      'set -e',
      'export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/usr/local/bin:$PATH"',
      'if ! command -v uv >/dev/null 2>&1; then',
      '  echo "Menginstall uv (Python package & runtime manager cepat)..."',
      '  curl -LsSf https://astral.sh/uv/install.sh | sh',
      '  export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"',
      'fi',
      `echo "Mengunduh & memasang Python ${minor} standalone via uv..."`,
      `uv python install ${minor}`,
      `PY_BIN=$(uv python find ${minor})`,
      'echo "Lokasi binary: $PY_BIN"',
      '"$PY_BIN" --version',
      `echo "Selesai! Python ${minor} berhasil terpasang via uv."`
    ];
  } else if (method === 'pyenv') {
    scriptLines = [
      'set -e',
      `export PYENV_ROOT="${PYENV_ROOT}"`,
      'export PATH="$PYENV_ROOT/bin:$PYENV_ROOT/shims:$PATH"',
      'if [ ! -x "$PYENV_ROOT/bin/pyenv" ]; then',
      '  echo "Memasang dependensi build untuk pyenv..."',
      '  if command -v apt-get >/dev/null 2>&1; then',
      '    DEBIAN_FRONTEND=noninteractive apt-get update -y && apt-get install -y --no-install-recommends build-essential libssl-dev zlib1g-dev libbz2-dev libreadline-dev libsqlite3-dev curl git libncursesw5-dev xz-utils tk-dev libxml2-dev libxmlsec1-dev libffi-dev liblzma-dev',
      '  fi',
      '  echo "Menginstall pyenv..."',
      '  curl -fsSL https://pyenv.run | bash',
      'fi',
      'eval "$("$PYENV_ROOT/bin/pyenv" init -)"',
      `echo "Mengcompile & memasang Python ${minor} via pyenv (ini bisa memakan waktu beberapa menit)..."`,
      `pyenv install -s ${minor}`,
      `echo "Selesai! Python ${minor} berhasil terpasang via pyenv."`
    ];
  } else {
    scriptLines = [
      'set -e',
      'export DEBIAN_FRONTEND=noninteractive',
      'if ! command -v apt-get >/dev/null 2>&1; then',
      '  echo "[error] apt-get tidak ditemukan di sistem ini." >&2',
      '  exit 1',
      'fi',
      'apt-get update -y',
      'apt-get install -y software-properties-common ca-certificates',
      'if command -v add-apt-repository >/dev/null 2>&1; then',
      '  add-apt-repository -y ppa:deadsnakes/ppa || true',
      '  apt-get update -y',
      'fi',
      `echo "Memasang python${minor}, python${minor}-venv, python${minor}-dev via apt..."`,
      `apt-get install -y python${minor} python${minor}-venv python${minor}-dev`,
      `python${minor} --version`,
      `echo "Selesai! Python ${minor} berhasil terpasang via apt."`
    ];
  }

  send({ text: `Memulai instalasi Python ${minor} (metode: ${method})...\n` });
  logAudit({ user: req.session?.username || 'admin', action: 'python:install', target: `${minor} (${method})` });

  const child = spawn('bash', ['-lc', scriptLines.join('\n')], {
    env: buildAppEnv()
  });

  const onData = (chunk) => {
    const text = cleanLogText(chunk.toString('utf8'));
    if (text) send({ text });
  };

  child.stdout.on('data', onData);
  child.stderr.on('data', onData);

  child.on('close', (code) => {
    send({ done: true, ok: code === 0, code });
    res.end();
  });

  child.on('error', (err) => {
    send({ text: `\n[error] ${err.message}\n`, done: true, ok: false });
    res.end();
  });

  req.on('close', () => {
    try { child.kill('SIGTERM'); } catch {}
  });
});

router.post('/set-default', async (req, res) => {
  const minor = String(req.body?.version || '').trim();
  const binPathReq = String(req.body?.binPath || '').trim();

  if (!isValidMinor(minor)) {
    return res.status(400).json({ error: 'Versi Python tidak valid' });
  }

  const info = await detectAllRuntimes();
  const verObj = info.versions.find((v) => v.minor === minor);
  const targetBin = (binPathReq && fs.existsSync(binPathReq)) ? binPathReq : verObj?.binPath;

  if (!targetBin || !fs.existsSync(targetBin)) {
    return res.status(404).json({ error: `Python ${minor} belum terpasang` });
  }

  const cmds = [
    `ln -sf ${shellQuote(targetBin)} /usr/local/bin/python3`,
    `ln -sf ${shellQuote(targetBin)} /usr/local/bin/python`
  ];
  const pipCandidate = path.join(path.dirname(targetBin), 'pip3');
  if (fs.existsSync(pipCandidate)) {
    cmds.push(`ln -sf ${shellQuote(pipCandidate)} /usr/local/bin/pip3`);
    cmds.push(`ln -sf ${shellQuote(pipCandidate)} /usr/local/bin/pip`);
  }

  const result = await runCmd(cmds.join(' && '));
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal mengatur Python ${minor} sebagai default` });
  }

  logAudit({ user: req.session?.username || 'admin', action: 'python:set-default', target: `${minor} (${targetBin})` });
  res.json({ success: true, version: verObj?.fullVersion || minor, binPath: targetBin });
});

router.post('/uninstall', async (req, res) => {
  const minor = String(req.body?.version || '').trim();
  const source = String(req.body?.source || '').trim();
  if (!isValidMinor(minor)) {
    return res.status(400).json({ error: 'Versi Python tidak valid' });
  }

  const info = await detectAllRuntimes();
  const verObj = info.versions.find((v) => v.minor === minor);
  if (!verObj || !verObj.installed) {
    return res.status(404).json({ error: `Python ${minor} tidak ditemukan` });
  }

  const targetSource = source || verObj.source;
  if (targetSource === 'system') {
    return res.status(400).json({ error: `Python ${minor} adalah runtime sistem utama, tidak dihapus otomatis agar sistem OS tetap aman.` });
  }

  let cmd = '';
  if (targetSource === 'uv') {
    const uv = findUvBin();
    if (!uv) return res.status(400).json({ error: 'Binary uv tidak ditemukan' });
    cmd = `${shellQuote(uv)} python uninstall ${shellQuote(minor)}`;
  } else if (targetSource === 'pyenv') {
    const pyenvMatch = (verObj.installations || []).find((i) => i.source === 'pyenv');
    if (!pyenvMatch) return res.status(404).json({ error: `Python ${minor} tidak ada di pyenv` });
    cmd = `export PYENV_ROOT=${shellQuote(PYENV_ROOT)} && ${shellQuote(path.join(PYENV_ROOT, 'bin', 'pyenv'))} uninstall -f ${shellQuote(pyenvMatch.fullVersion)}`;
  } else {
    return res.status(400).json({ error: 'Sumber runtime tidak didukung untuk uninstall otomatis' });
  }

  const result = await runCmd(cmd);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menghapus Python ${minor}` });
  }

  logAudit({ user: req.session?.username || 'admin', action: 'python:uninstall', target: `${minor} (${targetSource})` });
  res.json({ success: true });
});

router.get('/packages', async (req, res) => {
  const interpreter = String(req.query.interpreter || 'python3').trim();
  const pyBin = (interpreter && interpreter !== 'python3' && fs.existsSync(interpreter)) ? interpreter : 'python3';
  const result = await runCmd(`${shellQuote(pyBin)} -m pip list --format=json 2>/dev/null || true`);
  try {
    const packages = JSON.parse(result.stdout || '[]');
    res.json({ packages: Array.isArray(packages) ? packages : [], interpreter: pyBin });
  } catch {
    res.json({ packages: [], interpreter: pyBin });
  }
});

router.post('/packages/install', async (req, res) => {
  const pkg = String(req.body?.pkg || '').trim().replace(/[^a-zA-Z0-9._\-\[\]=<>~!, ]/g, '');
  const interpreter = String(req.body?.interpreter || 'python3').trim();
  if (!pkg) return res.status(400).json({ error: 'Nama paket pip tidak valid' });
  const pyBin = (interpreter && interpreter !== 'python3' && fs.existsSync(interpreter)) ? interpreter : 'python3';

  const result = await runCmd(`${shellQuote(pyBin)} -m pip install ${pkg} || ${shellQuote(pyBin)} -m pip install --break-system-packages ${pkg}`);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menginstall ${pkg}` });
  }
  logAudit({ user: req.session?.username || 'admin', action: 'python:pip-install', target: pkg });
  res.json({ success: true, output: result.stdout });
});

router.post('/packages/remove', async (req, res) => {
  const pkg = String(req.body?.pkg || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
  const interpreter = String(req.body?.interpreter || 'python3').trim();
  if (!pkg) return res.status(400).json({ error: 'Nama paket pip tidak valid' });
  if (['pip', 'setuptools', 'wheel'].includes(pkg.toLowerCase())) {
    return res.status(400).json({ error: `Paket inti "${pkg}" tidak boleh dihapus dari panel` });
  }
  const pyBin = (interpreter && interpreter !== 'python3' && fs.existsSync(interpreter)) ? interpreter : 'python3';
  const result = await runCmd(`${shellQuote(pyBin)} -m pip uninstall -y ${shellQuote(pkg)} || ${shellQuote(pyBin)} -m pip uninstall -y --break-system-packages ${shellQuote(pkg)}`);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menghapus ${pkg}` });
  }
  logAudit({ user: req.session?.username || 'admin', action: 'python:pip-uninstall', target: pkg });
  res.json({ success: true });
});

// ==================== Project Auto-Detection ====================

router.post('/detect-project', (req, res) => {
  const cwd = String(req.body?.cwd || '').trim();
  if (!cwd || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Folder project tidak ditemukan atau tidak dapat diakses' });
  }

  try {
    const entries = fs.readdirSync(cwd, { withFileTypes: true });
    const files = entries.filter((e) => e.isFile()).map((e) => e.name);
    const pyFiles = files.filter((f) => f.endsWith('.py'));

    const priority = ['main.py', 'app.py', 'manage.py', 'server.py', 'run.py', 'wsgi.py', 'asgi.py', 'bot.py', 'index.py'];
    pyFiles.sort((a, b) => {
      const ia = priority.indexOf(a);
      const ib = priority.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    });

    const venv = findProjectVenv(cwd);
    const envContent = readTextSafe(path.join(cwd, '.env'));
    const port = detectPortFromEnv(envContent);
    const { framework, presets } = detectPythonFramework(cwd, files);

    res.json({
      cwd,
      pyFiles,
      suggestedEntry: pyFiles[0] || '',
      hasRequirements: files.includes('requirements.txt'),
      hasPyproject: files.includes('pyproject.toml'),
      hasPipfile: files.includes('Pipfile'),
      hasEnv: files.includes('.env'),
      envContent,
      detectedPort: port,
      venv,
      framework,
      presets
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Python Projects (PM2) Lifecycle ====================

router.get('/apps', async (req, res) => {
  try {
    const reg = readRegistry();
    const regNames = new Set(reg.map((r) => r.name));
    const pm2List = await getPm2AppsRaw();
    const pm2ByName = new Map(pm2List.map((p) => [p.name, p]));

    const apps = [];
    const seen = new Set();

    // All registered apps
    for (const meta of reg) {
      seen.add(meta.name);
      const p = pm2ByName.get(meta.name);
      const cwd = p?.pm2_env?.pm_cwd || meta.cwd || '';
      const envContent = cwd ? readTextSafe(path.join(cwd, '.env')) : '';
      const port = detectPortFromEnv(envContent, p?.pm2_env) || meta.port || '';
      const venv = cwd ? findProjectVenv(cwd) : null;

      apps.push({
        name: meta.name,
        pm_id: p?.pm_id ?? null,
        status: p?.pm2_env?.status || 'stopped',
        cpu: p?.monit?.cpu ?? 0,
        memory: p?.monit?.memory ?? 0,
        uptime: p?.pm2_env?.pm_uptime || null,
        restarts: p?.pm2_env?.restart_time ?? 0,
        cwd,
        mode: meta.mode || 'script',
        script: meta.script || p?.pm2_env?.pm_exec_path || '',
        args: meta.args || '',
        customCommand: meta.customCommand || '',
        framework: meta.framework || 'Python Script',
        interpreter: meta.interpreter || p?.pm2_env?.exec_interpreter || 'python3',
        pythonVersion: meta.pythonVersion || '',
        venvPath: venv ? venv.path : (meta.venvPath || ''),
        port
      });
    }

    // Any unregistered PM2 Python processes
    for (const p of pm2List) {
      if (seen.has(p.name)) continue;
      if (!isPythonPm2App(p, regNames)) continue;
      const cwd = p.pm2_env?.pm_cwd || '';
      const envContent = cwd ? readTextSafe(path.join(cwd, '.env')) : '';
      const venv = cwd ? findProjectVenv(cwd) : null;

      apps.push({
        name: p.name,
        pm_id: p.pm_id,
        status: p.pm2_env?.status || 'unknown',
        cpu: p.monit?.cpu ?? 0,
        memory: p.monit?.memory ?? 0,
        uptime: p.pm2_env?.pm_uptime || null,
        restarts: p.pm2_env?.restart_time ?? 0,
        cwd,
        mode: 'script',
        script: p.pm2_env?.pm_exec_path || '',
        args: Array.isArray(p.pm2_env?.args) ? p.pm2_env.args.join(' ') : '',
        customCommand: '',
        framework: 'Python',
        interpreter: p.pm2_env?.exec_interpreter || 'python3',
        pythonVersion: '',
        venvPath: venv ? venv.path : '',
        port: detectPortFromEnv(envContent, p.pm2_env)
      });
    }

    res.json({ apps });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function resolveCommandBinary(binName, venvDir, chosenInterpreter) {
  if (venvDir) {
    const venvCandidate = path.join(venvDir, 'bin', binName);
    if (fs.existsSync(venvCandidate)) return venvCandidate;
  }
  if (chosenInterpreter && chosenInterpreter !== 'python3') {
    const interpCandidate = path.join(path.dirname(chosenInterpreter), binName);
    if (fs.existsSync(interpCandidate)) return interpCandidate;
  }
  return binName;
}

router.post('/apps/start', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const cwd = String(req.body?.cwd || '').trim();
  const mode = ['script', 'command'].includes(req.body?.mode) ? req.body.mode : 'script';
  const script = String(req.body?.script || '').trim();
  const args = String(req.body?.args || '').trim();
  const customCommand = String(req.body?.customCommand || '').trim();
  const framework = String(req.body?.framework || 'Python Script').trim().slice(0, 48);
  const envContent = typeof req.body?.envContent === 'string' ? req.body.envContent : null;
  const interpreterReq = String(req.body?.interpreter || '').trim();
  const createVenv = Boolean(req.body?.createVenv);
  const installDeps = Boolean(req.body?.installDeps);
  const port = String(req.body?.port || '').trim().replace(/[^\d]/g, '');

  if (!isValidAppName(name)) {
    return res.status(400).json({ error: 'Nama app hanya boleh berisi huruf, angka, titik, underscore, atau dash' });
  }
  if (!cwd || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Folder project tidak valid atau tidak ditemukan' });
  }
  if (mode === 'script' && !script) {
    return res.status(400).json({ error: 'Entry file Python (mis. app.py / main.py) wajib diisi' });
  }
  if (mode === 'command' && (!customCommand || UNSAFE_SHELL_RE.test(customCommand))) {
    return res.status(400).json({ error: 'Custom command kosong atau mengandung karakter shell yang tidak diizinkan' });
  }
  if (args && UNSAFE_SHELL_RE.test(args)) {
    return res.status(400).json({ error: 'Argumen mengandung karakter shell yang tidak diizinkan' });
  }

  // Write .env if provided
  if (envContent !== null && envContent.trim() !== '') {
    try {
      fs.writeFileSync(path.join(cwd, '.env'), envContent, 'utf8');
    } catch (err) {
      return res.status(500).json({ error: `Gagal menyimpan file .env: ${err.message}` });
    }
  }

  // Determine base Python interpreter
  let basePython = 'python3';
  if (interpreterReq && interpreterReq !== 'system' && fs.existsSync(interpreterReq)) {
    basePython = interpreterReq;
  }

  // Create/detect venv
  let venvInfo = findProjectVenv(cwd);
  if (createVenv && !venvInfo) {
    const venvPath = path.join(cwd, '.venv');
    const mkRes = await runCmd(`${shellQuote(basePython)} -m venv ${shellQuote(venvPath)}`, { cwd });
    if (!mkRes.ok) {
      return res.status(500).json({ error: `Gagal membuat virtual environment (.venv): ${mkRes.stderr || mkRes.stdout}` });
    }
    venvInfo = findProjectVenv(cwd);
  }

  // Final runtime binary to execute app
  const activePython = (interpreterReq === 'venv' || (createVenv && venvInfo) || (!interpreterReq && venvInfo))
    ? (venvInfo?.pythonBin || basePython)
    : basePython;

  const activeBinDir = activePython.includes('/') ? path.dirname(activePython) : '';

  // Install requirements.txt if requested
  if (installDeps) {
    const reqFile = path.join(cwd, 'requirements.txt');
    if (fs.existsSync(reqFile)) {
      const pipCmd = activePython !== 'python3' ? `${shellQuote(activePython)} -m pip` : 'python3 -m pip';
      const pipRes = await runCmd(
        `${pipCmd} install -r ${shellQuote(reqFile)} || ${pipCmd} install --break-system-packages -r ${shellQuote(reqFile)}`,
        { cwd }
      );
      if (!pipRes.ok) {
        return res.status(500).json({ error: `Gagal install dependencies: ${pipRes.stderr || pipRes.stdout}` });
      }
    }
  }

  // Detect Python version string for display
  const verRes = await runCmd(`${shellQuote(activePython)} --version 2>&1 || true`);
  const pythonVersion = (verRes.stdout.match(/Python\s+([0-9.]+)/i) || [])[1] || '';

  // Remove old PM2 process with same name if exists
  await runCmd(`pm2 delete ${shellQuote(name)} 2>/dev/null || true`, { cwd });

  // Build PM2 start command
  const envPrefix = activeBinDir ? `PATH=${shellQuote(activeBinDir)}:"$PATH" ` : '';
  let pm2Cmd = '';

  if (mode === 'script') {
    const scriptPath = path.isAbsolute(script) ? script : path.join(cwd, script);
    if (!fs.existsSync(scriptPath)) {
      return res.status(400).json({ error: `Entry file "${script}" tidak ditemukan di ${cwd}` });
    }
    const argTokens = args ? args.split(/\s+/).filter(Boolean).map(shellQuote).join(' ') : '';
    const argsPart = argTokens ? ` -- ${argTokens}` : '';
    pm2Cmd = `${envPrefix}pm2 start ${shellQuote(scriptPath)} --name ${shellQuote(name)} --interpreter ${shellQuote(activePython)} --cwd ${shellQuote(cwd)} --update-env${argsPart} && pm2 save`;
  } else {
    const tokens = customCommand.split(/\s+/).filter(Boolean);
    let bin = tokens[0];
    let rest = tokens.slice(1);

    if (bin === 'python' || bin === 'python3') {
      bin = activePython;
    } else if (venvInfo) {
      bin = resolveCommandBinary(bin, venvInfo.path, activePython);
    } else if (activeBinDir) {
      bin = resolveCommandBinary(bin, null, activePython);
    }

    const restArgs = rest.length ? ' -- ' + rest.map(shellQuote).join(' ') : '';
    const useNoneInterp = !bin.endsWith('.py');
    const interpFlag = useNoneInterp ? ' --interpreter none' : ` --interpreter ${shellQuote(activePython)}`;
    pm2Cmd = `${envPrefix}pm2 start ${shellQuote(bin)} --name ${shellQuote(name)}${interpFlag} --cwd ${shellQuote(cwd)} --update-env${restArgs} && pm2 save`;
  }

  const startRes = await runCmd(pm2Cmd, { cwd });
  if (!startRes.ok) {
    return res.status(500).json({ error: startRes.stderr || startRes.stdout || 'Gagal menjalankan aplikasi Python di PM2' });
  }

  upsertRegistry({
    name,
    cwd,
    mode,
    script,
    args,
    customCommand,
    framework,
    interpreter: activePython,
    pythonVersion,
    venvPath: venvInfo ? venvInfo.path : '',
    port
  });

  logAudit({ user: req.session?.username || 'admin', action: 'python:app-start', target: `${name} (${framework})` });
  res.json({ success: true, name, pythonVersion, interpreter: activePython, venvPath: venvInfo?.path || '' });
});

router.post('/apps/action', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const action = String(req.body?.action || '').trim();
  if (!isValidAppName(name)) return res.status(400).json({ error: 'Nama app tidak valid' });
  if (!['start', 'stop', 'restart', 'reload', 'delete'].includes(action)) {
    return res.status(400).json({ error: 'Aksi tidak valid' });
  }

  const reg = readRegistry().find((r) => r.name === name);
  const cwd = reg?.cwd || undefined;
  const cmd = action === 'delete'
    ? `pm2 delete ${shellQuote(name)} && pm2 save`
    : `pm2 ${action} ${shellQuote(name)} ${action === 'restart' || action === 'reload' ? '--update-env' : ''} && pm2 save`;

  const result = await runCmd(cmd, { cwd });
  if (!result.ok && action !== 'delete') {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal ${action} ${name}` });
  }
  if (action === 'delete') {
    removeFromRegistry(name);
  }
  logAudit({ user: req.session?.username || 'admin', action: `python:app-${action}`, target: name });
  res.json({ success: true });
});

router.get('/apps/detail', async (req, res) => {
  const name = String(req.query.name || '').trim();
  if (!isValidAppName(name)) return res.status(400).json({ error: 'Nama app tidak valid' });

  const reg = readRegistry().find((r) => r.name === name) || {};
  const pm2List = await getPm2AppsRaw();
  const p = pm2List.find((x) => x.name === name);

  if (!p && !reg.name) {
    return res.status(404).json({ error: `Aplikasi Python "${name}" tidak ditemukan` });
  }

  const cwd = p?.pm2_env?.pm_cwd || reg.cwd || '';
  const envContent = cwd ? readTextSafe(path.join(cwd, '.env')) : '';
  const requirementsContent = cwd ? readTextSafe(path.join(cwd, 'requirements.txt')) : '';
  const venv = cwd ? findProjectVenv(cwd) : null;
  const interpreter = reg.interpreter || p?.pm2_env?.exec_interpreter || venv?.pythonBin || 'python3';

  const pipRes = await runCmd(`${shellQuote(interpreter)} -m pip list --format=json 2>/dev/null || true`, { cwd: cwd || undefined });
  let packages = [];
  try {
    const parsed = JSON.parse(pipRes.stdout || '[]');
    if (Array.isArray(parsed)) packages = parsed;
  } catch {}

  const verRes = await runCmd(`${shellQuote(interpreter)} --version 2>&1 || true`);
  const pythonVersion = (verRes.stdout.match(/Python\s+([0-9.]+)/i) || [])[1] || reg.pythonVersion || '';

  res.json({
    name,
    pm_id: p?.pm_id ?? null,
    status: p?.pm2_env?.status || 'stopped',
    cpu: p?.monit?.cpu ?? 0,
    memory: p?.monit?.memory ?? 0,
    uptime: p?.pm2_env?.pm_uptime || null,
    restarts: p?.pm2_env?.restart_time ?? 0,
    cwd,
    mode: reg.mode || 'script',
    script: reg.script || p?.pm2_env?.pm_exec_path || '',
    args: reg.args || '',
    customCommand: reg.customCommand || '',
    framework: reg.framework || 'Python Script',
    interpreter,
    pythonVersion,
    venv,
    port: detectPortFromEnv(envContent, p?.pm2_env) || reg.port || '',
    envExists: Boolean(cwd && fs.existsSync(path.join(cwd, '.env'))),
    envContent,
    requirementsExists: Boolean(cwd && fs.existsSync(path.join(cwd, 'requirements.txt'))),
    requirementsContent,
    packages
  });
});

router.post('/apps/save-env', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const content = String(req.body?.content ?? '');
  const restart = Boolean(req.body?.restart);
  if (!isValidAppName(name)) return res.status(400).json({ error: 'Nama app tidak valid' });

  const reg = readRegistry().find((r) => r.name === name);
  const pm2List = await getPm2AppsRaw();
  const p = pm2List.find((x) => x.name === name);
  const cwd = reg?.cwd || p?.pm2_env?.pm_cwd;
  if (!cwd || !fs.existsSync(cwd)) return res.status(404).json({ error: 'Folder project tidak ditemukan' });

  fs.writeFileSync(path.join(cwd, '.env'), content, 'utf8');
  if (restart) {
    await runCmd(`pm2 restart ${shellQuote(name)} --update-env && pm2 save`, { cwd });
  }
  logAudit({ user: req.session?.username || 'admin', action: 'python:save-env', target: name });
  res.json({ success: true });
});

router.post('/apps/save-requirements', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const content = String(req.body?.content ?? '');
  if (!isValidAppName(name)) return res.status(400).json({ error: 'Nama app tidak valid' });

  const reg = readRegistry().find((r) => r.name === name);
  const pm2List = await getPm2AppsRaw();
  const p = pm2List.find((x) => x.name === name);
  const cwd = reg?.cwd || p?.pm2_env?.pm_cwd;
  if (!cwd || !fs.existsSync(cwd)) return res.status(404).json({ error: 'Folder project tidak ditemukan' });

  fs.writeFileSync(path.join(cwd, 'requirements.txt'), content, 'utf8');
  logAudit({ user: req.session?.username || 'admin', action: 'python:save-requirements', target: name });
  res.json({ success: true });
});

router.get('/apps/logs', async (req, res) => {
  const name = String(req.query.name || '').trim();
  const lines = Math.min(Math.max(Number(req.query.lines) || 150, 20), 1000);
  if (!isValidAppName(name)) return res.status(400).json({ error: 'Nama app tidak valid' });

  const pm2List = await getPm2AppsRaw();
  const p = pm2List.find((x) => x.name === name);
  if (!p) {
    return res.json({ out: '', err: '', note: 'Proses belum berjalan di PM2.' });
  }
  const outPath = p.pm2_env?.pm_out_log_path;
  const errPath = p.pm2_env?.pm_err_log_path;

  const readTail = async (fp) => {
    if (!fp || !fs.existsSync(fp)) return '';
    const r = await runCmd(`tail -n ${lines} ${shellQuote(fp)} 2>/dev/null || true`);
    return cleanLogText(r.stdout);
  };

  const [out, err] = await Promise.all([readTail(outPath), readTail(errPath)]);
  res.json({ out, err });
});

router.post('/apps/logs/clear', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!isValidAppName(name)) return res.status(400).json({ error: 'Nama app tidak valid' });
  await runCmd(`pm2 flush ${shellQuote(name)} 2>/dev/null || true`);
  res.json({ success: true });
});

router.get('/apps/install-deps/stream', (req, res) => {
  const name = String(req.query.name || '').trim();
  const pkg = String(req.query.pkg || '').trim().replace(/[^a-zA-Z0-9._\-\[\]=<>~!, ]/g, '');
  if (!isValidAppName(name)) return res.status(400).end('Nama app tidak valid');

  const reg = readRegistry().find((r) => r.name === name);
  if (!reg || !reg.cwd || !fs.existsSync(reg.cwd)) {
    return res.status(404).end('Folder project tidak ditemukan');
  }

  const venv = findProjectVenv(reg.cwd);
  const pyBin = venv?.pythonBin || reg.interpreter || 'python3';

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  const targetDesc = pkg ? pkg : 'requirements.txt';
  const pipArgs = pkg
    ? `install ${pkg}`
    : `install -r ${shellQuote(path.join(reg.cwd, 'requirements.txt'))}`;

  if (!pkg && !fs.existsSync(path.join(reg.cwd, 'requirements.txt'))) {
    send({ text: '[error] File requirements.txt tidak ditemukan di folder project.\n', done: true, ok: false });
    return res.end();
  }

  const script = [
    'set -e',
    `echo "Python interpreter: ${pyBin}"`,
    `echo "Menjalankan pip ${targetDesc}..."`,
    `${shellQuote(pyBin)} -m pip ${pipArgs} || ${shellQuote(pyBin)} -m pip install --break-system-packages ${pkg || `-r ${shellQuote(path.join(reg.cwd, 'requirements.txt'))}`}`,
    'echo "Selesai memasang dependencies."'
  ].join('\n');

  const child = spawn('bash', ['-lc', script], { cwd: reg.cwd, env: buildAppEnv(reg.cwd) });
  const onData = (chunk) => {
    const text = cleanLogText(chunk.toString('utf8'));
    if (text) send({ text });
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('close', (code) => {
    send({ done: true, ok: code === 0, code });
    res.end();
  });
  child.on('error', (err) => {
    send({ text: `\n[error] ${err.message}\n`, done: true, ok: false });
    res.end();
  });
  req.on('close', () => {
    try { child.kill('SIGTERM'); } catch {}
  });
});

router.post('/venv/create', async (req, res) => {
  const cwd = String(req.body?.cwd || '').trim();
  const interpreter = String(req.body?.interpreter || 'python3').trim();
  if (!cwd || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Folder project tidak ditemukan' });
  }
  const pyBin = (interpreter && interpreter !== 'python3' && fs.existsSync(interpreter)) ? interpreter : 'python3';
  const venvPath = path.join(cwd, '.venv');
  const result = await runCmd(`${shellQuote(pyBin)} -m venv ${shellQuote(venvPath)}`, { cwd });
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || 'Gagal membuat .venv' });
  }
  res.json({ success: true, venv: findProjectVenv(cwd) });
});

module.exports = router;
