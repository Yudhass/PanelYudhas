/* PHP Manager Route Script */
let phpVersionsData = [];
let phpInstallSource = null;
let phpTreeExpanded = new Set(['/']);
let phpTreeCache = {};
let activeExtData = null;

async function loadPhpVersions() {
  const res = await fetch('/api/php/versions');
  const data = await res.json();
  if (data.error) return uiToast(data.error, 'error');

  phpVersionsData = data.versions || [];
  const ppaBadge = document.getElementById('php-ppa-badge');
  if (ppaBadge) {
    ppaBadge.textContent = data.ppaReady ? 'Repo PHP (Sury/PPA) aktif' : 'Repo PHP akan ditambahkan otomatis saat install';
    ppaBadge.className = 'badge ' + (data.ppaReady ? 'badge-on' : 'badge-warn');
  }

  const grid = document.getElementById('php-versions-grid');
  if (grid) {
    grid.innerHTML = phpVersionsData.map(v => {
      const fpmOn = v.fpmStatus === 'active';
      const fpmFailed = v.fpmStatus === 'failed';
      const statusBadge = v.installed
        ? `<span class="badge badge-on">Terpasang${v.fullVersion ? ' (' + escapeHtml(v.fullVersion) + ')' : ''}</span>`
        : `<span class="badge badge-off">Belum terpasang</span>`;
      const cliBadge = v.isDefaultCli
        ? `<span class="badge badge-on">CLI Default</span>`
        : '';
      const fpmBadge = v.fpmInstalled
        ? `<button type="button" onclick="openFpmDiagModalForVersion('${v.version}')" class="badge ${fpmOn ? 'badge-on' : (fpmFailed ? 'badge-off !text-[#F07167] !border-[#F07167]/40' : 'badge-warn')} cursor-pointer" title="Klik untuk melihat status & log php${v.version}-fpm">FPM: ${escapeHtml(v.fpmStatus)}</button>`
        : '';

      const actions = v.installed
        ? `
          <div class="flex flex-wrap gap-1.5">
            ${v.fpmInstalled ? `<button type="button" onclick="phpServiceAction('${v.version}', '${fpmOn ? 'restart' : 'start'}')" class="btn btn-secondary btn-sm !px-2.5">${fpmOn ? 'Restart FPM' : 'Start FPM'}</button>` : ''}
            ${fpmOn ? `<button type="button" onclick="phpServiceAction('${v.version}', 'stop')" class="btn btn-ghost btn-sm !px-2.5">Stop FPM</button>` : ''}
            ${fpmFailed ? `<button type="button" onclick="openFpmDiagModalForVersion('${v.version}')" class="btn btn-ghost btn-sm !px-2.5 !text-[#F2B45C]">Cek Log FPM</button>` : ''}
            ${!v.isDefaultCli ? `<button type="button" onclick="setDefaultCli('${v.version}')" class="btn btn-ghost btn-sm !px-2.5">Set CLI Default</button>` : ''}
            <button type="button" onclick="openPhpExtensionsModal('${v.version}')" class="btn btn-ghost btn-sm !px-2.5" title="Lihat & kelola ekstensi PHP ${v.version}">Ekstensi</button>
            <button type="button" onclick="uninstallPhpVersion('${v.version}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
          </div>`
        : `
          <button type="button" onclick="installPhpVersion('${v.version}')" class="btn btn-primary btn-sm w-full">Download & Install PHP ${v.version}</button>`;

      return `
        <div class="php-ver-card ${v.installed ? 'installed' : ''}">
          <div>
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="text-[15px] font-semibold text-[#F1F5F8]">PHP ${escapeHtml(v.version)}</div>
              <div class="flex items-center gap-1.5 flex-wrap">${cliBadge}${statusBadge}</div>
            </div>
            <div class="mt-2 flex items-center gap-2 flex-wrap text-xs text-[#8B99A7]">
              ${fpmBadge}
              <span class="mono text-[11px] text-[#718192] truncate">${escapeHtml(v.sockPath)}</span>
            </div>
          </div>
          <div class="pt-1">${actions}</div>
        </div>`;
    }).join('');
  }

  const projSelect = document.getElementById('php-proj-version');
  if (projSelect) {
    const prev = projSelect.value;
    projSelect.innerHTML = phpVersionsData.map(v => {
      const label = `PHP ${v.version} ${v.installed ? '(Terpasang)' : '(Belum terpasang)'}`;
      return `<option value="${v.version}">${label}</option>`;
    }).join('');
    if (prev && phpVersionsData.some(v => v.version === prev)) {
      projSelect.value = prev;
    } else {
      const firstInstalled = phpVersionsData.find(v => v.installed);
      if (firstInstalled) projSelect.value = firstInstalled.version;
    }
  }
}

