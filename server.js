require('dotenv').config();
const express = require('express');
const session = require('express-session');
const http = require('http');
const WebSocket = require('ws');
const pty = require('node-pty');
const path = require('path');
const fs = require('fs');

const authRoutes = require('./routes/auth');
const fileRoutes = require('./routes/files');
const nginxRoutes = require('./routes/nginx');
const mariadbRoutes = require('./routes/mariadb');
const pmaRoutes = require('./routes/phpmyadmin');
const pm2Routes = require('./routes/pm2');
const phpRoutes = require('./routes/php');
const nodeRoutes = require('./routes/node');
const pythonRoutes = require('./routes/python');
const securityRoutes = require('./routes/security');
const cloudflareRoutes = require('./routes/cloudflare');
const monitorRoutes = require('./routes/monitor');
const settingsRoutes = require('./routes/settings');
const cronRoutes = require('./routes/cron');
const logsRoutes = require('./routes/logs');
const backupRoutes = require('./routes/backup');
const trafficCollector = require('./lib/trafficCollector');
const { logAudit } = require('./lib/auditLog');
const { startHealthMonitor } = require('./lib/telegram');
const { startBackupScheduler } = require('./lib/backupScheduler');
const { startUptimeMonitor } = require('./lib/uptimeMonitor');

const crypto = require('crypto');
const app = express();
app.disable('x-powered-by');
const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

function loadPanelSettings() {
  try {
    const p = path.join(__dirname, 'config', 'panel-settings.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {}
  return {};
}

const panelSettings = loadPanelSettings();
if (process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.path.endsWith('.js') || req.path.endsWith('.css') || req.path.endsWith('.html') || !req.path.includes('.')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});
app.use(express.json({
  limit: '50mb',
  verify: (req, res, buf) => { req.rawBody = buf; }
}));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const sessionParser = session({
  secret: (() => {
    const weak = new Set(['', 'yudha-panel-secret', 'yudha_panel_secret_change_this_123456789']);
    const envSec = String(process.env.SESSION_SECRET || '').trim();
    if (!weak.has(envSec)) return envSec;
    const keyFile = path.join(__dirname, 'config', '.session-secret');
    try {
      if (fs.existsSync(keyFile)) {
        const stored = fs.readFileSync(keyFile, 'utf8').trim();
        if (stored.length >= 32) return stored;
      }
      fs.mkdirSync(path.dirname(keyFile), { recursive: true });
      const generated = crypto.randomBytes(48).toString('hex');
      fs.writeFileSync(keyFile, generated, { mode: 0o600 });
      return generated;
    } catch {
      return crypto.randomBytes(48).toString('hex');
    }
  })(),
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: (Number(panelSettings.sessionMaxAgeHours) || 24) * 60 * 60 * 1000, httpOnly: true, sameSite: 'lax', secure: Boolean(panelSettings.secureCookies) }
});

app.use(sessionParser);

const requireAuth = (req, res, next) => {
  if (req.session && req.session.authenticated) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Unauthorized' });
  return res.redirect('/login');
};

app.use((req, res, next) => {
  const cfg = settingsRoutes.readPanelSettings ? settingsRoutes.readPanelSettings() : {};
  const wl = String(cfg.ipWhitelist || '').trim();
  if (!wl) return next();
  const allowed = wl.split(',').map((x) => x.trim()).filter(Boolean);
  const ip = (req.ip || req.connection?.remoteAddress || '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1' || allowed.some((a) => ip === a || ip.startsWith(a))) {
    return next();
  }
  return res.status(403).send('Akses ditolak oleh IP Whitelist panel.');
});

app.get('/api/settings/public', (req, res) => {
  res.json(settingsRoutes.getPublicMeta());
});

const csrfOriginCheck = (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        return res.status(403).json({ error: 'Cross-origin request ditolak (CSRF protection).' });
      }
    } catch {
      return res.status(403).json({ error: 'Origin header tidak valid.' });
    }
  }
  return next();
};
app.post('/api/webhooks/git/:name', pm2Routes.handleGitWebhook);

app.use('/api', csrfOriginCheck);

app.use('/api/auth', authRoutes);
app.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});
app.get('/login.html', (req, res) => {
  res.redirect('/login');
});
app.use('/img', express.static(path.join(__dirname, 'public', 'img')));

app.use('/api/files', requireAuth, fileRoutes);
app.use('/api/nginx', requireAuth, nginxRoutes);
app.use('/api/mariadb', requireAuth, mariadbRoutes);
app.use('/api/phpmyadmin', requireAuth, pmaRoutes);
app.use('/api/pm2', requireAuth, pm2Routes);
app.use('/api/php', requireAuth, phpRoutes);
app.use('/api/node', requireAuth, nodeRoutes);
app.use('/api/python', requireAuth, pythonRoutes);
app.use('/api/security', requireAuth, securityRoutes);
app.use('/api/cloudflare', requireAuth, cloudflareRoutes);
app.use('/api/monitor', requireAuth, monitorRoutes);
app.use('/api/settings', requireAuth, settingsRoutes);
app.use('/api/cron', requireAuth, cronRoutes);
app.use('/api/logs', requireAuth, logsRoutes);
app.use('/api/backup', requireAuth, backupRoutes);

