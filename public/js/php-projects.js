/* Website - Projek PHP Script */
let phpVersionsData = [];
let phpTreeExpanded = new Set(['/']);
let phpTreeCache = {};
let phpTreeTargetInputId = 'php-proj-root';
let activeProjectDetail = null;
let pdLogTimer = null;

async function loadPhpVersionsForSelect() {
  const res = await fetch('/api/php/versions');
  const data = await res.json();
  if (data.error) return uiToast(data.error, 'error');
  phpVersionsData = data.versions || [];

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

function buildPhpProjectUrl(domain, port) {
  const firstDomain = String(domain || '').trim().split(/\s+/)[0] || '';
  const host = (!firstDomain || firstDomain === '_' || firstDomain === 'localhost')
    ? window.location.hostname
    : firstDomain.replace(/^\*\./, '');
  const p = String(port || '80').trim();
  const proto = p === '443' ? 'https:' : (p === '80' ? 'http:' : window.location.protocol);
  const omitPort = (proto === 'http:' && p === '80') || (proto === 'https:' && p === '443');
  return `${proto}//${host}${omitPort ? '' : ':' + p}/`;
}

function openPhpProjectTab(e, enabled) {
  if (!enabled) {
    e.preventDefault();
    uiToast('Projek sedang nonaktif (Disabled). Klik Enable terlebih dahulu.', 'warn');
    return false;
  }
  return true;
}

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
    const projectUrl = buildPhpProjectUrl(proj.domain, proj.port);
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
          <a href="${escapeHtml(projectUrl)}" target="_blank" rel="noopener noreferrer" onclick="return openPhpProjectTab(event, ${proj.enabled ? 'true' : 'false'})" class="btn btn-secondary btn-sm !px-2.5" title="Buka ${escapeHtml(projectUrl)}">
            <span>Buka</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/></svg>
          </a>
          <button type="button" onclick="openProjectDetail('${safeName}')" class="btn btn-secondary btn-sm !px-2.5">Detail &amp; Pengaturan</button>
          <select id="${selectId}" class="input-field !w-auto !py-1.5 !px-2.5 !text-xs mono">${verOptions}</select>
          <button type="button" onclick="changeProjectPhpVersion('${safeName}', '${selectId}')" class="btn btn-primary btn-sm !px-2.5">Ganti Versi</button>
          <button type="button" onclick="togglePhpProject('${safeName}')" class="btn btn-ghost btn-sm !px-2.5">${proj.enabled ? 'Disable' : 'Enable'}</button>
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
      message: `PHP ${phpVersion} belum terpasang di server. Tetap buat konfigurasi projek sekarang (Anda bisa install PHP ${phpVersion} di menu PHP Manager setelah ini)?`,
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

/* ==================== Project Detail View ==================== */
function switchPdTab(tab) {
  document.querySelectorAll('.pd-panel').forEach(el => el.classList.add('hidden'));
  const panel = document.getElementById(`pd-panel-${tab}`);
  if (panel) panel.classList.remove('hidden');

  document.querySelectorAll('.pd-tab-btn').forEach(btn => {
    const active = btn.getAttribute('data-pd-tab') === tab;
    btn.className = `pd-tab-btn btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`;
  });

  if (tab === 'db') loadDetailDatabases();
  if (tab === 'tools') loadDetailLogs();
  else stopDetailLogAutoRefresh();
}

async function openProjectDetail(name, updateUrl = true) {
  showLoading(`Memuat detail ${name}...`);
  try {
    const res = await fetch(`/api/php/projects/${encodeURIComponent(name)}/detail`);
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal memuat detail projek', 'error');

    activeProjectDetail = data;
    if (updateUrl) {
      const url = new URL(window.location.href);
      url.searchParams.set('project', name);
      window.history.pushState({ project: name }, '', url.toString());
    }

    document.getElementById('php-projects-overview').classList.add('hidden');
    document.getElementById('php-project-detail').classList.remove('hidden');

    document.getElementById('pd-title').textContent = data.name;
    document.getElementById('pd-subtitle').textContent = `${data.baseDir} (DocumentRoot: ${data.rootPath})`;

    const statusBadge = document.getElementById('pd-status-badge');
    statusBadge.textContent = data.enabled ? 'Enabled' : 'Disabled';
    statusBadge.className = `badge ${data.enabled ? 'badge-on' : 'badge-off'}`;

    const phpBadge = document.getElementById('pd-php-badge');
    phpBadge.textContent = data.phpVersion ? `PHP ${data.phpVersion}` : 'PHP Default';
    phpBadge.className = `badge ${data.phpVersion ? 'badge-on' : 'badge-warn'}`;

    const openBtn = document.getElementById('pd-open-btn');
    const projUrl = buildPhpProjectUrl(data.domain, data.port);
    openBtn.href = projUrl;
    openBtn.onclick = (e) => openPhpProjectTab(e, data.enabled);

    document.getElementById('pd-fm-btn').href = `/files?path=${encodeURIComponent(data.baseDir)}`;
    document.getElementById('pd-term-btn').href = `/terminal?cwd=${encodeURIComponent(data.baseDir)}`;
    document.getElementById('pd-toggle-btn').textContent = data.enabled ? 'Disable' : 'Enable';

    // Tab PHP & FPM
    const verSelect = document.getElementById('pd-php-version');
    const versionList = phpVersionsData.length
      ? phpVersionsData
      : ['8.0', '8.1', '8.2', '8.3', '8.4', '8.5'].map(v => ({ version: v, installed: false }));
    verSelect.innerHTML = versionList.map(v => {
      const sel = v.version === data.phpVersion ? 'selected' : '';
      const tag = v.installed ? '' : ' (belum terpasang)';
      return `<option value="${v.version}" ${sel}>PHP ${v.version}${tag}</option>`;
    }).join('');

    const fpmBadge = document.getElementById('pd-fpm-badge');
    fpmBadge.textContent = data.fpmStatus || 'unknown';
    fpmBadge.className = `badge ${data.fpmStatus === 'active' ? 'badge-on' : 'badge-warn'}`;

    document.getElementById('pd-ini-path').textContent = data.iniPath || 'Pilih versi PHP untuk mengedit php.ini';
    const ini = data.phpIni || {};
    document.getElementById('pd-ini-upload').value = ini.upload_max_filesize || '2M';
    document.getElementById('pd-ini-post').value = ini.post_max_size || '8M';
    document.getElementById('pd-ini-memory').value = ini.memory_limit || '128M';
    document.getElementById('pd-ini-timeout').value = ini.max_execution_time || '30';
    document.getElementById('pd-ini-errors').value = /^on|1|true$/i.test(ini.display_errors || '') ? 'On' : 'Off';

    // Tab Nginx
    document.getElementById('pd-ng-domain').value = data.domain || '_';
    document.getElementById('pd-ng-port').value = data.port || '80';
    document.getElementById('pd-ng-body').value = data.clientMaxBodySize || '100M';
    document.getElementById('pd-ng-root').value = data.rootPath || '/var/www';
    document.getElementById('pd-ng-raw').value = data.rawConfig || '';

    // Tab .env
    document.getElementById('pd-env-path').textContent = data.env?.path + (data.env?.exists ? '' : ' (belum ada - akan dibuat saat disimpan)');
    document.getElementById('pd-env-content').value = data.env?.content || '';
    loadPhpProjectNote(data.name);
  } finally {
    hideLoading();
  }
}

function closeProjectDetail(updateUrl = true) {
  stopDetailLogAutoRefresh();
  activeProjectDetail = null;
  document.getElementById('php-project-detail').classList.add('hidden');
  document.getElementById('php-projects-overview').classList.remove('hidden');
  if (updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.delete('project');
    window.history.pushState({}, '', url.toString());
  }
  loadPhpProjects();
}

async function toggleCurrentProject() {
  if (!activeProjectDetail) return;
  await togglePhpProject(activeProjectDetail.name);
  await openProjectDetail(activeProjectDetail.name, false);
}

async function saveDetailPhpVersion() {
  if (!activeProjectDetail) return;
  const phpVersion = document.getElementById('pd-php-version').value;
  showLoading(`Mengganti versi ke PHP ${phpVersion}...`);
  try {
    const res = await fetch(`/api/php/projects/${encodeURIComponent(activeProjectDetail.name)}/version`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phpVersion })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengganti versi PHP', 'error');
    uiToast(`Projek sekarang menggunakan PHP ${phpVersion}`, 'success');
    await openProjectDetail(activeProjectDetail.name, false);
  } finally {
    hideLoading();
  }
}