function installPhpVersion(version) {
  if (phpInstallSource) {
    try { phpInstallSource.close(); } catch {}
    phpInstallSource = null;
  }

  const extInput = document.getElementById('php-extensions');
  const extensions = extInput ? extInput.value.trim() : '';
  const wrap = document.getElementById('php-install-log-wrap');
  const logBox = document.getElementById('php-install-log');
  const statusEl = document.getElementById('php-install-status');

  if (wrap) wrap.classList.remove('hidden');
  if (logBox) logBox.textContent = `Memulai download & instalasi PHP ${version}...\n`;
  if (statusEl) statusEl.textContent = `Menginstall PHP ${version}...`;

  const url = `/api/php/install/stream?version=${encodeURIComponent(version)}&extensions=${encodeURIComponent(extensions)}`;
  const es = new EventSource(url);
  phpInstallSource = es;

  es.onmessage = async (event) => {
    try {
      const payload = JSON.parse(event.data || '{}');
      if (payload.text && logBox) {
        logBox.textContent += payload.text;
        logBox.scrollTop = logBox.scrollHeight;
      }
      if (payload.done) {
        es.close();
        phpInstallSource = null;
        if (payload.ok) {
          if (statusEl) statusEl.textContent = `PHP ${version} selesai dipasang`;
          uiToast(`PHP ${version} berhasil didownload & dipasang`, 'success');
        } else {
          if (statusEl) statusEl.textContent = `Instalasi PHP ${version} gagal (kode ${payload.code ?? '?'})`;
          uiToast(`Instalasi PHP ${version} gagal, cek log`, 'error');
        }
        await loadPhpVersions();
        await loadPhpProjects();
      }
    } catch {}
  };

  es.onerror = () => {
    if (phpInstallSource === es) {
      es.close();
      phpInstallSource = null;
      if (statusEl) statusEl.textContent = 'Koneksi stream terputus';
    }
  };
}

function closePhpInstallLog() {
  if (phpInstallSource) {
    try { phpInstallSource.close(); } catch {}
    phpInstallSource = null;
  }
  const wrap = document.getElementById('php-install-log-wrap');
  if (wrap) wrap.classList.add('hidden');
}

async function uninstallPhpVersion(version) {
  if (!(await uiConfirm({
    title: `Hapus PHP ${version}`,
    message: `Hapus paket PHP ${version} beserta PHP-FPM dari server? Pastikan tidak ada projek aktif yang masih menggunakan versi ini.`,
    confirmText: 'Hapus',
    danger: true
  }))) return;

  showLoading(`Menghapus PHP ${version}...`);
  try {
    const res = await fetch('/api/php/uninstall', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus PHP', 'error');
    uiToast(`PHP ${version} berhasil dihapus`, 'success');
    await loadPhpVersions();
    await loadPhpProjects();
  } finally {
    hideLoading();
  }
}

async function phpServiceAction(version, action) {
  showLoading(`Menjalankan ${action} php${version}-fpm...`);
  try {
    const res = await fetch('/api/php/service', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, action })
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      uiToast(data.error || 'Gagal menjalankan aksi service', 'error');
      if (data.details) {
        openFpmDiagModal(version, data.error, data.details);
      }
      await loadPhpVersions();
      return;
    }
    uiToast(`php${version}-fpm berhasil di-${action}`, 'success');
    await loadPhpVersions();
  } finally {
    hideLoading();
  }
}

function openFpmDiagModal(version, errorMsg, details) {
  document.getElementById('php-diag-title').textContent = `Diagnostik php${version}-fpm`;
  document.getElementById('php-diag-error').textContent = errorMsg || '';
  document.getElementById('php-diag-details').textContent = details || 'Tidak ada detail log.';
  document.getElementById('php-diag-modal').classList.add('open');
}

function closeFpmDiagModal() {
  document.getElementById('php-diag-modal').classList.remove('open');
}

async function openFpmDiagModalForVersion(version) {
  showLoading(`Mengambil log php${version}-fpm...`);
  try {
    const res = await fetch(`/api/php/${encodeURIComponent(version)}/fpm-status`);
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengambil log FPM', 'error');
    openFpmDiagModal(version, `Status & log terbaru untuk php${version}-fpm.service`, data.details);
  } finally {
    hideLoading();
  }
}

