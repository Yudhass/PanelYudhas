const express = require('express');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const authFile = path.join(__dirname, '..', 'config', 'auth.json');

const getAdmin = () => {
  if (!fs.existsSync(authFile)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(authFile, 'utf8'));
    return data && data.username ? data : null;
  } catch {
    return null;
  }
};

router.get('/status', (req, res) => {
  const admin = getAdmin();
  res.json({
    setupRequired: !admin,
    authenticated: !!(req.session && req.session.authenticated),
    username: admin ? admin.username : null
  });
});

router.post('/setup', async (req, res) => {
  if (getAdmin()) return res.status(403).json({ error: 'Super Admin sudah terdaftar' });
  const { username, password } = req.body;
  if (!username || !password || password.length < 6) {
    return res.status(400).json({ error: 'Username wajib diisi & password minimal 6 karakter' });
  }
  const hash = await bcrypt.hash(password, 10);
  fs.mkdirSync(path.dirname(authFile), { recursive: true });
  fs.writeFileSync(authFile, JSON.stringify({ username, passwordHash: hash }, null, 2));
  req.session.authenticated = true;
  req.session.username = username;
  res.json({ success: true });
});

router.post('/login', async (req, res) => {
  const admin = getAdmin();
  if (!admin) return res.status(400).json({ error: 'Setup belum dilakukan' });
  const { username, password } = req.body;
  if (username !== admin.username) return res.status(401).json({ error: 'Kredensial salah' });
  const match = await bcrypt.compare(password, admin.passwordHash);
  if (!match) return res.status(401).json({ error: 'Kredensial salah' });
  req.session.authenticated = true;
  req.session.username = username;
  res.json({ success: true });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

module.exports = router;
