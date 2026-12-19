/* Malware & Backdoor Scanner Script */
let scanEventSource = null;
let currentScan = null;
let severityFilter = 'all';
let quarantineItems = [];
let scanHistory = [];

// Folder picker state
let secTreeCache = {};
let secTreeSelected = '/var/www';
let secTreeExpanded = new Set(['/var', '/var/www']);

function setScanTab(tab) {
  const url = new URL(window.location.href);
  url.searchParams.set('tab', tab);
  window.history.replaceState({}, '', url.toString());

  document.querySelectorAll('.sec-tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-secondary', !active);
  });
  document.querySelectorAll('.sec-tab-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== `sec-tab-${tab}`);
  });

  if (tab === 'quarantine') loadQuarantine();
  if (tab === 'history') loadScanHistory();
}

function setTargetPreset(val) {
  const inp = document.getElementById('sec-target');
  if (inp) inp.value = val;
}

function startSecurityScan() {
  if (scanEventSource) {
    try { scanEventSource.close(); } catch {}
    scanEventSource = null;
  }

  const target = (document.getElementById('sec-target')?.value || '/var/www').trim();
  const skipDeps = Boolean(document.getElementById('sec-skip-deps')?.checked);
  const checkPermissions = Boolean(document.getElementById('sec-check-perms')?.checked);
  const includeTmp = Boolean(document.getElementById('sec-include-tmp')?.checked);

  if (!target) return uiToast('Masukkan direktori target scan', 'warn');

  const btn = document.getElementById('sec-start-btn');
  const progWrap = document.getElementById('sec-progress-wrap');
  const progBar = document.getElementById('sec-progress-bar');
  const progText = document.getElementById('sec-progress-text');
  const progFile = document.getElementById('sec-progress-file');

  if (btn) btn.disabled = true;
  if (progWrap) progWrap.classList.remove('hidden');
  if (progBar) progBar.style.width = '5%';
  if (progText) progText.textContent = 'Menyiapkan pemindaian...';
  if (progFile) progFile.textContent = '';

  const qs = new URLSearchParams({
    target,
    skipDeps: String(skipDeps),
    checkPermissions: String(checkPermissions),
    includeTmp: String(includeTmp)
  });

  const es = new EventSource(`/api/security/scan/stream?${qs.toString()}`);
  scanEventSource = es;

  es.onmessage = async (event) => {
    try {
      const data = JSON.parse(event.data || '{}');
      if (data.status === 'collecting') {
        if (progText) progText.textContent = data.message || 'Mengumpulkan file...';
      } else if (data.status === 'scanning') {
        const pct = data.total ? Math.min(99, Math.round((data.scanned / data.total) * 100)) : 5;
        if (progBar) progBar.style.width = `${pct}%`;
        if (progText) progText.textContent = `Memindai ${data.scanned} / ${data.total} file (${pct}%) · ${data.threats} temuan`;
        if (progFile && data.currentFile) progFile.textContent = data.currentFile;
      }

      if (data.done) {
        es.close();
        scanEventSource = null;
        if (btn) btn.disabled = false;
        if (progBar) progBar.style.width = data.ok ? '100%' : '0%';

        if (!data.ok) {
          if (progText) progText.textContent = data.error || 'Pemindaian gagal';
          uiToast(data.error || 'Pemindaian gagal', 'error');
          return;
        }

        currentScan = data.scan;
        if (progText) {
          progText.textContent = `Selesai dalam ${(data.scan.durationMs / 1000).toFixed(1)}s — ${data.scan.totalFiles} file discan, ${data.scan.totalFindings} temuan.`;
        }
        if (progFile) progFile.textContent = '';
        updateKpis(data.scan);
        renderFindings();
        setScanTab('results');
        if (data.scan.totalFindings === 0) {
          uiToast('Server bersih! Tidak ditemukan malware atau backdoor.', 'success');
        } else {
          uiToast(`Scan selesai: ${data.scan.totalFindings} temuan perlu diperiksa.`, 'warn');
        }
        loadScanHistory();
      }
    } catch {}
  };

  es.onerror = () => {
    if (scanEventSource === es) {
      es.close();
      scanEventSource = null;
      if (btn) btn.disabled = false;
      if (progText) progText.textContent = 'Koneksi scan terputus.';
    }
  };
}

