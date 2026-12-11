const express = require('express');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const router = express.Router();

const PANEL_ENV_KEYS = ['PORT', 'ADMIN_USER', 'ADMIN_PASS', 'SESSION_SECRET', 'DEFAULT_FILE_ROOT'];
const SAFE_PM2_NAME_RE = /^[a-zA-Z0-9._-]+$/;
const UNSAFE_ARGS_RE = /[;&|`$><\r\n\0]/;

function isValidPm2Name(val) {
  return typeof val === 'string' && val.length > 0 && val !== '.' && val !== '..' && SAFE_PM2_NAME_RE.test(val);
}

function shellQuote(val) {
  return `'${String(val).replace(/'/g, `'\\''`)}'`;
}

function buildAppEnv(cwd) {
  const env = { ...process.env };
  for (const key of PANEL_ENV_KEYS) {
    delete env[key];
  }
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

function cleanLogText(str) {
  return String(str || '')
    .replace(/\x1B\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\x1B\][^\x07]*\x07/g, '')
    .replace(/\[(?:0|1|2|4|7|22|3[0-9]|4[0-9]|9[0-7])m/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '');
}

const runCmd = (cmd, options = {}) => new Promise((resolve) => {
  const execOpts = {
    maxBuffer: 1024 * 1024 * 5,
    env: options.env || buildAppEnv(options.cwd)
  };
  exec(cmd, execOpts, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout, stderr });
  });
});

async function findPm2AppCwd(target) {
  const res = await runCmd('pm2 jlist');
  if (!res.ok) return null;
  try {
    const list = JSON.parse(res.stdout);
    const match = list.find((p) => String(p.name) === String(target) || String(p.pm_id) === String(target));
    return match?.pm2_env?.pm_cwd || null;
  } catch {
    return null;
  }
}

