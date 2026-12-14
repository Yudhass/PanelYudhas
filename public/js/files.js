/* File Manager Route Script */
let currentParentPath = '/var';
let currentOpenFile = '';

let fmTerm = null;
let fmFitAddon = null;
let fmSocket = null;
let fmTerminalOpen = false;
let fmTerminalCwd = '';

let moveSourcePaths = [];
let moveModalMode = 'move';
let currentDirItems = [];
let moveTreeExpanded = new Set(['/']);
let moveTreeCache = {};

const aceEditor = ace.edit('ace-editor');
aceEditor.setTheme('ace/theme/tomorrow_night');
aceEditor.session.setMode('ace/mode/javascript');
aceEditor.setOptions({ fontSize: '13px', showPrintMargin: false, useSoftTabs: true, tabSize: 2 });
aceEditor.commands.addCommand({
  name: 'saveFile',
  bindKey: { win: 'Ctrl-S', mac: 'Command-S' },
  exec: () => saveEditedFile()
});

function formatShortDate(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }) + ' ' +
      d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '';
  }
}

function formatSize(bytes) {
  if (bytes === 0 || bytes === undefined || bytes === null) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(1)) + ' ' + units[i];
}

let lastNormalDirPath = '/var/www';
let currentTrashDir = '/var/backups/yudhapanel/.trash';
let currentTrashItems = [];

function isTrashPath(dirPath) {
  const clean = String(dirPath || '').trim().replace(/\/+$/, '');
  return clean === 'trash:' || clean === 'trash://' || clean === currentTrashDir || clean === `${currentTrashDir}/files`;
}

async function loadFiles(dirPath) {
  if (isTrashPath(dirPath)) {
    return loadTrashView();
  }
  const trashBar = document.getElementById('fm-trash-bar');
  if (trashBar) trashBar.classList.add('hidden');

  const res = await fetch('/api/files/list?path=' + encodeURIComponent(dirPath));
  const data = await res.json();
  if (data.error) return uiToast(data.error, 'error');

  lastNormalDirPath = data.currentPath;
  document.getElementById('fm-current-path').value = data.currentPath;
  currentParentPath = data.parentPath;
  renderPins(data.currentPath);
  try {
    const u = new URL(window.location.href);
    u.searchParams.set('path', data.currentPath);
    window.history.replaceState(null, '', u.toString());
  } catch {}

  currentDirItems = Array.isArray(data.items) ? data.items : [];
  applyFileFilterAndSort();
}

function applyFileFilterAndSort() {
  const listEl = document.getElementById('fm-list');
  if (!listEl) return;
  const curPathVal = document.getElementById('fm-current-path')?.value || '';
  if (isTrashPath(curPathVal)) {
    renderTrashItemsInList();
    return;
  }
  const query = (document.getElementById('fm-search-input')?.value || '').trim().toLowerCase();
  const sortMode = document.getElementById('fm-sort-select')?.value || 'name-asc';

  let items = currentDirItems.filter(item => !query || item.name.toLowerCase().includes(query));
  items.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return Number(b.isDirectory) - Number(a.isDirectory);
    if (sortMode === 'name-desc') return b.name.localeCompare(a.name);
    if (sortMode === 'size-desc') return (b.size || 0) - (a.size || 0);
    if (sortMode === 'size-asc') return (a.size || 0) - (b.size || 0);
    if (sortMode === 'date-desc') return new Date(b.mtime || 0) - new Date(a.mtime || 0);
    if (sortMode === 'date-asc') return new Date(a.mtime || 0) - new Date(b.mtime || 0);
    return a.name.localeCompare(b.name);
  });

  if (!items.length) {
    listEl.innerHTML = `<div class="text-sm text-[#7E8D9C] py-6 text-center">${query ? 'Tidak ada berkas yang cocok dengan pencarian.' : 'Folder ini kosong.'}</div>`;
    updateSelectionBar();
    return;
  }

  listEl.innerHTML = items.map(item => {
    const safePath = escapeJs(item.path);
    const safeName = escapeHtml(item.name);
    const icon = item.isDirectory
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3DD6B3" stroke-width="1.6"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.8 2H19.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9Z"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9AA8B6" stroke-width="1.6"><path d="M7 3.75h6.2L18 8.6v11.65H7z"/><path d="M13 3.75V8.8h5"/></svg>';
    const metaParts = [item.isDirectory ? 'Folder' : formatSize(item.size)];
    if (item.mtime) metaParts.push(formatShortDate(item.mtime));
    if (item.mode) metaParts.push(item.mode);
    const meta = metaParts.filter(Boolean).join(' • ');
    const openAction = item.isDirectory ? `loadFiles('${safePath}')` : `openFileInEditor('${safePath}')`;
    const unzipBtn = item.name.endsWith('.zip')
      ? `<button onclick="extractZip('${safePath}')" class="fm-icon-btn warn" title="Unzip" aria-label="Unzip"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4"/></svg></button>`
      : '';
    const zipBtn = `<button onclick="compressItem('${safePath}')" class="fm-icon-btn" title="Compress ke ZIP" aria-label="Zip"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 4h16v16H4z"/><path d="M12 4v16M10 8h4M10 12h4M10 16h4"/></svg></button>`;
    const dlBtn = !item.isDirectory
      ? `<a href="/api/files/download?path=${encodeURIComponent(item.path)}" class="fm-icon-btn" title="Unduh" aria-label="Unduh"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg></a>`
      : '';
    const renameBtn = `<button onclick="renameItem('${safePath}')" class="fm-icon-btn" title="Ganti nama" aria-label="Ganti nama"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>`;
    const deleteBtn = `<button onclick="deleteItem('${safePath}')" class="fm-icon-btn danger" title="Hapus" aria-label="Hapus"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg></button>`;
    return `
      <div class="fm-row ${!item.isDirectory && item.path === currentOpenFile ? 'active' : ''}" data-path="${escapeHtml(item.path)}">
        <input type="checkbox" class="fm-cb fm-select-cb" data-path="${escapeHtml(item.path)}" data-dir="${item.isDirectory ? '1' : '0'}" onchange="updateSelectionBar()" aria-label="Pilih ${safeName}">
        <button onclick="${openAction}" class="fm-item-btn">
          <span class="shrink-0">${icon}</span>
          <span class="fm-item-info">
            <span class="fm-item-name ${item.isDirectory ? 'text-[#DDEFE9]' : 'text-[#D7E2EC]'}">${safeName}</span>
            <span class="fm-item-meta">${meta}</span>
          </span>
        </button>
        <div class="fm-actions">
          ${unzipBtn}
          ${zipBtn}
          ${dlBtn}
          ${renameBtn}
          ${deleteBtn}
        </div>
      </div>`;
  }).join('');
  updateSelectionBar();
}

function updateSelectionBar() {
  const cbs = Array.from(document.querySelectorAll('.fm-select-cb'));
  const checked = cbs.filter(cb => cb.checked);
  const bar = document.getElementById('fm-bulk-bar');
  const countEl = document.getElementById('fm-bulk-count');
  const selectAll = document.getElementById('fm-select-all');

  cbs.forEach(cb => {
    const row = cb.closest('.fm-row');
    if (row) row.classList.toggle('selected', cb.checked);
  });

  if (selectAll) {
    selectAll.checked = cbs.length > 0 && checked.length === cbs.length;
    selectAll.indeterminate = checked.length > 0 && checked.length < cbs.length;
  }

  if (!bar) return;
  if (!checked.length) {
    bar.classList.add('hidden');
    return;
  }

  const folderCount = checked.filter(cb => cb.dataset.dir === '1').length;
  const fileCount = checked.length - folderCount;
  const parts = [];
  if (folderCount) parts.push(`${folderCount} folder`);
  if (fileCount) parts.push(`${fileCount} file`);
  if (countEl) countEl.textContent = `${checked.length} dipilih (${parts.join(', ')})`;
  bar.classList.remove('hidden');
}