function updateKpis(scan) {
  const statusEl = document.getElementById('sec-kpi-status');
  const filesEl = document.getElementById('sec-kpi-files');
  const critEl = document.getElementById('sec-kpi-crit');
  const quarEl = document.getElementById('sec-kpi-quar');

  if (quarEl) quarEl.textContent = String(quarantineItems.length);
  if (!scan) {
    if (statusEl) { statusEl.textContent = 'Belum Discan'; statusEl.className = 'text-lg font-semibold text-[#8B99A7] mt-1'; }
    if (filesEl) filesEl.textContent = '0';
    if (critEl) critEl.textContent = '0 / 0';
    return;
  }

  const crit = scan.summary?.critical ?? 0;
  const high = scan.summary?.high ?? 0;
  if (filesEl) filesEl.textContent = String(scan.totalFiles ?? 0);
  if (critEl) critEl.textContent = `${crit} / ${high}`;

  if (statusEl) {
    if (crit > 0) {
      statusEl.textContent = 'Berisiko Tinggi';
      statusEl.className = 'text-lg font-semibold text-[#F07167] mt-1';
    } else if (high > 0) {
      statusEl.textContent = 'Perlu Tinjauan';
      statusEl.className = 'text-lg font-semibold text-[#F2B45C] mt-1';
    } else if ((scan.totalFindings ?? 0) > 0) {
      statusEl.textContent = 'Peringatan Ringan';
      statusEl.className = 'text-lg font-semibold text-[#F2B45C] mt-1';
    } else {
      statusEl.textContent = 'Aman / Bersih';
      statusEl.className = 'text-lg font-semibold text-[#3DD6B3] mt-1';
    }
  }
}

function setSeverityFilter(sev) {
  severityFilter = sev;
  document.querySelectorAll('.sec-sev-btn').forEach((btn) => {
    const active = btn.dataset.sev === sev;
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-ghost', !active);
  });
  renderFindings();
}

function severityBadgeHtml(sev) {
  if (sev === 'critical') return '<span class="badge bg-[#F07167]/20 text-[#F89E96] border border-[#F07167]/40 uppercase">Critical</span>';
  if (sev === 'high') return '<span class="badge bg-[#F2B45C]/20 text-[#F8D49A] border border-[#F2B45C]/40 uppercase">High</span>';
  if (sev === 'medium') return '<span class="badge badge-warn uppercase">Medium</span>';
  return '<span class="badge badge-off uppercase">Low</span>';
}

function renderFindings() {
  const listEl = document.getElementById('sec-findings-list');
  const metaEl = document.getElementById('sec-results-meta');
  if (!listEl) return;

  if (!currentScan) {
    if (metaEl) metaEl.textContent = 'Belum ada hasil scan. Klik "Mulai Scan Keamanan" untuk memeriksa server.';
    listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-8 text-center">Belum ada pemindaian dilakukan.</div>';
    return;
  }

  const q = (document.getElementById('sec-search-input')?.value || '').trim().toLowerCase();
  const all = currentScan.findings || [];
  const filtered = all.filter((f) => {
    if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
    if (!q) return true;
    return `${f.file} ${f.title} ${f.category} ${f.snippet}`.toLowerCase().includes(q);
  });

  if (metaEl) {
    const dt = new Date(currentScan.timestamp).toLocaleString('id-ID');
    metaEl.textContent = `Scan terakhir: ${dt} · Target: ${(currentScan.targets || []).join(', ')} · Menampilkan ${filtered.length} dari ${all.length} temuan`;
  }

  if (!all.length) {
    listEl.innerHTML = '<div class="rounded-xl border border-[#3DD6B3]/30 bg-[#3DD6B3]/10 p-6 text-center text-sm text-[#9FE8D6]">Tidak ditemukan indikasi malware, webshell, backdoor, atau permission berbahaya pada target yang discan.</div>';
    return;
  }

  if (!filtered.length) {
    listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-6 text-center">Tidak ada temuan yang cocok dengan filter saat ini.</div>';
    return;
  }

  listEl.innerHTML = filtered.map((f) => {
    const fixBtn = f.fixablePermission
      ? `<button type="button" onclick="fixFilePermission('${escapeJs(f.file)}', '${escapeJs(f.fixablePermission)}')" class="btn btn-secondary btn-sm !px-2.5">Fix chmod ${escapeHtml(f.fixablePermission)}</button>`
      : '';
    return `
      <div class="rounded-xl border border-[#26313C] bg-[#11181E] p-4 space-y-2.5">
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
          <div class="min-w-0 space-y-1">
            <div class="flex items-center gap-2 flex-wrap">
              ${severityBadgeHtml(f.severity)}
              <span class="text-xs text-[#8B99A7] border border-[#2A3440] rounded px-1.5 py-0.5">${escapeHtml(f.category)}</span>
              <span class="font-semibold text-sm text-[#F1F5F8]">${escapeHtml(f.title)}</span>
            </div>
            <div class="mono text-xs text-[#7BE3C9] break-all">${escapeHtml(f.file)}<span class="text-[#718192]"> : baris ${f.line || 1}</span></div>
          </div>
          <div class="flex flex-wrap gap-1.5 shrink-0">
            <button type="button" onclick="previewFlaggedFile('${escapeJs(f.file)}', ${f.line || 1})" class="btn btn-ghost btn-sm !px-2.5">Lihat Kode</button>
            ${fixBtn}
            <button type="button" onclick="quarantineFile('${escapeJs(f.file)}', '${escapeJs(f.title)}')" class="btn btn-warn btn-sm !px-2.5">Karantina</button>
            <button type="button" onclick="deleteFlaggedFile('${escapeJs(f.file)}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
          </div>
        </div>
        <p class="text-xs text-[#9AA8B6] leading-relaxed">${escapeHtml(f.desc || '')}</p>
        ${f.snippet ? `<pre class="bg-[#0B0F13] border border-[#222C36] rounded-lg px-3 py-2 text-[11px] mono text-[#E7EDF2] overflow-x-auto whitespace-pre-wrap break-all">${escapeHtml(f.snippet)}</pre>` : ''}
      </div>`;
  }).join('');
}

