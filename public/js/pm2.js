/* Node.js / PM2 Route Script */
let pm2TreeExpanded = new Set(['/']);
let pm2TreeCache = {};
let pm2LogSource = null;
let pm2ActiveLogApp = '';
let pm2LogLive = false;
let activeNodeProjectDetail = null;
let nodeVersionsData = [];
let npdLogSource = null;
let npdLogLive = false;
let activeNpdTab = 'runtime';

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
          ${app.cwd ? (() => {
            const scripts = Object.keys(app.pkgScripts || {});
            const selId = 'pm2-app-script-' + app.pm_id;
            const scriptPicker = scripts.length
              ? `<select id="${selId}" class="input-field !w-auto !py-1 !px-2 !text-xs mono">${scripts.map(s => `<option value="${escapeHtml(s)}">npm run ${escapeHtml(s)}</option>`).join('')}</select><button onclick="runProjectSelectedScript('${escapeJs(app.name)}', '${escapeJs(app.cwd)}', '${selId}')" class="btn btn-primary btn-sm !px-2.5">Run</button>`
              : `<button onclick="runProjectNpmStart('${escapeJs(app.name)}', '${escapeJs(app.cwd)}')" class="btn btn-secondary btn-sm !px-2.5">npm start</button>`;
            return `<button onclick="runProjectNpmInstall('${escapeJs(app.name)}', '${escapeJs(app.cwd)}')" class="btn btn-secondary btn-sm !px-2.5" title="Jalankan npm install di ${escapeHtml(app.cwd)}">npm install</button>${scriptPicker}<button onclick="promptProjectCustomCmd('${escapeJs(app.name)}', '${escapeJs(app.cwd)}')" class="btn btn-secondary btn-sm !px-2.5" title="Jalankan custom command">Cmd</button>`;
          })() : ''}
          <button type="button" onclick="openNodeProjectDetail('${escapeJs(app.name)}')" class="btn btn-secondary btn-sm !px-2.5">Detail &amp; Pengaturan</button>
          <button onclick="pm2Logs('${escapeJs(app.name)}')" class="btn btn-ghost btn-sm !px-2.5">Logs</button>
          <button onclick="pm2Action('${escapeJs(app.name)}', 'restart')" class="btn btn-warn btn-sm !px-2.5">Restart</button>
          <button onclick="pm2Action('${escapeJs(app.name)}', 'stop')" class="btn btn-secondary btn-sm !px-2.5">Stop</button>
          <button onclick="pm2Action('${escapeJs(app.name)}', 'delete')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
        </div>
      </div>`;
  }).join('');
}

async function startPm2App() {
  const name = document.getElementById('pm2-name').value.trim();
  const cwd = document.getElementById('pm2-cwd').value.trim();
  const script = document.getElementById('pm2-script').value.trim();
  const npmScript = (document.getElementById('pm2-pkg-script')?.value || '').trim();
  const customCommand = (document.getElementById('pm2-custom-cmd')?.value || '').trim();

  if (!name || !cwd || (!script && !npmScript && !customCommand)) {
    return uiToast('Nama app, Folder project, dan Entry file / Command wajib diisi', 'warn');
  }

  showLoading(`Menjalankan ${name} via PM2...`);
  try {
    const res = await fetch('/api/pm2/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        cwd,
        script,
        npmScript: customCommand ? '' : npmScript,
        customCommand,
        envVars: document.getElementById('pm2-env').value,
        npmInstall: document.getElementById('pm2-npminstall').checked,
        interpreter: (document.getElementById('pm2-node-interpreter')?.value || '')
      })
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { data = { error: text || `HTTP ${res.status}` }; }
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menjalankan aplikasi', 'error');
    uiToast('Aplikasi berhasil dijalankan di PM2', 'success');
    await loadPm2();
  } catch (err) {
    uiToast(err.message || 'Terjadi kesalahan jaringan', 'error');
  } finally {
    hideLoading();
  }
}

function onPm2PkgScriptSelect() {
  const sel = document.getElementById('pm2-pkg-script');
  const cmdInput = document.getElementById('pm2-custom-cmd');
  if (!sel || !cmdInput) return;
  const val = sel.value.trim();
  if (!val) {
    cmdInput.value = '';
    return;
  }
  cmdInput.value = val === 'start' ? 'npm start' : `npm run ${val}`;
}

async function runFormCustomCommand() {
  const name = document.getElementById('pm2-name').value.trim();
  const cwd = document.getElementById('pm2-cwd').value.trim();
  const npmScript = (document.getElementById('pm2-pkg-script')?.value || '').trim();
  const customCommand = (document.getElementById('pm2-custom-cmd')?.value || '').trim() || (npmScript ? `npm run ${npmScript}` : 'npm start');
  if (!name || !cwd) return uiToast('Nama app dan Folder project wajib diisi', 'warn');

  showLoading(`Menjalankan "${customCommand}" via PM2...`);
  try {
    const res = await fetch('/api/pm2/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        cwd,
        customCommand,
        envVars: document.getElementById('pm2-env').value,
        npmInstall: document.getElementById('pm2-npminstall').checked,
        interpreter: (document.getElementById('pm2-node-interpreter')?.value || '')
      })
    });
    const data = await res.json();
    if (data.error) return uiToast(data.error, 'error');
    uiToast(`${name} berhasil dijalankan dengan ${customCommand}`, 'success');
    loadPm2();
  } finally {
    hideLoading();
  }
}

async function runProjectSelectedScript(name, cwd, selId) {
  const sel = document.getElementById(selId);
  const scriptName = sel ? sel.value : 'start';
  if (!scriptName) return;
  if (!(await uiConfirm({
    title: 'Jalankan Script package.json',
    message: `Jalankan "${name}" dengan "npm run ${scriptName}" di ${cwd}?`,
    confirmText: 'Jalankan'
  }))) return;

  showLoading(`Menjalankan npm run ${scriptName} untuk ${name}...`);
  try {
    const res = await fetch('/api/pm2/run-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, cwd, npmScript: scriptName })
    });
    const data = await res.json();
    if (data.error) return uiToast(data.error, 'error');
    uiToast(`${name} dijalankan dengan npm run ${scriptName}`, 'success');
    loadPm2();
  } finally {
    hideLoading();
  }
}

async function promptProjectCustomCmd(name, cwd) {
  const cmd = await uiPrompt({
    title: `Custom Command (${name})`,
    message: 'Masukkan perintah untuk dijalankan via PM2 (contoh: npm run dev, npm run start, node server.js):',
    defaultValue: 'npm run dev',
    placeholder: 'npm run dev'
  });
  if (!cmd || !cmd.trim()) return;
  showLoading(`Menjalankan "${cmd.trim()}" untuk ${name}...`);
  try {
    const res = await fetch('/api/pm2/run-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, cwd, customCommand: cmd.trim() })
    });
    const data = await res.json();
    if (data.error) return uiToast(data.error, 'error');
    uiToast(`${name} dijalankan dengan ${cmd.trim()}`, 'success');
    loadPm2();
  } finally {
    hideLoading();
  }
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
    let pkgScripts = {};
    if (files.includes('package.json')) {
      try {
        const pkgRes = await fetch('/api/files/read?path=' + encodeURIComponent(dir + '/package.json'));
        const pkgData = await pkgRes.json();
        if (pkgData && pkgData.content) {
          const pkg = JSON.parse(pkgData.content);
          if (pkg.main && typeof pkg.main === 'string') {
            pkgMain = pkg.main.replace(/^\.\//, '');
          }
          if (pkg.scripts && typeof pkg.scripts === 'object') {
            pkgScripts = pkg.scripts;
          }
        }
      } catch {}
    }
    const pkgScriptSel = document.getElementById('pm2-pkg-script');
    if (pkgScriptSel) {
      const keys = Object.keys(pkgScripts);
      pkgScriptSel.innerHTML = '<option value="">-- Gunakan Entry File --</option>' +
        keys.map(k => `<option value="${escapeHtml(k)}">npm run ${escapeHtml(k)} — ${escapeHtml(String(pkgScripts[k]).slice(0, 45))}</option>`).join('');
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
  try {
    const res = await fetch('/api/node/versions');
    const data = await res.json();
    nodeVersionsData = (data.versions || []).filter(v => v.installed && v.binPath);
    if (sel) {
      sel.innerHTML = `<option value="">System Default (${escapeHtml(data.activeNode || '-')})</option>` +
        nodeVersionsData.map(v => `<option value="${escapeHtml(v.binPath)}">Node.js ${escapeHtml(v.fullVersion)} (${escapeHtml(v.source)})</option>`).join('');
    }
  } catch {}
}

document.addEventListener('DOMContentLoaded', loadNodeVersionsForSelect);

function formatPm2Uptime(uptimeMs) {
  if (!uptimeMs) return '-';
  const diffSec = Math.max(0, Math.floor((Date.now() - Number(uptimeMs)) / 1000));
  if (diffSec < 60) return `${diffSec}d`;
  const m = Math.floor(diffSec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}j ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}h ${h % 24}j`;
}

