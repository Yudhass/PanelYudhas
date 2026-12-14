const express = require('express');
const { exec, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const CRON_RESULTS_FILE = path.join(__dirname, '..', 'config', 'cron-results.json');
const router = express.Router();

const CRON_SCHEDULES = new Set(['@reboot', '@yearly', '@annually', '@monthly', '@weekly', '@daily', '@midnight', '@hourly']);

function isValidCronSchedule(expr) {
  const s = String(expr || '').trim();
  if (!s) return false;
  if (CRON_SCHEDULES.has(s.toLowerCase())) return true;
  const parts = s.split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every((p) => /^[0-9*,/-]+$/.test(p));
}

function readRawCrontab() {
  return new Promise((resolve, reject) => {
    exec('crontab -l', { maxBuffer: 1024 * 1024 * 2 }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message || '').toLowerCase();
        if (msg.includes('no crontab for')) return resolve('');
        return reject(new Error(stderr || err.message));
      }
      resolve(stdout || '');
    });
  });
}

function writeRawCrontab(content) {
  return new Promise((resolve, reject) => {
    const normalized = content.endsWith('\n') || content === '' ? content : `${content}\n`;
    const proc = spawn('crontab', ['-']);
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error(stderr.trim() || `crontab keluar dengan kode ${code}`));
      resolve();
    });
    proc.stdin.write(normalized);
    proc.stdin.end();
  });
}

