/* phpMyAdmin Route Script */
let pmaState = { installed: false, vhostEnabled: false, url: '' };

function buildPmaUrl(domain, port) {
  const cleanDomain = (domain || '').trim();
  const host = (!cleanDomain || cleanDomain === '_') ? window.location.hostname : cleanDomain;
  const p = String(port || '8081').trim();
  const proto = window.location.protocol;
  const omitPort = (proto === 'http:' && p === '80') || (proto === 'https:' && p === '443');
  return `${proto}//${host}${omitPort ? '' : ':' + p}/`;
}

function updatePmaOpenButton() {
  const btn = document.getElementById('pma-open-btn');
  if (!btn) return;
  const port = document.getElementById('pma-port').value;
  const domain = document.getElementById('pma-domain').value;
  pmaState.url = buildPmaUrl(domain, port);
  btn.href = pmaState.url;
  btn.title = 'Buka ' + pmaState.url;
}

function openPmaTab(e) {
  if (!pmaState.installed) {
    e.preventDefault();
    uiToast('phpMyAdmin belum terinstal. Silakan download terlebih dahulu.', 'warn');
    return false;
  }
  if (!pmaState.vhostEnabled) {
    e.preventDefault();
    uiToast('Nginx vhost phpMyAdmin belum aktif. Klik "Simpan & aktifkan" terlebih dahulu.', 'warn');
    return false;
  }
  updatePmaOpenButton();
  return true;
}

async function loadPma() {
  const res = await fetch('/api/phpmyadmin/status');
  const data = await res.json();
  pmaState.installed = !!data.installed;
  pmaState.vhostEnabled = !!data.vhostEnabled;

  document.getElementById('pma-port').value = data.currentPort;
  document.getElementById('pma-domain').value = data.currentDomain;
  document.getElementById('pma-sock').value = data.phpSocket;
  updatePmaOpenButton();

  document.getElementById('pma-status-box').innerHTML = `
    <div class="flex items-center justify-between gap-3 py-2 border-b border-[#24303A]">
      <span class="text-[#8B99A7]">Status instalasi</span>
      <span class="badge ${data.installed ? 'badge-on' : 'badge-err'}">${data.installed ? 'Terinstal' : 'Belum terinstal'}</span>
    </div>
    <div class="flex items-center justify-between gap-3 py-2 border-b border-[#24303A]">
      <span class="text-[#8B99A7]">Nginx vhost</span>
      <span class="badge ${data.vhostEnabled ? 'badge-on' : 'badge-off'}">${data.vhostEnabled ? 'Aktif' : 'Nonaktif'}</span>
    </div>
    <div class="py-2 border-b border-[#24303A]">
      <div class="text-[#8B99A7] mb-1">URL akses</div>
      <div class="mono text-[12px] text-[#9FE8D6] break-all">${escapeHtml(pmaState.url)}</div>
    </div>
    <div class="py-2">
      <div class="text-[#8B99A7] mb-1">Direktori</div>
      <div class="mono text-[12px] text-[#C9D5E1] break-all">${escapeHtml(data.pmaDir || '')}</div>
    </div>`;
}

async function installPma() {
  showLoading('Mengunduh & memasang phpMyAdmin...');
  try {
    const res = await fetch('/api/phpmyadmin/install', { method: 'POST' });
    const data = await res.json();
    if (data.error) return uiToast(data.error, 'error');
    uiToast('phpMyAdmin berhasil dipasang', 'success');
    await loadPma();
  } finally {
    hideLoading();
  }
}

async function savePmaConfig() {
  showLoading('Menyimpan konfigurasi phpMyAdmin...');
  try {
    const res = await fetch('/api/phpmyadmin/configure', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        port: document.getElementById('pma-port').value,
        domain: document.getElementById('pma-domain').value,
        phpSocket: document.getElementById('pma-sock').value,
        allowNoPassword: document.getElementById('pma-nopass').checked
      })
    });
    const data = await res.json();
    if (data.error) return uiToast(data.error, 'error');
    uiToast('Konfigurasi phpMyAdmin & Nginx berhasil diterapkan.', 'success');
    await loadPma();
  } finally {
    hideLoading();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  ['pma-port', 'pma-domain'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', updatePmaOpenButton);
  });
  loadPma();
});