/* PHP Extensions Modal */
async function openPhpExtensionsModal(version) {
  const modal = document.getElementById('php-ext-modal');
  const titleEl = document.getElementById('php-ext-title');
  const subEl = document.getElementById('php-ext-subtitle');
  const bodyEl = document.getElementById('php-ext-body');
  const searchEl = document.getElementById('php-ext-search');
  const customEl = document.getElementById('php-ext-custom');

  if (titleEl) titleEl.textContent = `Ekstensi PHP ${version}`;
  if (subEl) subEl.textContent = `Memuat daftar ekstensi aktif dan paket php${version}-*...`;
  if (bodyEl) bodyEl.innerHTML = '<div class="text-xs text-[#7E8D9C] py-6 text-center">Memuat ekstensi PHP...</div>';
  if (searchEl) searchEl.value = '';
  if (customEl) customEl.value = '';
  modal.classList.add('open');

  try {
    const res = await fetch(`/api/php/${encodeURIComponent(version)}/extensions`);
    const data = await res.json();
    if (!res.ok || data.error) {
      if (bodyEl) bodyEl.innerHTML = `<div class="text-xs text-[#F07167] py-4">${escapeHtml(data.error || 'Gagal memuat ekstensi')}</div>`;
      return;
    }
    activeExtData = data;
    if (subEl) subEl.textContent = `${data.loadedModules.length} modul aktif (php${version} -m) & ${data.installedPackages.length} paket APT terpasang.`;
    renderPhpExtensionsBody();
  } catch (err) {
    if (bodyEl) bodyEl.innerHTML = `<div class="text-xs text-[#F07167] py-4">${escapeHtml(err.message)}</div>`;
  }
}

function closePhpExtensionsModal() {
  document.getElementById('php-ext-modal').classList.remove('open');
}

function renderPhpExtensionsBody() {
  const bodyEl = document.getElementById('php-ext-body');
  if (!bodyEl || !activeExtData) return;

  const query = (document.getElementById('php-ext-search')?.value || '').trim().toLowerCase();
  const { version, loadedModules, installedExtNames, commonExtensions } = activeExtData;

  const filteredModules = loadedModules.filter(m => !query || m.toLowerCase().includes(query));
  const installedSet = new Set(installedExtNames || []);
  const allPkgNames = Array.from(new Set([...(commonExtensions || []), ...(installedExtNames || [])]))
    .filter(name => !query || name.toLowerCase().includes(query));

  const modulesHtml = filteredModules.length
    ? filteredModules.map(m => `<span class="php-ext-chip"><span class="w-1.5 h-1.5 rounded-full bg-[#3DD6B3]"></span>${escapeHtml(m)}</span>`).join('')
    : '<span class="text-xs text-[#7E8D9C]">Tidak ada modul yang cocok.</span>';

  const pkgRowsHtml = allPkgNames.length
    ? allPkgNames.map(ext => {
        const isInstalled = installedSet.has(ext);
        const isCore = ['cli', 'fpm', 'common'].includes(ext);
        const actionBtn = isInstalled
          ? (isCore
              ? '<span class="badge badge-on">Inti</span>'
              : `<button type="button" onclick="removePhpExtension('${version}', '${escapeJs(ext)}')" class="btn btn-danger btn-sm !py-1 !px-2.5 !text-[11px]">Hapus</button>`)
          : `<button type="button" onclick="installPhpExtension('${version}', '${escapeJs(ext)}')" class="btn btn-primary btn-sm !py-1 !px-2.5 !text-[11px]">Install</button>`;

        return `
          <div class="php-ext-pkg-row">
            <div class="flex items-center gap-2 min-w-0">
              <span class="mono text-xs text-[#E7EDF2]">php${escapeHtml(version)}-${escapeHtml(ext)}</span>
              <span class="badge ${isInstalled ? 'badge-on' : 'badge-off'}">${isInstalled ? 'Terpasang' : 'Belum'}</span>
            </div>
            <div class="shrink-0">${actionBtn}</div>
          </div>`;
      }).join('')
    : '<div class="text-xs text-[#7E8D9C]">Tidak ada paket ekstensi yang cocok.</div>';

  bodyEl.innerHTML = `
    <div>
      <div class="text-xs font-semibold text-[#C9D5E1] mb-2">Modul PHP Aktif (${filteredModules.length})</div>
      <div class="flex flex-wrap gap-1.5 bg-[#0F1419] border border-[#26313C] rounded-lg p-3">${modulesHtml}</div>
    </div>
    <div>
      <div class="text-xs font-semibold text-[#C9D5E1] mb-2">Paket Ekstensi (php${escapeHtml(version)}-*)</div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${pkgRowsHtml}</div>
    </div>`;
}

