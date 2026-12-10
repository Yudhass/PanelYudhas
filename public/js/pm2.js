/* Node.js / PM2 Route Script */
let pm2TreeExpanded = new Set(['/']);
let pm2TreeCache = {};
let pm2LogSource = null;
let pm2ActiveLogApp = '';
let pm2LogLive = false;

async function loadPm2() {
  const res = await fetch('/api/pm2/list');
  const data = await res.json();
  if (data.error) return;
  const list = document.getElementById('pm2-list');
  if (!data.apps || !data.apps.length) {
    list.innerHTML = '<div class="text-sm text-[#7E8D9C] py-4">Belum ada proses PM2.</div>';
    return;
  }
  list.innerHTML = data.apps.map(app => {
    const mem = app.memory ? (app.memory / 1024 / 1024).toFixed(1) + ' MB' : '-';
    const statusClass = app.status === 'online' ? 'badge-on' : (app.status === 'stopped' ? 'badge-off' : 'badge-warn');
    return `
      <div class="panel-row items-start">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-semibold text-[#E7EDF2]">${escapeHtml(app.name)}</span>
            <span class="text-[11px] text-[#718192] mono">#${app.pm_id}</span>
            <span class="badge ${statusClass}">${escapeHtml(app.status || 'unknown')}</span>
          </div>
          <div class="text-xs text-[#8B99A7] mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
            <span>CPU: <span class="text-[#C9D5E1]">${app.cpu ?? 0}%</span></span>
            <span>RAM: <span class="text-[#C9D5E1]">${mem}</span></span>
          </div>
          <div class="text-[11px] text-[#718192] mono mt-1 break-all">${escapeHtml(app.cwd || '')}</div>
        </div>
        <div class="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
          ${app.cwd ? `<button onclick="runProjectNpmInstall('${escapeJs(app.name)}', '${escapeJs(app.cwd)}')" class="btn btn-secondary btn-sm !px-2.5" title="Jalankan npm install di ${escapeHtml(app.cwd)}">npm install</button><button onclick="runProjectNpmStart('${escapeJs(app.name)}', '${escapeJs(app.cwd)}')" class="btn btn-secondary btn-sm !px-2.5" title="Jalankan npm start di ${escapeHtml(app.cwd)}">npm start</button>` : ''}
          <button onclick="pm2Logs('${escapeJs(app.name)}')" class="btn btn-ghost btn-sm !px-2.5">Logs</button>
          <button onclick="pm2Action('${escapeJs(app.name)}', 'restart')" class="btn btn-warn btn-sm !px-2.5">Restart</button>
          <button onclick="pm2Action('${escapeJs(app.name)}', 'stop')" class="btn btn-secondary btn-sm !px-2.5">Stop</button>
          <button onclick="pm2Action('${escapeJs(app.name)}', 'delete')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
        </div>
      </div>`;
  }).join('');
}

async function startPm2App() {
  const res = await fetch('/api/pm2/start', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: document.getElementById('pm2-name').value,
      cwd: document.getElementById('pm2-cwd').value,
      script: document.getElementById('pm2-script').value,
      envVars: document.getElementById('pm2-env').value,
      npmInstall: document.getElementById('pm2-npminstall').checked,
      interpreter: (document.getElementById('pm2-node-interpreter')?.value || '')
    })
  });
  const data = await res.json();
  if (data.error) return uiToast(data.error, 'error');
  uiToast('Aplikasi berhasil dijalankan di PM2', 'success');
  loadPm2();
}


async function executeNpmInstall(cwd, label) {
  showLoading(`Menjalankan npm install (${label})...`);
  try {
    const res = await fetch('/api/pm2/npm-install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd })
    });
    const data = await res.json().catch(() => ({}));
    const wrap = document.getElementById('pm2-logs-wrap');
    const logBox = document.getElementById('pm2-logs');
    if (wrap && logBox && (data.output || data.error)) {
      logBox.textContent = data.output || data.error;
      wrap.classList.remove('hidden');
    }
    if (!res.ok || data.error) return uiToast(data.error || 'npm install gagal', 'error');
    uiToast(`npm install selesai untuk ${label}`, 'success');
  } finally {
    hideLoading();
  }
}

async function runFormNpmInstall() {
  const cwd = document.getElementById('pm2-cwd').value.trim();
  if (!cwd) return uiToast('Folder project wajib diisi untuk npm install', 'warn');
  await executeNpmInstall(cwd, cwd);
}

