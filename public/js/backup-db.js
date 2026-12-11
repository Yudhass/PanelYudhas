/* Backup Database Script */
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

function toggleSelectAllDb(checked) {
  document.querySelectorAll('.bdb-db-cb').forEach(cb => { cb.checked = checked; });
}

function syncSelectAllDb() {
  const cbs = Array.from(document.querySelectorAll('.bdb-db-cb'));
  const all = document.getElementById('bdb-select-all');
  if (all) all.checked = cbs.length > 0 && cbs.every(cb => cb.checked);
}

async function loadDbChoices() {
  const res = await fetch('/api/backup/db/databases');
  const data = await res.json().catch(() => ({}));
  const listEl = document.getElementById('bdb-db-list');
  if (!res.ok || data.error) {
    listEl.innerHTML = `<div class="text-xs text-[#F28B83] py-4 text-center">${escapeHtml(data.error || 'Gagal memuat daftar database')}</div>`;
    return;
  }

  const dbs = data.databases || [];
  if (!dbs.length) {
    listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-6 text-center border border-dashed border-[#2A3440] rounded-lg">Belum ada database yang tersedia.</div>';
    return;
  }

  listEl.innerHTML = dbs.map(db => `
    <label class="panel-row cursor-pointer">
      <div class="flex items-center gap-3 min-w-0">
        <input type="checkbox" class="bdb-db-cb accent-[#3DD6B3] w-4 h-4 shrink-0" value="${escapeHtml(db)}" onchange="syncSelectAllDb()">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8FB7A8" stroke-width="1.6" class="shrink-0"><ellipse cx="12" cy="6" rx="6" ry="2.2"/><path d="M6 6v6c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2V6"/><path d="M6 12v6c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2v-6"/></svg>
        <div class="min-w-0">
          <div class="mono text-[12px] text-[#E7EDF2] truncate">${escapeHtml(db)}</div>
          <div class="text-[11px] text-[#718192]">Database MariaDB</div>
        </div>
      </div>
    </label>
  `).join('');
  syncSelectAllDb();
}

async function loadDbHistory() {
  const res = await fetch('/api/backup/db/list');
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) return;

  if (data.backupDir) document.getElementById('bdb-dir-label').textContent = data.backupDir;
  const files = data.files || [];
  document.getElementById('bdb-count-badge').textContent = String(files.length);

  const listEl = document.getElementById('bdb-history-list');
  if (!files.length) {
    listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-8 text-center border border-dashed border-[#2A3440] rounded-lg">Belum ada file backup database (.sql).</div>';
    return;
  }

  listEl.innerHTML = files.map(f => `
    <div class="panel-row">
      <div class="min-w-0">
        <div class="mono text-[12px] text-[#DDEFE9] truncate">${escapeHtml(f.name)}</div>
        <div class="text-[11px] text-[#7E8D9C] mt-0.5">${formatSize(f.size)} • ${formatDate(f.mtime)}</div>
      </div>
      <div class="flex items-center gap-1.5">
        <a href="/api/backup/db/download?file=${encodeURIComponent(f.name)}" class="btn btn-secondary btn-sm !py-1 !px-2.5 !text-xs">Unduh .sql</a>
        <button onclick="deleteDbBackup('${escapeJs(f.name)}')" class="btn btn-danger btn-sm !py-1 !px-2.5 !text-xs">Hapus</button>
      </div>
    </div>
  `).join('');
}

async function createDbBackup() {
  const databases = Array.from(document.querySelectorAll('.bdb-db-cb:checked')).map(cb => cb.value);
  if (!databases.length) return uiToast('Pilih minimal satu database yang ingin di-backup', 'warn');

  const mode = document.getElementById('bdb-mode').value;
  showLoading(`Membuat backup SQL untuk ${databases.length} database...`);
  try {
    const res = await fetch('/api/backup/db/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ databases, mode })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal membuat backup database', 'error');

    uiToast(`Backup SQL berhasil dibuat (${(data.files || []).length} file)`, 'success');
    await loadDbHistory();
  } finally {
    hideLoading();
  }
}

async function deleteDbBackup(fileName) {
  if (!(await uiConfirm({ title: 'Hapus File Backup', message: `Hapus permanen file ${fileName}?`, confirmText: 'Hapus', danger: true }))) return;
  showLoading('Menghapus backup...');
  try {
    const res = await fetch('/api/backup/db/' + encodeURIComponent(fileName), { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus file', 'error');
    uiToast('File backup dihapus', 'success');
    await loadDbHistory();
  } finally {
    hideLoading();
  }
}

async function refreshBackupDb() {
  await Promise.all([loadDbChoices(), loadDbHistory()]);
}

document.addEventListener('DOMContentLoaded', refreshBackupDb);