function renderNpdInterpreterSelect(currentInterp) {
  const sel = document.getElementById('npd-interpreter');
  if (!sel) return;
  const options = ['<option value="">System Default</option>'];
  const knownPaths = new Set();
  for (const v of nodeVersionsData) {
    knownPaths.add(v.binPath);
    const selected = currentInterp === v.binPath ? 'selected' : '';
    options.push(`<option value="${escapeHtml(v.binPath)}" ${selected}>Node.js ${escapeHtml(v.fullVersion)} (${escapeHtml(v.source)})</option>`);
  }
  if (currentInterp && !knownPaths.has(currentInterp) && currentInterp !== 'node' && currentInterp !== 'none') {
    options.push(`<option value="${escapeHtml(currentInterp)}" selected>${escapeHtml(currentInterp)}</option>`);
  }
  sel.innerHTML = options.join('');
}

function switchNpdTab(tab, updateUrl = true) {
  const allowed = ['runtime', 'scripts', 'env', 'logs'];
  const nextTab = allowed.includes(tab) ? tab : 'runtime';
  activeNpdTab = nextTab;

  document.querySelectorAll('.npd-panel').forEach(el => el.classList.add('hidden'));
  const panel = document.getElementById(`npd-panel-${nextTab}`);
  if (panel) panel.classList.remove('hidden');

  document.querySelectorAll('.npd-tab-btn').forEach(btn => {
    const active = btn.getAttribute('data-npd-tab') === nextTab;
    btn.className = `npd-tab-btn btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`;
  });

  if (updateUrl && activeNodeProjectDetail) {
    const url = new URL(window.location.href);
    url.searchParams.set('project', activeNodeProjectDetail.name);
    url.searchParams.set('tab', nextTab);
    window.history.replaceState({ project: activeNodeProjectDetail.name, tab: nextTab }, '', url.toString());
  }

  if (nextTab === 'logs' && activeNodeProjectDetail) {
    startNpdLogs(activeNodeProjectDetail.name);
  } else {
    stopNpdLogs();
  }
}