async function detailFpmAction(action) {
  if (!activeProjectDetail || !activeProjectDetail.phpVersion) {
    return uiToast('Versi PHP projek belum terdeteksi', 'warn');
  }
  const version = activeProjectDetail.phpVersion;
  showLoading(`Menjalankan ${action} php${version}-fpm...`);
  try {
    const res = await fetch('/api/php/service', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, action })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menjalankan aksi FPM', 'error');
    uiToast(`php${version}-fpm berhasil di-${action}`, 'success');
    await openProjectDetail(activeProjectDetail.name, false);
  } finally {
    hideLoading();
  }
}

async function installDetailPhpExt() {
  if (!activeProjectDetail || !activeProjectDetail.phpVersion) {
    return uiToast('Versi PHP projek belum terdeteksi', 'warn');
  }
  const extension = document.getElementById('pd-ext-input').value.trim();
  if (!extension) return uiToast('Masukkan nama ekstensi PHP', 'warn');
  const version = activeProjectDetail.phpVersion;
  showLoading(`Menginstall ekstensi ${extension} untuk PHP ${version}...`);
  try {
    const res = await fetch(`/api/php/${encodeURIComponent(version)}/extensions/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ extension })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menginstall ekstensi', 'error');
    uiToast(`Ekstensi ${data.installed} terpasang`, 'success');
    document.getElementById('pd-ext-input').value = '';
  } finally {
    hideLoading();
  }
}

async function saveDetailPhpIni() {
  if (!activeProjectDetail || !activeProjectDetail.phpVersion) {
    return uiToast('Versi PHP projek belum terdeteksi', 'warn');
  }
  showLoading('Menyimpan php.ini & restart PHP-FPM...');
  try {
    const res = await fetch(`/api/php/projects/${encodeURIComponent(activeProjectDetail.name)}/php-ini`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: activeProjectDetail.phpVersion,
        upload_max_filesize: document.getElementById('pd-ini-upload').value,
        post_max_size: document.getElementById('pd-ini-post').value,
        memory_limit: document.getElementById('pd-ini-memory').value,
        max_execution_time: document.getElementById('pd-ini-timeout').value,
        display_errors: document.getElementById('pd-ini-errors').value
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan php.ini', 'error');
    uiToast('php.ini diperbarui & PHP-FPM direstart', 'success');
    await openProjectDetail(activeProjectDetail.name, false);
  } finally {
    hideLoading();
  }
}

async function saveDetailNginxForm() {
  if (!activeProjectDetail) return;
  showLoading('Menerapkan konfigurasi Nginx...');
  try {
    const res = await fetch(`/api/php/projects/${encodeURIComponent(activeProjectDetail.name)}/nginx`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        domain: document.getElementById('pd-ng-domain').value,
        port: document.getElementById('pd-ng-port').value,
        clientMaxBodySize: document.getElementById('pd-ng-body').value,
        rootPath: document.getElementById('pd-ng-root').value,
        phpVersion: document.getElementById('pd-php-version').value
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan Nginx config', 'error');
    uiToast('Konfigurasi Nginx disimpan & direload', 'success');
    await openProjectDetail(activeProjectDetail.name, false);
  } finally {
    hideLoading();
  }
}

async function saveDetailNginxRaw() {
  if (!activeProjectDetail) return;
  showLoading('Menguji & menerapkan raw config Nginx...');
  try {
    const res = await fetch(`/api/php/projects/${encodeURIComponent(activeProjectDetail.name)}/nginx`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawConfig: document.getElementById('pd-ng-raw').value })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Konfigurasi Nginx tidak valid', 'error');
    uiToast('Konfigurasi Nginx disimpan & direload', 'success');
    await openProjectDetail(activeProjectDetail.name, false);
  } finally {
    hideLoading();
  }
}

async function loadDetailDatabases() {
  const listEl = document.getElementById('pd-db-list');
  if (!listEl) return;
  listEl.innerHTML = '<span class="text-[#7E8D9C]">Memuat...</span>';
  try {
    const res = await fetch('/api/mariadb/overview');
    const data = await res.json();
    if (!res.ok || data.error) {
      listEl.innerHTML = `<span class="text-[#F07167]">${escapeHtml(data.error || 'Gagal terhubung ke MariaDB')}</span>`;
      return;
    }
    const dbs = data.databases || [];
    listEl.innerHTML = dbs.length
      ? dbs.map(d => `<span class="badge badge-on mono">${escapeHtml(d)}</span>`).join('')
      : '<span class="text-[#7E8D9C]">Belum ada database.</span>';
  } catch {
    listEl.innerHTML = '<span class="text-[#F07167]">MariaDB tidak merespons</span>';
  }
}

async function createDetailDatabase() {
  const dbName = document.getElementById('pd-db-name').value.trim();
  const username = document.getElementById('pd-db-user').value.trim();
  const password = document.getElementById('pd-db-pass').value;
  if (!dbName) return uiToast('Nama database wajib diisi', 'warn');

  showLoading('Membuat database...');
  try {
    const resDb = await fetch('/api/mariadb/databases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dbName })
    });
    const d1 = await resDb.json();
    if (!resDb.ok || d1.error) return uiToast(d1.error || 'Gagal membuat database', 'error');

    if (username) {
      if (!password) return uiToast('Database dibuat, namun password user wajib diisi untuk membuat user baru', 'warn');
      const resUser = await fetch('/api/mariadb/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, host: '%', dbName })
      });
      const d2 = await resUser.json();
      if (!resUser.ok || d2.error) return uiToast(d2.error || 'Database dibuat, gagal membuat user', 'error');
    }

    uiToast(`Database ${dbName}${username ? ` & user ${username}` : ''} berhasil dibuat`, 'success');
    await loadDetailDatabases();
  } finally {
    hideLoading();
  }
}

async function saveDetailEnv() {
  if (!activeProjectDetail) return;
  showLoading('Menyimpan file .env...');
  try {
    const res = await fetch(`/api/php/projects/${encodeURIComponent(activeProjectDetail.name)}/env`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: document.getElementById('pd-env-content').value })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan .env', 'error');
    uiToast('.env berhasil disimpan', 'success');
    document.getElementById('pd-env-path').textContent = data.path;
  } finally {
    hideLoading();
  }
}

async function fixDetailPermissions() {
  if (!activeProjectDetail) return;
  showLoading('Mengatur permission www-data...');
  try {
    const res = await fetch(`/api/php/projects/${encodeURIComponent(activeProjectDetail.name)}/fix-permissions`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengatur permission', 'error');
    uiToast(`Permission www-data diterapkan pada ${data.baseDir}`, 'success');
  } finally {
    hideLoading();
  }
}

async function runDetailCmd(command) {
  if (!activeProjectDetail) return;
  const outEl = document.getElementById('pd-cmd-output');
  if (outEl) outEl.textContent = `$ ${command}\nMenjalankan...\n`;
  showLoading(`Menjalankan ${command}...`);
  try {
    const res = await fetch(`/api/php/projects/${encodeURIComponent(activeProjectDetail.name)}/run-cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command })
    });
    const data = await res.json();
    if (outEl) outEl.textContent = `$ ${command}\n\n${data.output || data.error || ''}`;
    if (!res.ok || data.error) return uiToast(data.error || 'Perintah gagal', 'error');
    uiToast(data.ok ? 'Perintah selesai' : 'Perintah selesai dengan error', data.ok ? 'success' : 'warn');
  } finally {
    hideLoading();
  }
}

