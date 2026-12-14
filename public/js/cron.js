/* Cron Jobs Manager Script (User-Friendly Builder + Full Crontab Compatibility) */
let cronJobsCache = [];
const WEEKDAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

function pad2(n) {
  return String(Math.max(0, parseInt(n, 10) || 0)).padStart(2, '0');
}

function describeCronSchedule(expr) {
  const s = String(expr || '').trim();
  if (!s) return 'Jadwal belum diatur';
  if (s.toLowerCase() === '@reboot') return 'Otomatis saat server menyala';
  if (s.toLowerCase() === '@hourly') return 'Setiap 1 jam sekali';
  if (s.toLowerCase() === '@daily' || s.toLowerCase() === '@midnight') return 'Setiap hari pukul 00:00';
  if (s.toLowerCase() === '@weekly') return 'Setiap minggu (Minggu 00:00)';
  if (s.toLowerCase() === '@monthly') return 'Setiap tanggal 1 pukul 00:00';

  const parts = s.split(/\s+/);
  if (parts.length !== 5) return `Jadwal custom (${s})`;
  const [min, hour, dom, mon, dow] = parts;

  if (min === '*' && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return 'Setiap 1 menit';
  }
  const everyNMin = min.match(/^\*\/(\d+)$/);
  if (everyNMin && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `Setiap ${everyNMin[1]} menit sekali`;
  }
  if (/^\d+$/.test(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `Setiap jam pada menit ke-${pad2(min)}`;
  }
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && mon === '*' && dow === '*') {
    return `Setiap hari pukul ${pad2(hour)}:${pad2(min)}`;
  }
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && mon === '*' && /^[0-6]$/.test(dow)) {
    return `Setiap hari ${WEEKDAY_NAMES[Number(dow)]} pukul ${pad2(hour)}:${pad2(min)}`;
  }
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && /^\d+$/.test(dom) && mon === '*' && dow === '*') {
    return `Setiap bulan tanggal ${dom} pukul ${pad2(hour)}:${pad2(min)}`;
  }
  return `Jadwal khusus (${s})`;
}

function onCronFreqChange() {
  const freq = document.getElementById('cron-freq').value;
  document.getElementById('cron-opt-n-min').classList.toggle('hidden', freq !== 'every-n-minutes');
  document.getElementById('cron-opt-minute-only').classList.toggle('hidden', freq !== 'hourly');
  document.getElementById('cron-opt-weekday').classList.toggle('hidden', freq !== 'weekly');
  document.getElementById('cron-opt-dom').classList.toggle('hidden', freq !== 'monthly');
  document.getElementById('cron-opt-time').classList.toggle('hidden', !['daily', 'weekly', 'monthly'].includes(freq));
  document.getElementById('cron-opt-custom').classList.toggle('hidden', freq !== 'custom');

  if (freq !== 'custom') {
    syncCronSchedule();
  } else {
    onCustomScheduleInput();
  }
}

function syncCronSchedule() {
  const freq = document.getElementById('cron-freq').value;
  let expr = '0 2 * * *';

  if (freq === 'every-minute') {
    expr = '* * * * *';
  } else if (freq === 'every-n-minutes') {
    const n = Math.min(59, Math.max(1, parseInt(document.getElementById('cron-val-n-min').value, 10) || 5));
    expr = `*/${n} * * * *`;
  } else if (freq === 'hourly') {
    const m = Math.min(59, Math.max(0, parseInt(document.getElementById('cron-val-hour-min').value, 10) || 0));
    expr = `${m} * * * *`;
  } else if (freq === 'daily') {
    const h = Math.min(23, Math.max(0, parseInt(document.getElementById('cron-val-hour').value, 10) || 0));
    const m = Math.min(59, Math.max(0, parseInt(document.getElementById('cron-val-min').value, 10) || 0));
    expr = `${m} ${h} * * *`;
  } else if (freq === 'weekly') {
    const h = Math.min(23, Math.max(0, parseInt(document.getElementById('cron-val-hour').value, 10) || 0));
    const m = Math.min(59, Math.max(0, parseInt(document.getElementById('cron-val-min').value, 10) || 0));
    const d = document.getElementById('cron-val-weekday').value || '0';
    expr = `${m} ${h} * * ${d}`;
  } else if (freq === 'monthly') {
    const h = Math.min(23, Math.max(0, parseInt(document.getElementById('cron-val-hour').value, 10) || 0));
    const m = Math.min(59, Math.max(0, parseInt(document.getElementById('cron-val-min').value, 10) || 0));
    const dom = Math.min(31, Math.max(1, parseInt(document.getElementById('cron-val-dom').value, 10) || 1));
    expr = `${m} ${h} ${dom} * *`;
  } else if (freq === 'reboot') {
    expr = '@reboot';
  } else {
    expr = (document.getElementById('cron-schedule').value || '').trim();
  }

  document.getElementById('cron-schedule').value = expr;
  updateScheduleSummary(expr);
}