async function openNodeProjectDetail(name, updateUrl = true, preferredTab = null) {
  showLoading(`Memuat detail ${name}...`);
  try {
    if (!nodeVersionsData.length) {
      await loadNodeVersionsForSelect();
    }
    const res = await fetch(`/api/pm2/detail/${encodeURIComponent(name)}`);
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal memuat detail projek Node.js', 'error');

    activeNodeProjectDetail = data;

    const overviewEl = document.getElementById('node-projects-overview');
    const detailEl = document.getElementById('node-project-detail');
    if (overviewEl) overviewEl.classList.add('hidden');
    if (detailEl) detailEl.classList.remove('hidden');

    document.getElementById('npd-title').textContent = data.name;
    document.getElementById('npd-subtitle').textContent = `${data.cwd || '-'} • ${data.script || '-'}`;

    const statusBadge = document.getElementById('npd-status-badge');
    statusBadge.textContent = data.status || 'unknown';
    statusBadge.className = `badge ${data.status === 'online' ? 'badge-on' : (data.status === 'stopped' ? 'badge-off' : 'badge-warn')}`;

    const nodeBadge = document.getElementById('npd-node-badge');
    nodeBadge.textContent = data.nodeVersion ? `Node ${data.nodeVersion}` : 'Node.js';
    nodeBadge.className = 'badge badge-on';

    const portBadge = document.getElementById('npd-port-badge');
    if (data.port) {
      portBadge.textContent = `Port ${data.port}`;
      portBadge.classList.remove('hidden');
    } else {
      portBadge.classList.add('hidden');
    }

    document.getElementById('npd-fm-btn').href = `/files?path=${encodeURIComponent(data.cwd || '/var/www')}`;
    document.getElementById('npd-term-btn').href = `/terminal?cwd=${encodeURIComponent(data.cwd || '/var/www')}`;

    // Metrics & Process Info
    const memMb = data.memory ? (data.memory / 1024 / 1024).toFixed(1) + ' MB' : '-';
    document.getElementById('npd-stat-cpu').textContent = `${data.cpu ?? 0}%`;
    document.getElementById('npd-stat-ram').textContent = memMb;
    document.getElementById('npd-stat-uptime').textContent = data.status === 'online' ? formatPm2Uptime(data.uptime) : '-';
    document.getElementById('npd-stat-restarts').textContent = String(data.restarts ?? 0);
    document.getElementById('npd-pid-info').textContent = `PID ${data.pid || '-'} / PM2 #${data.pm_id ?? '-'}`;

    document.getElementById('npd-info-cwd').textContent = data.cwd || '-';
    document.getElementById('npd-info-script').textContent = data.script || '-';
    document.getElementById('npd-info-args').textContent = data.args || '-';
    document.getElementById('npd-info-interp').textContent = data.interpreter || 'default';

    const pkg = data.packageJson || {};
    document.getElementById('npd-info-pkg').textContent = pkg.exists
      ? `${pkg.name || '-'} v${pkg.version || '0.0.0'} (${pkg.dependenciesCount || 0} deps)`
      : 'Tidak ada package.json';

    renderNpdInterpreterSelect(data.interpreter || '');
    const maxMemSel = document.getElementById('npd-max-mem');
    if (maxMemSel) {
      const bytes = Number(data.maxMemoryRestart || 0);
      let label = '';
      if (bytes > 0) {
        const mb = Math.round(bytes / (1024 * 1024));
        label = mb >= 1024 && mb % 1024 === 0 ? `${mb / 1024}G` : `${mb}M`;
      }
      if (label && !Array.from(maxMemSel.options).some(o => o.value === label)) {
        const opt = document.createElement('option');
        opt.value = label;
        opt.textContent = label;
        maxMemSel.appendChild(opt);
      }
      maxMemSel.value = label;
    }
    loadNodeProjectNote(data.name);

    // Tab Script & Entry File
    const relScript = (data.cwd && data.script && data.script.startsWith(data.cwd + '/'))
      ? data.script.slice(data.cwd.length + 1)
      : (data.script || '');
    document.getElementById('npd-entry-script').value = relScript;
    document.getElementById('npd-entry-args').value = data.args || '';
    document.getElementById('npd-custom-cmd').value = '';

    const scriptsListEl = document.getElementById('npd-pkg-scripts-list');
    const scripts = pkg.scripts || {};
    const scriptKeys = Object.keys(scripts);
    if (!scriptKeys.length) {
      scriptsListEl.innerHTML = '<div class="text-xs text-[#7E8D9C] py-2">Tidak ada script di package.json.</div>';
    } else {
      scriptsListEl.innerHTML = scriptKeys.map(k => `
        <div class="panel-row !py-2 !px-3 items-center">
          <div class="min-w-0">
            <div class="font-medium text-[#E7EDF2] mono">npm run ${escapeHtml(k)}</div>
            <div class="text-[11px] text-[#7E8D9C] mono truncate">${escapeHtml(String(scripts[k]))}</div>
          </div>
          <button type="button" onclick="runDetailPkgScript('${escapeJs(k)}')" class="btn btn-primary btn-sm !py-1 !px-2.5 shrink-0">Jalankan</button>
        </div>
      `).join('');
    }
    const npmOut = document.getElementById('npd-npm-output');
    if (npmOut) {
      npmOut.textContent = '';
      npmOut.classList.add('hidden');
    }

    // Tab Environment (.env)
    const envInfo = data.env || {};
    document.getElementById('npd-env-path').textContent = (envInfo.path || '.env') + (envInfo.exists ? '' : ' (belum ada - akan dibuat saat disimpan)');
    document.getElementById('npd-env-content').value = envInfo.content || '';

    const urlTab = new URL(window.location.href).searchParams.get('tab');
    const tabToOpen = preferredTab || urlTab || activeNpdTab || 'runtime';
    if (updateUrl) {
      const url = new URL(window.location.href);
      url.searchParams.set('project', data.name);
      url.searchParams.set('tab', tabToOpen);
      window.history.pushState({ project: data.name, tab: tabToOpen }, '', url.toString());
    }
    loadDetailGitInfo(data.name);
    switchNpdTab(tabToOpen, false);
  } finally {
    hideLoading();
  }
}