function toggleSelectAllFiles(checked) {
  document.querySelectorAll('.fm-select-cb').forEach(cb => { cb.checked = checked; });
  updateSelectionBar();
}

function clearFileSelection() {
  toggleSelectAllFiles(false);
}

/* Folder Tree Picker for Moving Selected Items */
async function fetchTreeDirs(dirPath) {
  const norm = (dirPath || '/').replace(/\/+$/, '') || '/';
  if (moveTreeCache[norm]) return moveTreeCache[norm];
  try {
    const res = await fetch('/api/files/list?path=' + encodeURIComponent(norm));
    const data = await res.json();
    if (!res.ok || data.error) return [];
    const dirs = (data.items || []).filter(i => i.isDirectory).map(i => ({
      name: i.name,
      path: i.path
    }));
    moveTreeCache[norm] = dirs;
    return dirs;
  } catch {
    return [];
  }
}

function isMoveDisabledTarget(dirPath) {
  return moveSourcePaths.some(src => dirPath === src || dirPath.startsWith(src + '/'));
}

async function expandAncestorsForTree(targetPath) {
  const norm = (targetPath || '/').replace(/\/+$/, '') || '/';
  const parts = norm.split('/').filter(Boolean);
  moveTreeExpanded.add('/');
  await fetchTreeDirs('/');
  let acc = '';
  for (const part of parts) {
    acc += '/' + part;
    moveTreeExpanded.add(acc);
    await fetchTreeDirs(acc);
  }
}

function renderMoveTreeNodes(parentPath, depth, selectedPath) {
  const dirs = moveTreeCache[parentPath] || [];
  return dirs.map(d => {
    const isExp = moveTreeExpanded.has(d.path);
    const isSel = d.path === selectedPath;
    const disabled = isMoveDisabledTarget(d.path);
    const safeJs = escapeJs(d.path);
    const padLeft = 8 + depth * 16;
    const arrow = isExp ? '▼' : '▶';
    const childrenHtml = isExp ? renderMoveTreeNodes(d.path, depth + 1, selectedPath) : '';
    return `
      <div>
        <div class="fm-tree-row ${isSel ? 'selected' : ''} ${disabled ? 'disabled' : ''}" style="padding-left:${padLeft}px" onclick="${disabled ? '' : `selectMoveTarget('${safeJs}')`}">
          <button type="button" class="fm-tree-exp" onclick="event.stopPropagation(); toggleMoveTreeNode('${safeJs}')" aria-label="Expand">${arrow}</button>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${isSel ? '#3DD6B3' : '#7FA89A'}" stroke-width="1.7" class="shrink-0"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.8 2H19.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9Z"/></svg>
          <span class="truncate">${escapeHtml(d.name)}</span>
        </div>
        ${childrenHtml}
      </div>`;
  }).join('');
}

function renderMoveTree() {
  const treeEl = document.getElementById('fm-move-tree');
  const destInput = document.getElementById('fm-move-dest');
  if (!treeEl) return;
  const selected = (destInput ? destInput.value : '').trim().replace(/\/+$/, '') || '/';
  const rootSel = selected === '/';
  const rootExp = moveTreeExpanded.has('/');
  const childrenHtml = rootExp ? renderMoveTreeNodes('/', 1, selected) : '';
  treeEl.innerHTML = `
    <div>
      <div class="fm-tree-row ${rootSel ? 'selected' : ''}" style="padding-left:8px" onclick="selectMoveTarget('/')">
        <button type="button" class="fm-tree-exp" onclick="event.stopPropagation(); toggleMoveTreeNode('/')" aria-label="Expand">${rootExp ? '▼' : '▶'}</button>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3DD6B3" stroke-width="1.7" class="shrink-0"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.8 2H19.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9Z"/></svg>
        <span>/ (root)</span>
      </div>
      ${childrenHtml}
    </div>`;
}

async function toggleMoveTreeNode(dirPath) {
  const norm = (dirPath || '/').replace(/\/+$/, '') || '/';
  if (moveTreeExpanded.has(norm)) {
    moveTreeExpanded.delete(norm);
  } else {
    moveTreeExpanded.add(norm);
    await fetchTreeDirs(norm);
  }
  renderMoveTree();
}

async function selectMoveTarget(dirPath) {
  if (isMoveDisabledTarget(dirPath)) return;
  const destInput = document.getElementById('fm-move-dest');
  if (destInput) destInput.value = dirPath;
  await expandAncestorsForTree(dirPath);
  renderMoveTree();
}

