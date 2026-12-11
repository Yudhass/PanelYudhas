const express = require('express');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const authFile = path.join(__dirname, '..', 'config', 'auth.json');
const settingsFile = path.join(__dirname, '..', 'config', 'panel-settings.json');
const loginAttempts = new Map();

function getRateLimitCfg() {
  try {
    if (fs.existsSync(settingsFile)) {
      const s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      return {
        maxAttempts: Math.max(1, Number(s.loginMaxAttempts) || 5),
        lockoutMs: Math.max(1, Number(s.loginLockoutMinutes) || 15) * 60 * 1000
      };
    }
  } catch {}
  return { maxAttempts: 5, lockoutMs: 15 * 60 * 1000 };
}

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
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Gagal membuat sesi' });
    req.session.authenticated = true;
    req.session.username = username;
    res.json({ success: true });
  });
});

router.post('/login', async (req, res) => {
  const ip = (req.ip || req.connection?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
  const { maxAttempts, lockoutMs } = getRateLimitCfg();
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (rec && rec.lockedUntil && rec.lockedUntil > now) {
    const mins = Math.ceil((rec.lockedUntil - now) / 60000);
    return res.status(429).json({ error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.` });
  }

  const admin = getAdmin();
  if (!admin) return res.status(400).json({ error: 'Setup belum dilakukan' });
  const { username, password } = req.body;
  const match = username === admin.username && await bcrypt.compare(password, admin.passwordHash);
  if (!match) {
    const prevCount = (rec && (!rec.lockedUntil || rec.lockedUntil <= now)) ? rec.count : 0;
    const nextCount = prevCount + 1;
    if (nextCount >= maxAttempts) {
      loginAttempts.set(ip, { count: nextCount, lockedUntil: now + lockoutMs });
      return res.status(429).json({ error: `Login diblokir sementara selama ${Math.round(lockoutMs / 60000)} menit karena ${maxAttempts}x gagal.` });
    }
    loginAttempts.set(ip, { count: nextCount, lockedUntil: 0 });
    return res.status(401).json({ error: `Kredensial salah (${nextCount}/${maxAttempts})` });
  }

  loginAttempts.delete(ip);
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Gagal membuat sesi' });
    req.session.authenticated = true;
    req.session.username = username;
    res.json({ success: true });
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

module.exports = router;
