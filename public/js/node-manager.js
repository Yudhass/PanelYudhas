/* Runtime - Node.js Manager Script */
let nodeInstallSource = null;

async function loadNodeVersions() {
  const res = await fetch('/api/node/versions');
  const data = await res.json();
  if (data.error) return uiToast(data.error, 'error');

  document.getElementById('node-active-ver').textContent = data.activeNode || '-';
  document.getElementById('node-active-path').textContent = data.nodePath || '-';
  document.getElementById('node-active-npm').textContent = data.activeNpm || '-';
  document.getElementById('node-active-pm2').textContent = data.activePm2 ? `PM2 v${data.activePm2}` : '-';

  const sumEl = document.getElementById('node-pm2-summary');
  if (sumEl) {
    sumEl.textContent = `${data.pm2OnlineCount ?? 0} online dari ${data.pm2AppsCount ?? 0} proses`;
  }

  const nvmBadge = document.getElementById('node-nvm-badge');
  if (nvmBadge) {
    nvmBadge.textContent = data.nvmReady ? 'NVM aktif' : 'NVM akan dipasang otomatis saat install';
    nvmBadge.className = 'badge ' + (data.nvmReady ? 'badge-on' : 'badge-warn');
  }

  const grid = document.getElementById('node-versions-grid');
  if (grid) {
    grid.innerHTML = (data.versions || []).map(v => {
      const statusBadge = v.installed
        ? `<span class="badge badge-on">Terpasang (${escapeHtml(v.fullVersion)})</span>`
        : `<span class="badge badge-off">Belum terpasang</span>`;
      const defBadge = v.isDefault
        ? `<span class="badge badge-on">CLI Default</span>`
        : '';
      const sourceBadge = v.installed
        ? `<span class="badge badge-warn">${v.source === 'nvm' ? 'NVM' : 'System'}</span>`
        : '';

      const actions = v.installed
        ? `
          <div class="flex flex-wrap gap-1.5">
            ${!v.isDefault && v.source === 'nvm' ? `<button type="button" onclick="setDefaultNode('${v.major}')" class="btn btn-secondary btn-sm !px-2.5">Set CLI Default</button>` : ''}
            <button type="button" onclick="openNodeGlobalModal()" class="btn btn-ghost btn-sm !px-2.5">Paket Global</button>
            ${v.source === 'nvm' && !v.isDefault ? `<button type="button" onclick="uninstallNodeVersion('${v.major}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>` : ''}
          </div>`
        : `<button type="button" onclick="installNodeVersion('${v.major}')" class="btn btn-primary btn-sm w-full">Download & Install ${escapeHtml(v.label)}</button>`;

      return `
        <div class="php-ver-card ${v.installed ? 'installed' : ''}">
          <div>
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="text-[15px] font-semibold text-[#F1F5F8]">${escapeHtml(v.label)}</div>
              <div class="flex items-center gap-1.5 flex-wrap">${defBadge}${statusBadge}</div>
            </div>
            <div class="mt-2 flex items-center gap-2 flex-wrap text-xs text-[#8B99A7]">
              ${sourceBadge}
              <span class="mono text-[11px] text-[#718192]">Major v${escapeHtml(v.major)}.x</span>
            </div>
          </div>
          <div class="pt-1">${actions}</div>
        </div>`;
    }).join('');
  }

  const appsEl = document.getElementById('node-pm2-apps');
  if (appsEl) {
    const apps = data.pm2Apps || [];
    if (!apps.length) {
      appsEl.innerHTML = '<div class="text-sm text-[#7E8D9C] py-3">Belum ada proses server Node.js di PM2.</div>';
    } else {
      appsEl.innerHTML = apps.map(app => {
        const mem = app.memory ? (app.memory / 1024 / 1024).toFixed(1) + ' MB' : '-';
        const statusClass = app.status === 'online' ? 'badge-on' : (app.status === 'stopped' ? 'badge-off' : 'badge-warn');
        return `
          <div class="panel-row items-center">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-semibold text-[#E7EDF2]">${escapeHtml(app.name)}</span>
                <span class="text-[11px] text-[#718192] mono">#${app.pm_id}</span>
                <span class="badge ${statusClass}">${escapeHtml(app.status)}</span>
              </div>
              <div class="text-[11px] text-[#718192] mono mt-1 truncate">CPU: ${app.cpu}% · RAM: ${mem} · ${escapeHtml(app.cwd)}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" onclick="nodePm2Action('${escapeJs(app.name)}', 'restart')" class="btn btn-warn btn-sm !px-2.5">Restart</button>
              <button type="button" onclick="nodePm2Action('${escapeJs(app.name)}', 'stop')" class="btn btn-secondary btn-sm !px-2.5">Stop</button>
            </div>
          </div>`;
      }).join('');
    }
  }
}

async function pm2DaemonControl(action) {
  showLoading(`Menjalankan ${action} PM2...`);
  try {
    const res = await fetch('/api/node/pm2-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || `Gagal menjalankan ${action}`, 'error');
    uiToast(`Perintah PM2 (${action}) berhasil dijalankan`, 'success');
    await loadNodeVersions();
  } finally {
    hideLoading();
  }
}

async function nodePm2Action(target, action) {
  showLoading(`Menjalankan ${action} untuk ${target}...`);
  try {
    const res = await fetch('/api/pm2/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target, action })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || `Gagal ${action} ${target}`, 'error');
    uiToast(`${target} berhasil di-${action}`, 'success');
    await loadNodeVersions();
  } finally {
    hideLoading();
  }
}

function installNodeVersion(major) {
  if (nodeInstallSource) {
    try { nodeInstallSource.close(); } catch {}
    nodeInstallSource = null;
  }

  const wrap = document.getElementById('node-install-log-wrap');
  const logBox = document.getElementById('node-install-log');
  const statusEl = document.getElementById('node-install-status');

  if (wrap) wrap.classList.remove('hidden');
  if (logBox) logBox.textContent = `Memulai instalasi Node.js v${major}...\n`;
  if (statusEl) statusEl.textContent = `Menginstall Node.js v${major}...`;

  const es = new EventSource(`/api/node/install/stream?version=${encodeURIComponent(major)}`);
  nodeInstallSource = es;

  es.onmessage = async (event) => {
    try {
      const payload = JSON.parse(event.data || '{}');
      if (payload.text && logBox) {
        logBox.textContent += payload.text;
        logBox.scrollTop = logBox.scrollHeight;
      }
      if (payload.done) {
        es.close();
        nodeInstallSource = null;
        if (payload.ok) {
          if (statusEl) statusEl.textContent = `Node.js v${major} selesai dipasang`;
          uiToast(`Node.js v${major} berhasil dipasang`, 'success');
        } else {
          if (statusEl) statusEl.textContent = `Instalasi Node.js v${major} gagal (kode ${payload.code ?? '?'})`;
          uiToast(`Instalasi Node.js v${major} gagal, cek log`, 'error');
        }
        await loadNodeVersions();
      }
    } catch {}
  };

  es.onerror = () => {
    if (nodeInstallSource === es) {
      es.close();
      nodeInstallSource = null;
      if (statusEl) statusEl.textContent = 'Koneksi stream terputus';
    }
  };
}

function closeNodeInstallLog() {
  if (nodeInstallSource) {
    try { nodeInstallSource.close(); } catch {}
    nodeInstallSource = null;
  }
  const wrap = document.getElementById('node-install-log-wrap');
  if (wrap) wrap.classList.add('hidden');
}

async function setDefaultNode(major) {
  showLoading(`Mengatur Node.js v${major} sebagai default...`);
  try {
    const res = await fetch('/api/node/set-default', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: major })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengatur default Node.js', 'error');
    uiToast(`Node.js ${data.version} sekarang menjadi CLI default`, 'success');
    await loadNodeVersions();
  } finally {
    hideLoading();
  }
}

async function uninstallNodeVersion(major) {
  if (!(await uiConfirm({
    title: `Hapus Node.js v${major}`,
    message: `Hapus Node.js v${major} dari NVM?`,
    confirmText: 'Hapus',
    danger: true
  }))) return;

  showLoading(`Menghapus Node.js v${major}...`);
  try {
    const res = await fetch('/api/node/uninstall', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: major })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus Node.js', 'error');
    uiToast(`Node.js v${major} dihapus`, 'success');
    await loadNodeVersions();
  } finally {
    hideLoading();
  }
}

async function openNodeGlobalModal() {
  const modal = document.getElementById('node-pkg-modal');
  const listEl = document.getElementById('node-pkg-list');
  if (listEl) listEl.innerHTML = '<div class="text-xs text-[#7E8D9C] py-4 text-center">Memuat paket npm global...</div>';
  modal.classList.add('open');

  const res = await fetch('/api/node/global-packages');
  const data = await res.json();
  const pkgs = data.packages || [];
  if (!pkgs.length) {
    listEl.innerHTML = '<div class="text-xs text-[#7E8D9C] py-4 text-center">Tidak ada paket global terdeteksi.</div>';
    return;
  }

  listEl.innerHTML = pkgs.map(p => {
    const isCore = ['npm', 'corepack', 'pm2'].includes(p.name);
    const btn = isCore
      ? '<span class="badge badge-on">Inti</span>'
      : `<button type="button" onclick="removeGlobalNodePkg('${escapeJs(p.name)}')" class="btn btn-danger btn-sm !py-1 !px-2.5 !text-[11px]">Hapus</button>`;
    return `
      <div class="php-ext-pkg-row">
        <div class="flex items-center gap-2 min-w-0">
          <span class="mono text-xs text-[#E7EDF2] truncate">${escapeHtml(p.name)}</span>
          <span class="badge badge-off mono">v${escapeHtml(p.version)}</span>
        </div>
        <div class="shrink-0">${btn}</div>
      </div>`;
  }).join('');
}

function closeNodeGlobalModal() {
  document.getElementById('node-pkg-modal').classList.remove('open');
}

async function installGlobalNodePkg() {
  const input = document.getElementById('node-pkg-input');
  const pkg = (input ? input.value : '').trim();
  if (!pkg) return uiToast('Masukkan nama paket terlebih dahulu', 'warn');

  showLoading(`Menginstall ${pkg} secara global...`);
  try {
    const res = await fetch('/api/node/global-packages/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pkg })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || `Gagal menginstall ${pkg}`, 'error');
    if (input) input.value = '';
    uiToast(`Paket ${pkg} berhasil dipasang`, 'success');
    await openNodeGlobalModal();
  } finally {
    hideLoading();
  }
}

async function removeGlobalNodePkg(pkg) {
  if (!(await uiConfirm({
    title: `Hapus Paket Global ${pkg}`,
    message: `Hapus paket npm global "${pkg}"?`,
    confirmText: 'Hapus',
    danger: true
  }))) return;

  showLoading(`Menghapus ${pkg}...`);
  try {
    const res = await fetch('/api/node/global-packages/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pkg })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || `Gagal menghapus ${pkg}`, 'error');
    uiToast(`Paket ${pkg} dihapus`, 'success');
    await openNodeGlobalModal();
  } finally {
    hideLoading();
  }
}

document.addEventListener('DOMContentLoaded', loadNodeVersions);