async function runProjectNpmInstall(name, cwd) {
  if (!(await uiConfirm({
    title: 'Jalankan npm install',
    message: `Jalankan npm install di folder ${cwd} untuk "${name}"?`,
    confirmText: 'Jalankan npm install'
  }))) return;
  await executeNpmInstall(cwd, name);
}

async function startPm2NpmStart() {
  const name = document.getElementById('pm2-name').value.trim();
  const cwd = document.getElementById('pm2-cwd').value.trim();
  if (!name || !cwd) return uiToast('Nama app dan Folder project wajib diisi untuk npm start', 'warn');

  showLoading('Menjalankan npm start via PM2...');
  try {
    const res = await fetch('/api/pm2/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        cwd,
        useNpmStart: true,
        envVars: document.getElementById('pm2-env').value,
        npmInstall: document.getElementById('pm2-npminstall').checked
      })
    });
    const data = await res.json();
    if (data.error) return uiToast(data.error, 'error');
    uiToast(`${name} berhasil dijalankan dengan npm start`, 'success');
    loadPm2();
  } finally {
    hideLoading();
  }
}

async function runProjectNpmStart(name, cwd) {
  if (!(await uiConfirm({
    title: 'Jalankan npm start',
    message: `Jalankan ulang "${name}" menggunakan perintah npm start di ${cwd}?`,
    confirmText: 'Jalankan npm start'
  }))) return;

  showLoading(`Menjalankan npm start untuk ${name}...`);
  try {
    const res = await fetch('/api/pm2/npm-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, cwd })
    });
    const data = await res.json();
    if (data.error) return uiToast(data.error, 'error');
    uiToast(`${name} dijalankan dengan npm start`, 'success');
    loadPm2();
  } finally {
    hideLoading();
  }
}

async function pm2Action(target, action) {
  await fetch('/api/pm2/action', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target, action })
  });
  loadPm2();
}

function setPm2LogStatus(text, isLive) {
  const statusEl = document.getElementById('pm2-logs-status');
  const dotEl = document.getElementById('pm2-logs-dot');
  const toggleBtn = document.getElementById('pm2-logs-toggle-btn');
  pm2LogLive = Boolean(isLive);
  if (statusEl) {
    statusEl.textContent = text;
    statusEl.style.color = isLive ? '#7BE3C9' : '#8B99A7';
  }
  if (dotEl) {
    dotEl.style.backgroundColor = isLive ? '#3DD6B3' : '#4E5B68';
    dotEl.classList.toggle('animate-pulse', Boolean(isLive));
  }
  if (toggleBtn) {
    toggleBtn.textContent = isLive ? 'Jeda Live' : 'Lanjutkan Live';
  }
}

function stopPm2LogStream() {
  if (pm2LogSource) {
    try { pm2LogSource.close(); } catch {}
    pm2LogSource = null;
  }
  setPm2LogStatus('Dijeda', false);
}

function startPm2LogStream(name) {
  stopPm2LogStream();
  if (!name) return;

  const wrap = document.getElementById('pm2-logs-wrap');
  const logBox = document.getElementById('pm2-logs');
  const titleEl = document.getElementById('pm2-logs-title');
  if (!wrap || !logBox) return;

  pm2ActiveLogApp = name;
  if (titleEl) titleEl.textContent = `Log proses: ${name}`;
  wrap.classList.remove('hidden');
  setPm2LogStatus('Menghubungkan...', true);

  const es = new EventSource('/api/pm2/logs/' + encodeURIComponent(name) + '/stream');
  pm2LogSource = es;

  es.onopen = () => {
    setPm2LogStatus('Live', true);
  };

  es.onmessage = (event) => {
    try {
      const payload = JSON.parse(event.data || '{}');
      if (payload.error) {
        logBox.textContent += `\n[error] ${payload.error}\n`;
        return;
      }
      if (!payload.text) return;
      if (logBox.textContent === '(menunggu log...)') logBox.textContent = '';
      logBox.textContent += payload.text;
      if (logBox.textContent.length > 200000) {
        logBox.textContent = logBox.textContent.slice(-150000);
      }
      const autoScroll = document.getElementById('pm2-logs-autoscroll');
      if (!autoScroll || autoScroll.checked) {
        logBox.scrollTop = logBox.scrollHeight;
      }
    } catch {}
  };

  es.onerror = () => {
    if (pm2LogSource === es) {
      setPm2LogStatus('Menghubungkan ulang...', false);
    }
  };
}

