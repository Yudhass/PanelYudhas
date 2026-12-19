const express = require('express');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const crypto = require('crypto');
const { logAudit } = require('../lib/auditLog');
const { sendAlertNotification } = require('../lib/telegram');
const router = express.Router();
const WEBHOOK_FILE = path.join(__dirname, '..', 'config', 'git-webhooks.json');

const PANEL_ENV_KEYS = ['PORT', 'ADMIN_USER', 'ADMIN_PASS', 'SESSION_SECRET', 'DEFAULT_FILE_ROOT'];
const SAFE_PM2_NAME_RE = /^[a-zA-Z0-9._-]+$/;
const UNSAFE_ARGS_RE = /[;&|`$><\r\n\0]/;
const SAFE_SCRIPT_NAME_RE = /^[a-zA-Z0-9:._-]+$/;

function readPackageJsonInfo(cwd) {
  if (!cwd) return { exists: false, scripts: {} };
  try {
    const pkgPath = path.join(cwd, 'package.json');
    if (!fs.existsSync(pkgPath)) return { exists: false, scripts: {} };
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return {
      exists: true,
      name: pkg.name || '',
      version: pkg.version || '',
      main: pkg.main || '',
      scripts: (pkg.scripts && typeof pkg.scripts === 'object') ? pkg.scripts : {},
      dependenciesCount: pkg.dependencies ? Object.keys(pkg.dependencies).length : 0,
      devDependenciesCount: pkg.devDependencies ? Object.keys(pkg.devDependencies).length : 0
    };
  } catch {
    return { exists: false, scripts: {} };
  }
}

function readEnvFileInfo(cwd) {
  if (!cwd) return { path: '', exists: false, content: '' };
  const envPath = path.join(cwd, '.env');
  const exists = fs.existsSync(envPath);
  let content = '';
  if (exists) {
    try {
      content = fs.readFileSync(envPath, 'utf8');
    } catch {}
  }
  return { path: envPath, exists, content };
}

function detectPortFromEnv(envContent, pm2Env) {
  if (envContent) {
    try {
      const parsed = dotenv.parse(envContent);
      if (parsed.PORT) return String(parsed.PORT).trim();
    } catch {}
  }
  if (pm2Env && pm2Env.env && pm2Env.env.PORT) {
    return String(pm2Env.env.PORT).trim();
  }
  return '';
}

function readPackageScripts(cwd) {
  if (!cwd) return {};
  try {
    const pkgPath = path.join(cwd, 'package.json');
    if (!fs.existsSync(pkgPath)) return {};
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg && pkg.scripts && typeof pkg.scripts === 'object') {
      return pkg.scripts;
    }
  } catch {}
  return {};
}

function buildPm2CommandStart({ name, cwd, npmScript, customCommand, interpreter }) {
  let envPrefix = '';
  let safeInterpFlag = '';
  if (interpreter && typeof interpreter === 'string' && fs.existsSync(interpreter) && fs.statSync(interpreter).isFile()) {
    const binDir = path.dirname(interpreter);
    envPrefix = `PATH=${shellQuote(binDir)}:"$PATH" `;
    safeInterpFlag = ` --interpreter ${shellQuote(interpreter)}`;
  }

  if (npmScript) {
    const cleanScript = String(npmScript).trim();
    if (!SAFE_SCRIPT_NAME_RE.test(cleanScript)) {
      return { error: 'Nama script package.json tidak valid' };
    }
    const npmBin = (interpreter && fs.existsSync(path.join(path.dirname(interpreter), 'npm')))
      ? path.join(path.dirname(interpreter), 'npm')
      : 'npm';
    const npmArgs = cleanScript === 'start' ? 'start' : `run ${shellQuote(cleanScript)}`;
    return {
      cmd: `${envPrefix}pm2 start ${shellQuote(npmBin)} --name ${shellQuote(name)} --update-env -- ${npmArgs} && pm2 save`
    };
  }

  if (customCommand) {
    const raw = String(customCommand).trim();
    if (!raw || UNSAFE_ARGS_RE.test(raw)) {
      return { error: 'Custom command kosong atau mengandung karakter shell yang tidak diizinkan' };
    }
    const tokens = raw.split(/\s+/).filter(Boolean);
    if (!tokens.length) return { error: 'Custom command tidak valid' };
    let bin = tokens[0];
    const rest = tokens.slice(1);
    if (bin === 'npm' && interpreter && fs.existsSync(path.join(path.dirname(interpreter), 'npm'))) {
      bin = path.join(path.dirname(interpreter), 'npm');
    } else if (bin === 'node' && interpreter) {
      bin = interpreter;
    }
    const restArgs = rest.length ? ' -- ' + rest.map((t) => shellQuote(t)).join(' ') : '';
    return {
      cmd: `${envPrefix}pm2 start ${shellQuote(bin)} --name ${shellQuote(name)}${bin === 'npm' || bin.endsWith('/npm') ? '' : safeInterpFlag} --update-env${restArgs} && pm2 save`
    };
  }

  return { error: 'Script atau command tidak ditentukan' };
}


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
      interpreter: p.pm2_env?.exec_interpreter,
      pkgScripts: readPackageScripts(p.pm2_env?.pm_cwd)
    }));
    res.json({ apps: formatted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/package-scripts', (req, res) => {
  const cwd = String(req.query.cwd || '').trim();
  if (!cwd || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Direktori project tidak ditemukan' });
  }
  const scripts = readPackageScripts(cwd);
  res.json({ scripts });
});

router.post('/start', async (req, res) => {
  const { name, cwd, script, args, envVars, npmInstall, useNpmStart, npmScript, customCommand, interpreter, maxMemoryRestart } = req.body || {};
  const hasCustomRun = Boolean(useNpmStart || (npmScript && String(npmScript).trim()) || (customCommand && String(customCommand).trim()));
  if (!name || !cwd || (!hasCustomRun && !script)) {
    return res.status(400).json({ error: 'Nama app, Folder project, dan Entry file / Command wajib diisi' });
  }
  if (!isValidPm2Name(name)) {
    return res.status(400).json({ error: 'Nama app hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung' });
  }
  if (typeof cwd !== 'string' || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Direktori project tidak ditemukan' });
  }
  if (!hasCustomRun && (typeof script !== 'string' || /[\r\n\0]/.test(script))) {
    return res.status(400).json({ error: 'Entry file tidak valid' });
  }
  if (args && (typeof args !== 'string' || UNSAFE_ARGS_RE.test(args))) {
    return res.status(400).json({ error: 'Argumen mengandung karakter shell yang tidak diizinkan' });
  }

  if (envVars && typeof envVars === 'string' && envVars.trim() !== '') {
    fs.writeFileSync(path.join(cwd, '.env'), envVars);
  }

  let envPrefix = '';
  let safeInterpreter = '';
  if (interpreter && typeof interpreter === 'string' && interpreter.trim()) {
    if (!fs.existsSync(interpreter) || !fs.statSync(interpreter).isFile()) {
      return res.status(400).json({ error: 'Path interpreter tidak valid' });
    }
    const binDir = path.dirname(interpreter);
    envPrefix = `PATH=${shellQuote(binDir)}:"$PATH" `;
    safeInterpreter = ` --interpreter ${shellQuote(interpreter)}`;
  }

  let memFlag = '';
  const cleanMem = String(maxMemoryRestart || '').trim().toUpperCase();
  if (cleanMem) {
    if (!/^\d+[KMG]?$/.test(cleanMem)) {
      return res.status(400).json({ error: 'Format batas memori tidak valid (contoh: 300M, 512M, 1G)' });
    }
    memFlag = ` --max-memory-restart ${cleanMem}`;
  }

  let setupCmd = `cd ${shellQuote(cwd)}`;
  if (npmInstall) setupCmd += ` && ${envPrefix}npm install --production`;

  let fullCmd;
  if (hasCustomRun) {
    const built = buildPm2CommandStart({
      name,
      cwd,
      npmScript: useNpmStart ? 'start' : npmScript,
      customCommand,
      interpreter
    });
    if (built.error) return res.status(400).json({ error: built.error });
    fullCmd = `${setupCmd} && ${built.cmd}`;
  } else {
    const argTokens = args && args.trim()
      ? args.trim().split(/\s+/).map((tok) => shellQuote(tok)).join(' ')
      : '';
    const argFlag = argTokens ? ` -- ${argTokens}` : '';
    fullCmd = `${setupCmd} && ${envPrefix}pm2 start ${shellQuote(script)} --name ${shellQuote(name)}${safeInterpreter}${memFlag} --update-env${argFlag} && pm2 save`;
  }

  const result = await runCmd(fullCmd, { cwd });
  if (!result.ok) return res.status(500).json({ error: cleanLogText(result.stderr || result.stdout) || 'Gagal menjalankan aplikasi di PM2' });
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


router.post('/run-script', async (req, res) => {
  const { name, cwd, npmScript, customCommand, interpreter } = req.body || {};
  if (!name || !cwd) {
    return res.status(400).json({ error: 'Nama app dan Folder project wajib diisi' });
  }
  if (!isValidPm2Name(name)) {
    return res.status(400).json({ error: 'Nama app tidak valid' });
  }
  if (typeof cwd !== 'string' || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Direktori project tidak ditemukan' });
  }

  const built = buildPm2CommandStart({ name, cwd, npmScript, customCommand, interpreter });
  if (built.error) return res.status(400).json({ error: built.error });

  await runCmd(`pm2 delete ${shellQuote(name)}`, { cwd });
  const result = await runCmd(`cd ${shellQuote(cwd)} && ${built.cmd}`, { cwd });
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

router.get('/detail/:name', async (req, res) => {
  const name = String(req.params.name || '').trim();
  if (!isValidPm2Name(name)) {
    return res.status(400).json({ error: 'Nama app tidak valid' });
  }
  const result = await runCmd('pm2 jlist');
  if (!result.ok) return res.status(500).json({ error: result.stderr || 'Gagal membaca daftar PM2' });
  try {
    const list = JSON.parse(result.stdout);
    const match = list.find((p) => String(p.name) === name);
    if (!match) return res.status(404).json({ error: `Proses PM2 "${name}" tidak ditemukan` });
    const cwd = match.pm2_env?.pm_cwd || '';
    const pkgInfo = readPackageJsonInfo(cwd);
    const envInfo = readEnvFileInfo(cwd);
    const port = detectPortFromEnv(envInfo.content, match.pm2_env);
    res.json({
      pm_id: match.pm_id,
      pid: match.pid,
      name: match.name,
      status: match.pm2_env?.status || 'unknown',
      cpu: match.monit?.cpu ?? 0,
      memory: match.monit?.memory ?? 0,
      uptime: match.pm2_env?.pm_uptime || 0,
      restarts: match.pm2_env?.restart_time ?? 0,
      cwd,
      script: match.pm2_env?.pm_exec_path || '',
      args: Array.isArray(match.pm2_env?.args) ? match.pm2_env.args.join(' ') : (match.pm2_env?.args || ''),
      interpreter: match.pm2_env?.exec_interpreter || '',
      nodeVersion: match.pm2_env?.node_version || '',
      maxMemoryRestart: match.pm2_env?.max_memory_restart || 0,
      port,
      packageJson: pkgInfo,
      env: envInfo
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/env', async (req, res) => {
  const { name, cwd, content, restart } = req.body || {};
  if (!cwd || typeof cwd !== 'string' || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Direktori project tidak ditemukan' });
  }
  if (typeof content !== 'string') {
    return res.status(400).json({ error: 'Konten .env tidak valid' });
  }
  try {
    fs.writeFileSync(path.join(cwd, '.env'), content, 'utf8');
  } catch (err) {
    return res.status(500).json({ error: 'Gagal menulis .env: ' + err.message });
  }

  let restarted = false;
  if (restart !== false && name && isValidPm2Name(String(name))) {
    const resRestart = await runCmd(`pm2 restart ${shellQuote(String(name))} --update-env && pm2 save`, { cwd });
    if (!resRestart.ok) {
      return res.status(500).json({ error: '.env tersimpan, namun gagal restart PM2: ' + (resRestart.stderr || resRestart.stdout) });
    }
    restarted = true;
  }
  res.json({ success: true, restarted });
});

router.post('/update-config', async (req, res) => {
  const { name, cwd, script, args, npmScript, customCommand, interpreter, maxMemoryRestart } = req.body || {};
  if (!name || !isValidPm2Name(String(name))) {
    return res.status(400).json({ error: 'Nama app tidak valid' });
  }
  if (!cwd || typeof cwd !== 'string' || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return res.status(400).json({ error: 'Direktori project tidak ditemukan' });
  }
  if (args && (typeof args !== 'string' || UNSAFE_ARGS_RE.test(args))) {
    return res.status(400).json({ error: 'Argumen mengandung karakter shell yang tidak diizinkan' });
  }

  let envPrefix = '';
  let safeInterpreter = '';
  if (interpreter && typeof interpreter === 'string' && interpreter.trim()) {
    if (!fs.existsSync(interpreter) || !fs.statSync(interpreter).isFile()) {
      return res.status(400).json({ error: 'Path interpreter Node.js tidak valid' });
    }
    const binDir = path.dirname(interpreter);
    envPrefix = `PATH=${shellQuote(binDir)}:"$PATH" `;
    safeInterpreter = ` --interpreter ${shellQuote(interpreter)}`;
  }

  let memFlag = '';
  const cleanMem = String(maxMemoryRestart || '').trim().toUpperCase();
  if (cleanMem) {
    if (!/^\d+[KMG]?$/.test(cleanMem)) {
      return res.status(400).json({ error: 'Format batas memori tidak valid (contoh: 300M, 512M, 1G)' });
    }
    memFlag = ` --max-memory-restart ${cleanMem}`;
  }

  const hasCustomRun = Boolean((npmScript && String(npmScript).trim()) || (customCommand && String(customCommand).trim()));
  let startCmd;
  if (hasCustomRun) {
    const built = buildPm2CommandStart({ name, cwd, npmScript, customCommand, interpreter });
    if (built.error) return res.status(400).json({ error: built.error });
    startCmd = built.cmd;
  } else {
    if (!script || typeof script !== 'string' || /[\r\n\0]/.test(script)) {
      return res.status(400).json({ error: 'Entry file tidak valid' });
    }
    const argTokens = args && args.trim()
      ? args.trim().split(/\s+/).map((tok) => shellQuote(tok)).join(' ')
      : '';
    const argFlag = argTokens ? ` -- ${argTokens}` : '';
    startCmd = `${envPrefix}pm2 start ${shellQuote(script)} --name ${shellQuote(name)}${safeInterpreter}${memFlag} --update-env${argFlag} && pm2 save`;
  }

  await runCmd(`pm2 delete ${shellQuote(name)}`, { cwd });
  const result = await runCmd(`cd ${shellQuote(cwd)} && ${startCmd}`, { cwd });
  if (!result.ok) return res.status(500).json({ error: result.stderr || result.stdout || 'Gagal memperbarui konfigurasi PM2' });
  res.json({ success: true, output: result.stdout });
});

function readWebhookMap() {
  try {
    if (fs.existsSync(WEBHOOK_FILE)) {
      return JSON.parse(fs.readFileSync(WEBHOOK_FILE, 'utf8'));
    }
  } catch {}
  return {};
}

function writeWebhookMap(map) {
  fs.mkdirSync(path.dirname(WEBHOOK_FILE), { recursive: true });
  fs.writeFileSync(WEBHOOK_FILE, JSON.stringify(map, null, 2));
}

router.get('/git-info/:name', async (req, res) => {
  const name = String(req.params.name || '').trim();
  if (!isValidPm2Name(name)) return res.status(400).json({ error: 'Nama app tidak valid' });
  const cwd = await findPm2AppCwd(name);
  const hooks = readWebhookMap();
  const hook = hooks[name] || { enabled: false, secret: '' };

  if (!cwd || !fs.existsSync(path.join(cwd, '.git'))) {
    return res.json({ isGitRepo: false, cwd: cwd || '', webhook: hook });
  }

  const branchRes = await runCmd(`cd ${shellQuote(cwd)} && git rev-parse --abbrev-ref HEAD`, { cwd });
  const commitRes = await runCmd(`cd ${shellQuote(cwd)} && git log -1 --pretty=format:"%h - %s"`, { cwd });
  const remoteRes = await runCmd(`cd ${shellQuote(cwd)} && git remote get-url origin`, { cwd });

  res.json({
    isGitRepo: true,
    cwd,
    branch: branchRes.ok ? branchRes.stdout.trim() : '',
    lastCommit: commitRes.ok ? commitRes.stdout.trim() : '',
    remote: remoteRes.ok ? remoteRes.stdout.trim() : '',
    webhook: hook
  });
});

router.post('/git-pull', async (req, res) => {
  const { name, cwd, runNpmInstall = true } = req.body || {};
  if (!name || !isValidPm2Name(String(name))) return res.status(400).json({ error: 'Nama app tidak valid' });
  const resolvedCwd = cwd || (await findPm2AppCwd(name));
  if (!resolvedCwd || !fs.existsSync(resolvedCwd)) {
    return res.status(400).json({ error: 'Direktori project tidak ditemukan' });
  }
  if (!fs.existsSync(path.join(resolvedCwd, '.git'))) {
    return res.status(400).json({ error: 'Folder project bukan repository Git (.git tidak ditemukan)' });
  }

  const installPart = runNpmInstall ? ' && npm install --production' : '';
  const cmd = `cd ${shellQuote(resolvedCwd)} && git pull${installPart} && pm2 restart ${shellQuote(name)} --update-env && pm2 save`;
  const result = await runCmd(cmd, { cwd: resolvedCwd });
  const output = cleanLogText([result.stdout, result.stderr].filter(Boolean).join('\n')).trim();
  if (!result.ok) {
    return res.status(500).json({ error: cleanLogText(result.stderr || result.stdout) || 'Git pull & restart gagal', output });
  }
  logAudit({ req, action: 'pm2:git-pull', target: name, detail: resolvedCwd });
  res.json({ success: true, output });
});

router.post('/git-webhook/config', async (req, res) => {
  const { name, cwd, enabled = true, regenerate = false } = req.body || {};
  if (!name || !isValidPm2Name(String(name))) return res.status(400).json({ error: 'Nama app tidak valid' });
  const resolvedCwd = cwd || (await findPm2AppCwd(name)) || '';
  const hooks = readWebhookMap();
  const prev = hooks[name] || {};
  const secret = (!prev.secret || regenerate) ? crypto.randomBytes(20).toString('hex') : prev.secret;
  hooks[name] = { enabled: Boolean(enabled), secret, cwd: resolvedCwd };
  writeWebhookMap(hooks);
  res.json({ success: true, webhook: hooks[name] });
});

async function handleGitWebhook(req, res) {
  const name = String(req.params.name || '').trim();
  if (!isValidPm2Name(name)) return res.status(400).json({ error: 'Invalid app name' });
  const hooks = readWebhookMap();
  const cfg = hooks[name];
  if (!cfg || !cfg.enabled || !cfg.secret) {
    return res.status(404).json({ error: 'Webhook belum diaktifkan untuk app ini' });
  }

  // Verify either GitHub X-Hub-Signature-256 or query/header secret
  const sigHeader = String(req.headers['x-hub-signature-256'] || '');
  const tokenSecret = String(req.query.secret || req.headers['x-webhook-secret'] || '');
  let authorized = false;

  if (sigHeader && req.rawBody) {
    const expected = 'sha256=' + crypto.createHmac('sha256', cfg.secret).update(req.rawBody).digest('hex');
    const a = Buffer.from(sigHeader);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      authorized = true;
    }
  } else if (tokenSecret) {
    const a = Buffer.from(tokenSecret);
    const b = Buffer.from(cfg.secret);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      authorized = true;
    }
  }

  if (!authorized) {
    return res.status(403).json({ error: 'Signature / secret webhook tidak valid' });
  }

  const cwd = cfg.cwd || (await findPm2AppCwd(name));
  if (!cwd || !fs.existsSync(path.join(cwd, '.git'))) {
    return res.status(400).json({ error: 'Direktori Git tidak ditemukan' });
  }

  const cmd = `cd ${shellQuote(cwd)} && git pull && npm install --production && pm2 restart ${shellQuote(name)} --update-env && pm2 save`;
  const result = await runCmd(cmd, { cwd });
  const output = cleanLogText([result.stdout, result.stderr].filter(Boolean).join('\n')).trim();
  logAudit({ user: 'github-webhook', action: 'pm2:webhook-deploy', target: name, detail: result.ok ? 'success' : 'failed' });
  if (result.ok) {
    sendAlertNotification(`Deploy Git Sukses: ${name}`, `Webhook GitHub berhasil pull & restart <code>${name}</code>.`, 'info').catch(() => {});
    return res.json({ success: true, output });
  }
  sendAlertNotification(`Deploy Git Gagal: ${name}`, output.slice(0, 300), 'critical').catch(() => {});
  return res.status(500).json({ error: output || 'Deploy gagal' });
}

router.handleGitWebhook = handleGitWebhook;

module.exports = router;
