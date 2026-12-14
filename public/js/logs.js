/* Centralized Log Viewer Script */
let logTimer = null;

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(1)) + ' ' + units[i];
}

async function loadLogSources() {
  const res = await fetch('/api/logs/sources');
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) return uiToast(data.error || 'Gagal memuat daftar log', 'error');

  const sel = document.getElementById('log-source');
  const sources = data.sources || [];
  if (!sources.length) {
    sel.innerHTML = '<option value="">Tidak ada sumber log</option>';
    return;
  }

  sel.innerHTML = sources.map(s => {
    const status = s.exists ? formatBytes(s.size) : 'belum ada';
    return `<option value="${escapeHtml(s.id)}">[${escapeHtml(s.category)}] ${escapeHtml(s.label)} (${status})</option>`;
  }).join('');

  const firstExisting = sources.find(s => s.exists);
  if (firstExisting) sel.value = firstExisting.id;
  await loadSelectedLog();
}

async function loadSelectedLog() {
  const sourceId = document.getElementById('log-source')?.value;
  if (!sourceId) return;
  const lines = document.getElementById('log-lines')?.value || '200';
  const search = document.getElementById('log-search')?.value || '';

  const res = await fetch(`/api/logs/read?id=${encodeURIComponent(sourceId)}&lines=${encodeURIComponent(lines)}&search=${encodeURIComponent(search)}`);
  const data = await res.json().catch(() => ({}));
  const outEl = document.getElementById('log-output');
  const metaEl = document.getElementById('log-meta');

  if (!res.ok || data.error) {
    if (outEl) outEl.textContent = data.error || 'Gagal membaca file log.';
    return;
  }

  if (metaEl && data.source) {
    metaEl.innerHTML = `
      <span>Path: <strong class="text-[#9FE8D6]">${escapeHtml(data.source.path)}</strong></span>
      <span>Ukuran: ${formatBytes(data.source.size)}</span>
      <span>Baris ditampilkan: ${data.matchedLines ?? 0}</span>
    `;
  }

  if (outEl) {
    if (data.message && !data.content) {
      outEl.textContent = data.message;
    } else {
      outEl.textContent = data.content || '(Log kosong atau tidak ada baris yang cocok dengan filter)';
      outEl.scrollTop = outEl.scrollHeight;
    }
  }
}

function toggleLogAutoRefresh() {
  const checked = document.getElementById('log-auto-refresh')?.checked;
  if (logTimer) {
    clearInterval(logTimer);
    logTimer = null;
  }
  if (checked) {
    loadSelectedLog();
    logTimer = setInterval(loadSelectedLog, 3000);
  }
}

document.addEventListener('DOMContentLoaded', loadLogSources);

async function loadLogSummary() {
  const badge = document.getElementById('log-usage-badge');
  if (!badge) return;
  try {
    const res = await fetch('/api/logs/summary');
    const data = await res.json();
    badge.textContent = `Nginx: ${formatBytes(data.nginx?.total || 0)} | PM2: ${formatBytes(data.pm2?.total || 0)}`;
  } catch {}
}

async function rotateLogs(target) {
  const label = target === 'all' ? 'Nginx & PM2' : target.toUpperCase();
  const ok = await uiConfirm({
    title: `Rotasi / Bersihkan Log ${label}`,
    message: `Log ${label} akan dirotasi/dikosongkan untuk membebaskan ruang disk. Lanjutkan?`,
    confirmText: 'Ya, Bersihkan'
  });
  if (!ok) return;
  showLoading(`Membersihkan log ${label}...`);
  try {
    const res = await fetch('/api/logs/rotate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal merotasi log');
    uiToast(data.message || 'Log berhasil dibersihkan', 'success');
    await Promise.all([loadLogSummary(), loadLogSources()]);
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

document.addEventListener('DOMContentLoaded', loadLogSummary);