async function createSubfolderInMoveTree() {
  const destInput = document.getElementById('fm-move-dest');
  const base = (destInput ? destInput.value : '/var/www').trim() || '/var/www';
  const name = await uiPrompt({
    title: 'Buat Folder Tujuan Baru',
    message: `Folder baru akan dibuat di dalam ${base}:`,
    placeholder: 'contoh: backup',
    confirmText: 'Buat'
  });
  if (!name) return;
  const newPath = base.replace(/\/+$/, '') + '/' + name.trim();
  const res = await fetch('/api/files/mkdir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetPath: newPath })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) return uiToast(data.error || 'Gagal membuat folder', 'error');

  delete moveTreeCache[base.replace(/\/+$/, '') || '/'];
  await selectMoveTarget(newPath);
}

async function moveSelectedItems(mode = 'move') {
  const checked = Array.from(document.querySelectorAll('.fm-select-cb:checked'));
  if (!checked.length) return;

  moveModalMode = mode === 'copy' ? 'copy' : 'move';
  moveSourcePaths = checked.map(cb => cb.dataset.path);
  const currentDir = document.getElementById('fm-current-path').value || '/var/www';
  const defaultDest = moveModalMode === 'copy' ? currentDir : (currentParentPath || currentDir);

  const titleEl = document.getElementById('fm-move-title');
  if (titleEl) titleEl.textContent = moveModalMode === 'copy' ? 'Salin Berkas Terpilih' : 'Pindahkan Berkas Terpilih';
  const confirmBtn = document.getElementById('fm-move-confirm-btn');
  if (confirmBtn) confirmBtn.textContent = moveModalMode === 'copy' ? 'Salin ke Sini' : 'Pindahkan ke Sini';

  const subtitle = document.getElementById('fm-move-subtitle');
  if (subtitle) {
    subtitle.textContent = moveModalMode === 'copy'
      ? `Pilih folder tujuan untuk menyalin ${moveSourcePaths.length} item terpilih (jika di folder sama akan dibuat salinan):`
      : `Pilih folder tujuan untuk memindahkan ${moveSourcePaths.length} item terpilih:`;
  }

  const destInput = document.getElementById('fm-move-dest');
  if (destInput) destInput.value = defaultDest;

  const quickEl = document.getElementById('fm-move-quick');
  if (quickEl) {
    const quickPaths = Array.from(new Set([currentParentPath, ...getPinnedPaths()].filter(Boolean)));
    quickEl.innerHTML = quickPaths.map(p => `<button type="button" onclick="selectMoveTarget('${escapeJs(p)}')" class="fm-move-quick-btn">${escapeHtml(p)}</button>`).join('');
  }

  moveTreeCache = {};
  moveTreeExpanded = new Set(['/']);
  document.getElementById('fm-move-modal').classList.add('open');
  document.getElementById('fm-move-tree').innerHTML = '<div class="text-xs text-[#7E8D9C] py-4 text-center">Memuat folder tree...</div>';

  await expandAncestorsForTree(currentDir);
  renderMoveTree();
}

function closeMoveModal() {
  document.getElementById('fm-move-modal').classList.remove('open');
}

async function confirmMoveSelected() {
  const destInput = document.getElementById('fm-move-dest');
  const currentDir = document.getElementById('fm-current-path').value || '/var/www';
  const targetDir = (destInput ? destInput.value : '').trim();

  if (!targetDir) return uiToast('Folder tujuan wajib diisi', 'warn');
  if (moveModalMode === 'move' && targetDir.replace(/\/+$/, '') === currentDir.replace(/\/+$/, '')) {
    return uiToast('Folder tujuan sama dengan direktori saat ini', 'warn');
  }

  closeMoveModal();
  const isCopy = moveModalMode === 'copy';
  showLoading(isCopy ? 'Menyalin berkas terpilih...' : 'Memindahkan berkas terpilih...');
  try {
    const res = await fetch(isCopy ? '/api/files/copy' : '/api/files/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourcePaths: moveSourcePaths, destDir: targetDir })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || (isCopy ? 'Gagal menyalin berkas' : 'Gagal memindahkan berkas'), 'error');

    if (!isCopy && currentOpenFile && moveSourcePaths.some(p => currentOpenFile === p || currentOpenFile.startsWith(p + '/'))) {
      currentOpenFile = '';
      document.getElementById('editor-file-label').textContent = 'Pilih file untuk diedit...';
      aceEditor.setValue('', -1);
    }

    const cnt = isCopy ? (data.copiedCount || moveSourcePaths.length) : (data.movedCount || moveSourcePaths.length);
    uiToast(`${cnt} item ${isCopy ? 'disalin' : 'dipindahkan'} ke ${targetDir}`, 'success');
    await loadFiles(currentDir);
  } finally {
    hideLoading();
  }
}


async function downloadSelectedZip() {
  const checked = Array.from(document.querySelectorAll('.fm-select-cb:checked'));
  if (!checked.length) return;
  const targetPaths = checked.map(cb => cb.dataset.path);

  showLoading('Menyiapkan unduhan ZIP...');
  try {
    const res = await fetch('/api/files/download-zip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPaths })
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      return uiToast(errData.error || 'Gagal mengunduh ZIP', 'error');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const firstBase = targetPaths[0].split('/').filter(Boolean).pop() || 'files';
    a.download = targetPaths.length === 1 ? `${firstBase}.zip` : 'yudhapanel-files.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    uiToast('Unduhan ZIP dimulai', 'success');
  } finally {
    hideLoading();
  }
}

function openPermModal() {
  const checked = Array.from(document.querySelectorAll('.fm-select-cb:checked'));
  if (!checked.length) return;
  const sub = document.getElementById('fm-perm-subtitle');
  if (sub) sub.textContent = `Atur chmod / chown untuk ${checked.length} item terpilih.`;
  document.getElementById('fm-perm-modal').classList.add('open');
}

function closePermModal() {
  document.getElementById('fm-perm-modal').classList.remove('open');
}

function setChownPreset(owner, group) {
  document.getElementById('fm-perm-owner').value = owner;
  document.getElementById('fm-perm-group').value = group;
}

async function applyChmodSelected() {
  const checked = Array.from(document.querySelectorAll('.fm-select-cb:checked'));
  if (!checked.length) return;
  const targetPaths = checked.map(cb => cb.dataset.path);
  const mode = (document.getElementById('fm-perm-mode').value || '').trim();
  const recursive = Boolean(document.getElementById('fm-perm-recursive').checked);

  if (!/^[0-7]{3,4}$/.test(mode)) return uiToast('Format permission tidak valid (misal: 755 atau 644)', 'warn');

  showLoading('Mengubah permission...');
  try {
    const res = await fetch('/api/files/chmod', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPaths, mode, recursive })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengubah permission', 'error');
    closePermModal();
    uiToast(`Permission ${mode} diterapkan ke ${data.updatedCount || targetPaths.length} item`, 'success');
    await loadFiles(document.getElementById('fm-current-path').value);
  } finally {
    hideLoading();
  }
}

async function applyChownSelected() {
  const checked = Array.from(document.querySelectorAll('.fm-select-cb:checked'));
  if (!checked.length) return;
  const targetPaths = checked.map(cb => cb.dataset.path);
  const owner = (document.getElementById('fm-perm-owner').value || '').trim();
  const group = (document.getElementById('fm-perm-group').value || '').trim();
  const recursive = Boolean(document.getElementById('fm-perm-recursive').checked);

  if (!owner) return uiToast('Owner wajib diisi', 'warn');

  showLoading('Mengubah ownership...');
  try {
    const res = await fetch('/api/files/chown', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPaths, owner, group, recursive })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengubah ownership', 'error');
    closePermModal();
    uiToast(`Ownership ${owner}${group ? ':' + group : ''} diterapkan`, 'success');
    await loadFiles(document.getElementById('fm-current-path').value);
  } finally {
    hideLoading();
  }
}

async function zipSelectedItems() {
  const checked = Array.from(document.querySelectorAll('.fm-select-cb:checked'));
  if (!checked.length) return;

  const targetPaths = checked.map(cb => cb.dataset.path);
  const currentDir = (document.getElementById('fm-current-path').value || '/var/www').trim();
  const firstBase = targetPaths[0].split('/').filter(Boolean).pop() || 'arsip';
  const defaultZipName = targetPaths.length === 1 ? `${firstBase}.zip` : 'arsip.zip';

  const rawName = await uiPrompt({
    title: 'Buat File ZIP',
    message: `Masukkan nama file ZIP untuk ${targetPaths.length} item terpilih (disimpan di ${currentDir}):`,
    defaultValue: defaultZipName,
    placeholder: 'contoh: backup.zip',
    confirmText: 'Buat ZIP'
  });
  if (!rawName || !rawName.trim()) return;

  let zipName = rawName.trim().replace(/[\\/]+/g, '');
  if (!zipName) return uiToast('Nama file ZIP tidak valid', 'warn');
  if (!zipName.toLowerCase().endsWith('.zip')) zipName += '.zip';

  showLoading('Mengompres item terpilih ke ZIP...');
  try {
    const res = await fetch('/api/files/compress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPaths, destDir: currentDir, zipName })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal membuat file ZIP', 'error');

    uiToast(`Berhasil membuat ${zipName}`, 'success');
    await loadFiles(currentDir);
  } finally {
    hideLoading();
  }
}

async function deleteSelectedItems(permanent = false) {
  const checked = Array.from(document.querySelectorAll('.fm-select-cb:checked'));
  if (!checked.length) return;

  const targetPaths = checked.map(cb => cb.dataset.path);
  const hasDir = checked.some(cb => cb.dataset.dir === '1');
  const actionLabel = permanent ? 'Hapus permanen' : 'Pindahkan ke Kotak Sampah';
  const msg = permanent
    ? (hasDir
        ? `Hapus PERMANEN ${targetPaths.length} item terpilih tanpa masuk Trash? Seluruh isi folder akan hilang.`
        : `Hapus PERMANEN ${targetPaths.length} file terpilih tanpa masuk Trash?`)
    : `Pindahkan ${targetPaths.length} item terpilih ke Kotak Sampah (Trash)?`;

  if (!(await uiConfirm({ title: actionLabel, message: msg, confirmText: actionLabel, danger: permanent }))) return;

  showLoading(permanent ? 'Menghapus permanen...' : 'Memindahkan ke Trash...');
  try {
    const res = await fetch('/api/files/delete', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPaths, permanent })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus berkas', 'error');

    if (currentOpenFile && targetPaths.some(p => currentOpenFile === p || currentOpenFile.startsWith(p + '/'))) {
      currentOpenFile = '';
      document.getElementById('editor-file-label').textContent = 'Pilih file untuk diedit...';
      aceEditor.setValue('', -1);
    }

    uiToast(
      permanent
        ? `${data.deletedCount || targetPaths.length} berkas dihapus permanen`
        : `${data.deletedCount || targetPaths.length} berkas dipindahkan ke Trash`,
      'success'
    );
    await Promise.all([loadFiles(document.getElementById('fm-current-path').value), loadTrashCount()]);
  } finally {
    hideLoading();
  }
}

