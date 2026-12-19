/* YudhaPanel Shared Helpers & Custom UI (Toast, Modal, Loading) */
function openSidebar() {
  document.querySelector('.sidebar').classList.add('open');
  document.getElementById('sidebar-overlay').classList.add('open');
}

function closeSidebar() {
  document.querySelector('.sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('open');
}

async function logout() {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/login';
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJs(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function ensureUiContainers() {
  if (!document.getElementById('yp-toast-wrap')) {
    const toastWrap = document.createElement('div');
    toastWrap.id = 'yp-toast-wrap';
    toastWrap.className = 'yp-toast-wrap';
    document.body.appendChild(toastWrap);
  }
  if (!document.getElementById('yp-loading-backdrop')) {
    const loader = document.createElement('div');
    loader.id = 'yp-loading-backdrop';
    loader.className = 'yp-loading-backdrop';
    loader.innerHTML = `
      <div class="yp-loading-card">
        <div class="yp-spinner"></div>
        <div id="yp-loading-text" class="yp-loading-text">Memproses...</div>
      </div>`;
    document.body.appendChild(loader);
  }
  if (!document.getElementById('yp-modal-backdrop')) {
    const modal = document.createElement('div');
    modal.id = 'yp-modal-backdrop';
    modal.className = 'yp-backdrop';
    modal.innerHTML = `
      <div class="yp-modal" role="dialog" aria-modal="true">
        <h3 id="yp-modal-title" class="yp-modal-title"></h3>
        <p id="yp-modal-desc" class="yp-modal-desc"></p>
        <div id="yp-modal-input-wrap" class="hidden">
          <input id="yp-modal-input" class="input-field mono" autocomplete="off">
        </div>
        <div class="yp-modal-actions">
          <button id="yp-modal-cancel" type="button" class="btn btn-ghost btn-sm">Batal</button>
          <button id="yp-modal-ok" type="button" class="btn btn-primary btn-sm">OK</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
  }
}

function showLoading(message = 'Memproses...') {
  ensureUiContainers();
  const el = document.getElementById('yp-loading-backdrop');
  const txt = document.getElementById('yp-loading-text');
  if (txt) txt.textContent = message;
  if (el) el.classList.add('open');
}

function hideLoading() {
  const el = document.getElementById('yp-loading-backdrop');
  if (el) el.classList.remove('open');
}

function uiToast(message, type = 'info', duration = 3500) {
  ensureUiContainers();
  const wrap = document.getElementById('yp-toast-wrap');
  const toast = document.createElement('div');
  toast.className = `yp-toast ${type}`;
  toast.innerHTML = `
    <div class="yp-toast-msg">${escapeHtml(message)}</div>
    <button type="button" class="yp-toast-close" aria-label="Tutup">&times;</button>`;
  const close = () => { if (toast.parentNode) toast.parentNode.removeChild(toast); };
  toast.querySelector('.yp-toast-close').onclick = close;
  wrap.appendChild(toast);
  if (duration > 0) setTimeout(close, duration);
}

function uiAlert(message, title = 'Informasi') {
  ensureUiContainers();
  return new Promise((resolve) => {
    const backdrop = document.getElementById('yp-modal-backdrop');
    const titleEl = document.getElementById('yp-modal-title');
    const descEl = document.getElementById('yp-modal-desc');
    const inputWrap = document.getElementById('yp-modal-input-wrap');
    const cancelBtn = document.getElementById('yp-modal-cancel');
    const okBtn = document.getElementById('yp-modal-ok');

    titleEl.textContent = title;
    descEl.textContent = message;
    inputWrap.classList.add('hidden');
    cancelBtn.classList.add('hidden');
    okBtn.className = 'btn btn-primary btn-sm';
    okBtn.textContent = 'Tutup';

    const cleanup = () => {
      backdrop.classList.remove('open');
      document.removeEventListener('keydown', onKey);
      resolve();
    };
    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === 'Enter') cleanup();
    };
    okBtn.onclick = cleanup;
    backdrop.onclick = (e) => { if (e.target === backdrop) cleanup(); };
    document.addEventListener('keydown', onKey);
    backdrop.classList.add('open');
    okBtn.focus();
  });
}

function uiConfirm({ title = 'Konfirmasi', message = '', confirmText = 'Ya, lanjutkan', cancelText = 'Batal', danger = false } = {}) {
  ensureUiContainers();
  return new Promise((resolve) => {
    const backdrop = document.getElementById('yp-modal-backdrop');
    const titleEl = document.getElementById('yp-modal-title');
    const descEl = document.getElementById('yp-modal-desc');
    const inputWrap = document.getElementById('yp-modal-input-wrap');
    const cancelBtn = document.getElementById('yp-modal-cancel');
    const okBtn = document.getElementById('yp-modal-ok');

    titleEl.textContent = title;
    descEl.textContent = message;
    inputWrap.classList.add('hidden');
    cancelBtn.classList.remove('hidden');
    cancelBtn.textContent = cancelText;
    okBtn.className = danger ? 'btn btn-danger btn-sm' : 'btn btn-primary btn-sm';
    okBtn.textContent = confirmText;

    const cleanup = (val) => {
      backdrop.classList.remove('open');
      document.removeEventListener('keydown', onKey);
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') cleanup(false);
      if (e.key === 'Enter') cleanup(true);
    };
    cancelBtn.onclick = () => cleanup(false);
    okBtn.onclick = () => cleanup(true);
    backdrop.onclick = (e) => { if (e.target === backdrop) cleanup(false); };
    document.addEventListener('keydown', onKey);
    backdrop.classList.add('open');
    okBtn.focus();
  });
}

function uiPrompt({ title = 'Input', message = '', defaultValue = '', placeholder = '', confirmText = 'Simpan', cancelText = 'Batal' } = {}) {
  ensureUiContainers();
  return new Promise((resolve) => {
    const backdrop = document.getElementById('yp-modal-backdrop');
    const titleEl = document.getElementById('yp-modal-title');
    const descEl = document.getElementById('yp-modal-desc');
    const inputWrap = document.getElementById('yp-modal-input-wrap');
    const inputEl = document.getElementById('yp-modal-input');
    const cancelBtn = document.getElementById('yp-modal-cancel');
    const okBtn = document.getElementById('yp-modal-ok');

    titleEl.textContent = title;
    descEl.textContent = message;
    inputWrap.classList.remove('hidden');
    inputEl.value = defaultValue;
    inputEl.placeholder = placeholder;
    cancelBtn.classList.remove('hidden');
    cancelBtn.textContent = cancelText;
    okBtn.className = 'btn btn-primary btn-sm';
    okBtn.textContent = confirmText;

    const cleanup = (val) => {
      backdrop.classList.remove('open');
      document.removeEventListener('keydown', onKey);
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') cleanup(null);
      if (e.key === 'Enter') cleanup(inputEl.value);
    };
    cancelBtn.onclick = () => cleanup(null);
    okBtn.onclick = () => cleanup(inputEl.value);
    backdrop.onclick = (e) => { if (e.target === backdrop) cleanup(null); };
    document.addEventListener('keydown', onKey);
    backdrop.classList.add('open');
    setTimeout(() => { inputEl.focus(); inputEl.select(); }, 20);
  });
}


async function applyPanelRuntimeSettings() {
  try {
    const res = await fetch('/api/settings/public');
    if (!res.ok) return;
    const meta = await res.json();
    window.PANEL_SETTINGS = meta;

    const sidebarTitle = document.querySelector('aside h1');
    if (sidebarTitle && meta.panelName) sidebarTitle.textContent = meta.panelName;

    const sidebarSub = document.querySelector('aside h1 + p');
    if (sidebarSub && meta.panelSubtitle) sidebarSub.textContent = meta.panelSubtitle;

    const mobileTitle = document.querySelector('header.mobile-topbar span.font-semibold');
    if (mobileTitle && meta.panelName) mobileTitle.textContent = meta.panelName;

    document.querySelectorAll('aside span').forEach((sp) => {
      if (sp.textContent && sp.textContent.trim().startsWith('Panel aktif di port')) {
        sp.textContent = `Panel aktif di port ${meta.port || '8888'}`;
        const footer = sp.closest('.soft-divider');
        if (footer && !document.getElementById('sidebar-version-row')) {
          const verRow = document.createElement('a');
          verRow.id = 'sidebar-version-row';
          verRow.href = '/changelog';
          verRow.className = 'flex items-center justify-between text-[11px] text-[#7BE3C9] hover:text-[#9FE8D6] transition px-0.5';
          verRow.innerHTML = `<span class="mono">v${escapeHtml(meta.version || '1.12.0')}</span><span class="underline decoration-dotted">Apa yang baru</span>`;
          footer.insertBefore(verRow, sp.parentElement.nextSibling);
        }
      }
    });
  } catch {}
}

document.addEventListener('DOMContentLoaded', applyPanelRuntimeSettings);

/* ==================== Command Palette (Ctrl+K) ==================== */
let ypCmdkItems = [];
let ypCmdkLoadedDynamic = false;
let ypCmdkActiveIdx = 0;

const YP_STATIC_CMDK = [
  { group: 'Halaman', label: 'Dashboard', keywords: 'home ringkasan grafik', url: '/dashboard' },
  { group: 'Halaman', label: 'Monitor Server & Trafik', keywords: 'cpu ram disk network traffic', url: '/monitor' },
  { group: 'Halaman', label: 'File Manager', keywords: 'berkas folder edit upload', url: '/files' },
  { group: 'Halaman', label: 'Projek PHP', keywords: 'laravel wordpress fpm', url: '/php-projects' },
  { group: 'Halaman', label: 'Projek Node.js (PM2)', keywords: 'node pm2 script', url: '/node-projects' },
  { group: 'Halaman', label: 'Projek Python (PM2)', keywords: 'python fastapi django flask streamlit bot', url: '/python-projects' },
  { group: 'Halaman', label: 'Nginx Virtual Host & SSL', keywords: 'vhost domain https certbot', url: '/nginx' },
  { group: 'Halaman', label: 'MariaDB Database', keywords: 'mysql sql user', url: '/mariadb' },
  { group: 'Halaman', label: 'phpMyAdmin', keywords: 'pma db', url: '/phpmyadmin' },
  { group: 'Halaman', label: 'Cloudflare Tunnel', keywords: 'cloudflared tunnel', url: '/cloudflare' },
  { group: 'Halaman', label: 'Backup Source Code & Jadwal', keywords: 'zip rclone retensi', url: '/backup-sc' },
  { group: 'Halaman', label: 'Backup Database', keywords: 'mysqldump sql', url: '/backup-db' },
  { group: 'Halaman', label: 'Node.js Manager', keywords: 'nvm versi node', url: '/pm2' },
  { group: 'Halaman', label: 'PHP Manager', keywords: 'versi php ekstensi', url: '/php' },
  { group: 'Halaman', label: 'Python Manager', keywords: 'python uv pyenv pip versi runtime', url: '/python' },
  { group: 'Halaman', label: 'Terminal & SSH', keywords: 'bash shell console', url: '/terminal' },
  { group: 'Halaman', label: 'Cron Jobs', keywords: 'jadwal cron', url: '/cron' },
  { group: 'Halaman', label: 'Log Viewer & Audit Log', keywords: 'error syslog audit jsonl', url: '/logs' },
  { group: 'Halaman', label: 'Scanner Malware & Backdoor', keywords: 'malware backdoor webshell antivirus scan keamanan', url: '/security-scan' },
  { group: 'Halaman', label: 'Pengaturan Panel & Telegram', keywords: 'settings bot telegram alert', url: '/settings' },
  { group: 'Halaman', label: 'Apa yang baru (Changelog)', keywords: 'changelog versi update baru', url: '/changelog' },
  { group: 'Aksi Cepat', label: 'Wizard Buat Website Baru', keywords: 'wizard domain ssl database', url: '/nginx?wizard=1' }
];

function ensureCmdkModal() {
  if (document.getElementById('yp-cmdk-backdrop')) return;
  const el = document.createElement('div');
  el.id = 'yp-cmdk-backdrop';
  el.className = 'yp-cmdk-backdrop';
  el.innerHTML = `
    <div class="yp-cmdk-box" role="dialog" aria-modal="true" aria-label="Command Palette">
      <div class="yp-cmdk-input-row">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3DD6B3" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="yp-cmdk-input" class="yp-cmdk-input" placeholder="Cari halaman, site Nginx, atau app Node.js..." autocomplete="off">
        <span class="yp-cmdk-tag mono">Esc</span>
      </div>
      <div id="yp-cmdk-list" class="yp-cmdk-list"></div>
    </div>`;
  el.addEventListener('click', (e) => {
    if (e.target === el) closeCmdk();
  });
  document.body.appendChild(el);

  const inp = document.getElementById('yp-cmdk-input');
  inp.addEventListener('input', () => {
    ypCmdkActiveIdx = 0;
    renderCmdkList();
  });
  inp.addEventListener('keydown', (e) => {
    const filtered = getFilteredCmdk();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length) ypCmdkActiveIdx = (ypCmdkActiveIdx + 1) % filtered.length;
      renderCmdkList();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length) ypCmdkActiveIdx = (ypCmdkActiveIdx - 1 + filtered.length) % filtered.length;
      renderCmdkList();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = filtered[ypCmdkActiveIdx];
      if (chosen) {
        closeCmdk();
        window.location.href = chosen.url;
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCmdk();
    }
  });
}

function getFilteredCmdk() {
  const q = (document.getElementById('yp-cmdk-input')?.value || '').trim().toLowerCase();
  const all = [...YP_STATIC_CMDK, ...ypCmdkItems];
  if (!q) return all.slice(0, 14);
  return all.filter((item) =>
    item.label.toLowerCase().includes(q) ||
    item.group.toLowerCase().includes(q) ||
    (item.keywords || '').toLowerCase().includes(q)
  ).slice(0, 16);
}

function renderCmdkList() {
  const listEl = document.getElementById('yp-cmdk-list');
  if (!listEl) return;
  const items = getFilteredCmdk();
  if (!items.length) {
    listEl.innerHTML = '<div class="text-xs text-[#7E8D9C] py-6 text-center">Tidak ada hasil yang cocok.</div>';
    return;
  }
  if (ypCmdkActiveIdx >= items.length) ypCmdkActiveIdx = 0;
  listEl.innerHTML = items.map((item, idx) => `
    <div class="yp-cmdk-item ${idx === ypCmdkActiveIdx ? 'active' : ''}" onclick="window.location.href='${escapeJs(item.url)}'">
      <span class="truncate">${escapeHtml(item.label)}</span>
      <span class="yp-cmdk-tag shrink-0">${escapeHtml(item.group)}</span>
    </div>
  `).join('');
}

async function loadDynamicCmdkItems() {
  if (ypCmdkLoadedDynamic) return;
  ypCmdkLoadedDynamic = true;
  try {
    const [nxRes, pm2Res, pyRes] = await Promise.all([
      fetch('/api/nginx/sites').then(r => r.ok ? r.json() : {}).catch(() => ({})),
      fetch('/api/pm2/list').then(r => r.ok ? r.json() : {}).catch(() => ({})),
      fetch('/api/python/apps').then(r => r.ok ? r.json() : {}).catch(() => ({}))
    ]);
    const dynamic = [];
    for (const s of (nxRes.sites || [])) {
      dynamic.push({
        group: 'Site Nginx',
        label: s.name,
        keywords: `nginx site ${s.name}`,
        url: '/nginx'
      });
    }
    for (const a of (pm2Res.apps || [])) {
      dynamic.push({
        group: 'App Node.js',
        label: `${a.name} (${a.status || 'unknown'})`,
        keywords: `pm2 node ${a.name} ${a.cwd || ''}`,
        url: `/node-projects?project=${encodeURIComponent(a.name)}`
      });
    }
    for (const a of (pyRes.apps || [])) {
      dynamic.push({
        group: 'App Python',
        label: `${a.name} (${a.status || 'unknown'})`,
        keywords: `python ${a.framework || ''} ${a.name} ${a.cwd || ''}`,
        url: `/python-projects?project=${encodeURIComponent(a.name)}`
      });
    }
    ypCmdkItems = dynamic;
    renderCmdkList();
  } catch {}
}

function openCmdk() {
  ensureCmdkModal();
  const backdrop = document.getElementById('yp-cmdk-backdrop');
  const inp = document.getElementById('yp-cmdk-input');
  ypCmdkActiveIdx = 0;
  backdrop.classList.add('open');
  if (inp) {
    inp.value = '';
    setTimeout(() => inp.focus(), 10);
  }
  renderCmdkList();
  loadDynamicCmdkItems();
}

function closeCmdk() {
  const backdrop = document.getElementById('yp-cmdk-backdrop');
  if (backdrop) backdrop.classList.remove('open');
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    const backdrop = document.getElementById('yp-cmdk-backdrop');
    if (backdrop && backdrop.classList.contains('open')) closeCmdk();
    else openCmdk();
  }
});