function onCustomScheduleInput() {
  const expr = (document.getElementById('cron-schedule').value || '').trim();
  updateScheduleSummary(expr);
}

function updateScheduleSummary(expr) {
  const badge = document.getElementById('cron-schedule-code-badge');
  const human = document.getElementById('cron-schedule-human');
  if (badge) badge.textContent = expr || '-';
  if (human) human.textContent = describeCronSchedule(expr);
}

function onTaskTypeChange() {
  const t = document.getElementById('cron-task-type').value;
  ['db-backup', 'laravel', 'script', 'url', 'custom'].forEach((k) => {
    const el = document.getElementById(`task-fields-${k}`);
    if (el) el.classList.toggle('hidden', k !== t);
  });
  if (t !== 'custom') {
    syncCronCommand();
  } else {
    updateCommandPreview();
  }
}

function syncCronCommand() {
  const t = document.getElementById('cron-task-type').value;
  let cmd = '';

  if (t === 'db-backup') {
    const db = (document.getElementById('var-db-name').value || '').trim().replace(/[^a-zA-Z0-9_]/g, '');
    const dir = (document.getElementById('var-db-dir').value || '/var/backups').trim().replace(/\/+$/, '') || '/var/backups';
    if (db) {
      cmd = `mkdir -p '${dir}' && mysqldump -u root '${db}' > '${dir}/${db}_$(date +\\%F).sql'`;
    }
  } else if (t === 'laravel') {
    const dir = (document.getElementById('var-laravel-dir').value || '').trim().replace(/\/+$/, '');
    const phpBin = (document.getElementById('var-laravel-php').value || 'php').trim() || 'php';
    if (dir) {
      cmd = `cd '${dir}' && ${phpBin} artisan schedule:run >> /dev/null 2>&1`;
    }
  } else if (t === 'script') {
    const runner = document.getElementById('var-script-runner').value || 'bash';
    const filePath = (document.getElementById('var-script-path').value || '').trim();
    if (filePath) {
      cmd = `${runner} '${filePath}'`;
    }
  } else if (t === 'url') {
    const url = (document.getElementById('var-url-target').value || '').trim();
    if (url) {
      cmd = `curl -fsS '${url}' >> /dev/null 2>&1`;
    }
  } else {
    cmd = (document.getElementById('cron-command').value || '').trim();
  }

  document.getElementById('cron-command').value = cmd;
  updateCommandPreview();
}

function updateCommandPreview() {
  const cmd = (document.getElementById('cron-command').value || '').trim();
  const prev = document.getElementById('cron-command-preview');
  if (prev) prev.textContent = cmd || 'Lengkapi kolom di atas untuk melihat perintah yang akan dijalankan...';
}

