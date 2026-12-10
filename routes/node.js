const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec, spawn } = require('child_process');
const router = express.Router();

const SUPPORTED_MAJORS = ['16', '18', '20', '22', '23', '24'];
const NVM_DIR = process.env.NVM_DIR || path.join(process.env.HOME || '/root', '.nvm');

const runCmd = (cmd) => new Promise((resolve) => {
  exec(cmd, { maxBuffer: 1024 * 1024 * 10, shell: '/bin/bash' }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: stdout || '', stderr: stderr || '' });
  });
});

function isValidMajor(v) {
  return /^\d{2}$/.test(String(v || '').trim());
}

function hasNvm() {
  return fs.existsSync(path.join(NVM_DIR, 'nvm.sh'));
}

function getNvmInstalledVersions() {
  const verDir = path.join(NVM_DIR, 'versions', 'node');
  if (!fs.existsSync(verDir)) return [];
  try {
    return fs.readdirSync(verDir)
      .filter((d) => /^v\d+\./.test(d))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  } catch {
    return [];
  }
}

router.get('/versions', async (req, res) => {
  try {
    const nodeVerRes = await runCmd('node -v 2>/dev/null || true');
    const npmVerRes = await runCmd('npm -v 2>/dev/null || true');
    const pm2VerRes = await runCmd('pm2 -v 2>/dev/null || true');
    const nodePathRes = await runCmd('which node 2>/dev/null || true');
    const pm2ListRes = await runCmd('pm2 jlist 2>/dev/null || true');

    const activeNode = nodeVerRes.stdout.trim();
    const activeMajorMatch = activeNode.match(/^v(\d+)\./);
    const activeMajor = activeMajorMatch ? activeMajorMatch[1] : '';
    const systemNodePath = nodePathRes.stdout.trim() || '/usr/bin/node';

    let pm2Apps = [];
    try {
      const parsed = JSON.parse(pm2ListRes.stdout || '[]');
      if (Array.isArray(parsed)) {
        pm2Apps = parsed.map((p) => ({
          pm_id: p.pm_id,
          name: p.name,
          status: p.pm2_env?.status || 'unknown',
          cwd: p.pm2_env?.pm_cwd || '',
          interpreter: p.pm2_env?.exec_interpreter || 'node',
          cpu: p.monit?.cpu ?? 0,
          memory: p.monit?.memory ?? 0
        }));
      }
    } catch {}

    const nvmVersions = getNvmInstalledVersions();
    const versions = SUPPORTED_MAJORS.map((major) => {
      const nvmMatch = nvmVersions.filter((v) => v.startsWith(`v${major}.`)).pop() || '';
      const isSystemMatch = activeMajor === major;
      const installed = Boolean(nvmMatch || isSystemMatch);
      const fullVersion = nvmMatch || (isSystemMatch ? activeNode : '');
      const source = nvmMatch ? 'nvm' : (isSystemMatch ? 'system' : 'none');
      const binPath = nvmMatch
        ? path.join(NVM_DIR, 'versions', 'node', nvmMatch, 'bin', 'node')
        : (isSystemMatch ? systemNodePath : '');

      return {
        major,
        label: major === '24' || major === '23' ? `Node.js ${major}` : `Node.js ${major} LTS`,
        installed,
        fullVersion,
        source,
        binPath,
        isDefault: activeMajor === major
      };
    });

    res.json({
      versions,
      activeNode: activeNode || '-',
      activeNpm: npmVerRes.stdout.trim() || '-',
      activePm2: pm2VerRes.stdout.trim() || '-',
      nodePath: systemNodePath || '-',
      nvmReady: hasNvm(),
      pm2Apps,
      pm2AppsCount: pm2Apps.length,
      pm2OnlineCount: pm2Apps.filter((a) => a.status === 'online').length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/install/stream', (req, res) => {
  const major = String(req.query.version || '').trim();
  if (!isValidMajor(major)) {
    return res.status(400).end('Versi Node.js tidak valid');
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const send = (obj) => {
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  const scriptLines = [
    'set -e',
    `export NVM_DIR="${NVM_DIR}"`,
    'if [ ! -s "$NVM_DIR/nvm.sh" ]; then',
    '  echo "Menginstall NVM (Node Version Manager)..."',
    '  curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash',
    'fi',
    '. "$NVM_DIR/nvm.sh"',
    `echo "Mendownload & menginstall Node.js v${major}..."`,
    `nvm install ${major}`,
    `echo "Node.js v${major} berhasil terpasang via NVM."`
  ];

  send({ text: `Memulai instalasi Node.js ${major}...\n` });

  const child = spawn('bash', ['-lc', scriptLines.join('\n')], {
    env: { ...process.env, NVM_DIR }
  });

  const onData = (chunk) => {
    const text = chunk.toString('utf8').replace(/\r\n/g, '\n');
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
  const major = String(req.body?.version || '').trim();
  if (!isValidMajor(major)) {
    return res.status(400).json({ error: 'Versi Node.js tidak valid' });
  }
  if (!hasNvm()) {
    return res.status(400).json({ error: 'NVM belum terpasang. Install versi Node.js terlebih dahulu melalui tombol Download & Install.' });
  }

  const nvmVersions = getNvmInstalledVersions().filter((v) => v.startsWith(`v${major}.`));
  const targetVer = nvmVersions.pop();
  if (!targetVer) {
    return res.status(404).json({ error: `Node.js v${major} belum terpasang di NVM` });
  }

  const binDir = path.join(NVM_DIR, 'versions', 'node', targetVer, 'bin');
  const cmd = [
    `export NVM_DIR="${NVM_DIR}"`,
    '. "$NVM_DIR/nvm.sh"',
    `nvm alias default ${targetVer}`,
    `ln -sf "${binDir}/node" /usr/local/bin/node`,
    `ln -sf "${binDir}/npm" /usr/local/bin/npm`,
    `ln -sf "${binDir}/npx" /usr/local/bin/npx`
  ].join(' && ');

  const result = await runCmd(cmd);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal mengatur Node.js ${targetVer} sebagai default` });
  }
  res.json({ success: true, version: targetVer });
});

router.post('/uninstall', async (req, res) => {
  const major = String(req.body?.version || '').trim();
  if (!isValidMajor(major)) {
    return res.status(400).json({ error: 'Versi Node.js tidak valid' });
  }
  if (!hasNvm()) {
    return res.status(400).json({ error: 'Hanya versi Node.js yang dikelola NVM yang dapat dihapus dari panel' });
  }
  const nvmVersions = getNvmInstalledVersions().filter((v) => v.startsWith(`v${major}.`));
  if (!nvmVersions.length) {
    return res.status(400).json({ error: `Node.js v${major} terpasang di sistem utama (bukan NVM), tidak dihapus otomatis` });
  }

  const targetVer = nvmVersions.pop();
  const cmd = `export NVM_DIR="${NVM_DIR}" && . "$NVM_DIR/nvm.sh" && nvm uninstall ${targetVer}`;
  const result = await runCmd(cmd);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menghapus ${targetVer}` });
  }
  res.json({ success: true });
});

router.post('/pm2-control', async (req, res) => {
  const action = String(req.body?.action || '').trim();
  const cmdMap = {
    'save': 'pm2 save',
    'resurrect': 'pm2 resurrect',
    'restart-all': 'pm2 restart all --update-env && pm2 save',
    'reload-all': 'pm2 reload all --update-env && pm2 save',
    'stop-all': 'pm2 stop all',
    'startup': 'pm2 startup systemd -u root --hp /root && pm2 save'
  };
  const cmd = cmdMap[action];
  if (!cmd) return res.status(400).json({ error: 'Aksi kontrol server PM2 tidak valid' });

  const result = await runCmd(cmd);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menjalankan ${action}` });
  }
  res.json({ success: true, output: result.stdout });
});

router.get('/global-packages', async (req, res) => {
  const result = await runCmd('npm list -g --depth=0 --json 2>/dev/null || true');
  try {
    const parsed = JSON.parse(result.stdout || '{}');
    const deps = parsed.dependencies || {};
    const packages = Object.entries(deps).map(([name, info]) => ({
      name,
      version: info?.version || '-'
    }));
    res.json({ packages });
  } catch {
    res.json({ packages: [] });
  }
});

router.post('/global-packages/install', async (req, res) => {
  const pkg = String(req.body?.pkg || '').trim().replace(/[^a-zA-Z0-9@._/-]/g, '');
  if (!pkg) return res.status(400).json({ error: 'Nama paket npm tidak valid' });
  const result = await runCmd(`npm install -g ${pkg}`);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menginstall ${pkg}` });
  }
  res.json({ success: true });
});

router.post('/global-packages/remove', async (req, res) => {
  const pkg = String(req.body?.pkg || '').trim().replace(/[^a-zA-Z0-9@._/-]/g, '');
  if (!pkg) return res.status(400).json({ error: 'Nama paket npm tidak valid' });
  if (['npm', 'corepack', 'pm2'].includes(pkg)) {
    return res.status(400).json({ error: `Paket inti "${pkg}" tidak boleh dihapus dari panel` });
  }
  const result = await runCmd(`npm uninstall -g ${pkg}`);
  if (!result.ok) {
    return res.status(500).json({ error: result.stderr || result.stdout || `Gagal menghapus ${pkg}` });
  }
  res.json({ success: true });
});

module.exports = router;