function highlightActiveFile() {
  document.querySelectorAll('#fm-list .fm-row').forEach(el => {
    el.classList.toggle('active', el.dataset.path === currentOpenFile);
  });
}

function goParentDir() {
  const cur = document.getElementById('fm-current-path')?.value || '';
  if (isTrashPath(cur)) return exitTrashView();
  loadFiles(currentParentPath);
}

function detectAceMode(fileName) {
  const ext = fileName.split('.').pop().toLowerCase();
  const map = {
    js: 'javascript', cjs: 'javascript', mjs: 'javascript', ts: 'typescript',
    php: 'php', html: 'html', htm: 'html', css: 'css', json: 'json',
    sh: 'sh', env: 'sh', conf: 'nginx', sql: 'sql', md: 'markdown', yml: 'yaml', yaml: 'yaml'
  };
  return map[ext] || 'text';
}

function changeEditorMode() {
  const mode = document.getElementById('editor-mode').value;
  aceEditor.session.setMode('ace/mode/' + mode);
}

function setEditorPaneView(view) {
  const aceEl = document.getElementById('ace-editor');
  const imgEl = document.getElementById('fm-image-preview');
  const tailEl = document.getElementById('fm-tail-viewer');
  const saveBtn = document.getElementById('fm-save-btn');
  const modeSel = document.getElementById('editor-mode');
  const tailBtn = document.getElementById('fm-tail-btn');

  if (aceEl) aceEl.classList.toggle('hidden', view !== 'ace');
  if (imgEl) imgEl.classList.toggle('hidden', view !== 'image');
  if (tailEl) tailEl.classList.toggle('hidden', view !== 'tail');
  if (saveBtn) saveBtn.classList.toggle('hidden', view !== 'ace');
  if (modeSel) modeSel.classList.toggle('hidden', view !== 'ace');
  if (tailBtn) tailBtn.classList.toggle('hidden', view !== 'ace' || !currentOpenFile);
}

function isImageFile(filePath) {
  return /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i.test(filePath || '');
}

async function openCurrentFileAsTail() {
  if (!currentOpenFile) return;
  await loadTailViewer(currentOpenFile);
}

async function reloadTailViewer() {
  if (!currentOpenFile) return;
  await loadTailViewer(currentOpenFile);
}