function applyScheduleToBuilder(expr) {
  const s = String(expr || '').trim();
  const freqSel = document.getElementById('cron-freq');
  document.getElementById('cron-schedule').value = s;

  if (s.toLowerCase() === '@reboot') {
    freqSel.value = 'reboot';
  } else {
    const parts = s.split(/\s+/);
    const [min, hour, dom, mon, dow] = parts.length === 5 ? parts : [];
    const everyNMin = min ? min.match(/^\*\/(\d+)$/) : null;

    if (min === '*' && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
      freqSel.value = 'every-minute';
    } else if (everyNMin && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
      freqSel.value = 'every-n-minutes';
      document.getElementById('cron-val-n-min').value = everyNMin[1];
    } else if (/^\d+$/.test(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
      freqSel.value = 'hourly';
      document.getElementById('cron-val-hour-min').value = min;
    } else if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && mon === '*' && dow === '*') {
      freqSel.value = 'daily';
      document.getElementById('cron-val-hour').value = hour;
      document.getElementById('cron-val-min').value = min;
    } else if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && mon === '*' && /^[0-6]$/.test(dow)) {
      freqSel.value = 'weekly';
      document.getElementById('cron-val-weekday').value = dow;
      document.getElementById('cron-val-hour').value = hour;
      document.getElementById('cron-val-min').value = min;
    } else if (/^\d+$/.test(min) && /^\d+$/.test(hour) && /^\d+$/.test(dom) && mon === '*' && dow === '*') {
      freqSel.value = 'monthly';
      document.getElementById('cron-val-dom').value = dom;
      document.getElementById('cron-val-hour').value = hour;
      document.getElementById('cron-val-min').value = min;
    } else {
      freqSel.value = 'custom';
    }
  }
  onCronFreqChange();
}

function resetCronForm() {
  document.getElementById('cron-edit-id').value = '';
  document.getElementById('cron-form-title').textContent = 'Tambah Jadwal Baru';
  document.getElementById('cron-cancel-edit').classList.add('hidden');
  document.getElementById('cron-freq').value = 'daily';
  document.getElementById('cron-val-hour').value = '2';
  document.getElementById('cron-val-min').value = '0';
  onCronFreqChange();

  document.getElementById('cron-task-type').value = 'db-backup';
  document.getElementById('var-db-name').value = '';
  document.getElementById('var-db-dir').value = '/var/backups';
  document.getElementById('var-laravel-dir').value = '';
  document.getElementById('var-laravel-php').value = 'php';
  document.getElementById('var-script-path').value = '';
  document.getElementById('var-url-target').value = '';
  document.getElementById('cron-command').value = '';
  onTaskTypeChange();

  document.getElementById('cron-comment').value = '';
  document.getElementById('cron-enabled').checked = true;
}

function editCronJob(id) {
  const job = cronJobsCache.find(j => j.id === id);
  if (!job) return;
  document.getElementById('cron-edit-id').value = job.id;
  document.getElementById('cron-form-title').textContent = 'Edit Jadwal';
  document.getElementById('cron-cancel-edit').classList.remove('hidden');

  applyScheduleToBuilder(job.schedule);

  document.getElementById('cron-task-type').value = 'custom';
  document.getElementById('cron-command').value = job.command;
  onTaskTypeChange();

  document.getElementById('cron-comment').value = job.comment || '';
  document.getElementById('cron-enabled').checked = Boolean(job.enabled);
}

async function loadDatabaseSuggestions() {
  try {
    const res = await fetch('/api/mariadb/overview');
    if (!res.ok) return;
    const data = await res.json();
    const list = document.getElementById('cron-db-options');
    if (list && Array.isArray(data.databases)) {
      list.innerHTML = data.databases.map(db => `<option value="${escapeHtml(db)}"></option>`).join('');
    }
  } catch {}
}

