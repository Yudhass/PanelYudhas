/* Projek Python - Process Manager Script */
let pyAppsCache = [];
let pyRuntimesCache = [];
let pyDetectedPresets = [];
let activeDetailProject = '';
let activeDetailTab = 'overview';
let pyLogTimer = null;
let pyPipStreamSource = null;

// Folder picker state
let pyTreeCache = {};
let pyTreeSelected = '/var/www';
let pyTreeExpanded = new Set(['/var', '/var/www']);

function formatBytesMb(bytes) {
  if (!bytes) return '0 MB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function formatUptime(ts) {
  if (!ts) return '-';
  const sec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}h ${h}j`;
  if (h > 0) return `${h}j ${m}m`;
  if (m > 0) return `${m}m`;
  return `${sec}d`;
}

function getQueryParam(key) {
  return new URLSearchParams(window.location.search).get(key) || '';
}

function setUrlState(project, tab) {
  const url = new URL(window.location.href);
  if (project) url.searchParams.set('project', project);
  else url.searchParams.delete('project');
  if (project && tab) url.searchParams.set('tab', tab);
  else url.searchParams.delete('tab');
  window.history.replaceState({}, '', url.toString());
}

async function loadPyInterpreters() {
  try {
    const res = await fetch('/api/python/versions');
    const data = await res.json();
    pyRuntimesCache = (data.versions || []).filter((v) => v.installed);
    const sel = document.getElementById('py-interpreter');
    if (sel) {
      const current = sel.value;
      const opts = [
        `<option value="">Otomatis (Gunakan .venv jika ada, else System Default)</option>`,
        `<option value="venv">Gunakan Virtual Environment Project (.venv / venv)</option>`,
        `<option value="system">System Default (${escapeHtml(data.activePython || 'python3')})</option>`
      ];
      for (const v of pyRuntimesCache) {
        opts.push(`<option value="${escapeHtml(v.binPath)}">${escapeHtml(v.label)} (${escapeHtml(v.fullVersion)} · ${escapeHtml(v.source)})</option>`);
      }
      sel.innerHTML = opts.join('');
      if (current) sel.value = current;
    }
  } catch {}
}

function onPyModeChange() {
  const mode = document.getElementById('py-mode')?.value || 'script';
  const scriptWrap = document.getElementById('py-script-wrap');
  const cmdWrap = document.getElementById('py-command-wrap');
  if (mode === 'command') {
    scriptWrap?.classList.add('hidden');
    cmdWrap?.classList.remove('hidden');
  } else {
    scriptWrap?.classList.remove('hidden');
    cmdWrap?.classList.add('hidden');
  }
}

function applyFrameworkPreset(presetId) {
  const preset = pyDetectedPresets.find((p) => p.id === presetId);
  if (preset) {
    document.getElementById('py-mode').value = preset.mode;
    onPyModeChange();
    if (preset.mode === 'script') {
      document.getElementById('py-script').value = preset.script || '';
      document.getElementById('py-args').value = preset.args || '';
    } else {
      document.getElementById('py-custom-cmd').value = preset.command || '';
    }
    if (preset.port) document.getElementById('py-port').value = preset.port;
    return;
  }

  // Built-in quick presets (for any framework even before detection)
  const builtins = {
    'plain': { mode: 'script', script: 'main.py', args: '', fw: 'Python Script', port: '' },
    'fastapi': { mode: 'command', command: 'uvicorn main:app --host 0.0.0.0 --port 8000', fw: 'FastAPI', port: '8000' },
    'flask': { mode: 'command', command: 'gunicorn app:app --bind 0.0.0.0:8000 --workers 2', fw: 'Flask', port: '8000' },
    'django': { mode: 'command', command: 'gunicorn project.wsgi:application --bind 0.0.0.0:8000 --workers 2', fw: 'Django', port: '8000' },
    'streamlit': { mode: 'command', command: 'streamlit run app.py --server.port 8501 --server.address 0.0.0.0 --server.headless true', fw: 'Streamlit', port: '8501' },
    'gradio': { mode: 'script', script: 'app.py', args: '', fw: 'Gradio', port: '7860' },
    'bot': { mode: 'script', script: 'bot.py', args: '', fw: 'Bot Python', port: '' }
  };
  const b = builtins[presetId];
  if (!b) return;
  document.getElementById('py-framework').value = b.fw;
  document.getElementById('py-mode').value = b.mode;
  onPyModeChange();
  if (b.mode === 'script') {
    document.getElementById('py-script').value = b.script;
    document.getElementById('py-args').value = b.args;
  } else {
    document.getElementById('py-custom-cmd').value = b.command;
  }
  if (b.port) document.getElementById('py-port').value = b.port;
}

async function detectPyProject() {
  const cwd = (document.getElementById('py-cwd')?.value || '').trim();
  const hintEl = document.getElementById('py-detect-hint');
  const selEl = document.getElementById('py-script-select');
  const presetWrap = document.getElementById('py-detected-presets');
  if (!cwd) {
    if (hintEl) hintEl.textContent = 'Pilih atau ketik folder project terlebih dahulu.';
    return;
  }
  if (hintEl) hintEl.textContent = `Memindai ${cwd}...`;

  try {
    const res = await fetch('/api/python/detect-project', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd })
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      if (hintEl) hintEl.textContent = data.error || 'Folder tidak dapat dipindai';
      return;
    }

    // Fill entry file select
    if (selEl) {
      const files = data.pyFiles || [];
      if (!files.length) {
        selEl.innerHTML = '<option value="">-- Tidak ada file .py di root --</option>';
      } else {
        selEl.innerHTML = files.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
        document.getElementById('py-script').value = data.suggestedEntry || files[0];
      }
    }

    // Fill framework
    if (data.framework) {
      document.getElementById('py-framework').value = data.framework;
    }

    // Fill port
    if (data.detectedPort) {
      document.getElementById('py-port').value = data.detectedPort;
    }

    // Fill env if form textarea is empty
    const envEl = document.getElementById('py-env');
    if (envEl && !envEl.value.trim() && data.envContent) {
      envEl.value = data.envContent;
    }

    // Auto-check venv & requirements status
    const createVenvEl = document.getElementById('py-create-venv');
    if (createVenvEl) createVenvEl.checked = !data.venv;

    const installDepsEl = document.getElementById('py-install-deps');
    if (installDepsEl) installDepsEl.checked = Boolean(data.hasRequirements);

    // Hint summary
    const tags = [`Framework: ${data.framework}`];
    if (data.venv) tags.push(`venv: ${data.venv.name}`);
    if (data.hasRequirements) tags.push('requirements.txt ✓');
    if (data.hasPyproject) tags.push('pyproject.toml ✓');
    if (data.hasEnv) tags.push('.env ✓');
    if (hintEl) hintEl.textContent = tags.join(' · ');

    // Render detected presets
    pyDetectedPresets = data.presets || [];
    if (presetWrap) {
      if (pyDetectedPresets.length) {
        presetWrap.innerHTML = pyDetectedPresets.map((p) =>
          `<button type="button" onclick="applyFrameworkPreset('${escapeJs(p.id)}')" class="btn btn-secondary btn-sm !py-1 !px-2.5 !text-[11px]">${escapeHtml(p.label)}</button>`
        ).join('');
        presetWrap.classList.remove('hidden');
      } else {
        presetWrap.innerHTML = '';
        presetWrap.classList.add('hidden');
      }
    }

    // Fill default app name from folder name if empty
    const nameEl = document.getElementById('py-name');
    if (nameEl && !nameEl.value.trim()) {
      const base = cwd.replace(/\/+$/, '').split('/').pop() || '';
      nameEl.value = base.toLowerCase().replace(/[^a-z0-9._-]/g, '-');
    }
  } catch (err) {
    if (hintEl) hintEl.textContent = err.message;
  }
}

function onPyEntrySelect() {
  const val = document.getElementById('py-script-select')?.value || '';
  if (val) document.getElementById('py-script').value = val;
}

async function startPyApp() {
  const name = (document.getElementById('py-name')?.value || '').trim();
  const cwd = (document.getElementById('py-cwd')?.value || '').trim();
  const mode = document.getElementById('py-mode')?.value || 'script';
  const script = (document.getElementById('py-script')?.value || '').trim();
  const args = (document.getElementById('py-args')?.value || '').trim();
  const customCommand = (document.getElementById('py-custom-cmd')?.value || '').trim();
  const framework = (document.getElementById('py-framework')?.value || 'Python Script').trim();
  const interpreter = document.getElementById('py-interpreter')?.value || '';
  const port = (document.getElementById('py-port')?.value || '').trim();
  const envContent = document.getElementById('py-env')?.value ?? '';
  const createVenv = Boolean(document.getElementById('py-create-venv')?.checked);
  const installDeps = Boolean(document.getElementById('py-install-deps')?.checked);

  if (!name) return uiToast('Nama aplikasi wajib diisi', 'warn');
  if (!cwd) return uiToast('Folder project wajib diisi', 'warn');
  if (mode === 'script' && !script) return uiToast('Entry file Python wajib diisi', 'warn');
  if (mode === 'command' && !customCommand) return uiToast('Custom command wajib diisi', 'warn');

  showLoading(createVenv || installDeps ? 'Menyiapkan environment & menjalankan aplikasi Python...' : `Menjalankan ${name}...`);
  try {
    const res = await fetch('/api/python/apps/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name, cwd, mode, script, args, customCommand, framework,
        interpreter, port, envContent, createVenv, installDeps
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menjalankan aplikasi Python', 'error');
    uiToast(`Aplikasi "${name}" berhasil dijalankan (Python ${data.pythonVersion || 'OK'})`, 'success');
    await loadPyApps();
  } finally {
    hideLoading();
  }
}

async function loadPyApps() {
  const listEl = document.getElementById('py-apps-list');
  if (!listEl) return;
  try {
    const res = await fetch('/api/python/apps');
    const data = await res.json();
    pyAppsCache = data.apps || [];

    const countEl = document.getElementById('py-apps-count');
    if (countEl) {
      const online = pyAppsCache.filter((a) => a.status === 'online').length;
      countEl.textContent = `${online} online / ${pyAppsCache.length} projek`;
    }

    if (!pyAppsCache.length) {
      listEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-6 text-center">Belum ada aplikasi Python yang berjalan. Isi form di atas untuk deploy aplikasi Python pertama Anda.</div>';
      return;
    }

    listEl.innerHTML = pyAppsCache.map((app) => {
      const statusCls = app.status === 'online' ? 'badge-on' : (app.status === 'stopped' ? 'badge-off' : 'badge-warn');
      const runLabel = app.mode === 'command' ? app.customCommand : `${app.script}${app.args ? ' ' + app.args : ''}`;
      return `
        <div class="panel-row flex-col sm:flex-row sm:items-center gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <button type="button" onclick="openPyDetail('${escapeJs(app.name)}')" class="font-semibold text-[15px] text-[#F1F5F8] hover:text-[#3DD6B3] transition text-left">${escapeHtml(app.name)}</button>
              <span class="badge ${statusCls}">${escapeHtml(app.status)}</span>
              <span class="badge badge-warn !text-[10px]">${escapeHtml(app.framework || 'Python')}</span>
              ${app.pythonVersion ? `<span class="text-[11px] text-[#7BE3C9] mono">Py ${escapeHtml(app.pythonVersion)}</span>` : ''}
              ${app.port ? `<span class="text-[11px] text-[#9AA8B6] mono">:${escapeHtml(app.port)}</span>` : ''}
              ${app.venvPath ? `<span class="text-[10px] text-[#8B99A7] border border-[#2A3440] rounded px-1.5 py-0.5 mono">venv</span>` : ''}
            </div>
            <div class="text-[11px] text-[#718192] mono mt-1 truncate">${escapeHtml(app.cwd)} · ${escapeHtml(runLabel)}</div>
            <div class="text-[11px] text-[#8B99A7] mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
              <span>CPU: <strong class="text-[#C9D5E1]">${app.cpu ?? 0}%</strong></span>
              <span>RAM: <strong class="text-[#C9D5E1]">${formatBytesMb(app.memory)}</strong></span>
              <span>Uptime: <strong class="text-[#C9D5E1]">${formatUptime(app.uptime)}</strong></span>
              <span>Restart: <strong class="text-[#C9D5E1]">${app.restarts ?? 0}</strong></span>
            </div>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap shrink-0">
            <button type="button" onclick="openPyDetail('${escapeJs(app.name)}')" class="btn btn-secondary btn-sm !px-2.5">Detail</button>
            <button type="button" onclick="openPyDetail('${escapeJs(app.name)}', 'logs')" class="btn btn-ghost btn-sm !px-2.5">Log</button>
            ${app.status === 'online'
              ? `<button type="button" onclick="pyAppAction('${escapeJs(app.name)}', 'restart')" class="btn btn-warn btn-sm !px-2.5">Restart</button>
                 <button type="button" onclick="pyAppAction('${escapeJs(app.name)}', 'stop')" class="btn btn-secondary btn-sm !px-2.5">Stop</button>`
              : `<button type="button" onclick="pyAppAction('${escapeJs(app.name)}', 'start')" class="btn btn-primary btn-sm !px-2.5">Start</button>`}
            <button type="button" onclick="pyAppAction('${escapeJs(app.name)}', 'delete')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
          </div>
        </div>`;
    }).join('');
  } catch (err) {
    listEl.innerHTML = `<div class="text-xs text-[#F07167] py-4">${escapeHtml(err.message)}</div>`;
  }
}

async function pyAppAction(name, action) {
  if (action === 'delete') {
    const ok = await uiConfirm({
      title: `Hapus Projek ${name}`,
      message: `Hapus proses PM2 "${name}" dari daftar? File source code project di disk TIDAK akan dihapus.`,
      confirmText: 'Ya, hapus',
      danger: true
    });
    if (!ok) return;
  }
  showLoading(`Menjalankan ${action} untuk ${name}...`);
  try {
    const res = await fetch('/api/python/apps/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, action })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || `Gagal ${action} ${name}`, 'error');
    uiToast(`${name} berhasil di-${action}`, 'success');
    if (action === 'delete' && activeDetailProject === name) {
      closePyDetail();
    } else if (activeDetailProject === name) {
      await loadPyDetailData(name);
    }
    await loadPyApps();
  } finally {
    hideLoading();
  }
}

/* ==================== Detail View ==================== */
async function openPyDetail(name, tab = 'overview') {
  activeDetailProject = name;
  activeDetailTab = tab || 'overview';
  setUrlState(name, activeDetailTab);

  document.getElementById('py-projects-overview').classList.add('hidden');
  document.getElementById('py-project-detail').classList.remove('hidden');
  document.getElementById('py-detail-name').textContent = name;

  switchPyDetailTab(activeDetailTab);
  await loadPyDetailData(name);
}

function closePyDetail() {
  stopPyLogPolling();
  activeDetailProject = '';
  setUrlState('', '');
  document.getElementById('py-project-detail').classList.add('hidden');
  document.getElementById('py-projects-overview').classList.remove('hidden');
  loadPyApps();
}

function switchPyDetailTab(tab) {
  activeDetailTab = tab;
  setUrlState(activeDetailProject, tab);
  stopPyLogPolling();

  document.querySelectorAll('.py-dtab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.py-dtab-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== `py-dtab-${tab}`);
  });

  if (tab === 'logs' && activeDetailProject) {
    loadPyDetailLogs();
    pyLogTimer = setInterval(loadPyDetailLogs, 4000);
  }
}

function stopPyLogPolling() {
  if (pyLogTimer) {
    clearInterval(pyLogTimer);
    pyLogTimer = null;
  }
}

async function loadPyDetailData(name) {
  const res = await fetch(`/api/python/apps/detail?name=${encodeURIComponent(name)}`);
  const data = await res.json();
  if (!res.ok || data.error) return uiToast(data.error || 'Gagal memuat detail projek', 'error');

  const statusCls = data.status === 'online' ? 'badge-on' : (data.status === 'stopped' ? 'badge-off' : 'badge-warn');
  const statusEl = document.getElementById('py-detail-status');
  if (statusEl) {
    statusEl.textContent = data.status;
    statusEl.className = `badge ${statusCls}`;
  }
  document.getElementById('py-detail-fw').textContent = data.framework || 'Python';
  document.getElementById('py-detail-cwd').textContent = data.cwd || '-';
  document.getElementById('py-detail-ver').textContent = data.pythonVersion ? `Python ${data.pythonVersion}` : '-';
  document.getElementById('py-detail-interp').textContent = data.interpreter || '-';
  document.getElementById('py-detail-venv').textContent = data.venv ? data.venv.path : 'Tidak memakai venv';
  document.getElementById('py-detail-port').textContent = data.port ? `Port ${data.port}` : 'Tidak ditentukan';
  document.getElementById('py-detail-cpu').textContent = `${data.cpu ?? 0}%`;
  document.getElementById('py-detail-ram').textContent = formatBytesMb(data.memory);
  document.getElementById('py-detail-uptime').textContent = formatUptime(data.uptime);
  document.getElementById('py-detail-restarts').textContent = String(data.restarts ?? 0);
  document.getElementById('py-detail-cmd').textContent = data.mode === 'command'
    ? data.customCommand
    : `${data.interpreter} ${data.script}${data.args ? ' ' + data.args : ''}`;

  document.getElementById('py-detail-env-editor').value = data.envContent || '';
  document.getElementById('py-detail-req-editor').value = data.requirementsContent || '';

  const pkgEl = document.getElementById('py-detail-pkg-list');
  const pkgs = data.packages || [];
  if (pkgEl) {
    pkgEl.innerHTML = pkgs.length
      ? pkgs.map((p) => `<span class="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#11181E] border border-[#26313C] text-[11px] mono text-[#C9D5E1]">${escapeHtml(p.name)} <span class="text-[#7E8D9C]">${escapeHtml(p.version)}</span></span>`).join('')
      : '<div class="text-xs text-[#7E8D9C]">Tidak ada paket pip terdeteksi.</div>';
  }
}

async function loadPyDetailLogs() {
  if (!activeDetailProject) return;
  const res = await fetch(`/api/python/apps/logs?name=${encodeURIComponent(activeDetailProject)}&lines=200`);
  const data = await res.json();
  const outEl = document.getElementById('py-detail-log-out');
  const errEl = document.getElementById('py-detail-log-err');
  if (outEl) {
    outEl.textContent = data.out || '(Belum ada output log)';
    outEl.scrollTop = outEl.scrollHeight;
  }
  if (errEl) {
    errEl.textContent = data.err || '(Tidak ada error log)';
    errEl.scrollTop = errEl.scrollHeight;
  }
}

async function clearPyDetailLogs() {
  if (!activeDetailProject) return;
  await fetch('/api/python/apps/logs/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: activeDetailProject })
  });
  uiToast('Log berhasil dibersihkan', 'success');
  await loadPyDetailLogs();
}

async function savePyDetailEnv(restart = false) {
  if (!activeDetailProject) return;
  const content = document.getElementById('py-detail-env-editor').value;
  showLoading(restart ? 'Menyimpan .env & restart...' : 'Menyimpan .env...');
  try {
    const res = await fetch('/api/python/apps/save-env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: activeDetailProject, content, restart })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan .env', 'error');
    uiToast(restart ? '.env disimpan & aplikasi direstart' : '.env berhasil disimpan', 'success');
    await loadPyDetailData(activeDetailProject);
  } finally {
    hideLoading();
  }
}

async function savePyRequirements() {
  if (!activeDetailProject) return;
  const content = document.getElementById('py-detail-req-editor').value;
  showLoading('Menyimpan requirements.txt...');
  try {
    const res = await fetch('/api/python/apps/save-requirements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: activeDetailProject, content })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan requirements.txt', 'error');
    uiToast('requirements.txt berhasil disimpan', 'success');
  } finally {
    hideLoading();
  }
}

function streamPyPipInstall(pkg = '') {
  if (!activeDetailProject) return;
  if (pyPipStreamSource) {
    try { pyPipStreamSource.close(); } catch {}
    pyPipStreamSource = null;
  }
  const wrap = document.getElementById('py-detail-pip-log-wrap');
  const box = document.getElementById('py-detail-pip-log');
  if (wrap) wrap.classList.remove('hidden');
  if (box) box.textContent = pkg ? `Menginstall paket ${pkg}...\n` : `Menginstall dari requirements.txt...\n`;

  const url = `/api/python/apps/install-deps/stream?name=${encodeURIComponent(activeDetailProject)}&pkg=${encodeURIComponent(pkg)}`;
  const es = new EventSource(url);
  pyPipStreamSource = es;

  es.onmessage = async (event) => {
    try {
      const payload = JSON.parse(event.data || '{}');
      if (payload.text && box) {
        box.textContent += payload.text;
        box.scrollTop = box.scrollHeight;
      }
      if (payload.done) {
        es.close();
        pyPipStreamSource = null;
        uiToast(payload.ok ? 'Instalasi dependencies selesai' : 'Instalasi dependencies gagal', payload.ok ? 'success' : 'error');
        await loadPyDetailData(activeDetailProject);
      }
    } catch {}
  };
  es.onerror = () => {
    if (pyPipStreamSource === es) {
      es.close();
      pyPipStreamSource = null;
    }
  };
}

function installCustomPipInDetail() {
  const inp = document.getElementById('py-detail-pkg-input');
  const pkg = (inp?.value || '').trim();
  if (!pkg) return uiToast('Masukkan nama paket pip', 'warn');
  streamPyPipInstall(pkg);
  if (inp) inp.value = '';
}

/* ==================== Folder Picker Modal ==================== */
async function fetchPyTreeDirs(dirPath) {
  const norm = (dirPath || '/').replace(/\/+$/, '') || '/';
  if (pyTreeCache[norm]) return pyTreeCache[norm];
  try {
    const res = await fetch('/api/files/list?path=' + encodeURIComponent(norm));
    const data = await res.json();
    if (!res.ok || data.error) return [];
    const dirs = (data.items || []).filter((i) => i.isDirectory).map((i) => ({ name: i.name, path: i.path }));
    pyTreeCache[norm] = dirs;
    return dirs;
  } catch {
    return [];
  }
}

async function openPyFolderModal() {
  pyTreeCache = {};
  const cur = (document.getElementById('py-cwd')?.value || '').trim() || '/var/www';
  pyTreeSelected = cur;
  document.getElementById('py-folder-modal').classList.add('open');
  document.getElementById('py-tree-selected').textContent = pyTreeSelected;
  await renderPyTree();
}

function closePyFolderModal() {
  document.getElementById('py-folder-modal').classList.remove('open');
}

function applyPyFolderSelection() {
  document.getElementById('py-cwd').value = pyTreeSelected;
  closePyFolderModal();
  detectPyProject();
}

async function togglePyTreeNode(dirPath) {
  if (pyTreeExpanded.has(dirPath)) pyTreeExpanded.delete(dirPath);
  else pyTreeExpanded.add(dirPath);
  await renderPyTree();
}

function selectPyTreeNode(dirPath) {
  pyTreeSelected = dirPath;
  document.getElementById('py-tree-selected').textContent = dirPath;
  renderPyTree();
}

async function buildPyTreeHtml(dirPath, depth = 0) {
  const dirs = await fetchPyTreeDirs(dirPath);
  let html = '';
  for (const d of dirs) {
    const expanded = pyTreeExpanded.has(d.path);
    const active = pyTreeSelected === d.path;
    const pad = depth * 16 + 8;
    html += `
      <div class="flex items-center gap-1.5 py-1.5 pr-2 rounded-lg cursor-pointer ${active ? 'bg-[#1D2A2A] text-[#3DD6B3]' : 'text-[#C9D5E1] hover:bg-[#1C242C]'}" style="padding-left:${pad}px">
        <button type="button" onclick="event.stopPropagation(); togglePyTreeNode('${escapeJs(d.path)}')" class="w-4 h-4 flex items-center justify-center text-[#7E8D9C]">${expanded ? '▾' : '▸'}</button>
        <div onclick="selectPyTreeNode('${escapeJs(d.path)}')" class="flex-1 truncate text-xs mono">${escapeHtml(d.name)}</div>
      </div>`;
    if (expanded) html += await buildPyTreeHtml(d.path, depth + 1);
  }
  return html;
}

async function renderPyTree() {
  const body = document.getElementById('py-tree-body');
  if (!body) return;
  const roots = ['/var/www', '/opt', '/root', '/home'];
  let html = '';
  for (const r of roots) {
    const expanded = pyTreeExpanded.has(r);
    const active = pyTreeSelected === r;
    html += `
      <div class="flex items-center gap-1.5 py-1.5 px-2 rounded-lg cursor-pointer ${active ? 'bg-[#1D2A2A] text-[#3DD6B3]' : 'text-[#E7EDF2] hover:bg-[#1C242C]'}">
        <button type="button" onclick="event.stopPropagation(); togglePyTreeNode('${escapeJs(r)}')" class="w-4 h-4 flex items-center justify-center text-[#7E8D9C]">${expanded ? '▾' : '▸'}</button>
        <div onclick="selectPyTreeNode('${escapeJs(r)}')" class="flex-1 truncate text-xs mono font-medium">${escapeHtml(r)}</div>
      </div>`;
    if (expanded) html += await buildPyTreeHtml(r, 1);
  }
  body.innerHTML = html;
}

document.addEventListener('DOMContentLoaded', async () => {
  await Promise.all([loadPyInterpreters(), loadPyApps()]);
  const proj = getQueryParam('project');
  const tab = getQueryParam('tab') || 'overview';
  if (proj) {
    openPyDetail(proj, tab);
  }
});
