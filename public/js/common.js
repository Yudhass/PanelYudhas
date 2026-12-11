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
  window.location.href = '/login.html';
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
      }
    });
  } catch {}
}

document.addEventListener('DOMContentLoaded', applyPanelRuntimeSettings);