function runDetailCustomCmd() {
  const cmd = document.getElementById('pd-custom-cmd').value.trim();
  if (!cmd) return uiToast('Masukkan perintah terlebih dahulu', 'warn');
  runDetailCmd(cmd);
}

async function loadDetailLogs() {
  if (!activeProjectDetail) return;
  const res = await fetch(`/api/php/projects/${encodeURIComponent(activeProjectDetail.name)}/logs`);
  const data = await res.json();

  document.getElementById('pd-access-log-file').textContent = data.accessLogFile || '/var/log/nginx/access.log';
  const accEl = document.getElementById('pd-access-logs');
  accEl.textContent = data.accessLogs || 'Belum ada log proses / access.';
  accEl.scrollTop = accEl.scrollHeight;

  document.getElementById('pd-fpm-log-label').textContent = data.fpmUnit ? `Service ${data.fpmUnit}` : 'Service PHP-FPM';
  const fpmEl = document.getElementById('pd-fpm-logs');
  fpmEl.textContent = data.fpmLogs || 'Belum ada log PHP-FPM.';
  fpmEl.scrollTop = fpmEl.scrollHeight;

  document.getElementById('pd-log-file').textContent = data.errorLogFile || '/var/log/nginx/error.log';
  const errEl = document.getElementById('pd-nginx-logs');
  errEl.textContent = data.errorLogs || 'Belum ada log error Nginx.';
  errEl.scrollTop = errEl.scrollHeight;

  const appLabel = document.getElementById('pd-app-log-file');
  const appEl = document.getElementById('pd-app-logs');
  if (data.appLogFile) {
    appLabel.textContent = data.appLogFile;
    appEl.textContent = data.appLogs || 'File log aplikasi masih kosong.';
    appEl.scrollTop = appEl.scrollHeight;
  } else {
    appLabel.textContent = 'Log Error Aplikasi';
    appEl.textContent = 'Tidak ada file log aplikasi (storage/logs/laravel.log atau error_log).';
  }
}