function closeNodeProjectDetail(updateUrl = true) {
  stopNpdLogs();
  activeNodeProjectDetail = null;
  const detailEl = document.getElementById('node-project-detail');
  const overviewEl = document.getElementById('node-projects-overview');
  if (detailEl) detailEl.classList.add('hidden');
  if (overviewEl) overviewEl.classList.remove('hidden');
  if (updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.delete('project');
    url.searchParams.delete('tab');
    window.history.pushState({}, '', url.toString());
  }
  loadPm2();
}

async function saveDetailNodeRuntime() {
  if (!activeNodeProjectDetail) return;
  const interpreter = (document.getElementById('npd-interpreter')?.value || '').trim();
  const payload = {
    name: activeNodeProjectDetail.name,
    cwd: activeNodeProjectDetail.cwd,
    script: activeNodeProjectDetail.script,
    args: activeNodeProjectDetail.args || '',
    interpreter,
    maxMemoryRestart: (document.getElementById('npd-max-mem')?.value || '').trim()
  };
  showLoading(`Menerapkan versi Node.js untuk ${activeNodeProjectDetail.name}...`);
  try {
    const res = await fetch('/api/pm2/update-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal memperbarui versi Node.js', 'error');
    uiToast('Versi Node.js diperbarui & proses direstart', 'success');
    await openNodeProjectDetail(activeNodeProjectDetail.name, false, 'runtime');
  } finally {
    hideLoading();
  }
}

