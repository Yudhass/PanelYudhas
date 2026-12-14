/* Backup Source Code Script */
function formatSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(1)) + ' ' + units[i];
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
  } catch {
    return '';
  }
}

function onScModeChange() {
  const mode = document.getElementById('bsc-mode').value;
  document.getElementById('bsc-name-wrap').classList.toggle('hidden', mode !== 'single');
}

function toggleSelectAllSc(checked) {
  document.querySelectorAll('.bsc-folder-cb').forEach(cb => { cb.checked = checked; });
}

function syncSelectAllSc() {
  const cbs = Array.from(document.querySelectorAll('.bsc-folder-cb'));
  const all = document.getElementById('bsc-select-all');
  if (all) all.checked = cbs.length > 0 && cbs.every(cb => cb.checked);
}

async function loadScFolders() {
  const root = (document.getElementById('bsc-root-path')?.value || '/var/www').trim();
  const res = await fetch('/api/backup/sc/folders?root=' + encodeURIComponent(root));
  const data = await res.json().catch(() => ({}));
  const listEl = document.getElementById('bsc-folder-list');
  if (!res.ok || data.error) {
    listEl.innerHTML = `<div class="text-xs text-[#F28B83] py-4 text-center">${escapeHtml(data.error || 'Gagal memuat folder')}</div>`;
    return;
  }

  const folders = data.folders || [];
  if (!folders.length) {
    listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-6 text-center border border-dashed border-[#2A3440] rounded-lg">Tidak ada folder di direktori ini.</div>';
    return;
  }

  listEl.innerHTML = folders.map(f => `
    <label class="panel-row cursor-pointer">
      <div class="flex items-center gap-3 min-w-0">
        <input type="checkbox" class="bsc-folder-cb accent-[#3DD6B3] w-4 h-4 shrink-0" value="${escapeHtml(f.path)}" onchange="syncSelectAllSc()">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3DD6B3" stroke-width="1.6" class="shrink-0"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.8 2H19.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9Z"/></svg>
        <div class="min-w-0">
          <div class="mono text-[12px] text-[#E7EDF2] truncate">${escapeHtml(f.name)}</div>
          <div class="mono text-[11px] text-[#718192] truncate">${escapeHtml(f.path)}</div>
        </div>
      </div>
    </label>
  `).join('');
  syncSelectAllSc();
}

async function loadScHistory() {
  const res = await fetch('/api/backup/sc/list');
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) return;

  if (data.backupDir) document.getElementById('bsc-dir-label').textContent = data.backupDir;
  const files = data.files || [];
  document.getElementById('bsc-count-badge').textContent = String(files.length);

  const listEl = document.getElementById('bsc-history-list');
  if (!files.length) {
    listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-8 text-center border border-dashed border-[#2A3440] rounded-lg">Belum ada file backup source code (.zip).</div>';
    return;
  }

  listEl.innerHTML = files.map(f => `
    <div class="panel-row">
      <div class="min-w-0">
        <div class="mono text-[12px] text-[#DDEFE9] truncate">${escapeHtml(f.name)}</div>
        <div class="text-[11px] text-[#7E8D9C] mt-0.5">${formatSize(f.size)} • ${formatDate(f.mtime)}</div>
      </div>
      <div class="flex items-center gap-1.5">
        <a href="/api/backup/sc/download?file=${encodeURIComponent(f.name)}" class="btn btn-secondary btn-sm !py-1 !px-2.5 !text-xs">Unduh .zip</a>
        <button onclick="deleteScBackup('${escapeJs(f.name)}')" class="btn btn-danger btn-sm !py-1 !px-2.5 !text-xs">Hapus</button>
      </div>
    </div>
  `).join('');
}

async function createScBackup() {
  const paths = Array.from(document.querySelectorAll('.bsc-folder-cb:checked')).map(cb => cb.value);
  if (!paths.length) return uiToast('Pilih minimal satu folder source code yang ingin di-backup', 'warn');

  const mode = document.getElementById('bsc-mode').value;
  const zipName = document.getElementById('bsc-zip-name').value.trim();

  showLoading(`Mengompres ${paths.length} folder source code ke ZIP...`);
  try {
    const res = await fetch('/api/backup/sc/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths, mode, zipName })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal membuat backup source code', 'error');

    uiToast(`Backup ZIP berhasil dibuat (${(data.files || []).length} file)`, 'success');
    await loadScHistory();
  } finally {
    hideLoading();
  }
}

async function deleteScBackup(fileName) {
  if (!(await uiConfirm({ title: 'Hapus File Backup', message: `Hapus permanen file ${fileName}?`, confirmText: 'Hapus', danger: true }))) return;
  showLoading('Menghapus backup...');
  try {
    const res = await fetch('/api/backup/sc/' + encodeURIComponent(fileName), { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus file', 'error');
    uiToast('File backup dihapus', 'success');
    await loadScHistory();
  } finally {
    hideLoading();
  }
}

async function refreshBackupSc() {
  await Promise.all([loadScFolders(), loadScHistory()]);
}

document.addEventListener('DOMContentLoaded', () => {
  onScModeChange();
  refreshBackupSc();
});

async function loadBackupSchedule() {
  try {
    const res = await fetch('/api/backup/schedule');
    const data = await res.json();
    const s = data.schedule || {};
    const en = document.getElementById('bs-enabled');
    if (en) en.checked = Boolean(s.enabled);
    const iv = document.getElementById('bs-interval');
    if (iv) iv.value = s.intervalHours || 24;
    const ret = document.getElementById('bs-retention');
    if (ret) ret.value = s.retentionCount || 7;
    const rc = document.getElementById('bs-rclone');
    if (rc) rc.value = s.rcloneRemote || '';
    const sp = document.getElementById('bs-sc-paths');
    if (sp) sp.value = (s.scPaths || ['/var/www']).join(', ');
    const isc = document.getElementById('bs-include-sc');
    if (isc) isc.checked = s.includeSc !== false;
    const idb = document.getElementById('bs-include-db');
    if (idb) idb.checked = s.includeDb !== false;
    const st = document.getElementById('bs-last-status');
    if (st) {
      st.textContent = s.lastRunAt
        ? `Terakhir: ${formatDate(s.lastRunAt)} (${s.lastStatus || '-'})`
        : 'Status: belum pernah jalan';
    }
  } catch {}
}

async function saveBackupSchedule() {
  const scPaths = (document.getElementById('bs-sc-paths')?.value || '/var/www')
    .split(',')
    .map(x => x.trim())
    .filter(Boolean);
  showLoading('Menyimpan jadwal backup...');
  try {
    const res = await fetch('/api/backup/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: Boolean(document.getElementById('bs-enabled')?.checked),
        intervalHours: Number(document.getElementById('bs-interval')?.value || 24),
        retentionCount: Number(document.getElementById('bs-retention')?.value || 7),
        rcloneRemote: (document.getElementById('bs-rclone')?.value || '').trim(),
        scPaths,
        includeSc: Boolean(document.getElementById('bs-include-sc')?.checked),
        includeDb: Boolean(document.getElementById('bs-include-db')?.checked)
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan jadwal', 'error');
    uiToast('Jadwal backup & retensi disimpan', 'success');
    loadBackupSchedule();
  } finally {
    hideLoading();
  }
}

async function runScheduledBackupNow() {
  showLoading('Menjalankan backup terjadwal & retensi...');
  try {
    const res = await fetch('/api/backup/schedule/run-now', { method: 'POST' });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Backup terjadwal gagal', 'error');
    uiToast(`Backup selesai: ${data.message || 'sukses'}`, 'success');
    await Promise.all([loadScHistory(), loadBackupSchedule()]);
  } finally {
    hideLoading();
  }
}

async function testRcloneRemote() {
  showLoading('Memeriksa rclone...');
  try {
    const res = await fetch('/api/backup/rclone-test', { method: 'POST' });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'rclone tidak tersedia', 'error');
    const list = (data.remotes || []).length ? data.remotes.join(', ') : '(belum ada remote dikonfigurasi)';
    await uiAlert(`Remote rclone terdeteksi:\n${list}`, 'Status Rclone');
  } finally {
    hideLoading();
  }
}

document.addEventListener('DOMContentLoaded', loadBackupSchedule);