function stopDetailLogAutoRefresh() {
  if (pdLogTimer) {
    clearInterval(pdLogTimer);
    pdLogTimer = null;
  }
  const cb = document.getElementById('pd-log-autorefresh');
  if (cb) cb.checked = false;
}

function toggleDetailLogAutoRefresh() {
  const cb = document.getElementById('pd-log-autorefresh');
  if (cb && cb.checked) {
    if (pdLogTimer) clearInterval(pdLogTimer);
    loadDetailLogs();
    pdLogTimer = setInterval(loadDetailLogs, 3000);
  } else {
    stopDetailLogAutoRefresh();
  }
}

/* ==================== Folder Tree Picker ==================== */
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

async function openPhpFolderModal(targetInputId = 'php-proj-root') {
  phpTreeTargetInputId = targetInputId;
  const rootInput = document.getElementById(phpTreeTargetInputId);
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
  const rootInput = document.getElementById(phpTreeTargetInputId);
  if (rootInput) rootInput.value = chosen;
  closePhpFolderModal();
}

async function loadPhpProjectPage() {
  await loadPhpVersionsForSelect();
  await loadPhpProjects();
  const params = new URLSearchParams(window.location.search);
  const projName = params.get('project');
  if (projName) {
    await openProjectDetail(projName, false);
  }
}

window.addEventListener('popstate', () => {
  const params = new URLSearchParams(window.location.search);
  const projName = params.get('project');
  if (projName) openProjectDetail(projName, false);
  else closeProjectDetail(false);
});

document.addEventListener('DOMContentLoaded', loadPhpProjectPage);

async function loadPhpProjectNote(name) {
  const el = document.getElementById('pd-project-note');
  if (!el || !name) return;
  el.value = '';
  try {
    const res = await fetch('/api/settings/project-notes?key=' + encodeURIComponent('php:' + name));
    const data = await res.json();
    el.value = data.note || '';
  } catch {}
}

async function savePhpProjectNote() {
  if (!activeProjectDetail) return;
  const note = document.getElementById('pd-project-note')?.value || '';
  const res = await fetch('/api/settings/project-notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'php:' + activeProjectDetail.name, note })
  });
  if (res.ok) uiToast('Catatan projek disimpan', 'success');
  else uiToast('Gagal menyimpan catatan', 'error');
}