async function pm2Logs(name) {
  const logBox = document.getElementById('pm2-logs');
  if (logBox) logBox.textContent = '(menunggu log...)';
  startPm2LogStream(name);
  const wrap = document.getElementById('pm2-logs-wrap');
  if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function togglePm2LogsLive() {
  if (!pm2ActiveLogApp) return;
  if (pm2LogLive && pm2LogSource) {
    stopPm2LogStream();
  } else {
    startPm2LogStream(pm2ActiveLogApp);
  }
}

function clearPm2Logs() {
  const logBox = document.getElementById('pm2-logs');
  if (logBox) logBox.textContent = '';
}

function closePm2Logs() {
  stopPm2LogStream();
  pm2ActiveLogApp = '';
  const wrap = document.getElementById('pm2-logs-wrap');
  if (wrap) wrap.classList.add('hidden');
}

window.addEventListener('beforeunload', () => {
  stopPm2LogStream();
});

/* Folder Tree Modal for Project Directory */
function getPm2QuickPins() {
  const fallback = ['/var/www', '/opt/yudha-panel', '/root'];
  try {
    const raw = localStorage.getItem('yudha_fm_pins');
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? parsed : fallback;
  } catch {
    return fallback;
  }
}

async function fetchPm2TreeDirs(dirPath) {
  const norm = (dirPath || '/').replace(/\/+$/, '') || '/';
  if (pm2TreeCache[norm]) return pm2TreeCache[norm];
  try {
    const res = await fetch('/api/files/list?path=' + encodeURIComponent(norm));
    const data = await res.json();
    if (!res.ok || data.error) return [];
    const dirs = (data.items || []).filter(i => i.isDirectory).map(i => ({
      name: i.name,
      path: i.path
    }));
    pm2TreeCache[norm] = dirs;
    return dirs;
  } catch {
    return [];
  }
}

async function expandPm2TreeAncestors(targetPath) {
  const norm = (targetPath || '/').replace(/\/+$/, '') || '/';
  const parts = norm.split('/').filter(Boolean);
  pm2TreeExpanded.add('/');
  await fetchPm2TreeDirs('/');
  let acc = '';
  for (const part of parts) {
    acc += '/' + part;
    pm2TreeExpanded.add(acc);
    await fetchPm2TreeDirs(acc);
  }
}

function renderPm2TreeNodes(parentPath, depth, selectedPath) {
  const dirs = pm2TreeCache[parentPath] || [];
  return dirs.map(d => {
    const isExp = pm2TreeExpanded.has(d.path);
    const isSel = d.path === selectedPath;
    const safeJs = escapeJs(d.path);
    const padLeft = 8 + depth * 16;
    const arrow = isExp ? '▼' : '▶';
    const childrenHtml = isExp ? renderPm2TreeNodes(d.path, depth + 1, selectedPath) : '';
    return `
      <div>
        <div class="pm2-tree-row ${isSel ? 'selected' : ''}" style="padding-left:${padLeft}px" onclick="selectPm2TreeNode('${safeJs}')">
          <button type="button" class="pm2-tree-exp" onclick="event.stopPropagation(); togglePm2TreeNode('${safeJs}')" aria-label="Expand">${arrow}</button>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${isSel ? '#3DD6B3' : '#7FA89A'}" stroke-width="1.7" class="shrink-0"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.8 2H19.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9Z"/></svg>
          <span class="truncate">${escapeHtml(d.name)}</span>
        </div>
        ${childrenHtml}
      </div>`;
  }).join('');
}

function renderPm2Tree() {
  const treeEl = document.getElementById('pm2-tree-list');
  const selInput = document.getElementById('pm2-tree-selected');
  if (!treeEl) return;
  const selected = (selInput ? selInput.value : '').trim().replace(/\/+$/, '') || '/';
  const rootSel = selected === '/';
  const rootExp = pm2TreeExpanded.has('/');
  const childrenHtml = rootExp ? renderPm2TreeNodes('/', 1, selected) : '';
  treeEl.innerHTML = `
    <div>
      <div class="pm2-tree-row ${rootSel ? 'selected' : ''}" style="padding-left:8px" onclick="selectPm2TreeNode('/')">
        <button type="button" class="pm2-tree-exp" onclick="event.stopPropagation(); togglePm2TreeNode('/')" aria-label="Expand">${rootExp ? '▼' : '▶'}</button>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3DD6B3" stroke-width="1.7" class="shrink-0"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.8 2H19.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9Z"/></svg>
        <span>/ (root)</span>
      </div>
      ${childrenHtml}
    </div>`;
}

async function togglePm2TreeNode(dirPath) {
  const norm = (dirPath || '/').replace(/\/+$/, '') || '/';
  if (pm2TreeExpanded.has(norm)) {
    pm2TreeExpanded.delete(norm);
  } else {
    pm2TreeExpanded.add(norm);
    await fetchPm2TreeDirs(norm);
  }
  renderPm2Tree();
}

async function selectPm2TreeNode(dirPath) {
  const selInput = document.getElementById('pm2-tree-selected');
  if (selInput) selInput.value = dirPath;
  await expandPm2TreeAncestors(dirPath);
  renderPm2Tree();
}

async function openPm2FolderModal() {
  const cwdInput = document.getElementById('pm2-cwd');
  const current = (cwdInput && cwdInput.value.trim()) ? cwdInput.value.trim() : '/var/www';
  const selInput = document.getElementById('pm2-tree-selected');
  if (selInput) selInput.value = current;

  const quickEl = document.getElementById('pm2-tree-quick');
  if (quickEl) {
    quickEl.innerHTML = getPm2QuickPins().map(p => `<button type="button" onclick="selectPm2TreeNode('${escapeJs(p)}')" class="pm2-tree-quick-btn">${escapeHtml(p)}</button>`).join('');
  }

  pm2TreeCache = {};
  pm2TreeExpanded = new Set(['/']);
  document.getElementById('pm2-tree-modal').classList.add('open');
  document.getElementById('pm2-tree-list').innerHTML = '<div class="text-xs text-[#7E8D9C] py-4 text-center">Memuat folder tree...</div>';

  await expandPm2TreeAncestors(current);
  renderPm2Tree();
}

function closePm2FolderModal() {
  document.getElementById('pm2-tree-modal').classList.remove('open');
}

async function confirmPm2Folder() {
  const selInput = document.getElementById('pm2-tree-selected');
  const chosen = (selInput ? selInput.value : '').trim();
  if (!chosen) return uiToast('Folder project wajib dipilih', 'warn');

  const cwdInput = document.getElementById('pm2-cwd');
  if (cwdInput) cwdInput.value = chosen;
  closePm2FolderModal();
  await detectPm2EntryFiles(chosen, true);
}

/* Entry File Detection */
async function detectPm2EntryFiles(targetDir, autoPickFirst = false) {
  const cwdInput = document.getElementById('pm2-cwd');
  const dir = (targetDir || (cwdInput ? cwdInput.value : '') || '').trim().replace(/\/+$/, '');
  const selectEl = document.getElementById('pm2-script-select');
  const scriptInput = document.getElementById('pm2-script');
  const hintEl = document.getElementById('pm2-entry-hint');
  if (!dir || !selectEl) return;

  if (hintEl) hintEl.textContent = 'Memindai file di ' + dir + '...';

  try {
    const res = await fetch('/api/files/list?path=' + encodeURIComponent(dir));
    const data = await res.json();
    if (!res.ok || data.error) {
      selectEl.innerHTML = '<option value="">-- Folder tidak ditemukan --</option>';
      if (hintEl) hintEl.textContent = data.error || 'Folder tidak dapat diakses';
      return;
    }

    const items = data.items || [];
    const files = items.filter(i => !i.isDirectory).map(i => i.name);
    const dirs = items.filter(i => i.isDirectory).map(i => i.name);

    let pkgMain = '';
    if (files.includes('package.json')) {
      try {
        const pkgRes = await fetch('/api/files/read?path=' + encodeURIComponent(dir + '/package.json'));
        const pkgData = await pkgRes.json();
        if (pkgData && pkgData.content) {
          const pkg = JSON.parse(pkgData.content);
          if (pkg.main && typeof pkg.main === 'string') {
            pkgMain = pkg.main.replace(/^\.\//, '');
          }
        }
      } catch {}
    }

    // Check common subdirectories (dist, src, server) 1 level deep
    const subCandidates = [];
    for (const sub of ['dist', 'server', 'src']) {
      if (dirs.includes(sub)) {
        try {
          const subRes = await fetch('/api/files/list?path=' + encodeURIComponent(dir + '/' + sub));
          const subData = await subRes.json();
          if (subRes.ok && Array.isArray(subData.items)) {
            subData.items
              .filter(i => !i.isDirectory && /\.(js|mjs|cjs|ts)$/i.test(i.name))
              .forEach(i => subCandidates.push(`${sub}/${i.name}`));
          }
        } catch {}
      }
    }

    const commonPriority = ['server.js', 'index.js', 'app.js', 'main.js', 'start.js', 'dist/index.js', 'dist/server.js', 'server/index.js', 'server/server.js', 'src/index.js'];
    const allRunnables = Array.from(new Set([
      ...(pkgMain ? [pkgMain] : []),
      ...files.filter(f => /\.(js|mjs|cjs|ts|py|sh)$/i.test(f)),
      ...subCandidates
    ]));

    allRunnables.sort((a, b) => {
      if (a === pkgMain) return -1;
      if (b === pkgMain) return 1;
      const ia = commonPriority.indexOf(a);
      const ib = commonPriority.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });

    const otherFiles = files.filter(f => !allRunnables.includes(f) && f !== 'package.json' && f !== 'package-lock.json');

    if (!allRunnables.length && !otherFiles.length) {
      selectEl.innerHTML = '<option value="">-- Tidak ada file runnable terdeteksi --</option>';
      if (hintEl) hintEl.textContent = 'Ketik path entry file secara manual di bawah.';
      return;
    }

    const options = allRunnables.map(f => {
      const tag = f === pkgMain ? ' (package.json main)' : (commonPriority.includes(f) ? ' (rekomendasi)' : '');
      return `<option value="${escapeHtml(f)}">${escapeHtml(f + tag)}</option>`;
    });
    if (otherFiles.length) {
      options.push(...otherFiles.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`));
    }
    options.push('<option value="__manual__">-- Ketik manual di bawah --</option>');

    selectEl.innerHTML = options.join('');

    const bestPick = allRunnables[0] || otherFiles[0] || '';
    if (bestPick && (autoPickFirst || !scriptInput.value.trim())) {
      selectEl.value = bestPick;
      scriptInput.value = bestPick;
    } else if (scriptInput.value.trim() && allRunnables.includes(scriptInput.value.trim())) {
      selectEl.value = scriptInput.value.trim();
    } else {
      selectEl.value = '__manual__';
    }

    if (hintEl) {
      hintEl.textContent = pkgMain
        ? `Terdeteksi ${allRunnables.length} file (main: ${pkgMain})`
        : `Terdeteksi ${allRunnables.length} file runnable di folder`;
    }
  } catch {
    selectEl.innerHTML = '<option value="">-- Gagal memindai folder --</option>';
    if (hintEl) hintEl.textContent = 'Gagal membaca isi folder.';
  }
}

function onPm2EntrySelect() {
  const selectEl = document.getElementById('pm2-script-select');
  const scriptInput = document.getElementById('pm2-script');
  if (!selectEl || !scriptInput) return;
  if (selectEl.value && selectEl.value !== '__manual__') {
    scriptInput.value = selectEl.value;
  } else if (selectEl.value === '__manual__') {
    scriptInput.focus();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadPm2();
  const cwdInput = document.getElementById('pm2-cwd');
  if (cwdInput) {
    cwdInput.addEventListener('blur', () => {
      if (cwdInput.value.trim()) detectPm2EntryFiles(cwdInput.value.trim(), false);
    });
    cwdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        detectPm2EntryFiles(cwdInput.value.trim(), true);
      }
    });
  }
});

async function loadNodeVersionsForSelect() {
  const sel = document.getElementById('pm2-node-interpreter');
  if (!sel) return;
  try {
    const res = await fetch('/api/node/versions');
    const data = await res.json();
    const installed = (data.versions || []).filter(v => v.installed && v.binPath);
    sel.innerHTML = `<option value="">System Default (${escapeHtml(data.activeNode || '-')})</option>` +
      installed.map(v => `<option value="${escapeHtml(v.binPath)}">Node.js ${escapeHtml(v.fullVersion)} (${escapeHtml(v.source)})</option>`).join('');
  } catch {}
}

document.addEventListener('DOMContentLoaded', loadNodeVersionsForSelect);