router.get('/list', async (req, res) => {
  const result = await runCmd('pm2 jlist');
  if (!result.ok) return res.status(500).json({ error: result.stderr });
  try {
    const list = JSON.parse(result.stdout);
    const formatted = list.map((p) => ({
      pm_id: p.pm_id,
      name: p.name,
      status: p.pm2_env?.status,
      cpu: p.monit?.cpu,
      memory: p.monit?.memory,
      uptime: p.pm2_env?.pm_uptime,
      restarts: p.pm2_env?.restart_time,
      cwd: p.pm2_env?.pm_cwd,
      script: p.pm2_env?.pm_exec_path,
      interpreter: p.pm2_env?.exec_interpreter
    }));
    res.json({ apps: formatted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/start', async (req, res) => {
  const { name, cwd, script, args, envVars, npmInstall, useNpmStart, interpreter } = req.body;
  if (!name || !cwd || (!useNpmStart && !script)) {
    return res.status(400).json({ error: 'Nama app, Folder project, dan Entry file wajib diisi' });
  }
  if (!isValidPm2Name(name)) {
    return res.status(400).json({ error: 'Nama app hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung' });
  }
  if (typeof cwd !== 'string' || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Direktori project tidak ditemukan' });
  }
  if (!useNpmStart && (typeof script !== 'string' || /[\r\n\0]/.test(script))) {
    return res.status(400).json({ error: 'Entry file tidak valid' });
  }
  if (args && (typeof args !== 'string' || UNSAFE_ARGS_RE.test(args))) {
    return res.status(400).json({ error: 'Argumen mengandung karakter shell yang tidak diizinkan' });
  }

  if (envVars && typeof envVars === 'string' && envVars.trim() !== '') {
    fs.writeFileSync(path.join(cwd, '.env'), envVars);
  }

  let setupCmd = `cd ${shellQuote(cwd)}`;
  if (npmInstall) setupCmd += ` && npm install --production`;

  let safeInterpreter = '';
  if (interpreter && typeof interpreter === 'string') {
    if (!fs.existsSync(interpreter) || !fs.statSync(interpreter).isFile()) {
      return res.status(400).json({ error: 'Path interpreter tidak valid' });
    }
    safeInterpreter = ` --interpreter ${shellQuote(interpreter)}`;
  }

  let fullCmd;
  if (useNpmStart) {
    fullCmd = `${setupCmd} && pm2 start npm --name ${shellQuote(name)} --update-env -- start && pm2 save`;
  } else {
    const argTokens = args && args.trim()
      ? args.trim().split(/\s+/).map((tok) => shellQuote(tok)).join(' ')
      : '';
    const argFlag = argTokens ? ` -- ${argTokens}` : '';
    fullCmd = `${setupCmd} && pm2 start ${shellQuote(script)} --name ${shellQuote(name)}${safeInterpreter} --update-env${argFlag} && pm2 save`;
  }

  const result = await runCmd(fullCmd, { cwd });
  if (!result.ok) return res.status(500).json({ error: result.stderr || result.stdout });
  res.json({ success: true, output: result.stdout });
});

router.post('/npm-install', async (req, res) => {
  const { cwd } = req.body;
  if (!cwd || typeof cwd !== 'string') {
    return res.status(400).json({ error: 'Folder project wajib diisi' });
  }
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Direktori project tidak ditemukan' });
  }

  const result = await runCmd(`cd ${shellQuote(cwd)} && npm install`, { cwd });
  const output = cleanLogText([result.stdout, result.stderr].filter(Boolean).join('\n')).trim();
  if (!result.ok) return res.status(500).json({ error: cleanLogText(result.stderr || result.stdout) || 'npm install gagal', output });
  res.json({ success: true, output });
});

router.post('/npm-start', async (req, res) => {
  const { name, cwd } = req.body;
  if (!name || !cwd) {
    return res.status(400).json({ error: 'Nama app dan Folder project wajib diisi' });
  }
  if (!isValidPm2Name(name)) {
    return res.status(400).json({ error: 'Nama app tidak valid' });
  }
  if (typeof cwd !== 'string' || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Direktori project tidak ditemukan' });
  }

  await runCmd(`pm2 delete ${shellQuote(name)}`, { cwd });
  const result = await runCmd(`cd ${shellQuote(cwd)} && pm2 start npm --name ${shellQuote(name)} --update-env -- start && pm2 save`, { cwd });
  if (!result.ok) return res.status(500).json({ error: result.stderr || result.stdout });
  res.json({ success: true, output: result.stdout });
});

router.post('/action', async (req, res) => {
  const { target, action } = req.body;
  const allowed = ['restart', 'stop', 'delete', 'reload'];
  if (!allowed.includes(action)) return res.status(400).json({ error: 'Action tidak valid' });
  const targetStr = String(target ?? '');
  if (!isValidPm2Name(targetStr)) {
    return res.status(400).json({ error: 'Target app PM2 tidak valid' });
  }

  const needsUpdateEnv = action === 'restart' || action === 'reload';
  const appCwd = needsUpdateEnv ? await findPm2AppCwd(targetStr) : null;
  const cmd = needsUpdateEnv
    ? `pm2 ${action} ${shellQuote(targetStr)} --update-env && pm2 save`
    : `pm2 ${action} ${shellQuote(targetStr)} && pm2 save`;

  const result = await runCmd(cmd, { cwd: appCwd });
  if (!result.ok) return res.status(500).json({ error: result.stderr });
  res.json({ success: true });
});

router.get('/logs/:name/stream', (req, res) => {
  const name = req.params.name.replace(/[^a-zA-Z0-9._-]/g, '');
  if (!isValidPm2Name(name)) return res.status(400).end();

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const child = spawn('pm2', ['logs', name, '--raw', '--lines', '100'], {
    env: buildAppEnv(null)
  });

  const sendChunk = (chunk) => {
    const text = cleanLogText(chunk.toString('utf8'));
    if (!text) return;
    res.write(`data: ${JSON.stringify({ text })}\n\n`);
  };

  child.stdout.on('data', sendChunk);
  child.stderr.on('data', sendChunk);

  child.on('error', (err) => {
    res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
  });

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    try { child.kill('SIGTERM'); } catch {}
  });
});

router.get('/logs/:name', async (req, res) => {
  const name = req.params.name.replace(/[^a-zA-Z0-9._-]/g, '');
  if (!isValidPm2Name(name)) return res.status(400).json({ error: 'Nama app tidak valid' });
  const result = await runCmd(`pm2 logs ${shellQuote(name)} --raw --nostream --lines 100`);
  res.json({ logs: cleanLogText(result.stdout + '\n' + result.stderr).trim() });
});

module.exports = router;