async function previewFlaggedFile(file, line) {
  showLoading('Membuka cuplikan kode...');
  try {
    const res = await fetch('/api/security/file/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file, line })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal membaca file', 'error');

    document.getElementById('sec-preview-path').textContent = `${data.file} (baris ${data.targetLine})`;
    const body = document.getElementById('sec-preview-body');
    body.innerHTML = (data.excerpt || []).map((l) => `
      <div class="flex gap-3 px-2 py-0.5 ${l.highlight ? 'bg-[#F07167]/20 text-[#FFD0CC]' : 'text-[#C9D5E1]'}">
        <span class="w-10 text-right text-[#627282] select-none shrink-0">${l.line}</span>
        <span class="whitespace-pre-wrap break-all flex-1">${escapeHtml(l.text)}</span>
      </div>`).join('');
    document.getElementById('sec-preview-modal').classList.add('open');
  } finally {
    hideLoading();
  }
}

function closeSecPreviewModal() {
  document.getElementById('sec-preview-modal').classList.remove('open');
}

async function fixFilePermission(file, mode) {
  showLoading(`Mengubah permission menjadi ${mode}...`);
  try {
    const res = await fetch('/api/security/file/fix-permission', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file, mode })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengubah izin file', 'error');
    uiToast(`Permission ${file} berhasil diubah ke ${mode}`, 'success');
    if (currentScan) {
      currentScan.findings = (currentScan.findings || []).filter((f) => !(f.file === file && f.fixablePermission));
      renderFindings();
    }
  } finally {
    hideLoading();
  }
}

async function quarantineFile(file, reason) {
  const ok = await uiConfirm({
    title: 'Karantina File Mencurigakan',
    message: `Pindahkan "${file}" ke ruang karantina (chmod 000)? File tidak akan bisa dieksekusi lagi dan tetap bisa dipulihkan jika ternyata false positive.`,
    confirmText: 'Ya, Karantina',
    danger: false
  });
  if (!ok) return;

  showLoading('Mengkarantina file...');
  try {
    const res = await fetch('/api/security/file/quarantine', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file, reason })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengkarantina file', 'error');
    uiToast('File berhasil dipindahkan ke karantina', 'success');
    if (currentScan) {
      currentScan.findings = (currentScan.findings || []).filter((f) => f.file !== file);
      currentScan.totalFindings = currentScan.findings.length;
      renderFindings();
    }
    await loadQuarantine();
  } finally {
    hideLoading();
  }
}

