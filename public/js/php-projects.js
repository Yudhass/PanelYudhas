/* Website - Projek PHP Script */
let phpVersionsData = [];
let phpTreeExpanded = new Set(['/']);
let phpTreeCache = {};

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

async function loadPhpProjectPage() {
  await loadPhpVersionsForSelect();
  await loadPhpProjects();
}

document.addEventListener('DOMContentLoaded', loadPhpProjectPage);