async function runDetailEntryFile() {
  if (!activeNodeProjectDetail) return;
  const script = (document.getElementById('npd-entry-script')?.value || '').trim();
  const args = (document.getElementById('npd-entry-args')?.value || '').trim();
  if (!script) return uiToast('Entry file wajib diisi', 'warn');

  showLoading(`Menjalankan ${activeNodeProjectDetail.name} dengan ${script}...`);
  try {
    const res = await fetch('/api/pm2/update-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: activeNodeProjectDetail.name,
        cwd: activeNodeProjectDetail.cwd,
        script,
        args,
        interpreter: (document.getElementById('npd-interpreter')?.value || '')
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menjalankan entry file', 'error');
    uiToast(`${activeNodeProjectDetail.name} dijalankan dengan ${script}`, 'success');
    await openNodeProjectDetail(activeNodeProjectDetail.name, false, 'scripts');
  } finally {
    hideLoading();
  }
}

async function runDetailPkgScript(scriptName) {
  if (!activeNodeProjectDetail) return;
  if (!(await uiConfirm({
    title: 'Jalankan Script package.json',
    message: `Jalankan "${activeNodeProjectDetail.name}" dengan "npm run ${scriptName}"?`,
    confirmText: 'Jalankan'
  }))) return;

  showLoading(`Menjalankan npm run ${scriptName}...`);
  try {
    const res = await fetch('/api/pm2/run-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: activeNodeProjectDetail.name,
        cwd: activeNodeProjectDetail.cwd,
        npmScript: scriptName,
        interpreter: (document.getElementById('npd-interpreter')?.value || '')
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menjalankan script', 'error');
    uiToast(`${activeNodeProjectDetail.name} dijalankan dengan npm run ${scriptName}`, 'success');
    await openNodeProjectDetail(activeNodeProjectDetail.name, false, 'scripts');
  } finally {
    hideLoading();
  }
}

async function runDetailCustomCommand() {
  if (!activeNodeProjectDetail) return;
  const cmd = (document.getElementById('npd-custom-cmd')?.value || '').trim();
  if (!cmd) return uiToast('Masukkan custom command terlebih dahulu', 'warn');

  showLoading(`Menjalankan "${cmd}"...`);
  try {
    const res = await fetch('/api/pm2/run-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: activeNodeProjectDetail.name,
        cwd: activeNodeProjectDetail.cwd,
        customCommand: cmd,
        interpreter: (document.getElementById('npd-interpreter')?.value || '')
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menjalankan command', 'error');
    uiToast(`${activeNodeProjectDetail.name} dijalankan dengan ${cmd}`, 'success');
    await openNodeProjectDetail(activeNodeProjectDetail.name, false, 'scripts');
  } finally {
    hideLoading();
  }
}

async function runDetailNpmInstall() {
  if (!activeNodeProjectDetail) return;
  const outEl = document.getElementById('npd-npm-output');
  showLoading(`Menjalankan npm install di ${activeNodeProjectDetail.cwd}...`);
  try {
    const res = await fetch('/api/pm2/npm-install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd: activeNodeProjectDetail.cwd })
    });
    const data = await res.json();
    if (outEl) {
      outEl.textContent = data.output || data.error || 'Selesai.';
      outEl.classList.remove('hidden');
    }
    if (!res.ok || data.error) return uiToast(data.error || 'npm install gagal', 'error');
    uiToast('npm install selesai', 'success');
  } finally {
    hideLoading();
  }
}

async function saveDetailEnv() {
  if (!activeNodeProjectDetail) return;
  const content = document.getElementById('npd-env-content')?.value ?? '';
  const restart = Boolean(document.getElementById('npd-env-restart')?.checked);
  showLoading('Menyimpan file .env...');
  try {
    const res = await fetch('/api/pm2/env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: activeNodeProjectDetail.name,
        cwd: activeNodeProjectDetail.cwd,
        content,
        restart
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan .env', 'error');
    uiToast(data.restarted ? '.env disimpan & PM2 direstart' : '.env berhasil disimpan', 'success');
    await openNodeProjectDetail(activeNodeProjectDetail.name, false, 'env');
  } finally {
    hideLoading();
  }
}

async function detailPm2Action(action) {
  if (!activeNodeProjectDetail) return;
  const name = activeNodeProjectDetail.name;
  if (action === 'delete') {
    if (!(await uiConfirm({
      title: 'Hapus Proses PM2',
      message: `Hapus proses "${name}" dari daftar PM2?`,
      confirmText: 'Hapus',
      danger: true
    }))) return;
  }
  const res = await fetch('/api/pm2/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target: name, action })
  });
  const data = await res.json();
  if (data.error) return uiToast(data.error, 'error');
  uiToast(`Proses ${name} berhasil di-${action}`, 'success');
  if (action === 'delete') {
    closeNodeProjectDetail();
  } else {
    await openNodeProjectDetail(name, false, activeNpdTab);
  }
}

function setNpdLogsLiveState(live) {
  npdLogLive = live;
  const dot = document.getElementById('npd-logs-dot');
  const statusEl = document.getElementById('npd-logs-status');
  const toggleBtn = document.getElementById('npd-logs-toggle-btn');
  if (dot) dot.className = `w-2 h-2 rounded-full shrink-0 ${live ? 'bg-[#3DD6B3]' : 'bg-[#7E8D9C]'}`;
  if (statusEl) {
    statusEl.textContent = live ? 'Live' : 'Dijeda';
    statusEl.className = `text-[11px] shrink-0 ${live ? 'text-[#7BE3C9]' : 'text-[#8B99A7]'}`;
  }
  if (toggleBtn) toggleBtn.textContent = live ? 'Jeda Live' : 'Lanjutkan Live';
}

function startNpdLogs(name) {
  stopNpdLogs();
  const pre = document.getElementById('npd-logs');
  if (!pre || !name) return;
  pre.textContent = 'Menghubungkan stream log...\n';
  setNpdLogsLiveState(true);

  if (typeof EventSource !== 'undefined') {
    const es = new EventSource(`/api/pm2/logs/${encodeURIComponent(name)}/stream`);
    npdLogSource = es;
    let firstChunk = true;

    es.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.error) {
          pre.textContent += `[error] ${payload.error}\n`;
          return;
        }
        if (payload.text) {
          if (firstChunk) {
            pre.textContent = '';
            firstChunk = false;
          }
          pre.textContent += payload.text;
          if (pre.textContent.length > 150000) {
            pre.textContent = pre.textContent.slice(-120000);
          }
          const autoScroll = document.getElementById('npd-logs-autoscroll');
          if (!autoScroll || autoScroll.checked) {
            pre.scrollTop = pre.scrollHeight;
          }
        }
      } catch {}
    };

    es.onerror = () => {
      const statusEl = document.getElementById('npd-logs-status');
      if (statusEl && npdLogLive) statusEl.textContent = 'Menyambung ulang...';
    };
  }
}