async function deleteFlaggedFile(file) {
  const ok = await uiConfirm({
    title: 'Hapus File Permanen',
    message: `Yakin ingin menghapus PERMANEN "${file}"? Tindakan ini tidak dapat dibatalkan.`,
    confirmText: 'Hapus Permanen',
    danger: true
  });
  if (!ok) return;

  showLoading('Menghapus file...');
  try {
    const res = await fetch('/api/security/file/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus file', 'error');
    uiToast('File berhasil dihapus permanen', 'success');
    if (currentScan) {
      currentScan.findings = (currentScan.findings || []).filter((f) => f.file !== file);
      currentScan.totalFindings = currentScan.findings.length;
      updateKpis(currentScan);
      renderFindings();
    }
  } finally {
    hideLoading();
  }
}

/* ==================== Quarantine ==================== */
async function loadQuarantine() {
  const listEl = document.getElementById('sec-quarantine-list');
  try {
    const res = await fetch('/api/security/quarantine');
    const data = await res.json();
    quarantineItems = data.items || [];
    updateKpis(currentScan);
    if (!listEl) return;
    if (!quarantineItems.length) {
      listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-6 text-center">Ruang karantina kosong.</div>';
      return;
    }
    listEl.innerHTML = quarantineItems.map((item) => `
      <div class="panel-row flex-col sm:flex-row sm:items-center gap-3">
        <div class="min-w-0">
          <div class="mono text-xs text-[#F1F5F8] break-all">${escapeHtml(item.originalPath)}</div>
          <div class="text-[11px] text-[#8B99A7] mt-1">${escapeHtml(item.reason || '')} · Dikarantina: ${new Date(item.quarantinedAt).toLocaleString('id-ID')}</div>
        </div>
        <div class="flex gap-1.5 shrink-0">
          <button type="button" onclick="restoreQuarantine('${escapeJs(item.id)}')" class="btn btn-secondary btn-sm !px-2.5">Pulihkan</button>
          <button type="button" onclick="deleteQuarantine('${escapeJs(item.id)}')" class="btn btn-danger btn-sm !px-2.5">Hapus Permanen</button>
        </div>
      </div>`).join('');
  } catch {}
}

async function restoreQuarantine(id) {
  showLoading('Memulihkan file...');
  try {
    const res = await fetch('/api/security/quarantine/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal memulihkan file', 'error');
    uiToast('File berhasil dipulihkan ke lokasi asal', 'success');
    await loadQuarantine();
  } finally {
    hideLoading();
  }
}

async function deleteQuarantine(id) {
  const ok = await uiConfirm({
    title: 'Hapus dari Karantina',
    message: 'Hapus file karantina ini secara permanen dari server?',
    confirmText: 'Hapus Permanen',
    danger: true
  });
  if (!ok) return;
  const res = await fetch('/api/security/quarantine/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id })
  });
  const data = await res.json();
  if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus', 'error');
  uiToast('File karantina dihapus permanen', 'success');
  await loadQuarantine();
}

/* ==================== History ==================== */
async function loadScanHistory() {
  const listEl = document.getElementById('sec-history-list');
  try {
    const res = await fetch('/api/security/history');
    const data = await res.json();
    scanHistory = data.history || [];
    if (!currentScan && scanHistory.length) {
      currentScan = scanHistory[0];
      updateKpis(currentScan);
      renderFindings();
    }
    if (!listEl) return;
    if (!scanHistory.length) {
      listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-6 text-center">Belum ada riwayat scan.</div>';
      return;
    }
    listEl.innerHTML = scanHistory.map((h) => `
      <div class="panel-row flex-col sm:flex-row sm:items-center gap-3">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-semibold text-sm text-[#F1F5F8]">${new Date(h.timestamp).toLocaleString('id-ID')}</span>
            <span class="mono text-[11px] text-[#7BE3C9]">${escapeHtml((h.targets || []).join(', '))}</span>
          </div>
          <div class="text-[11px] text-[#8B99A7] mt-1">
            ${h.totalFiles} file discan · ${(h.durationMs / 1000).toFixed(1)}s ·
            Critical: <strong class="text-[#F07167]">${h.summary?.critical ?? 0}</strong> ·
            High: <strong class="text-[#F2B45C]">${h.summary?.high ?? 0}</strong> ·
            Medium: <strong class="text-[#C9D5E1]">${h.summary?.medium ?? 0}</strong>
          </div>
        </div>
        <div class="flex gap-1.5 shrink-0">
          <button type="button" onclick="openHistoryScan('${escapeJs(h.id)}')" class="btn btn-secondary btn-sm !px-2.5">Lihat Hasil</button>
          <button type="button" onclick="deleteHistoryScan('${escapeJs(h.id)}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
        </div>
      </div>`).join('');
  } catch {}
}

