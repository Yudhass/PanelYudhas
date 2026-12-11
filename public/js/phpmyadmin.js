/* phpMyAdmin Route Script */
let pmaState = {
  installed: false,
  vhostEnabled: false,
  url: '',
  installedPhpVersions: []
};

function buildPmaUrl(domain, port) {
  const cleanDomain = (domain || '').trim();
  if (cleanDomain && cleanDomain !== '_') {
    if (/^https?:\/\//i.test(cleanDomain)) {
      return cleanDomain.replace(/\/+$/, '') + '/';
    }
    // Jika domain sudah diisi (misal Cloudflare Tunnel / reverse proxy), jangan pakai :port
    return `https://${cleanDomain.replace(/\/+$/, '')}/`;
  }
  const host = window.location.hostname;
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

function extractVersionFromSocket(sock) {
  const m = String(sock || '').match(/php(\d+\.\d+)-fpm\.sock/);
  return m ? m[1] : '';
}

function onPmaPhpVersionChange() {
  const select = document.getElementById('pma-php-version');
  const sockInput = document.getElementById('pma-sock');
  if (!select || !sockInput) return;
  const ver = select.value;
  if (!ver) return;
  const found = pmaState.installedPhpVersions.find((v) => v.version === ver);
  sockInput.value = (found && found.sockPath) ? found.sockPath : `/run/php/php${ver}-fpm.sock`;
}

function renderPhpVersionSelector(currentSocket) {
  const select = document.getElementById('pma-php-version');
  const alertBox = document.getElementById('pma-no-php-alert');
  const sockInput = document.getElementById('pma-sock');
  if (!select) return;

  const installedList = pmaState.installedPhpVersions;
  if (!installedList.length) {
    select.innerHTML = '<option value="">Belum ada PHP-FPM terinstal</option>';
    select.disabled = true;
    if (alertBox) alertBox.classList.remove('hidden');
    return;
  }

  select.disabled = false;
  if (alertBox) alertBox.classList.add('hidden');

  const currentVer = extractVersionFromSocket(currentSocket);
  select.innerHTML = installedList.map((v) => {
    const fpmNote = v.fpmStatus === 'active' ? 'FPM aktif' : 'FPM nonaktif';
    const verDetail = v.fullVersion ? ` (${v.fullVersion})` : '';
    return `<option value="${escapeHtml(v.version)}">PHP ${escapeHtml(v.version)}${escapeHtml(verDetail)} - ${fpmNote}</option>`;
  }).join('');

  if (currentVer && installedList.some((v) => v.version === currentVer)) {
    select.value = currentVer;
  } else {
    const preferred = installedList.find((v) => v.fpmStatus === 'active') || installedList[0];
    if (preferred) {
      select.value = preferred.version;
      if (sockInput) sockInput.value = preferred.sockPath || `/run/php/php${preferred.version}-fpm.sock`;
    }
  }
}

async function loadPma() {
  const [pmaRes, phpRes, setRes] = await Promise.all([
    fetch('/api/phpmyadmin/status'),
    fetch('/api/php/versions').catch(() => null),
    fetch('/api/settings/public').catch(() => null)
  ]);

  const data = await pmaRes.json();
  let phpVersions = [];
  if (phpRes && phpRes.ok) {
    try {
      const phpData = await phpRes.json();
      phpVersions = (phpData.versions || []).filter((v) => v.installed && v.fpmInstalled);
    } catch {}
  }

  pmaState.installed = !!data.installed;
  pmaState.vhostEnabled = !!data.vhostEnabled;
  pmaState.installedPhpVersions = phpVersions;

  document.getElementById('pma-port').value = data.currentPort;
  let pmaDomainFromSettings = '';
  if (setRes && setRes.ok) {
    try {
      const sData = await setRes.json();
      pmaDomainFromSettings = (sData.pmaDomain || '').trim();
    } catch {}
  }
  const effectiveDomain = (data.currentDomain && data.currentDomain !== '_') ? data.currentDomain : (pmaDomainFromSettings || data.currentDomain);
  document.getElementById('pma-domain').value = effectiveDomain;
  document.getElementById('pma-sock').value = data.phpSocket;
  const nopassEl = document.getElementById('pma-nopass');
  if (nopassEl) nopassEl.checked = !!data.allowNoPassword;

  renderPhpVersionSelector(data.phpSocket);
  updatePmaOpenButton();

  const activePhpVer = extractVersionFromSocket(document.getElementById('pma-sock').value);
  const phpBadge = activePhpVer
    ? `<span class="badge badge-on">PHP ${escapeHtml(activePhpVer)}</span>`
    : (phpVersions.length
        ? '<span class="badge badge-off">Custom socket</span>'
        : '<span class="badge badge-warn">Belum ada PHP</span>');

  document.getElementById('pma-status-box').innerHTML = `
    <div class="flex items-center justify-between gap-3 py-2 border-b border-[#24303A]">
      <span class="text-[#8B99A7]">Status instalasi</span>
      <span class="badge ${data.installed ? 'badge-on' : 'badge-err'}">${data.installed ? 'Terinstal' : 'Belum terinstal'}</span>
    </div>
    <div class="flex items-center justify-between gap-3 py-2 border-b border-[#24303A]">
      <span class="text-[#8B99A7]">Nginx vhost</span>
      <span class="badge ${data.vhostEnabled ? 'badge-on' : 'badge-off'}">${data.vhostEnabled ? 'Aktif' : 'Nonaktif'}</span>
    </div>
    <div class="flex items-center justify-between gap-3 py-2 border-b border-[#24303A]">
      <span class="text-[#8B99A7]">Versi PHP</span>
      ${phpBadge}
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
  if (!pmaState.installedPhpVersions.length) {
    const goPhp = await uiConfirm({
      title: 'PHP Belum Terinstal',
      message: 'Belum ada versi PHP-FPM yang terinstal di server. Anda harus menginstall PHP terlebih dahulu di PHP Manager. Buka PHP Manager sekarang?',
      confirmText: 'Buka PHP Manager'
    });
    if (goPhp) window.location.href = '/php';
    return;
  }

  const phpVersion = (document.getElementById('pma-php-version')?.value || '').trim();
  showLoading('Menyimpan konfigurasi phpMyAdmin...');
  try {
    const res = await fetch('/api/phpmyadmin/configure', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        port: document.getElementById('pma-port').value,
        domain: document.getElementById('pma-domain').value,
        phpVersion,
        phpSocket: document.getElementById('pma-sock').value,
        allowNoPassword: document.getElementById('pma-nopass').checked
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      if (data.code === 'PHP_NOT_INSTALLED') {
        const goPhp = await uiConfirm({
          title: 'PHP Belum Terinstal',
          message: data.error + ' Buka PHP Manager sekarang?',
          confirmText: 'Buka PHP Manager'
        });
        if (goPhp) window.location.href = '/php';
        return;
      }
      return uiToast(data.error || 'Gagal menyimpan konfigurasi', 'error');
    }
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