async function loadCronJobs() {
  const res = await fetch('/api/cron/list');
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) return uiToast(data.error || 'Gagal memuat cron jobs', 'error');

  cronJobsCache = data.jobs || [];
  const badge = document.getElementById('cron-count-badge');
  if (badge) badge.textContent = String(cronJobsCache.length);

  const listEl = document.getElementById('cron-list');
  if (!cronJobsCache.length) {
    listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-8 text-center border border-dashed border-[#2A3440] rounded-lg">Belum ada jadwal tugas otomatis yang terdaftar.</div>';
    return;
  }

  listEl.innerHTML = cronJobsCache.map(job => {
    const safeId = escapeJs(job.id);
    const statusBadge = job.enabled
      ? '<span class="badge badge-on">Aktif</span>'
      : '<span class="badge badge-off">Nonaktif</span>';
    const humanDesc = describeCronSchedule(job.schedule);
    return `
      <div class="panel-row">
        <div class="min-w-0 space-y-1">
          <div class="flex items-center gap-2 flex-wrap">
            ${statusBadge}
            <span class="text-xs font-medium text-[#9FE8D6]">${escapeHtml(humanDesc)}</span>
            <span class="mono text-[11px] text-[#7E8D9C] bg-[#0F151B] border border-[#26313C] px-1.5 py-0.5 rounded">${escapeHtml(job.schedule)}</span>
          </div>
          ${job.comment ? `<div class="text-xs text-[#E7EDF2] font-medium">${escapeHtml(job.comment)}</div>` : ''}
          <div class="mono text-[11.5px] text-[#8B99A7] break-all">${escapeHtml(job.command)}</div>
          ${job.lastResult ? `<div class="mt-1.5 rounded-lg border border-[#24303A] bg-[#0F1419] p-2 text-[11px] mono">
            <div class="flex items-center justify-between gap-2 text-[#7E8D9C] mb-1">
              <span class="${job.lastResult.ok ? 'text-[#3DD6B3]' : 'text-[#F07167]'}">${job.lastResult.ok ? 'Sukses' : 'Gagal'} (exit ${job.lastResult.exitCode}, ${job.lastResult.durationMs}ms)</span>
              <span>${escapeHtml(new Date(job.lastResult.ranAt).toLocaleString('id-ID'))}</span>
            </div>
            <pre class="text-[#C9D5E1] whitespace-pre-wrap break-words max-h-28 overflow-auto">${escapeHtml(job.lastResult.output || '')}</pre>
          </div>` : ''}
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <button onclick="runCronJobNow('${safeId}')" class="btn btn-primary btn-sm !py-1 !px-2.5 !text-xs">Jalankan sekarang</button>
          <button onclick="toggleCronJob('${safeId}')" class="btn btn-secondary btn-sm !py-1 !px-2.5 !text-xs">${job.enabled ? 'Nonaktifkan' : 'Aktifkan'}</button>
          <button onclick="editCronJob('${safeId}')" class="btn btn-ghost btn-sm !py-1 !px-2.5 !text-xs">Edit</button>
          <button onclick="deleteCronJob('${safeId}')" class="btn btn-danger btn-sm !py-1 !px-2.5 !text-xs">Hapus</button>
        </div>
      </div>`;
  }).join('');
}

async function saveCronJob() {
  const id = document.getElementById('cron-edit-id').value;
  const schedule = document.getElementById('cron-schedule').value.trim();
  const command = document.getElementById('cron-command').value.trim();
  const comment = document.getElementById('cron-comment').value.trim();
  const enabled = document.getElementById('cron-enabled').checked;

  if (!schedule) return uiToast('Jadwal belum lengkap', 'warn');
  if (!command) return uiToast('Lengkapi data tugas yang ingin dijalankan', 'warn');

  showLoading('Menyimpan jadwal...');
  try {
    const res = await fetch('/api/cron/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id || undefined, schedule, command, comment, enabled })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan jadwal', 'error');
    uiToast('Jadwal berhasil disimpan', 'success');
    resetCronForm();
    await loadCronJobs();
  } finally {
    hideLoading();
  }
}

async function toggleCronJob(id) {
  showLoading('Memperbarui status jadwal...');
  try {
    const res = await fetch('/api/cron/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengubah status jadwal', 'error');
    uiToast(data.enabled ? 'Jadwal diaktifkan' : 'Jadwal dinonaktifkan', 'success');
    await loadCronJobs();
  } finally {
    hideLoading();
  }
}

async function deleteCronJob(id) {
  if (!(await uiConfirm({ title: 'Hapus Jadwal', message: 'Hapus jadwal tugas otomatis ini secara permanen?', confirmText: 'Hapus', danger: true }))) return;
  showLoading('Menghapus jadwal...');
  try {
    const res = await fetch('/api/cron/' + encodeURIComponent(id), { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus jadwal', 'error');
    uiToast('Jadwal dihapus', 'success');
    await loadCronJobs();
  } finally {
    hideLoading();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  resetCronForm();
  loadDatabaseSuggestions();
  loadCronJobs();
});

async function runCronJobNow(id) {
  showLoading('Menjalankan cron job sekarang...');
  try {
    const res = await fetch('/api/cron/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404 || res.status === 400 || res.status === 500) {
      return uiToast(data.error || 'Gagal menjalankan cron job', 'error');
    }
    uiToast(data.success ? 'Cron job selesai dijalankan' : 'Cron job selesai dengan error', data.success ? 'success' : 'warn');
    await loadCronJobs();
  } finally {
    hideLoading();
  }
}
