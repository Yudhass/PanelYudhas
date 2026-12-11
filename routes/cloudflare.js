const express = require('express');
const fs = require('fs');
const { exec, execFile, spawn } = require('child_process');
const router = express.Router();

let quickTunnel = {
  proc: null,
  running: false,
  targetUrl: '',
  publicUrl: '',
  logs: []
};

const runCmd = (cmd) => new Promise((resolve) => {
  exec(cmd, { maxBuffer: 1024 * 1024 * 5 }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: stdout || '', stderr: stderr || '' });
  });
});

const runFile = (bin, args) => new Promise((resolve) => {
  execFile(bin, args, { maxBuffer: 1024 * 1024 * 5 }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: stdout || '', stderr: stderr || '', code: error ? error.code : 0 });
  });
});

async function getCloudflaredBin() {
  const res = await runCmd('command -v cloudflared 2>/dev/null || true');
  const p = res.stdout.trim();
  if (p) return p;
  if (fs.existsSync('/usr/bin/cloudflared')) return '/usr/bin/cloudflared';
  if (fs.existsSync('/usr/local/bin/cloudflared')) return '/usr/local/bin/cloudflared';
  return '';
}

function appendQuickLog(line) {
  if (!line) return;
  const lines = String(line).replace(/\r\n/g, '\n').split('\n').filter(Boolean);
  for (const l of lines) {
    quickTunnel.logs.push(l);
    const urlMatch = l.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
    if (urlMatch) quickTunnel.publicUrl = urlMatch[0];
  }
  if (quickTunnel.logs.length > 200) {
    quickTunnel.logs = quickTunnel.logs.slice(-200);
  }
}

