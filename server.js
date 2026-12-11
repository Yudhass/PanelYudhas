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
const cloudflareRoutes = require('./routes/cloudflare');
const monitorRoutes = require('./routes/monitor');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const sessionParser = session({
  secret: process.env.SESSION_SECRET || 'yudha-panel-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 }
});

app.use(sessionParser);

const requireAuth = (req, res, next) => {
  if (req.session && req.session.authenticated) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Unauthorized' });
  return res.redirect('/login.html');
};

app.use('/api/auth', authRoutes);
app.get('/login.html', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});
app.use('/img', express.static(path.join(__dirname, 'public', 'img')));

app.use('/api/files', requireAuth, fileRoutes);
app.use('/api/nginx', requireAuth, nginxRoutes);
app.use('/api/mariadb', requireAuth, mariadbRoutes);
app.use('/api/phpmyadmin', requireAuth, pmaRoutes);
app.use('/api/pm2', requireAuth, pm2Routes);
app.use('/api/php', requireAuth, phpRoutes);
app.use('/api/node', requireAuth, nodeRoutes);
app.use('/api/cloudflare', requireAuth, cloudflareRoutes);
app.use('/api/monitor', requireAuth, monitorRoutes);

const pageRoutes = ['monitor', 'files', 'php-projects', 'node-projects', 'nginx', 'mariadb', 'phpmyadmin', 'cloudflare', 'pm2', 'php', 'terminal'];
pageRoutes.forEach((page) => {
  app.get([`/${page}`, `/${page}/*`], requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', `${page}.html`));
  });
});

app.get('/', requireAuth, (req, res) => res.redirect('/files'));
app.get('/index.html', requireAuth, (req, res) => res.redirect('/files'));

app.use('/', requireAuth, express.static(path.join(__dirname, 'public')));

server.on('upgrade', (request, socket, head) => {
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

  let startCwd = process.env.HOME || '/root';
  if (requestedCwd) {
    try {
      const resolved = path.resolve(requestedCwd);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        startCwd = resolved;
      }
    } catch {}
  }

  let shell = 'bash';
  let args = [];

  if (mode === 'ssh' && sshHost) {
    shell = 'ssh';
    args = ['-o', 'StrictHostKeyChecking=no', '-p', sshPort, `${sshUser}@${sshHost}`];
  }

  const ptyEnv = { ...process.env };
  delete ptyEnv.PORT;
  delete ptyEnv.ADMIN_USER;
  delete ptyEnv.ADMIN_PASS;
  delete ptyEnv.SESSION_SECRET;
  delete ptyEnv.DEFAULT_FILE_ROOT;

  const ptyProcess = pty.spawn(shell, args, {
    name: 'xterm-256color',
    cols: 120,
    rows: 30,
    cwd: startCwd,
    env: ptyEnv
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
    ptyProcess.kill();
  });
});

const PORT = process.env.PORT || 8888;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`YudhaPanel running on http://0.0.0.0:${PORT}`);
});