async function loadTailViewer(filePath) {
  const lines = document.getElementById('fm-tail-lines')?.value || '200';
  const res = await fetch(`/api/files/tail?path=${encodeURIComponent(filePath)}&lines=${encodeURIComponent(lines)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) return uiToast(data.error || 'Gagal membaca tail file', 'error');

  currentOpenFile = data.path;
  highlightActiveFile();
  document.getElementById('editor-file-label').textContent = `${data.path} (${formatSize(data.size)})`;
  document.getElementById('fm-tail-content').textContent = data.content || '(File kosong)';
  setEditorPaneView('tail');
}

async function openFileInEditor(filePath) {
  if (isImageFile(filePath)) {
    currentOpenFile = filePath;
    highlightActiveFile();
    document.getElementById('editor-file-label').textContent = filePath;
    const img = document.getElementById('fm-preview-img');
    const meta = document.getElementById('fm-preview-meta');
    if (img) img.src = '/api/files/raw?path=' + encodeURIComponent(filePath) + '&t=' + Date.now();
    if (meta) meta.textContent = filePath;
    setEditorPaneView('image');
    return;
  }

  const res = await fetch('/api/files/read?path=' + encodeURIComponent(filePath));
  const data = await res.json();
  if (data.tooLarge) {
    uiToast('File >5MB, dibuka dalam Mode Tail (200 baris terakhir)', 'info');
    return await loadTailViewer(filePath);
  }
  if (data.error) return uiToast(data.error, 'error');
  currentOpenFile = data.path;
  highlightActiveFile();
  document.getElementById('editor-file-label').textContent = data.path;
  const mode = detectAceMode(data.name);
  document.getElementById('editor-mode').value = mode === 'text' ? 'javascript' : mode;
  aceEditor.session.setMode('ace/mode/' + mode);
  aceEditor.setValue(data.content, -1);
  setEditorPaneView('ace');
}

async function saveEditedFile() {
  if (!currentOpenFile) return uiToast('Belum ada file yang dibuka', 'warn');
  showLoading('Menyimpan file...');
  try {
    const res = await fetch('/api/files/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath: currentOpenFile, content: aceEditor.getValue() })
    });
    const data = await res.json();
    if (data.error) return uiToast(data.error, 'error');
    uiToast('File berhasil disimpan', 'success');
  } finally {
    hideLoading();
  }
}

async function createNewFolder() {
  const name = await uiPrompt({ title: 'Buat Folder Baru', message: 'Masukkan nama folder baru:', placeholder: 'contoh: assets', confirmText: 'Buat' });
  if (!name) return;
  const base = document.getElementById('fm-current-path').value;
  await fetch('/api/files/mkdir', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetPath: base.replace(/\/$/, '') + '/' + name })
  });
  loadFiles(base);
}

async function createNewFile() {
  const name = await uiPrompt({ title: 'Buat File Baru', message: 'Masukkan nama file baru:', placeholder: 'contoh: .env atau app.js', confirmText: 'Buat' });
  if (!name) return;
  const base = document.getElementById('fm-current-path').value;
  const fullPath = base.replace(/\/$/, '') + '/' + name;
  await fetch('/api/files/write', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filePath: fullPath, content: '' })
  });
  await loadFiles(base);
  openFileInEditor(fullPath);
}

function readAllDirectoryEntries(reader) {
  return new Promise((resolve, reject) => {
    const all = [];
    function readBatch() {
      reader.readEntries((entries) => {
        if (!entries.length) return resolve(all);
        all.push(...entries);
        readBatch();
      }, reject);
    }
    readBatch();
  });
}

async function collectEntries(entry, prefix = '') {
  if (!entry) return [];
  if (entry.isFile) {
    return new Promise((resolve) => {
      entry.file(
        (file) => resolve([{ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name }]),
        () => resolve([])
      );
    });
  }
  if (entry.isDirectory) {
    const dirPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    try {
      const children = await readAllDirectoryEntries(entry.createReader());
      const nested = [];
      for (const child of children) {
        const items = await collectEntries(child, dirPrefix);
        nested.push(...items);
      }
      return nested;
    } catch {
      return [];
    }
  }
  return [];
}

async function extractDroppedItems(dataTransfer) {
  if (dataTransfer.items && dataTransfer.items.length) {
    const entries = [];
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind !== 'file') continue;
      const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
      if (entry) {
        entries.push(entry);
      } else {
        const f = item.getAsFile();
        if (f) entries.push({ isFile: true, file: (cb) => cb(f) });
      }
    }
    if (entries.length) {
      const collected = [];
      for (const entry of entries) {
        const res = await collectEntries(entry, '');
        collected.push(...res);
      }
      return collected;
    }
  }
  return Array.from(dataTransfer.files || []).map(file => ({
    file,
    relativePath: file.webkitRelativePath || file.name
  }));
}

function uploadSingleFile(item, destDir, autoExtract, onProgress) {
  const file = item.file || item;
  const relativePath = item.relativePath || file.name;
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('destDir', destDir);
    formData.append('autoExtract', String(autoExtract));
    formData.append('relativePath', relativePath);
    formData.append('files', file, file.name);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files/upload');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && typeof onProgress === 'function') {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 400 || data.error) return reject(new Error(data.error || 'Gagal mengunggah ' + relativePath));
        resolve(data);
      } catch {
        reject(new Error('Respon server tidak valid'));
      }
    };
    xhr.onerror = () => reject(new Error('Koneksi terputus saat mengunggah ' + relativePath));
    xhr.send(formData);
  });
}

function ensureConflictModal() {
  if (document.getElementById('fm-conflict-backdrop')) return;
  const el = document.createElement('div');
  el.id = 'fm-conflict-backdrop';
  el.className = 'yp-backdrop';
  el.innerHTML = `
    <div class="yp-modal" role="dialog" aria-modal="true" style="max-width:580px;width:100%;">
      <div class="flex items-start justify-between gap-3 mb-2">
        <div>
          <h3 class="yp-modal-title !mb-1">Konfirmasi Timpa File</h3>
          <p id="fm-conflict-desc" class="text-xs text-[#9AA8B6] leading-relaxed"></p>
        </div>
        <button type="button" id="fm-conflict-close" class="btn btn-ghost btn-sm !p-1.5" aria-label="Tutup">&times;</button>
      </div>
      <div class="flex items-center justify-between gap-2 my-2.5 flex-wrap">
        <input id="fm-conflict-filter" type="text" class="input-field mono !py-1.5 !text-xs flex-1" placeholder="Filter nama file...">
        <button type="button" id="fm-conflict-skip-all" class="btn btn-secondary btn-sm shrink-0">Skip Semua</button>
      </div>
      <div id="fm-conflict-list" class="bg-[#0F1419] border border-[#2A3440] rounded-lg p-2 space-y-1.5 overflow-y-auto" style="max-height:300px;"></div>
      <div id="fm-conflict-summary" class="text-xs text-[#8B99A7] mt-2.5"></div>
      <div class="yp-modal-actions mt-4">
        <button id="fm-conflict-cancel" type="button" class="btn btn-ghost btn-sm">Batal</button>
        <button id="fm-conflict-ok" type="button" class="btn btn-danger btn-sm">Timpa &amp; Lanjutkan</button>
      </div>
    </div>`;
  document.body.appendChild(el);
}

async function confirmOverwriteConflicts(conflicts, actionLabel = 'mengunggah') {
  const unique = Array.from(new Set(conflicts || []));
  if (!unique.length) return { overwrite: new Set(), skip: new Set() };

  ensureConflictModal();
  const backdrop = document.getElementById('fm-conflict-backdrop');
  const descEl = document.getElementById('fm-conflict-desc');
  const filterEl = document.getElementById('fm-conflict-filter');
  const listEl = document.getElementById('fm-conflict-list');
  const summaryEl = document.getElementById('fm-conflict-summary');
  const skipAllBtn = document.getElementById('fm-conflict-skip-all');
  const cancelBtn = document.getElementById('fm-conflict-cancel');
  const closeBtn = document.getElementById('fm-conflict-close');
  const okBtn = document.getElementById('fm-conflict-ok');

  let activeItems = [...unique];
  const skippedItems = new Set();
  filterEl.value = '';
  descEl.textContent = `Semua file berikut (${unique.length} file) sudah ada di folder tujuan. Hapus file dari daftar jika tidak ingin menimpanya (akan di-skip saat ${actionLabel}):`;

  const renderList = () => {
    const q = filterEl.value.trim().toLowerCase();
    const visible = q ? activeItems.filter(p => p.toLowerCase().includes(q)) : activeItems;

    if (!activeItems.length) {
      listEl.innerHTML = '<div class="text-xs text-[#8B99A7] text-center py-4">Semua file konflik telah dihapus dari daftar (semua akan di-skip).</div>';
    } else if (!visible.length) {
      listEl.innerHTML = '<div class="text-xs text-[#8B99A7] text-center py-4">Tidak ada file yang cocok dengan filter.</div>';
    } else {
      listEl.innerHTML = visible.map((filePath) => `
        <div class="flex items-center justify-between gap-2 bg-[#161C22] border border-[#26313C] rounded-md px-2.5 py-1.5">
          <span class="mono text-xs text-[#E7EDF2] break-all">${escapeHtml(filePath)}</span>
          <button type="button" data-skip-path="${escapeHtml(filePath)}" class="btn btn-ghost btn-sm !py-1 !px-2 !text-[11px] text-[#F28B83] shrink-0" title="Hapus dari daftar timpa (skip)">Hapus / Skip</button>
        </div>`).join('');
    }

    summaryEl.textContent = `Akan ditimpa: ${activeItems.length} file • Di-skip (tidak diunggah/ditimpa): ${skippedItems.size} file`;
    okBtn.textContent = activeItems.length ? `Timpa (${activeItems.length}) & Lanjutkan` : 'Lanjutkan (Skip Semua Konflik)';
    okBtn.className = activeItems.length ? 'btn btn-danger btn-sm' : 'btn btn-primary btn-sm';
  };

  listEl.onclick = (e) => {
    const btn = e.target.closest('button[data-skip-path]');
    if (!btn) return;
    const targetPath = btn.getAttribute('data-skip-path');
    activeItems = activeItems.filter(p => p !== targetPath);
    skippedItems.add(targetPath);
    renderList();
  };

  skipAllBtn.onclick = () => {
    for (const p of activeItems) skippedItems.add(p);
    activeItems = [];
    renderList();
  };

  filterEl.oninput = renderList;
  renderList();

  return new Promise((resolve) => {
    const cleanup = (val) => {
      backdrop.classList.remove('open');
      document.removeEventListener('keydown', onKey);
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') cleanup(null);
    };
    cancelBtn.onclick = () => cleanup(null);
    closeBtn.onclick = () => cleanup(null);
    backdrop.onclick = (e) => { if (e.target === backdrop) cleanup(null); };
    okBtn.onclick = () => cleanup({ overwrite: new Set(activeItems), skip: skippedItems });
    document.addEventListener('keydown', onKey);
    backdrop.classList.add('open');
  });
}

async function checkFileConflicts(destDir, relativePaths) {
  const res = await fetch('/api/files/check-conflicts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ destDir, relativePaths })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memeriksa konflik file');
  }
  return Array.isArray(data.conflicts) ? data.conflicts : [];
}

async function uploadQueue(itemsOrFiles, autoExtract = false) {
  const queue = Array.from(itemsOrFiles || []).map(x => (x && x.file ? x : { file: x, relativePath: x.name }));
  if (!queue.length) return;
  const destDir = document.getElementById('fm-current-path').value;

  let skippedCount = 0;
  try {
    const conflicts = await checkFileConflicts(destDir, queue.map(item => item.relativePath));
    if (conflicts.length) {
      const choice = await confirmOverwriteConflicts(conflicts, 'mengunggah');
      if (!choice) return;
      if (choice.skip && choice.skip.size) {
        skippedCount = choice.skip.size;
        for (let idx = queue.length - 1; idx >= 0; idx--) {
          if (choice.skip.has(queue[idx].relativePath)) queue.splice(idx, 1);
        }
      }
      if (!queue.length) {
        return uiToast('Semua file dilewati, tidak ada file yang diunggah.', 'info');
      }
    }
  } catch (err) {
    return uiToast(err.message || 'Gagal memeriksa file yang ada', 'error');
  }

  const box = document.getElementById('fm-upload-progress');
  const labelEl = document.getElementById('fm-progress-label');
  const pctEl = document.getElementById('fm-progress-pct');
  const barEl = document.getElementById('fm-progress-bar');
  if (box) box.classList.remove('hidden');
  let successCount = 0;
  try {
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      if (labelEl) labelEl.textContent = `(${i + 1}/${queue.length}) ${item.relativePath}`;
      if (pctEl) pctEl.textContent = '0%';
      if (barEl) barEl.style.width = '0%';
      try {
        await uploadSingleFile(item, destDir, autoExtract, (pct) => {
          const overall = Math.round(((i + pct / 100) / queue.length) * 100);
          if (pctEl) pctEl.textContent = `${overall}%`;
          if (barEl) barEl.style.width = `${overall}%`;
        });
        successCount++;
      } catch (err) {
        uiToast(err.message || ('Gagal upload ' + item.relativePath), 'error');
      }
    }
    if (successCount > 0) {
      uiToast(`${successCount} file berhasil diunggah${skippedCount ? ` (${skippedCount} file di-skip)` : ''}`, 'success');
      await loadFiles(destDir);
    }
  } finally {
    if (box) setTimeout(() => box.classList.add('hidden'), 400);
  }
}

async function uploadFiles(autoExtract) {
  const input = document.getElementById(autoExtract ? 'fm-upload-zip-input' : 'fm-upload-input');
  if (!input.files.length) return;
  let files = Array.from(input.files);
  const destDir = document.getElementById('fm-current-path').value;
  let skippedCount = 0;

  if (!autoExtract) {
    try {
      const conflicts = await checkFileConflicts(destDir, files.map(f => f.name));
      if (conflicts.length) {
        const choice = await confirmOverwriteConflicts(conflicts, 'mengunggah');
        if (!choice) {
          input.value = '';
          return;
        }
        if (choice.skip && choice.skip.size) {
          skippedCount = choice.skip.size;
          files = files.filter(f => !choice.skip.has(f.name));
          if (!files.length) {
            input.value = '';
            return uiToast('Semua file dilewati, tidak ada file yang diunggah.', 'info');
          }
        }
      }
    } catch (err) {
      input.value = '';
      return uiToast(err.message || 'Gagal memeriksa file yang ada', 'error');
    }
  }

  const sendUpload = async (overwriteMode, skipPaths = []) => {
    const formData = new FormData();
    formData.append('destDir', destDir);
    formData.append('autoExtract', String(autoExtract));
    formData.append('overwriteMode', overwriteMode);
    if (skipPaths.length) formData.append('skipPaths', JSON.stringify(skipPaths));
    for (const f of files) formData.append('files', f);
    const res = await fetch('/api/files/upload', { method: 'POST', body: formData });
    return await res.json();
  };

  showLoading(autoExtract ? 'Mengunggah & mengekstrak ZIP...' : 'Mengunggah file...');
  try {
    let data = await sendUpload(autoExtract ? 'ask' : 'true');
    if (data.needsConfirm && Array.isArray(data.conflicts) && data.conflicts.length) {
      hideLoading();
      const choice = await confirmOverwriteConflicts(data.conflicts, 'mengekstrak ZIP');
      if (!choice) {
        input.value = '';
        return;
      }
      const skipArr = choice.skip ? Array.from(choice.skip) : [];
      skippedCount = skipArr.length;
      showLoading('Mengunggah & mengekstrak ZIP...');
      data = await sendUpload('true', skipArr);
    }
    input.value = '';
    if (data.error) return uiToast(data.error, 'error');
    uiToast((autoExtract ? 'Upload & ekstrak ZIP selesai' : 'Upload selesai') + (skippedCount ? ` (${skippedCount} file di-skip)` : ''), 'success');
    await loadFiles(destDir);
  } finally {
    hideLoading();
  }
}

async function extractZip(zipPath) {
  showLoading('Memeriksa isi arsip ZIP...');
  try {
    let res = await fetch('/api/files/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zipPath, overwrite: 'ask' })
    });
    let data = await res.json();
    if (data.needsConfirm && Array.isArray(data.conflicts) && data.conflicts.length) {
      hideLoading();
      const choice = await confirmOverwriteConflicts(data.conflicts, 'mengekstrak ZIP');
      if (!choice) return;
      const skipPaths = choice.skip ? Array.from(choice.skip) : [];
      showLoading('Mengekstrak arsip ZIP...');
      res = await fetch('/api/files/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zipPath, overwrite: 'true', skipPaths })
      });
      data = await res.json();
    }
    if (data.error) return uiToast(data.error, 'error');
    uiToast('Ekstrak ZIP berhasil', 'success');
    await loadFiles(document.getElementById('fm-current-path').value);
  } finally {
    hideLoading();
  }
}

async function compressItem(targetPath) {
  showLoading('Mengompres ke file ZIP...');
  try {
    const res = await fetch('/api/files/compress', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPath })
    });
    const data = await res.json();
    if (data.error) return uiToast(data.error, 'error');
    uiToast('Kompres ZIP berhasil', 'success');
    await loadFiles(document.getElementById('fm-current-path').value);
  } finally {
    hideLoading();
  }
}

async function renameItem(oldPath) {
  const newPath = await uiPrompt({ title: 'Ganti Nama / Pindah', message: 'Masukkan path atau nama baru:', defaultValue: oldPath, confirmText: 'Simpan' });
  if (!newPath || newPath === oldPath) return;
  await fetch('/api/files/rename', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ oldPath, newPath })
  });
  loadFiles(document.getElementById('fm-current-path').value);
}

let pendingDeleteTarget = '';

function deleteItem(targetPath) {
  pendingDeleteTarget = targetPath;
  const desc = document.getElementById('fm-del-desc');
  if (desc) desc.textContent = targetPath;
  const modal = document.getElementById('fm-delete-modal');
  if (modal) modal.classList.add('open');
}

function closeDeleteChoiceModal() {
  pendingDeleteTarget = '';
  const modal = document.getElementById('fm-delete-modal');
  if (modal) modal.classList.remove('open');
}

async function confirmSingleDelete(permanent) {
  const targetPath = pendingDeleteTarget;
  if (!targetPath) return;
  closeDeleteChoiceModal();
  showLoading(permanent ? 'Menghapus permanen...' : 'Memindahkan ke Trash...');
  try {
    const res = await fetch('/api/files/delete', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPath, permanent })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus item', 'error');

    if (currentOpenFile && (currentOpenFile === targetPath || currentOpenFile.startsWith(targetPath + '/'))) {
      currentOpenFile = '';
      document.getElementById('editor-file-label').textContent = 'Pilih file untuk diedit...';
      aceEditor.setValue('', -1);
    }

    uiToast(permanent ? 'Item dihapus permanen' : 'Item dipindahkan ke Kotak Sampah', 'success');
    await Promise.all([loadFiles(document.getElementById('fm-current-path').value), loadTrashCount()]);
  } finally {
    hideLoading();
  }
}

async function loadTrashCount() {
  try {
    const res = await fetch('/api/files/trash');
    const data = await res.json().catch(() => ({}));
    const badge = document.getElementById('fm-trash-badge');
    if (badge && Array.isArray(data.items)) {
      badge.textContent = String(data.items.length);
      badge.className = `badge ${data.items.length ? 'badge-warn' : 'badge-off'} !px-1.5 !py-0 !text-[10px]`;
    }
  } catch {}
}

function openTrashView() {
  loadTrashView();
}

function exitTrashView() {
  loadFiles(lastNormalDirPath || '/var/www');
}

async function loadTrashView() {
  const pathInput = document.getElementById('fm-current-path');
  if (pathInput) pathInput.value = 'trash://';
  const trashBar = document.getElementById('fm-trash-bar');
  if (trashBar) trashBar.classList.remove('hidden');
  try {
    const u = new URL(window.location.href);
    u.searchParams.set('path', 'trash://');
    window.history.replaceState(null, '', u.toString());
  } catch {}

  const listEl = document.getElementById('fm-list');
  if (listEl) listEl.innerHTML = '<div class="text-center text-[#7E8D9C] py-6 text-sm">Memuat Kotak Sampah...</div>';
  try {
    const res = await fetch('/api/files/trash');
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      if (listEl) listEl.innerHTML = `<div class="text-center text-[#F28B83] py-6 text-sm">${escapeHtml(data.error || 'Gagal memuat Kotak Sampah.')}</div>`;
      return;
    }
    if (data.trashDir) currentTrashDir = data.trashDir;
    currentTrashItems = Array.isArray(data.items) ? data.items : [];
    const badge = document.getElementById('fm-trash-badge');
    if (badge) {
      badge.textContent = String(currentTrashItems.length);
      badge.className = `badge ${currentTrashItems.length ? 'badge-warn' : 'badge-off'} !px-1.5 !py-0 !text-[10px]`;
    }
    renderTrashItemsInList();
  } catch {
    if (listEl) listEl.innerHTML = '<div class="text-center text-[#F28B83] py-6 text-sm">Gagal memuat Kotak Sampah.</div>';
  }
}

function renderTrashItemsInList() {
  const listEl = document.getElementById('fm-list');
  if (!listEl) return;
  const query = (document.getElementById('fm-search-input')?.value || '').trim().toLowerCase();
  const items = currentTrashItems.filter(item =>
    !query || item.name.toLowerCase().includes(query) || (item.originalPath || '').toLowerCase().includes(query)
  );
  if (!items.length) {
    listEl.innerHTML = `<div class="text-sm text-[#7E8D9C] py-8 text-center border border-dashed border-[#2A3440] rounded-lg">${query ? 'Tidak ada item Trash yang cocok.' : 'Kotak Sampah kosong.'}</div>`;
    return;
  }
  listEl.innerHTML = items.map(item => `
    <div class="panel-row items-center">
      <div class="flex items-center gap-2.5 min-w-0">
        <span class="shrink-0 text-[#F2B45C]">${item.isDirectory
          ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.8 2H19.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9Z"/></svg>'
          : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>'}</span>
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-medium text-[#E7EDF2] mono text-[12px] truncate">${escapeHtml(item.name)}</span>
            <span class="badge ${item.isDirectory ? 'badge-warn' : 'badge-off'} !text-[10px]">${item.isDirectory ? 'Folder' : formatSize(item.size)}</span>
          </div>
          <div class="text-[11px] text-[#7E8D9C] mono truncate mt-0.5">Asal: ${escapeHtml(item.originalPath)}</div>
          <div class="text-[10px] text-[#64748B] mt-0.5">Dihapus: ${formatShortDate(item.deletedAt)}</div>
        </div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" onclick="restoreTrashItem('${escapeJs(item.id)}')" class="btn btn-secondary btn-sm !py-1 !px-2.5 !text-xs">Pulihkan</button>
        <button type="button" onclick="deleteTrashItem('${escapeJs(item.id)}')" class="btn btn-danger btn-sm !py-1 !px-2.5 !text-xs">Hapus Permanen</button>
      </div>
    </div>
  `).join('');
}

async function restoreTrashItem(id) {
  showLoading('Memulihkan item...');
  try {
    const res = await fetch('/api/files/trash/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal memulihkan item', 'error');
    uiToast('Item berhasil dipulihkan ke lokasi asal', 'success');
    await loadTrashView();
  } finally {
    hideLoading();
  }
}

async function deleteTrashItem(id) {
  if (!(await uiConfirm({ title: 'Hapus Permanen', message: 'Hapus permanen item ini dari Kotak Sampah?', confirmText: 'Hapus Permanen', danger: true }))) return;
  showLoading('Menghapus permanen...');
  try {
    const res = await fetch('/api/files/trash', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus', 'error');
    uiToast('Item dihapus permanen', 'success');
    await loadTrashView();
  } finally {
    hideLoading();
  }
}

async function emptyTrashAll() {
  if (!(await uiConfirm({ title: 'Kosongkan Kotak Sampah', message: 'Hapus PERMANEN seluruh isi Kotak Sampah? Tindakan ini tidak dapat dibatalkan.', confirmText: 'Kosongkan Sekarang', danger: true }))) return;
  showLoading('Mengosongkan Kotak Sampah...');
  try {
    const res = await fetch('/api/files/trash', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emptyAll: true })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengosongkan Trash', 'error');
    uiToast('Kotak Sampah dikosongkan', 'success');
    await loadTrashView();
  } finally {
    hideLoading();
  }
}

/* Inline Directory Terminal */
function setFmTerminalStatus(text, ok) {
  const statusEl = document.getElementById('fm-term-status');
  const dotEl = document.getElementById('fm-term-dot');
  if (statusEl) {
    statusEl.textContent = text;
    statusEl.style.color = ok ? '#7BE3C9' : '#8B99A7';
  }
  if (dotEl) {
    dotEl.style.backgroundColor = ok ? '#3DD6B3' : '#4E5B68';
  }
}

function connectFileTerminal(targetDir) {
  if (typeof Terminal === 'undefined' || typeof FitAddon === 'undefined') {
    return uiToast('Library terminal belum siap, coba muat ulang halaman', 'error');
  }
  if (fmSocket) {
    try { fmSocket.close(); } catch (e) {}
    fmSocket = null;
  }
  const container = document.getElementById('fm-terminal-container');
  if (!container) return;
  container.innerHTML = '';

  const dir = (targetDir || '/var/www').trim() || '/var/www';
  fmTerminalCwd = dir;
  const cwdLabel = document.getElementById('fm-term-cwd-label');
  if (cwdLabel) cwdLabel.textContent = dir;

  fmTerm = new Terminal({
    cursorBlink: true,
    fontSize: 13,
    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
    theme: { background: '#0A0F13', foreground: '#D7E2EC', cursor: '#3DD6B3', selectionBackground: '#2A3A46' }
  });
  fmFitAddon = new FitAddon.FitAddon();
  fmTerm.loadAddon(fmFitAddon);
  fmTerm.open(container);
  fmFitAddon.fit();

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${window.location.host}/?mode=local&cwd=${encodeURIComponent(dir)}`;

  setFmTerminalStatus('Menghubungkan...', false);
  fmSocket = new WebSocket(wsUrl);
  fmSocket.onopen = () => {
    setFmTerminalStatus('Terhubung', true);
    fmSocket.send(JSON.stringify({ type: 'resize', cols: fmTerm.cols, rows: fmTerm.rows }));
    fmTerm.focus();
  };
  fmSocket.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'data') fmTerm.write(msg.data);
  };
  fmSocket.onclose = () => setFmTerminalStatus('Terputus', false);
  fmSocket.onerror = () => setFmTerminalStatus('Gagal terhubung', false);

  fmTerm.onData((data) => {
    if (fmSocket && fmSocket.readyState === WebSocket.OPEN) {
      fmSocket.send(JSON.stringify({ type: 'data', data }));
    }
  });
}

function toggleFileTerminal(forceState) {
  const panel = document.getElementById('fm-terminal-panel');
  const btn = document.getElementById('fm-term-toggle-btn');
  if (!panel) return;

  fmTerminalOpen = typeof forceState === 'boolean' ? forceState : panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !fmTerminalOpen);
  if (btn) btn.classList.toggle('active', fmTerminalOpen);

  if (fmTerminalOpen) {
    const currentDir = (document.getElementById('fm-current-path')?.value || '/var/www').trim();
    if (!fmSocket || fmSocket.readyState !== WebSocket.OPEN) {
      connectFileTerminal(currentDir);
    } else {
      if (fmFitAddon && fmTerm) {
        fmFitAddon.fit();
        fmSocket.send(JSON.stringify({ type: 'resize', cols: fmTerm.cols, rows: fmTerm.rows }));
      }
      if (fmTerminalCwd !== currentDir) {
        syncTerminalToCurrentDir();
      } else if (fmTerm) {
        fmTerm.focus();
      }
    }
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function syncTerminalToCurrentDir() {
  const currentDir = (document.getElementById('fm-current-path')?.value || '/var/www').trim();
  if (!fmSocket || fmSocket.readyState !== WebSocket.OPEN) {
    connectFileTerminal(currentDir);
    return;
  }
  const escaped = currentDir.replace(/'/g, "'\\''");
  fmSocket.send(JSON.stringify({ type: 'data', data: `cd '${escaped}'\r` }));
  fmTerminalCwd = currentDir;
  const cwdLabel = document.getElementById('fm-term-cwd-label');
  if (cwdLabel) cwdLabel.textContent = currentDir;
  if (fmTerm) fmTerm.focus();
}

function restartFileTerminal() {
  const currentDir = (document.getElementById('fm-current-path')?.value || '/var/www').trim();
  connectFileTerminal(currentDir);
}

function openFullTerminalTab() {
  const currentDir = (document.getElementById('fm-current-path')?.value || '/var/www').trim();
  window.open('/terminal?cwd=' + encodeURIComponent(currentDir), '_blank', 'noopener');
}

window.addEventListener('resize', () => {
  if (fmTerminalOpen && fmFitAddon && fmTerm) {
    try {
      fmFitAddon.fit();
      if (fmSocket && fmSocket.readyState === WebSocket.OPEN) {
        fmSocket.send(JSON.stringify({ type: 'resize', cols: fmTerm.cols, rows: fmTerm.rows }));
      }
    } catch (e) {}
  }
});

/* Pin Lokasi */
const PIN_STORAGE_KEY = 'yudha_fm_pins';
const DEFAULT_PINS = ['/var/www', '/opt/yudha-panel', '/etc/nginx/sites-available', '/root'];

function getPinnedPaths() {
  try {
    const raw = localStorage.getItem(PIN_STORAGE_KEY);
    if (!raw) return [...DEFAULT_PINS];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [...DEFAULT_PINS];
  } catch {
    return [...DEFAULT_PINS];
  }
}

function savePinnedPaths(pins) {
  localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(pins));
}

function renderPins(activePath) {
  const wrap = document.getElementById('fm-pins');
  if (!wrap) return;
  const pins = getPinnedPaths();
  const current = (activePath || '').replace(/\/+$/, '') || '/';
  const label = '<span class="fm-pins-label"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z"/></svg>Pin Lokasi:</span>';
  if (!pins.length) {
    wrap.innerHTML = label + '<span class="text-[11px] text-[#718192]">Belum ada pin. Klik "Pin lokasi" untuk menyimpan direktori.</span>';
    return;
  }
  wrap.innerHTML = label + pins.map(pin => {
    const norm = pin.replace(/\/+$/, '') || '/';
    const isActive = norm === current;
    const safePinJs = escapeJs(pin);
    return `
      <span class="fm-pin-chip ${isActive ? 'active' : ''}">
        <button type="button" onclick="loadFiles('${safePinJs}')" class="fm-pin-go">${escapeHtml(pin)}</button>
        <button type="button" onclick="removePin('${safePinJs}')" class="fm-pin-del" title="Hapus pin" aria-label="Hapus pin">&times;</button>
      </span>`;
  }).join('');
}

function pinCurrentPath() {
  const input = document.getElementById('fm-current-path');
  const val = (input ? input.value : '').trim();
  if (!val) return;
  const pins = getPinnedPaths();
  if (!pins.includes(val)) {
    pins.push(val);
    savePinnedPaths(pins);
  }
  renderPins(val);
}

function removePin(targetPath) {
  const pins = getPinnedPaths().filter(p => p !== targetPath);
  savePinnedPaths(pins);
  const input = document.getElementById('fm-current-path');
  renderPins(input ? input.value : '');
}

document.addEventListener('DOMContentLoaded', () => {
  const pathInput = document.getElementById('fm-current-path');
  if (pathInput) {
    pathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') loadFiles(pathInput.value);
    });
  }
  const dropzone = document.getElementById('fm-dropzone');
  if (dropzone) {
    let dragDepth = 0;
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(evt => {
      dropzone.addEventListener(evt, (e) => { e.preventDefault(); e.stopPropagation(); });
    });
    dropzone.addEventListener('dragenter', () => { dragDepth++; dropzone.classList.add('drag-over'); });
    dropzone.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) dropzone.classList.remove('drag-over'); });
    dropzone.addEventListener('drop', async (e) => {
      dragDepth = 0;
      dropzone.classList.remove('drag-over');
      if (!e.dataTransfer) return;
      const items = await extractDroppedItems(e.dataTransfer);
      if (items.length) {
        uploadQueue(items, false);
      }
    });
  }
  const urlPath = new URLSearchParams(window.location.search).get('path');
  const initialPath = (urlPath && urlPath.trim()) ? urlPath.trim() : (pathInput ? pathInput.value : '/var/www');
  if (pathInput) pathInput.value = initialPath;
  renderPins(initialPath);
  loadFiles(initialPath);
  loadTrashCount();
});