async function installPhpExtension(version, ext) {
  showLoading(`Menginstall php${version}-${ext}...`);
  try {
    const res = await fetch(`/api/php/${encodeURIComponent(version)}/extensions/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ extension: ext })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || `Gagal menginstall php${version}-${ext}`, 'error');
    uiToast(`Ekstensi php${version}-${ext} berhasil dipasang`, 'success');
    await openPhpExtensionsModal(version);
  } finally {
    hideLoading();
  }
}

async function installCustomPhpExtension() {
  if (!activeExtData) return;
  const input = document.getElementById('php-ext-custom');
  const ext = (input ? input.value : '').trim();
  if (!ext) return uiToast('Masukkan nama ekstensi terlebih dahulu', 'warn');
  await installPhpExtension(activeExtData.version, ext);
}

async function removePhpExtension(version, ext) {
  if (!(await uiConfirm({
    title: `Hapus Ekstensi php${version}-${ext}`,
    message: `Hapus paket php${version}-${ext} dari PHP ${version}?`,
    confirmText: 'Hapus',
    danger: true
  }))) return;

  showLoading(`Menghapus php${version}-${ext}...`);
  try {
    const res = await fetch(`/api/php/${encodeURIComponent(version)}/extensions/remove`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ extension: ext })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || `Gagal menghapus php${version}-${ext}`, 'error');
    uiToast(`Ekstensi php${version}-${ext} dihapus`, 'success');
    await openPhpExtensionsModal(version);
  } finally {
    hideLoading();
  }
}

async function setDefaultCli(version) {
  showLoading(`Mengatur PHP ${version} sebagai CLI default...`);
  try {
    const res = await fetch('/api/php/set-default-cli', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengatur CLI default', 'error');
    uiToast(`PHP ${version} sekarang menjadi CLI default`, 'success');
    await loadPhpVersions();
  } finally {
    hideLoading();
  }
}

/* PHP Projects Management */
async function loadPhpProjects() {
  const res = await fetch('/api/php/projects');
  const data = await res.json();
  const listEl = document.getElementById('php-projects-list');
  if (!listEl) return;

  if (!data.projects || !data.projects.length) {
    listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-4">Belum ada projek PHP terdaftar di Nginx.</div>';
    return;
  }

  const versionList = phpVersionsData.length
    ? phpVersionsData
    : ['8.0', '8.1', '8.2', '8.3', '8.4', '8.5'].map(v => ({ version: v, installed: false }));

  listEl.innerHTML = data.projects.map(proj => {
    const safeName = escapeJs(proj.name);
    const selectId = 'php-proj-ver-' + proj.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const verOptions = versionList.map(v => {
      const sel = v.version === proj.phpVersion ? 'selected' : '';
      const tag = v.installed ? '' : ' (belum terpasang)';
      return `<option value="${v.version}" ${sel}>PHP ${v.version}${tag}</option>`;
    }).join('');

    return `
      <div class="panel-row items-start">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-semibold text-[#E7EDF2] mono text-[13px]">${escapeHtml(proj.name)}</span>
            <span class="badge ${proj.enabled ? 'badge-on' : 'badge-off'}">${proj.enabled ? 'Enabled' : 'Disabled'}</span>
            ${proj.phpVersion ? `<span class="badge badge-on">PHP ${escapeHtml(proj.phpVersion)}</span>` : '<span class="badge badge-warn">PHP Default</span>'}
          </div>
          <div class="text-xs text-[#8B99A7] mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
            <span>Domain: <span class="text-[#C9D5E1] mono">${escapeHtml(proj.domain)}</span></span>
            <span>Port: <span class="text-[#C9D5E1] mono">${escapeHtml(proj.port)}</span></span>
          </div>
          <div class="text-[11px] text-[#718192] mono mt-1 break-all">${escapeHtml(proj.rootPath)}</div>
        </div>
        <div class="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
          <select id="${selectId}" class="input-field !w-auto !py-1.5 !px-2.5 !text-xs mono">${verOptions}</select>
          <button type="button" onclick="changeProjectPhpVersion('${safeName}', '${selectId}')" class="btn btn-primary btn-sm !px-2.5">Ganti Versi</button>
          <button type="button" onclick="togglePhpProject('${safeName}')" class="btn btn-secondary btn-sm !px-2.5">${proj.enabled ? 'Disable' : 'Enable'}</button>
          <button type="button" onclick="deletePhpProject('${safeName}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
        </div>
      </div>`;
  }).join('');
}

async function createPhpProject() {
  const name = document.getElementById('php-proj-name').value.trim();
  const domain = document.getElementById('php-proj-domain').value.trim() || '_';
  const port = document.getElementById('php-proj-port').value.trim() || '80';
  const rootPath = document.getElementById('php-proj-root').value.trim();
  const phpVersion = document.getElementById('php-proj-version').value;

  if (!name || !rootPath || !phpVersion) {
    return uiToast('Nama projek, Folder root, dan Versi PHP wajib diisi', 'warn');
  }

  const verInfo = phpVersionsData.find(v => v.version === phpVersion);
  if (verInfo && !verInfo.installed) {
    const proceed = await uiConfirm({
      title: `PHP ${phpVersion} Belum Terpasang`,
      message: `PHP ${phpVersion} belum terpasang di server. Tetap buat konfigurasi projek sekarang (Anda bisa install PHP ${phpVersion} setelah ini)?`,
      confirmText: 'Tetap Buat'
    });
    if (!proceed) return;
  }

  showLoading('Menyimpan konfigurasi projek PHP...');
  try {
    const res = await fetch('/api/php/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, domain, port, rootPath, phpVersion })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal membuat projek PHP', 'error');
    uiToast(`Projek ${data.name} berhasil dibuat dengan PHP ${phpVersion}`, 'success');
    await loadPhpProjects();
  } finally {
    hideLoading();
  }
}

async function changeProjectPhpVersion(name, selectId) {
  const selectEl = document.getElementById(selectId);
  if (!selectEl) return;
  const phpVersion = selectEl.value;
  showLoading(`Mengganti ${name} ke PHP ${phpVersion}...`);
  try {
    const res = await fetch(`/api/php/projects/${encodeURIComponent(name)}/version`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phpVersion })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengganti versi PHP', 'error');
    uiToast(`${name} sekarang menggunakan PHP ${phpVersion}`, 'success');
    await loadPhpProjects();
  } finally {
    hideLoading();
  }
}

async function togglePhpProject(name) {
  const res = await fetch(`/api/php/projects/${encodeURIComponent(name)}/toggle`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengubah status projek', 'error');
  await loadPhpProjects();
}

async function deletePhpProject(name) {
  if (!(await uiConfirm({
    title: 'Hapus Projek PHP',
    message: `Hapus konfigurasi Nginx "${name}"? File kode di folder project tidak akan dihapus.`,
    confirmText: 'Hapus',
    danger: true
  }))) return;

  const res = await fetch(`/api/php/projects/${encodeURIComponent(name)}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus projek', 'error');
  uiToast(`Konfigurasi ${name} dihapus`, 'success');
  await loadPhpProjects();
}

/* Folder Tree Picker */
function getPhpQuickPins() {
  const fallback = ['/var/www', '/var/www/html', '/opt/yudha-panel'];
  try {
    const raw = localStorage.getItem('yudha_fm_pins');
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? parsed : fallback;
  } catch {
    return fallback;
  }
}

async function fetchPhpTreeDirs(dirPath) {
  const norm = (dirPath || '/').replace(/\/+$/, '') || '/';
  if (phpTreeCache[norm]) return phpTreeCache[norm];
  try {
    const res = await fetch('/api/files/list?path=' + encodeURIComponent(norm));
    const data = await res.json();
    if (!res.ok || data.error) return [];
    const dirs = (data.items || []).filter(i => i.isDirectory).map(i => ({ name: i.name, path: i.path }));
    phpTreeCache[norm] = dirs;
    return dirs;
  } catch {
    return [];
  }
}

async function expandPhpTreeAncestors(targetPath) {
  const norm = (targetPath || '/').replace(/\/+$/, '') || '/';
  const parts = norm.split('/').filter(Boolean);
  phpTreeExpanded.add('/');
  await fetchPhpTreeDirs('/');
  let acc = '';
  for (const part of parts) {
    acc += '/' + part;
    phpTreeExpanded.add(acc);
    await fetchPhpTreeDirs(acc);
  }
}

function renderPhpTreeNodes(parentPath, depth, selectedPath) {
  const dirs = phpTreeCache[parentPath] || [];
  return dirs.map(d => {
    const isExp = phpTreeExpanded.has(d.path);
    const isSel = d.path === selectedPath;
    const safeJs = escapeJs(d.path);
    const padLeft = 8 + depth * 16;
    const arrow = isExp ? '▼' : '▶';
    const childrenHtml = isExp ? renderPhpTreeNodes(d.path, depth + 1, selectedPath) : '';
    return `
      <div>
        <div class="php-tree-row ${isSel ? 'selected' : ''}" style="padding-left:${padLeft}px" onclick="selectPhpTreeNode('${safeJs}')">
          <button type="button" class="php-tree-exp" onclick="event.stopPropagation(); togglePhpTreeNode('${safeJs}')" aria-label="Expand">${arrow}</button>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${isSel ? '#3DD6B3' : '#7FA89A'}" stroke-width="1.7" class="shrink-0"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.8 2H19.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9Z"/></svg>
          <span class="truncate">${escapeHtml(d.name)}</span>
        </div>
        ${childrenHtml}
      </div>`;
  }).join('');
}

function renderPhpTree() {
  const treeEl = document.getElementById('php-tree-list');
  const selInput = document.getElementById('php-tree-selected');
  if (!treeEl) return;
  const selected = (selInput ? selInput.value : '').trim().replace(/\/+$/, '') || '/';
  const rootSel = selected === '/';
  const rootExp = phpTreeExpanded.has('/');
  const childrenHtml = rootExp ? renderPhpTreeNodes('/', 1, selected) : '';
  treeEl.innerHTML = `
    <div>
      <div class="php-tree-row ${rootSel ? 'selected' : ''}" style="padding-left:8px" onclick="selectPhpTreeNode('/')">
        <button type="button" class="php-tree-exp" onclick="event.stopPropagation(); togglePhpTreeNode('/')" aria-label="Expand">${rootExp ? '▼' : '▶'}</button>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3DD6B3" stroke-width="1.7" class="shrink-0"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.8 2H19.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9Z"/></svg>
        <span>/ (root)</span>
      </div>
      ${childrenHtml}
    </div>`;
}

async function togglePhpTreeNode(dirPath) {
  const norm = (dirPath || '/').replace(/\/+$/, '') || '/';
  if (phpTreeExpanded.has(norm)) phpTreeExpanded.delete(norm);
  else {
    phpTreeExpanded.add(norm);
    await fetchPhpTreeDirs(norm);
  }
  renderPhpTree();
}

async function selectPhpTreeNode(dirPath) {
  const selInput = document.getElementById('php-tree-selected');
  if (selInput) selInput.value = dirPath;
  await expandPhpTreeAncestors(dirPath);
  renderPhpTree();
}

async function openPhpFolderModal() {
  const rootInput = document.getElementById('php-proj-root');
  const current = (rootInput && rootInput.value.trim()) ? rootInput.value.trim() : '/var/www';
  const selInput = document.getElementById('php-tree-selected');
  if (selInput) selInput.value = current;

  const quickEl = document.getElementById('php-tree-quick');
  if (quickEl) {
    quickEl.innerHTML = getPhpQuickPins().map(p => `<button type="button" onclick="selectPhpTreeNode('${escapeJs(p)}')" class="php-tree-quick-btn">${escapeHtml(p)}</button>`).join('');
  }

  phpTreeCache = {};
  phpTreeExpanded = new Set(['/']);
  document.getElementById('php-tree-modal').classList.add('open');
  document.getElementById('php-tree-list').innerHTML = '<div class="text-xs text-[#7E8D9C] py-4 text-center">Memuat folder tree...</div>';

  await expandPhpTreeAncestors(current);
  renderPhpTree();
}

function closePhpFolderModal() {
  document.getElementById('php-tree-modal').classList.remove('open');
}

function confirmPhpFolder() {
  const selInput = document.getElementById('php-tree-selected');
  const chosen = (selInput ? selInput.value : '').trim();
  if (!chosen) return uiToast('Folder root wajib dipilih', 'warn');
  const rootInput = document.getElementById('php-proj-root');
  if (rootInput) rootInput.value = chosen;
  closePhpFolderModal();
}

document.addEventListener('DOMContentLoaded', async () => {
  await loadPhpVersions();
  await loadPhpProjects();
});