router.get('/status', async (req, res) => {
  try {
    const bin = await getCloudflaredBin();
    const installed = !!bin;
    let version = '';
    if (installed) {
      const vRes = await runFile(bin, ['--version']);
      version = (vRes.stdout || vRes.stderr || '').trim().split('\n')[0];
    }

    const serviceInstalled = fs.existsSync('/etc/systemd/system/cloudflared.service')
      || fs.existsSync('/lib/systemd/system/cloudflared.service');

    let serviceActive = false;
    let serviceStatus = 'inactive';
    let serviceEnabled = false;

    if (serviceInstalled) {
      const aRes = await runCmd('systemctl is-active cloudflared 2>/dev/null || true');
      serviceStatus = aRes.stdout.trim() || 'inactive';
      serviceActive = serviceStatus === 'active';
      const eRes = await runCmd('systemctl is-enabled cloudflared 2>/dev/null || true');
      serviceEnabled = eRes.stdout.trim() === 'enabled';
    }

    res.json({
      installed,
      bin,
      version,
      serviceInstalled,
      serviceActive,
      serviceStatus,
      serviceEnabled,
      quickTunnel: {
        running: quickTunnel.running,
        targetUrl: quickTunnel.targetUrl,
        publicUrl: quickTunnel.publicUrl
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/install/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const send = (obj) => {
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  const script = `
export DEBIAN_FRONTEND=noninteractive
ARCH=$(dpkg --print-architecture 2>/dev/null || echo amd64)
echo "Arsitektur terdeteksi: $ARCH"
echo "Menambahkan repository resmi Cloudflare..."
apt-get update && apt-get install -y curl ca-certificates gnupg || true
mkdir -p --mode=0755 /usr/share/keyrings
if curl -fsSL https://pkg.cloudflare.com/cloudflare-public-key.gpg | tee /usr/share/keyrings/cloudflare-public-key.gpg >/dev/null; then
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-public-key.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
  if apt-get update && apt-get install -y cloudflared; then
    echo "cloudflared berhasil dipasang via apt."
    cloudflared --version
    exit 0
  fi
fi
echo "Apt gagal atau tidak tersedia, mencoba install langsung dari rilis GitHub (.deb)..."
curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-\${ARCH}.deb" -o /tmp/cloudflared.deb
dpkg -i /tmp/cloudflared.deb
rm -f /tmp/cloudflared.deb
cloudflared --version
`;

  send({ text: 'Memulai instalasi cloudflared...\n' });

  const child = spawn('bash', ['-lc', script], {
    env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' }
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

router.post('/uninstall', async (req, res) => {
  if (quickTunnel.proc) {
    try { quickTunnel.proc.kill('SIGTERM'); } catch {}
    quickTunnel.proc = null;
    quickTunnel.running = false;
  }
  const bin = await getCloudflaredBin();
  if (bin) {
    await runFile(bin, ['service', 'uninstall']);
  }
  const r = await runCmd('DEBIAN_FRONTEND=noninteractive systemctl stop cloudflared 2>/dev/null || true; apt-get remove -y cloudflared 2>/dev/null || dpkg -r cloudflared 2>/dev/null || true');
  if (!r.ok) {
    return res.status(500).json({ error: r.stderr || r.stdout || 'Gagal menghapus cloudflared' });
  }
  res.json({ success: true });
});

router.post('/service/install', async (req, res) => {
  const bin = await getCloudflaredBin();
  if (!bin) {
    return res.status(400).json({ error: 'cloudflared belum terinstal di server. Install terlebih dahulu.' });
  }

  let token = String(req.body?.token || '').trim();
  token = token
    .replace(/^sudo\s+/i, '')
    .replace(/^cloudflared\s+/i, '')
    .replace(/^service\s+/i, '')
    .replace(/^install\s+/i, '')
    .trim();

  if (!token || !/^[A-Za-z0-9._-]+$/.test(token) || token.length < 20) {
    return res.status(400).json({ error: 'Token Cloudflare Tunnel tidak valid. Paste token atau perintah "cloudflared service install <token>".' });
  }

  // Uninstall existing service if present so reinstall works cleanly
  await runFile(bin, ['service', 'uninstall']);
  const inst = await runFile(bin, ['service', 'install', token]);
  if (!inst.ok) {
    return res.status(500).json({ error: inst.stderr || inst.stdout || 'Gagal memasang service cloudflared' });
  }

  await runCmd('systemctl daemon-reload && systemctl enable cloudflared && systemctl restart cloudflared');
  res.json({ success: true });
});

router.post('/service/action', async (req, res) => {
  const action = String(req.body?.action || '').trim();
  if (!['start', 'stop', 'restart', 'uninstall'].includes(action)) {
    return res.status(400).json({ error: 'Aksi service tidak valid' });
  }

  if (action === 'uninstall') {
    const bin = await getCloudflaredBin();
    if (!bin) return res.status(400).json({ error: 'cloudflared tidak ditemukan' });
    const r = await runFile(bin, ['service', 'uninstall']);
    if (!r.ok) return res.status(500).json({ error: r.stderr || r.stdout || 'Gagal uninstall service' });
    return res.json({ success: true });
  }

  const r = await runCmd(`systemctl ${action} cloudflared`);
  if (!r.ok) {
    return res.status(500).json({ error: r.stderr || r.stdout || `Gagal ${action} cloudflared` });
  }
  res.json({ success: true });
});

router.post('/quick/start', async (req, res) => {
  const bin = await getCloudflaredBin();
  if (!bin) {
    return res.status(400).json({ error: 'cloudflared belum terinstal di server. Install terlebih dahulu.' });
  }

  const targetUrl = String(req.body?.targetUrl || '').trim();
  if (!/^https?:\/\/[A-Za-z0-9.:_-]+(\/[^\s]*)?$/.test(targetUrl)) {
    return res.status(400).json({ error: 'URL target lokal tidak valid (contoh: http://127.0.0.1:8081)' });
  }

  if (quickTunnel.proc) {
    try { quickTunnel.proc.kill('SIGTERM'); } catch {}
    quickTunnel.proc = null;
  }

  quickTunnel = {
    proc: null,
    running: true,
    targetUrl,
    publicUrl: '',
    logs: [`Memulai Quick Tunnel ke ${targetUrl}...`]
  };

  const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', targetUrl], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
  quickTunnel.proc = child;

  child.stdout.on('data', (d) => appendQuickLog(d.toString('utf8')));
  child.stderr.on('data', (d) => appendQuickLog(d.toString('utf8')));
  child.on('close', (code) => {
    if (quickTunnel.proc === child) {
      quickTunnel.proc = null;
      quickTunnel.running = false;
      appendQuickLog(`[Quick Tunnel berhenti dengan kode ${code}]`);
    }
  });
  child.on('error', (err) => {
    appendQuickLog(`[error] ${err.message}`);
    quickTunnel.running = false;
  });

  // Wait briefly (up to 5s) for trycloudflare.com URL to appear
  await new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (quickTunnel.publicUrl || !quickTunnel.running || Date.now() - start > 5000) {
        clearInterval(timer);
        resolve();
      }
    }, 250);
  });

  res.json({
    success: true,
    running: quickTunnel.running,
    targetUrl: quickTunnel.targetUrl,
    publicUrl: quickTunnel.publicUrl
  });
});

router.post('/quick/stop', (req, res) => {
  if (quickTunnel.proc) {
    try { quickTunnel.proc.kill('SIGTERM'); } catch {}
    quickTunnel.proc = null;
  }
  quickTunnel.running = false;
  appendQuickLog('Quick Tunnel dihentikan oleh pengguna.');
  res.json({ success: true });
});

router.get('/logs', async (req, res) => {
  const jRes = await runCmd('journalctl -u cloudflared -n 50 --no-pager 2>&1 || true');
  res.json({
    serviceLogs: jRes.stdout.trim(),
    quickLogs: quickTunnel.logs.join('\n'),
    publicUrl: quickTunnel.publicUrl,
    quickRunning: quickTunnel.running
  });
});

module.exports = router;