function parseCrontabLines(raw) {
  const lines = String(raw || '').split(/\r?\n/);
  const jobs = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Format disabled oleh YudhaPanel: # [YP-DISABLED] <schedule> <command> # yp-id:<id> | <comment>
    const disabledMatch = trimmed.match(/^#\s*\[YP-DISABLED\]\s+(.+?)\s+#\s*yp-id:([a-zA-Z0-9_-]+)(?:\s*\|\s*(.*))?$/);
    if (disabledMatch) {
      const exprAndCmd = disabledMatch[1].trim();
      const parsed = splitScheduleAndCommand(exprAndCmd);
      if (parsed) {
        jobs.push({
          id: disabledMatch[2],
          lineIndex: i,
          schedule: parsed.schedule,
          command: parsed.command,
          comment: (disabledMatch[3] || '').trim(),
          enabled: false
        });
        continue;
      }
    }

    if (trimmed.startsWith('#')) continue;

    // Abaikan env variable seperti PATH=..., SHELL=...
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(trimmed)) continue;

    const activeMatch = trimmed.match(/^(.+?)(?:\s+#\s*yp-id:([a-zA-Z0-9_-]+)(?:\s*\|\s*(.*))?)?$/);
    if (activeMatch) {
      const parsed = splitScheduleAndCommand(activeMatch[1].trim());
      if (parsed) {
        jobs.push({
          id: activeMatch[2] || `line_${i}`,
          lineIndex: i,
          schedule: parsed.schedule,
          command: parsed.command,
          comment: (activeMatch[3] || '').trim(),
          enabled: true
        });
      }
    }
  }

  return jobs;
}

function splitScheduleAndCommand(str) {
  const s = String(str || '').trim();
  if (!s) return null;
  if (s.startsWith('@')) {
    const m = s.match(/^(@[a-zA-Z]+)\s+(.+)$/);
    if (!m) return null;
    return { schedule: m[1], command: m[2].trim() };
  }
  const m = s.match(/^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/);
  if (!m) return null;
  return { schedule: m[1], command: m[2].trim() };
}

function formatJobLine({ id, schedule, command, comment, enabled }) {
  const safeComment = String(comment || '').replace(/[\r\n]+/g, ' ').trim();
  const meta = `# yp-id:${id}${safeComment ? ` | ${safeComment}` : ''}`;
  if (enabled) {
    return `${schedule} ${command} ${meta}`;
  }
  return `# [YP-DISABLED] ${schedule} ${command} ${meta}`;
}


function readCronResults() {
  try {
    if (fs.existsSync(CRON_RESULTS_FILE)) {
      const data = JSON.parse(fs.readFileSync(CRON_RESULTS_FILE, 'utf8'));
      return data && typeof data === 'object' ? data : {};
    }
  } catch {}
  return {};
}

function saveCronResult(id, result) {
  try {
    const map = readCronResults();
    map[id] = result;
    fs.mkdirSync(path.dirname(CRON_RESULTS_FILE), { recursive: true });
    fs.writeFileSync(CRON_RESULTS_FILE, JSON.stringify(map, null, 2));
  } catch {}
}

router.get('/list', async (req, res) => {
  try {
    const raw = await readRawCrontab();
    const results = readCronResults();
    const jobs = parseCrontabLines(raw).map((j) => ({ ...j, lastResult: results[j.id] || null }));
    res.json({ jobs, raw });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/save', async (req, res) => {
  const { id, schedule, command, comment, enabled } = req.body || {};
  const cleanSchedule = String(schedule || '').trim().replace(/\s+/g, ' ');
  const cleanCommand = String(command || '').trim();

  if (!isValidCronSchedule(cleanSchedule)) {
    return res.status(400).json({ error: 'Format jadwal cron tidak valid (gunakan 5 kolom, misal: */5 * * * *)' });
  }
  if (!cleanCommand || /[\r\n]/.test(cleanCommand)) {
    return res.status(400).json({ error: 'Perintah cron wajib diisi dan harus satu baris' });
  }

  try {
    const raw = await readRawCrontab();
    const lines = raw ? raw.split(/\r?\n/) : [];
    const jobs = parseCrontabLines(raw);
    const isEnabled = enabled !== false;

    const existing = id ? jobs.find((j) => j.id === id) : null;
    const jobId = existing && !existing.id.startsWith('line_') ? existing.id : crypto.randomBytes(6).toString('hex');
    const formatted = formatJobLine({
      id: jobId,
      schedule: cleanSchedule,
      command: cleanCommand,
      comment,
      enabled: isEnabled
    });

    if (existing) {
      lines[existing.lineIndex] = formatted;
    } else {
      while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
      lines.push(formatted);
    }

    await writeRawCrontab(lines.join('\n'));
    res.json({ success: true, id: jobId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/toggle', async (req, res) => {
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ error: 'ID cron job wajib diisi' });

  try {
    const raw = await readRawCrontab();
    const lines = raw ? raw.split(/\r?\n/) : [];
    const jobs = parseCrontabLines(raw);
    const job = jobs.find((j) => j.id === id);
    if (!job) return res.status(404).json({ error: 'Cron job tidak ditemukan' });

    const jobId = job.id.startsWith('line_') ? crypto.randomBytes(6).toString('hex') : job.id;
    lines[job.lineIndex] = formatJobLine({
      id: jobId,
      schedule: job.schedule,
      command: job.command,
      comment: job.comment,
      enabled: !job.enabled
    });

    await writeRawCrontab(lines.join('\n'));
    res.json({ success: true, enabled: !job.enabled });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  const { id } = req.params;
  if (!id) return res.status(400).json({ error: 'ID cron job wajib diisi' });

  try {
    const raw = await readRawCrontab();
    const lines = raw ? raw.split(/\r?\n/) : [];
    const jobs = parseCrontabLines(raw);
    const job = jobs.find((j) => j.id === id);
    if (!job) return res.status(404).json({ error: 'Cron job tidak ditemukan' });

    lines.splice(job.lineIndex, 1);
    await writeRawCrontab(lines.join('\n'));
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


router.post('/run', async (req, res) => {
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ error: 'ID cron job wajib diisi' });
  try {
    const raw = await readRawCrontab();
    const jobs = parseCrontabLines(raw);
    const job = jobs.find((j) => j.id === id);
    if (!job) return res.status(404).json({ error: 'Cron job tidak ditemukan' });

    const start = Date.now();
    exec(job.command, { timeout: 60000, maxBuffer: 1024 * 1024 * 2, shell: '/bin/bash' }, (err, stdout, stderr) => {
      const durationMs = Date.now() - start;
      const combined = [stdout, stderr].filter(Boolean).join('\n').trim().slice(0, 4000);
      const entry = {
        ok: !err,
        exitCode: err ? (err.code || 1) : 0,
        output: combined || (err ? err.message : '(Selesai tanpa output)'),
        durationMs,
        ranAt: new Date().toISOString()
      };
      saveCronResult(job.id, entry);
      res.json({ success: !err, result: entry });
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