function stopNpdLogs() {
  if (npdLogSource) {
    try { npdLogSource.close(); } catch {}
    npdLogSource = null;
  }
  setNpdLogsLiveState(false);
}

function toggleNpdLogsLive() {
  if (!activeNodeProjectDetail) return;
  if (npdLogLive) {
    stopNpdLogs();
  } else {
    startNpdLogs(activeNodeProjectDetail.name);
  }
}

function clearNpdLogs() {
  const pre = document.getElementById('npd-logs');
  if (pre) pre.textContent = '';
}

window.addEventListener('popstate', () => {
  const params = new URLSearchParams(window.location.search);
  const project = params.get('project');
  const tab = params.get('tab');
  if (project) {
    openNodeProjectDetail(project, false, tab);
  } else {
    closeNodeProjectDetail(false);
  }
});

document.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(window.location.search);
  const project = params.get('project');
  const tab = params.get('tab');
  if (project) {
    openNodeProjectDetail(project, false, tab);
  }
});

async function loadDetailGitInfo(name) {
  const metaEl = document.getElementById('npd-git-meta');
  const pullBtn = document.getElementById('npd-git-pull-btn');
  const whBox = document.getElementById('npd-git-webhook-box');
  const outEl = document.getElementById('npd-git-output');
  if (outEl) { outEl.textContent = ''; outEl.classList.add('hidden'); }
  try {
    const res = await fetch(`/api/pm2/git-info/${encodeURIComponent(name)}`);
    const data = await res.json();
    if (!data.isGitRepo) {
      if (metaEl) metaEl.textContent = 'Folder project ini belum terhubung ke repository Git (.git tidak ditemukan).';
      if (pullBtn) pullBtn.disabled = true;
    } else {
      if (metaEl) metaEl.textContent = `Branch: ${data.branch || '-'} • Commit: ${data.lastCommit || '-'}`;
      if (pullBtn) pullBtn.disabled = false;
    }
    const hook = data.webhook || {};
    if (whBox) {
      if (hook.enabled && hook.secret) {
        whBox.classList.remove('hidden');
        document.getElementById('npd-git-webhook-url').value = `${window.location.origin}/api/webhooks/git/${encodeURIComponent(name)}`;
        document.getElementById('npd-git-webhook-secret').value = hook.secret;
      } else {
        whBox.classList.add('hidden');
      }
    }
  } catch {
    if (metaEl) metaEl.textContent = 'Gagal memeriksa status Git.';
  }
}

