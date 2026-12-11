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

function getOsInfo() {
  try {
    const raw = fs.readFileSync('/etc/os-release', 'utf8');
    const pick = (key) => {
      const m = raw.match(new RegExp(`^${key}=(.+)$`, 'm'));
      return m ? m[1].replace(/["']/g, '').trim() : '';
    };
    return {
      id: pick('ID').toLowerCase(),
      idLike: pick('ID_LIKE').toLowerCase(),
      codename: pick('VERSION_CODENAME').toLowerCase(),
      versionId: pick('VERSION_ID'),
      prettyName: pick('PRETTY_NAME') || 'Linux'
    };
  } catch {
    return { id: 'linux', idLike: '', codename: '', versionId: '', prettyName: 'Linux' };
  }
}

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
      os: getOsInfo(),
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

  const osInfo = getOsInfo();
  const isDebianLike = ['debian', 'ubuntu', 'raspbian', 'linuxmint', 'pop', 'kali', 'elementary'].includes(osInfo.id)
    || osInfo.idLike.includes('debian')
    || osInfo.idLike.includes('ubuntu');
  const isRhelLike = ['rhel', 'centos', 'fedora', 'rocky', 'almalinux', 'ol'].includes(osInfo.id)
    || osInfo.idLike.includes('rhel')
    || osInfo.idLike.includes('fedora');
  const isArchLike = osInfo.id === 'arch' || osInfo.idLike.includes('arch');
  const isAlpine = osInfo.id === 'alpine';

  let script = '';
  if (isDebianLike) {
    const repoSuite = osInfo.codename && !['trixie', 'sid', 'testing', 'noble', 'oracular', 'plucky'].includes(osInfo.codename)
      ? osInfo.codename
      : 'any';
    script = `
export DEBIAN_FRONTEND=noninteractive
ARCH=$(dpkg --print-architecture 2>/dev/null || uname -m)
case "$ARCH" in
  x86_64) ARCH="amd64" ;;
  aarch64) ARCH="arm64" ;;
esac
echo "OS terdeteksi: ${osInfo.prettyName} (${osInfo.id}${osInfo.codename ? ' ' + osInfo.codename : ''}) | Arsitektur: $ARCH"
rm -f /etc/apt/sources.list.d/cloudflared.list /usr/share/keyrings/cloudflare-public-key.gpg
apt-get update && apt-get install -y curl ca-certificates gnupg || true
mkdir -p --mode=0755 /usr/share/keyrings
echo "Menambahkan repository resmi Cloudflare (suite: ${repoSuite})..."
if curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg && [ -s /usr/share/keyrings/cloudflare-main.gpg ]; then
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared ${repoSuite} main" > /etc/apt/sources.list.d/cloudflared.list
  if apt-get update && apt-get install -y cloudflared; then
    echo "cloudflared berhasil dipasang via apt."
    cloudflared --version
    exit 0
  fi
fi
rm -f /etc/apt/sources.list.d/cloudflared.list
echo "Repository apt tidak kompatibel dengan ${osInfo.codename || osInfo.id}, menginstall paket .deb resmi dari rilis GitHub..."
set -e
curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-\${ARCH}.deb" -o /tmp/cloudflared.deb
dpkg -i /tmp/cloudflared.deb || (apt-get install -f -y && dpkg -i /tmp/cloudflared.deb)
rm -f /tmp/cloudflared.deb
cloudflared --version
`;
  } else if (isRhelLike) {
    script = `
UNAME_ARCH=$(uname -m)
case "$UNAME_ARCH" in
  x86_64) RPM_ARCH="x86_64" ;;
  aarch64|arm64) RPM_ARCH="aarch64" ;;
  *) RPM_ARCH="$UNAME_ARCH" ;;
esac
echo "OS terdeteksi: ${osInfo.prettyName} (${osInfo.id}) | Arsitektur: $RPM_ARCH"
PKG_MGR=$(command -v dnf || command -v yum)
if [ -n "$PKG_MGR" ]; then
  echo "Menambahkan repository resmi Cloudflare untuk RHEL/Fedora..."
  if curl -fsSL https://pkg.cloudflare.com/cloudflared.repo -o /etc/yum.repos.d/cloudflared.repo; then
    if $PKG_MGR install -y cloudflared; then
      cloudflared --version
      exit 0
    fi
  fi
fi
echo "Menginstall paket .rpm resmi dari rilis GitHub..."
set -e
curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-\${RPM_ARCH}.rpm" -o /tmp/cloudflared.rpm
rpm -Uvh --replacepkgs /tmp/cloudflared.rpm
rm -f /tmp/cloudflared.rpm
cloudflared --version
`;
  } else if (isArchLike) {
    script = `
set -e
echo "OS terdeteksi: ${osInfo.prettyName} (Arch Linux)"
pacman -Sy --noconfirm cloudflared
cloudflared --version
`;
  } else if (isAlpine) {
    script = `
set -e
echo "OS terdeteksi: ${osInfo.prettyName} (Alpine Linux)"
apk add --no-cache cloudflared
cloudflared --version
`;
  } else {
    script = `
set -e
UNAME_ARCH=$(uname -m)
case "$UNAME_ARCH" in
  x86_64) BIN_ARCH="amd64" ;;
  aarch64|arm64) BIN_ARCH="arm64" ;;
  armv7l|armhf) BIN_ARCH="arm" ;;
  *) BIN_ARCH="$UNAME_ARCH" ;;
esac
echo "OS terdeteksi: ${osInfo.prettyName} (${osInfo.id}) | Mengunduh binary Linux ($BIN_ARCH)..."
curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-\${BIN_ARCH}" -o /usr/local/bin/cloudflared
chmod +x /usr/local/bin/cloudflared
cloudflared --version
`;
  }

  send({ text: `Memulai instalasi cloudflared untuk ${osInfo.prettyName}...\n` });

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

  const uninstallScript = `
systemctl stop cloudflared 2>/dev/null || true
if command -v apt-get >/dev/null 2>&1; then
  DEBIAN_FRONTEND=noninteractive apt-get remove -y cloudflared 2>/dev/null || dpkg -r cloudflared 2>/dev/null || true
elif command -v dnf >/dev/null 2>&1; then
  dnf remove -y cloudflared 2>/dev/null || true
elif command -v yum >/dev/null 2>&1; then
  yum remove -y cloudflared 2>/dev/null || true
elif command -v pacman >/dev/null 2>&1; then
  pacman -R --noconfirm cloudflared 2>/dev/null || true
elif command -v apk >/dev/null 2>&1; then
  apk del cloudflared 2>/dev/null || true
fi
rm -f /usr/local/bin/cloudflared /etc/apt/sources.list.d/cloudflared.list
`;
  const r = await runCmd(uninstallScript);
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
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, '')
    .trim();

  if (!token || !/^[A-Za-z0-9._+/=-]+$/.test(token) || token.length < 20) {
    return res.status(400).json({ error: 'Token Cloudflare Tunnel tidak valid. Paste token atau perintah "cloudflared service install <token>".' });
  }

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
