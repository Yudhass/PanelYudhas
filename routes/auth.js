const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { sendTelegramMessage, sendWebhookMessage } = require('../lib/telegram');
const { logAudit } = require('../lib/auditLog');
const router = express.Router();

const authFile = path.join(__dirname, '..', 'config', 'auth.json');
const settingsFile = path.join(__dirname, '..', 'config', 'panel-settings.json');
const loginAttempts = new Map();
let resetOtpState = null; // { code, expiresAt, attempts, sentAt }

const loginHistoryFile = path.join(__dirname, '..', 'config', 'login-history.json');

function recordLoginHistory(req, username) {
  try {
    const ip = (req.ip || req.connection?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
    const ua = String(req.headers['user-agent'] || '').slice(0, 180);
    let list = [];
    if (fs.existsSync(loginHistoryFile)) {
      const parsed = JSON.parse(fs.readFileSync(loginHistoryFile, 'utf8'));
      if (Array.isArray(parsed)) list = parsed;
    }
    const hadHistory = list.length > 0;
    const knownIp = list.some((entry) => entry && entry.ip === ip);
    const isNewIp = hadHistory && !knownIp;

    list.unshift({
      ip,
      username,
      userAgent: ua,
      timestamp: new Date().toISOString(),
      isNewIp
    });
    fs.mkdirSync(path.dirname(loginHistoryFile), { recursive: true });
    fs.writeFileSync(loginHistoryFile, JSON.stringify(list.slice(0, 50), null, 2));

    if (isNewIp) {
      const msg = `🔔 <b>Login Panel dari IP Baru</b>\nUser: <code>${username}</code>\nIP: <code>${ip}</code>\nWaktu: ${new Date().toLocaleString('id-ID')}`;
      sendTelegramMessage(msg).catch(() => {});
      sendWebhookMessage('Login IP Baru YudhaPanel', `User ${username} login dari IP baru: ${ip}`, 'warn').catch(() => {});
    }
  } catch {}
}

function readPanelCfg() {
  let cfg = {};
  try {
    if (fs.existsSync(settingsFile)) {
      cfg = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {};
    }
  } catch {}
  if (cfg.turnstileSiteKey === undefined && process.env.TURNSTILE_SITE_KEY) {
    cfg.turnstileSiteKey = String(process.env.TURNSTILE_SITE_KEY).trim();
  }
  if (cfg.turnstileSecretKey === undefined && process.env.TURNSTILE_SECRET_KEY) {
    cfg.turnstileSecretKey = String(process.env.TURNSTILE_SECRET_KEY).trim();
  }
  if (cfg.turnstileEnabled === undefined && process.env.TURNSTILE_ENABLED !== undefined) {
    const raw = String(process.env.TURNSTILE_ENABLED).toLowerCase();
    cfg.turnstileEnabled = raw === 'true' || raw === '1';
  }
  return cfg;
}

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


function verifyTurnstile(token, secretKey, remoteIp) {
  return new Promise((resolve) => {
    if (!token || !secretKey) return resolve({ ok: false, error: 'Token Turnstile tidak ditemukan' });
    const postData = new URLSearchParams({
      secret: secretKey,
      response: token,
      ...(remoteIp ? { remoteip: remoteIp } : {})
    }).toString();

    const req = https.request({
      hostname: 'challenges.cloudflare.com',
      path: '/turnstile/v0/siteverify',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      },
      timeout: 8000
    }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          resolve({ ok: Boolean(parsed.success), codes: parsed['error-codes'] || [] });
        } catch {
          resolve({ ok: false, error: 'Respon verifikasi Cloudflare tidak valid' });
        }
      });
    });

    req.on('error', () => resolve({ ok: false, error: 'Gagal menghubungi server verifikasi Cloudflare' }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'Waktu verifikasi Cloudflare habis' });
    });
    req.write(postData);
    req.end();
  });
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
  const cfg = readPanelCfg();
  res.json({
    setupRequired: !admin,
    authenticated: !!(req.session && req.session.authenticated),
    username: admin ? admin.username : null,
    telegramResetAvailable: Boolean(cfg.telegramBotToken && cfg.telegramChatId),
    turnstileEnabled: Boolean(cfg.turnstileEnabled && cfg.turnstileSiteKey && cfg.turnstileSecretKey),
    turnstileSiteKey: (cfg.turnstileEnabled && cfg.turnstileSiteKey && cfg.turnstileSecretKey) ? String(cfg.turnstileSiteKey) : ''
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
    logAudit({ req, user: username, action: 'auth:login', target: 'panel' });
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

  const cfg = readPanelCfg();
  if (cfg.turnstileEnabled && cfg.turnstileSiteKey && cfg.turnstileSecretKey) {
    const token = String(req.body?.cfTurnstileResponse || req.body?.['cf-turnstile-response'] || '').trim();
    if (!token) {
      return res.status(403).json({ error: 'Harap selesaikan verifikasi keamanan Cloudflare Turnstile terlebih dahulu.' });
    }
    const tsRes = await verifyTurnstile(token, cfg.turnstileSecretKey, ip);
    if (!tsRes.ok) {
      return res.status(403).json({ error: tsRes.error || 'Verifikasi Cloudflare Turnstile gagal. Silakan coba lagi.' });
    }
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
    recordLoginHistory(req, username);
    logAudit({ req, user: username, action: 'auth:login', target: 'panel' });
    res.json({ success: true });
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

router.post('/forgot-password', async (req, res) => {
  const admin = getAdmin();
  if (!admin) return res.status(400).json({ error: 'Akun admin belum dibuat' });
  const cfg = readPanelCfg();
  if (!cfg.telegramBotToken || !cfg.telegramChatId) {
    return res.status(400).json({ error: 'Bot Telegram belum dikonfigurasi di Pengaturan Panel' });
  }
  const now = Date.now();
  if (resetOtpState && (now - resetOtpState.sentAt) < 60 * 1000) {
    const waitSec = Math.ceil((60 * 1000 - (now - resetOtpState.sentAt)) / 1000);
    return res.status(429).json({ error: `Tunggu ${waitSec} detik sebelum meminta kode OTP lagi.` });
  }

  const code = String(crypto.randomInt(100000, 999999));
  resetOtpState = {
    code,
    expiresAt: now + 10 * 60 * 1000,
    attempts: 0,
    sentAt: now
  };

  const ip = (req.ip || req.connection?.remoteAddress || '').replace(/^::ffff:/, '');
  const msg = `🔐 <b>Reset Password YudhaPanel</b>\nUser: <code>${admin.username}</code>\nKode OTP: <code>${code}</code>\nBerlaku 10 menit.${ip ? `\nIP Pemohon: <code>${ip}</code>` : ''}`;
  const tgRes = await sendTelegramMessage(msg);
  if (!tgRes.ok) {
    resetOtpState = null;
    return res.status(500).json({ error: 'Gagal mengirim OTP ke Telegram: ' + (tgRes.error || 'unknown') });
  }
  logAudit({ req, user: admin.username, action: 'auth:forgot-password', target: 'telegram-otp' });
  res.json({ success: true, message: 'Kode OTP reset password telah dikirim ke Telegram admin.' });
});

router.post('/reset-password', async (req, res) => {
  const admin = getAdmin();
  if (!admin) return res.status(400).json({ error: 'Akun admin belum dibuat' });
  const { code, newPassword } = req.body || {};
  if (!resetOtpState) {
    return res.status(400).json({ error: 'Belum ada permintaan reset password aktif' });
  }
  if (Date.now() > resetOtpState.expiresAt) {
    resetOtpState = null;
    return res.status(400).json({ error: 'Kode OTP sudah kedaluwarsa. Minta kode baru.' });
  }
  if (resetOtpState.attempts >= 5) {
    resetOtpState = null;
    return res.status(429).json({ error: 'Terlalu banyak percobaan OTP salah. Minta kode baru.' });
  }
  if (String(code || '').trim() !== resetOtpState.code) {
    resetOtpState.attempts += 1;
    return res.status(400).json({ error: `Kode OTP salah (${resetOtpState.attempts}/5)` });
  }
  if (!newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: 'Password baru minimal 6 karakter' });
  }

  const hash = await bcrypt.hash(String(newPassword), 10);
  fs.writeFileSync(authFile, JSON.stringify({ username: admin.username, passwordHash: hash }, null, 2));
  resetOtpState = null;
  loginAttempts.clear();
  logAudit({ req, user: admin.username, action: 'auth:reset-password', target: 'admin-password' });
  await sendTelegramMessage(`✅ Password admin YudhaPanel (<code>${admin.username}</code>) baru saja direset via OTP Telegram.`).catch(() => {});
  res.json({ success: true, message: 'Password berhasil direset. Silakan login dengan password baru.' });
});

module.exports = router;
