/* Runtime - Python Manager Script */
let pyInstallSource = null;

async function loadPythonVersions() {
  const res = await fetch('/api/python/versions');
  const data = await res.json();
  if (data.error) return uiToast(data.error, 'error');

  document.getElementById('py-active-ver').textContent = data.activePython && data.activePython !== '-' ? `Python ${data.activePython}` : '-';
  document.getElementById('py-active-path').textContent = data.activePath || '-';
  document.getElementById('py-active-pip').textContent = data.activePip && data.activePip !== '-' ? `pip ${data.activePip}` : '-';
  document.getElementById('py-active-pm2').textContent = data.activePm2 && data.activePm2 !== '-' ? `PM2 v${data.activePm2}` : '-';

  const sumEl = document.getElementById('py-pm2-summary');
  if (sumEl) {
    sumEl.textContent = `${data.pythonOnlineCount ?? 0} online dari ${data.pythonAppsCount ?? 0} projek Python`;
  }

  const mgrBadge = document.getElementById('py-manager-badge');
  if (mgrBadge) {
    if (data.uvReady && data.pyenvReady) {
      mgrBadge.textContent = 'uv & pyenv aktif';
      mgrBadge.className = 'badge badge-on';
    } else if (data.uvReady) {
      mgrBadge.textContent = 'uv aktif (cepat)';
      mgrBadge.className = 'badge badge-on';
    } else if (data.pyenvReady) {
      mgrBadge.textContent = 'pyenv aktif';
      mgrBadge.className = 'badge badge-on';
    } else {
      mgrBadge.textContent = 'uv / pyenv akan dipasang otomatis saat install';
      mgrBadge.className = 'badge badge-warn';
    }
  }

  const grid = document.getElementById('py-versions-grid');
  if (grid) {
    grid.innerHTML = (data.versions || []).map((v) => {
      const statusBadge = v.installed
        ? `<span class="badge badge-on">Terpasang (${escapeHtml(v.fullVersion)})</span>`
        : `<span class="badge badge-off">Belum terpasang</span>`;
      const defBadge = v.isDefault
        ? `<span class="badge badge-on">CLI Default</span>`
        : '';
      const recBadge = (!v.isDefault && v.badge === 'Rekomendasi')
        ? `<span class="badge badge-warn">Rekomendasi</span>`
        : (!v.isDefault && v.badge === 'Latest Stable'
          ? `<span class="badge badge-on">Latest</span>`
          : '');
      const sourceBadge = v.installed
        ? `<span class="badge badge-warn uppercase">${escapeHtml(v.source)}</span>`
        : '';

      const actions = v.installed
        ? `
          <div class="flex flex-wrap gap-1.5">
            ${!v.isDefault ? `<button type="button" onclick="setDefaultPython('${escapeJs(v.minor)}', '${escapeJs(v.binPath)}')" class="btn btn-secondary btn-sm !px-2.5">Set CLI Default</button>` : ''}
            <button type="button" onclick="openPyGlobalModal('${escapeJs(v.binPath || 'python3')}', '${escapeJs(v.label)}')" class="btn btn-ghost btn-sm !px-2.5">Paket pip</button>
            ${v.source !== 'system' && !v.isDefault ? `<button type="button" onclick="uninstallPythonVersion('${escapeJs(v.minor)}', '${escapeJs(v.source)}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>` : ''}
          </div>`
        : `<button type="button" onclick="installPythonVersion('${escapeJs(v.minor)}')" class="btn btn-primary btn-sm w-full">Download &amp; Install ${escapeHtml(v.label)}</button>`;

      return `
        <div class="php-ver-card ${v.installed ? 'installed' : ''}">
          <div>
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="text-[15px] font-semibold text-[#F1F5F8]">${escapeHtml(v.label)}</div>
              <div class="flex items-center gap-1.5 flex-wrap">${defBadge}${recBadge}${statusBadge}</div>
            </div>
            <div class="mt-2 flex items-center gap-2 flex-wrap text-xs text-[#8B99A7]">
              ${sourceBadge}
              <span class="mono text-[11px] text-[#718192]">Rilis stabil: v${escapeHtml(v.latest)}</span>
            </div>
            <p class="text-[11px] text-[#7E8D9C] mt-1.5">${escapeHtml(v.note || '')}</p>
            ${v.installed && v.binPath ? `<div class="text-[10px] text-[#5F7080] mono mt-1 truncate" title="${escapeHtml(v.binPath)}">${escapeHtml(v.binPath)}</div>` : ''}
          </div>
          <div class="pt-1">${actions}</div>
        </div>`;
    }).join('');
  }

  const appsEl = document.getElementById('py-pm2-apps');
  if (appsEl) {
    const apps = data.pythonApps || [];
    if (!apps.length) {
      appsEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-3">Belum ada proses Python aktif di PM2. <a href="/python-projects" class="text-[#3DD6B3] hover:underline">Buka Projek Python</a> untuk menjalankan aplikasi.</div>';
    } else {
      appsEl.innerHTML = apps.map((app) => {
        const mem = app.memory ? (app.memory / 1024 / 1024).toFixed(1) + ' MB' : '-';
        const statusClass = app.status === 'online' ? 'badge-on' : (app.status === 'stopped' ? 'badge-off' : 'badge-warn');
        return `
          <div class="panel-row items-center">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <a href="/python-projects?project=${encodeURIComponent(app.name)}" class="font-semibold text-[#E7EDF2] hover:text-[#3DD6B3] transition">${escapeHtml(app.name)}</a>
                <span class="badge badge-warn !text-[10px]">${escapeHtml(app.framework || 'Python')}</span>
                <span class="text-[11px] text-[#718192] mono">#${app.pm_id ?? '-'}</span>
                <span class="badge ${statusClass}">${escapeHtml(app.status)}</span>
              </div>
              <div class="text-[11px] text-[#718192] mono mt-1 truncate">CPU: ${app.cpu}% · RAM: ${mem} · ${escapeHtml(app.cwd)}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" onclick="pyPm2Action('${escapeJs(app.name)}', 'restart')" class="btn btn-warn btn-sm !px-2.5">Restart</button>
              <button type="button" onclick="pyPm2Action('${escapeJs(app.name)}', 'stop')" class="btn btn-secondary btn-sm !px-2.5">Stop</button>
            </div>
          </div>`;
      }).join('');
    }
  }
}

function getSelectedInstallMethod() {
  const el = document.getElementById('py-install-method');
  return el ? el.value : 'uv';
}

function installPythonVersion(minor) {
  if (pyInstallSource) {
    try { pyInstallSource.close(); } catch {}
    pyInstallSource = null;
  }

  const method = getSelectedInstallMethod();
  const wrap = document.getElementById('py-install-log-wrap');
  const logBox = document.getElementById('py-install-log');
  const statusEl = document.getElementById('py-install-status');

  if (wrap) wrap.classList.remove('hidden');
  if (logBox) logBox.textContent = `Memulai instalasi Python ${minor} menggunakan ${method}...\n`;
  if (statusEl) statusEl.textContent = `Menginstall Python ${minor} (${method})...`;

  const url = `/api/python/install/stream?version=${encodeURIComponent(minor)}&method=${encodeURIComponent(method)}`;
  const es = new EventSource(url);
  pyInstallSource = es;

  es.onmessage = async (event) => {
    try {
      const payload = JSON.parse(event.data || '{}');
      if (payload.text && logBox) {
        logBox.textContent += payload.text;
        logBox.scrollTop = logBox.scrollHeight;
      }
      if (payload.done) {
        es.close();
        pyInstallSource = null;
        if (payload.ok) {
          if (statusEl) statusEl.textContent = `Python ${minor} selesai dipasang!`;
          uiToast(`Python ${minor} berhasil dipasang`, 'success');
        } else {
          if (statusEl) statusEl.textContent = `Instalasi Python ${minor} gagal (kode ${payload.code ?? '?'})`;
          uiToast(`Instalasi Python ${minor} gagal, cek log`, 'error');
        }
        await loadPythonVersions();
      }
    } catch {}
  };

  es.onerror = () => {
    if (pyInstallSource === es) {
      es.close();
      pyInstallSource = null;
      if (statusEl) statusEl.textContent = 'Koneksi stream terputus';
    }
  };
}

function closePyInstallLog() {
  if (pyInstallSource) {
    try { pyInstallSource.close(); } catch {}
    pyInstallSource = null;
  }
  const wrap = document.getElementById('py-install-log-wrap');
  if (wrap) wrap.classList.add('hidden');
}

async function setDefaultPython(minor, binPath) {
  showLoading(`Mengatur Python ${minor} sebagai CLI default...`);
  try {
    const res = await fetch('/api/python/set-default', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: minor, binPath })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengatur default Python', 'error');
    uiToast(`Python ${data.version} sekarang menjadi CLI default`, 'success');
    await loadPythonVersions();
  } finally {
    hideLoading();
  }
}

async function uninstallPythonVersion(minor, source) {
  const ok = await uiConfirm({
    title: `Hapus Python ${minor}`,
    message: `Yakin ingin menghapus runtime Python ${minor} (sumber: ${source})? Pastikan tidak ada projek aktif yang memakai versi ini.`,
    confirmText: 'Ya, hapus',
    danger: true
  });
  if (!ok) return;

  showLoading(`Menghapus Python ${minor}...`);
  try {
    const res = await fetch('/api/python/uninstall', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: minor, source })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus versi Python', 'error');
    uiToast(`Python ${minor} berhasil dihapus`, 'success');
    await loadPythonVersions();
  } finally {
    hideLoading();
  }
}

async function pyPm2Action(name, action) {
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
    await loadPythonVersions();
  } finally {
    hideLoading();
  }
}

/* ==================== Global Pip Package Modal ==================== */
let activePipInterpreter = 'python3';

async function openPyGlobalModal(interpreter = 'python3', label = 'Global (CLI Default)') {
  activePipInterpreter = interpreter || 'python3';
  const titleEl = document.getElementById('py-pkg-modal-title');
  if (titleEl) titleEl.textContent = `Paket Pip — ${label}`;
  document.getElementById('py-pkg-modal').classList.add('open');
  await loadPyGlobalPackages();
}

function closePyGlobalModal() {
  document.getElementById('py-pkg-modal').classList.remove('open');
}

async function loadPyGlobalPackages() {
  const listEl = document.getElementById('py-pkg-list');
  if (listEl) listEl.innerHTML = '<div class="text-xs text-[#7E8D9C] py-3">Memuat daftar paket pip...</div>';
  const res = await fetch(`/api/python/packages?interpreter=${encodeURIComponent(activePipInterpreter)}`);
  const data = await res.json();
  const pkgs = data.packages || [];
  if (!pkgs.length) {
    listEl.innerHTML = '<div class="text-xs text-[#7E8D9C] py-3">Belum ada paket pip terdeteksi.</div>';
    return;
  }
  listEl.innerHTML = pkgs.map((p) => {
    const locked = ['pip', 'setuptools', 'wheel'].includes(String(p.name || '').toLowerCase());
    return `
      <div class="panel-row items-center !py-2">
        <div class="min-w-0">
          <span class="mono text-xs text-[#E7EDF2] font-medium">${escapeHtml(p.name)}</span>
          <span class="mono text-[11px] text-[#7E8D9C] ml-2">v${escapeHtml(p.version)}</span>
        </div>
        ${locked
          ? '<span class="text-[10px] text-[#718192]">Inti</span>'
          : `<button type="button" onclick="removePyGlobalPackage('${escapeJs(p.name)}')" class="btn btn-danger btn-sm !py-1 !px-2 !text-[11px]">Hapus</button>`}
      </div>`;
  }).join('');
}

async function installPyGlobalPackage() {
  const inp = document.getElementById('py-pkg-name-input');
  const pkg = (inp?.value || '').trim();
  if (!pkg) return uiToast('Masukkan nama paket pip terlebih dahulu', 'warn');

  showLoading(`Menginstall ${pkg}...`);
  try {
    const res = await fetch('/api/python/packages/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pkg, interpreter: activePipInterpreter })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || `Gagal menginstall ${pkg}`, 'error');
    uiToast(`Paket ${pkg} berhasil dipasang`, 'success');
    if (inp) inp.value = '';
    await loadPyGlobalPackages();
  } finally {
    hideLoading();
  }
}

async function removePyGlobalPackage(pkg) {
  const ok = await uiConfirm({
    title: `Hapus Paket ${pkg}`,
    message: `Hapus paket pip "${pkg}" dari runtime ini?`,
    confirmText: 'Hapus',
    danger: true
  });
  if (!ok) return;

  showLoading(`Menghapus ${pkg}...`);
  try {
    const res = await fetch('/api/python/packages/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pkg, interpreter: activePipInterpreter })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || `Gagal menghapus ${pkg}`, 'error');
    uiToast(`Paket ${pkg} dihapus`, 'success');
    await loadPyGlobalPackages();
  } finally {
    hideLoading();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadPythonVersions();
});