async function runDetailGitPull() {
  if (!activeNodeProjectDetail) return;
  const runNpmInstall = Boolean(document.getElementById('npd-git-npminstall')?.checked);
  const outEl = document.getElementById('npd-git-output');
  showLoading(`Menarik update Git & restart ${activeNodeProjectDetail.name}...`);
  try {
    const res = await fetch('/api/pm2/git-pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: activeNodeProjectDetail.name,
        cwd: activeNodeProjectDetail.cwd,
        runNpmInstall
      })
    });
    const data = await res.json();
    if (outEl) {
      outEl.textContent = data.output || data.error || 'Selesai.';
      outEl.classList.remove('hidden');
    }
    if (!res.ok || data.error) return uiToast(data.error || 'Pull & Restart gagal', 'error');
    uiToast(`${activeNodeProjectDetail.name} berhasil di-pull & restart`, 'success');
    await loadDetailGitInfo(activeNodeProjectDetail.name);
  } finally {
    hideLoading();
  }
}

async function toggleDetailGitWebhook(enabled) {
  if (!activeNodeProjectDetail) return;
  const res = await fetch('/api/pm2/git-webhook/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: activeNodeProjectDetail.name,
      cwd: activeNodeProjectDetail.cwd,
      enabled,
      regenerate: enabled
    })
  });
  const data = await res.json();
  if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengatur webhook', 'error');
  uiToast(enabled ? 'Webhook GitHub diaktifkan' : 'Webhook GitHub dinonaktifkan', 'success');
  await loadDetailGitInfo(activeNodeProjectDetail.name);
}

async function loadNodeProjectNote(name) {
  const el = document.getElementById('npd-project-note');
  if (!el || !name) return;
  el.value = '';
  try {
    const res = await fetch('/api/settings/project-notes?key=' + encodeURIComponent('node:' + name));
    const data = await res.json();
    el.value = data.note || '';
  } catch {}
}

async function saveNodeProjectNote() {
  if (!activeNodeProjectDetail) return;
  const note = document.getElementById('npd-project-note')?.value || '';
  const res = await fetch('/api/settings/project-notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'node:' + activeNodeProjectDetail.name, note })
  });
  if (res.ok) uiToast('Catatan projek disimpan', 'success');
  else uiToast('Gagal menyimpan catatan', 'error');
}