const pageRoutes = ['dashboard', 'monitor', 'files', 'php-projects', 'node-projects', 'python-projects', 'nginx', 'mariadb', 'phpmyadmin', 'cloudflare', 'pm2', 'php', 'python', 'terminal', 'backup-sc', 'backup-db', 'cron', 'logs', 'security-scan', 'settings', 'changelog'];
pageRoutes.forEach((page) => {
  app.get([`/${page}`, `/${page}/*`], requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', `${page}.html`));
  });
});

app.get('/', requireAuth, (req, res) => res.redirect('/dashboard'));
app.get('/index.html', requireAuth, (req, res) => res.redirect('/dashboard'));

app.use('/', requireAuth, express.static(path.join(__dirname, 'public')));

server.on('upgrade', (request, socket, head) => {
  const origin = request.headers.origin;
  const host = request.headers['x-forwarded-host'] || request.headers.host;
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    } catch {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
  }
  sessionParser(request, {}, () => {
    if (!request.session || !request.session.authenticated) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });
});

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const mode = url.searchParams.get('mode') || 'local';
  const sshHost = url.searchParams.get('host');
  const sshUser = url.searchParams.get('user') || 'root';
  const sshPort = url.searchParams.get('port') || '22';
  const requestedCwd = url.searchParams.get('cwd');

  const currentPanelCfg = loadPanelSettings();
  let startCwd = currentPanelCfg.terminalDefaultCwd || process.env.DEFAULT_FILE_ROOT || process.env.HOME || '/root';
  if (!fs.existsSync(startCwd)) startCwd = process.env.HOME || '/root';
  if (requestedCwd) {
    try {
      const resolved = path.resolve(requestedCwd);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        startCwd = resolved;
      }
    } catch {}
  }

  let shell = ['bash', 'sh', 'zsh'].includes(currentPanelCfg.terminalDefaultShell) ? currentPanelCfg.terminalDefaultShell : 'bash';
  let args = [];

  if (mode === 'ssh' && sshHost) {
    const cleanHost = String(sshHost).trim();
    const cleanUser = String(sshUser || 'root').trim();
    const cleanPort = String(Number(sshPort) || 22);
    if (!/^[a-zA-Z0-9.:-]+$/.test(cleanHost) || cleanHost.startsWith('-') || !/^[a-zA-Z0-9._-]+$/.test(cleanUser) || Number(cleanPort) < 1 || Number(cleanPort) > 65535) {
      ws.send(JSON.stringify({ type: 'data', data: '\r\n[Keamanan] Parameter SSH tidak valid.\r\n' }));
      ws.close();
      return;
    }
    shell = 'ssh';
    args = ['-o', 'StrictHostKeyChecking=no', '-p', cleanPort, '--', `${cleanUser}@${cleanHost}`];
  }

  const ptyEnv = { ...process.env };
  delete ptyEnv.PORT;
  delete ptyEnv.ADMIN_USER;
  delete ptyEnv.ADMIN_PASS;
  delete ptyEnv.SESSION_SECRET;
  delete ptyEnv.DEFAULT_FILE_ROOT;
  delete ptyEnv.DB_ROOT_PASS;

  const ptyProcess = pty.spawn(shell, args, {
    name: 'xterm-256color',
    cols: 120,
    rows: 30,
    cwd: startCwd,
    env: ptyEnv
  });

  logAudit({
    user: req.session?.username || 'admin',
    action: 'terminal:open',
    target: mode === 'ssh' ? `ssh://${sshUser}@${sshHost}` : startCwd
  });

  ptyProcess.onData((data) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'data', data }));
    }
  });

  ws.on('message', (msg) => {
    try {
      const parsed = JSON.parse(msg);
      if (parsed.type === 'data') {
        ptyProcess.write(parsed.data);
      } else if (parsed.type === 'resize') {
        ptyProcess.resize(parsed.cols || 120, parsed.rows || 30);
      }
    } catch {
      ptyProcess.write(msg.toString());
    }
  });

  ws.on('close', () => {
    logAudit({
      user: req.session?.username || 'admin',
      action: 'terminal:close',
      target: mode === 'ssh' ? `ssh://${sshUser}@${sshHost}` : startCwd
    });
    ptyProcess.kill();
  });
});

const PORT = process.env.PORT || 8888;
const BIND_HOST = process.env.BIND_HOST || '0.0.0.0';
server.listen(PORT, BIND_HOST, () => {
  console.log(`YudhaPanel running on http://${BIND_HOST}:${PORT}`);
  trafficCollector.initTrafficCollector().catch(() => {});
  startHealthMonitor();
  startBackupScheduler();
  startUptimeMonitor();
});