function openHistoryScan(id) {
  const found = scanHistory.find((h) => h.id === id);
  if (!found) return;
  currentScan = found;
  updateKpis(currentScan);
  renderFindings();
  setScanTab('results');
}

async function deleteHistoryScan(id) {
  await fetch(`/api/security/history/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await loadScanHistory();
}

/* ==================== Folder Picker ==================== */
async function fetchSecTreeDirs(dirPath) {
  const norm = (dirPath || '/').replace(/\/+$/, '') || '/';
  if (secTreeCache[norm]) return secTreeCache[norm];
  try {
    const res = await fetch('/api/files/list?path=' + encodeURIComponent(norm));
    const data = await res.json();
    if (!res.ok || data.error) return [];
    const dirs = (data.items || []).filter((i) => i.isDirectory).map((i) => ({ name: i.name, path: i.path }));
    secTreeCache[norm] = dirs;
    return dirs;
  } catch {
    return [];
  }
}

async function openSecFolderModal() {
  secTreeCache = {};
  secTreeSelected = (document.getElementById('sec-target')?.value || '/var/www').split(',')[0].trim() || '/var/www';
  document.getElementById('sec-tree-selected').textContent = secTreeSelected;
  document.getElementById('sec-folder-modal').classList.add('open');
  await renderSecTree();
}

function closeSecFolderModal() {
  document.getElementById('sec-folder-modal').classList.remove('open');
}

function applySecFolderSelection() {
  document.getElementById('sec-target').value = secTreeSelected;
  closeSecFolderModal();
}

async function toggleSecTreeNode(dirPath) {
  if (secTreeExpanded.has(dirPath)) secTreeExpanded.delete(dirPath);
  else secTreeExpanded.add(dirPath);
  await renderSecTree();
}

function selectSecTreeNode(dirPath) {
  secTreeSelected = dirPath;
  document.getElementById('sec-tree-selected').textContent = dirPath;
  renderSecTree();
}

async function buildSecTreeHtml(dirPath, depth = 0) {
  const dirs = await fetchSecTreeDirs(dirPath);
  let html = '';
  for (const d of dirs) {
    const expanded = secTreeExpanded.has(d.path);
    const active = secTreeSelected === d.path;
    const pad = depth * 16 + 8;
    html += `
      <div class="flex items-center gap-1.5 py-1.5 pr-2 rounded-lg cursor-pointer ${active ? 'bg-[#1D2A2A] text-[#3DD6B3]' : 'text-[#C9D5E1] hover:bg-[#1C242C]'}" style="padding-left:${pad}px">
        <button type="button" onclick="event.stopPropagation(); toggleSecTreeNode('${escapeJs(d.path)}')" class="w-4 h-4 flex items-center justify-center text-[#7E8D9C]">${expanded ? '▾' : '▸'}</button>
        <div onclick="selectSecTreeNode('${escapeJs(d.path)}')" class="flex-1 truncate text-xs mono">${escapeHtml(d.name)}</div>
      </div>`;
    if (expanded) html += await buildSecTreeHtml(d.path, depth + 1);
  }
  return html;
}

async function renderSecTree() {
  const body = document.getElementById('sec-tree-body');
  if (!body) return;
  const roots = ['/var/www', '/opt', '/root', '/home', '/tmp'];
  let html = '';
  for (const r of roots) {
    const expanded = secTreeExpanded.has(r);
    const active = secTreeSelected === r;
    html += `
      <div class="flex items-center gap-1.5 py-1.5 px-2 rounded-lg cursor-pointer ${active ? 'bg-[#1D2A2A] text-[#3DD6B3]' : 'text-[#E7EDF2] hover:bg-[#1C242C]'}">
        <button type="button" onclick="event.stopPropagation(); toggleSecTreeNode('${escapeJs(r)}')" class="w-4 h-4 flex items-center justify-center text-[#7E8D9C]">${expanded ? '▾' : '▸'}</button>
        <div onclick="selectSecTreeNode('${escapeJs(r)}')" class="flex-1 truncate text-xs mono font-medium">${escapeHtml(r)}</div>
      </div>`;
    if (expanded) html += await buildSecTreeHtml(r, 1);
  }
  body.innerHTML = html;
}

document.addEventListener('DOMContentLoaded', async () => {
  await Promise.all([loadQuarantine(), loadScanHistory()]);
  const tab = new URLSearchParams(window.location.search).get('tab') || 'results';
  setScanTab(tab);
});
