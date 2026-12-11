/* Cloudflare Tunnel Route Script */
let cfInstallSource = null;
let cfQuickPoll = null;
let currentQuickUrl = '';

async function loadCloudflare() {
  const res = await fetch('/api/cloudflare/status');
  const data = await res.json();
  if (data.error) return uiToast(data.error, 'error');

  const installBtn = document.getElementById('cf-install-btn');
  const uninstallBtn = document.getElementById('cf-uninstall-btn');
  if (installBtn) {
    installBtn.textContent = data.installed ? 'Update / Reinstall cloudflared' : 'Install cloudflared';
  }
  if (uninstallBtn) {
    uninstallBtn.classList.toggle('hidden', !data.installed);
  }

  ['cf-svc-start', 'cf-svc-restart', 'cf-svc-stop', 'cf-svc-uninstall'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', !data.serviceInstalled);
  });

  const svcBadge = !data.serviceInstalled
    ? '<span class="badge badge-off">Belum terpasang</span>'
    : `<span class="badge ${data.serviceActive ? 'badge-on' : 'badge-warn'}">${escapeHtml(data.serviceStatus || 'inactive')}</span>`;

  document.getElementById('cf-status-box').innerHTML = `
    <div class="flex items-center justify-between gap-3 py-2 border-b border-[#24303A]">
      <span class="text-[#8B99A7]">Status cloudflared</span>
      <span class="badge ${data.installed ? 'badge-on' : 'badge-err'}">${data.installed ? 'Terinstal' : 'Belum terinstal'}</span>
    </div>
    <div class="flex items-center justify-between gap-3 py-2 border-b border-[#24303A]">
      <span class="text-[#8B99A7]">Service systemd</span>
      ${svcBadge}
    </div>
    <div class="py-2 border-b border-[#24303A]">
      <div class="text-[#8B99A7] mb-1">Sistem Operasi</div>
      <div class="mono text-[12px] text-[#C9D5E1] break-all">${escapeHtml(data.os?.prettyName || '-')}</div>
    </div>
    <div class="py-2 border-b border-[#24303A]">
      <div class="text-[#8B99A7] mb-1">Versi</div>
      <div class="mono text-[12px] text-[#C9D5E1] break-all">${escapeHtml(data.version || '-')}</div>
    </div>
    <div class="py-2">
      <div class="text-[#8B99A7] mb-1">Lokasi binary</div>
      <div class="mono text-[12px] text-[#9FE8D6] break-all">${escapeHtml(data.bin || '-')}</div>
    </div>`;

  const qt = data.quickTunnel || {};
  updateQuickTunnelUi(qt);
  await loadCfLogs();
}

function updateQuickTunnelUi(qt) {
  const badge = document.getElementById('cf-quick-badge');
  const startBtn = document.getElementById('cf-quick-start-btn');
  const stopBtn = document.getElementById('cf-quick-stop-btn');
  const resBox = document.getElementById('cf-quick-result');
  const urlEl = document.getElementById('cf-quick-url');
  const targetInput = document.getElementById('cf-quick-target');

  if (qt.targetUrl && targetInput && !targetInput.dataset.edited) {
    targetInput.value = qt.targetUrl;
  }

  if (badge) {
    badge.className = 'badge ' + (qt.running ? 'badge-on' : 'badge-off');
    badge.textContent = qt.running ? 'Berjalan' : 'Nonaktif';
  }
  if (startBtn) startBtn.classList.toggle('hidden', !!qt.running);
  if (stopBtn) stopBtn.classList.toggle('hidden', !qt.running);

  currentQuickUrl = qt.publicUrl || '';
  if (resBox && urlEl) {
    if (qt.running && qt.publicUrl) {
      resBox.classList.remove('hidden');
      urlEl.href = qt.publicUrl;
      urlEl.textContent = qt.publicUrl;
    } else {
      resBox.classList.add('hidden');
    }
  }
}

function installCloudflared() {
  if (cfInstallSource) {
    try { cfInstallSource.close(); } catch {}
    cfInstallSource = null;
  }

  const wrap = document.getElementById('cf-install-log-wrap');
  const logBox = document.getElementById('cf-install-log');
  const statusEl = document.getElementById('cf-install-status');

  if (wrap) wrap.classList.remove('hidden');
  if (logBox) logBox.textContent = 'Memulai instalasi cloudflared...\n';
  if (statusEl) statusEl.textContent = 'Menginstall cloudflared...';

  const es = new EventSource('/api/cloudflare/install/stream');
  cfInstallSource = es;

  es.onmessage = async (event) => {
    try {
      const payload = JSON.parse(event.data || '{}');
      if (payload.text && logBox) {
        logBox.textContent += payload.text;
        logBox.scrollTop = logBox.scrollHeight;
      }
      if (payload.done) {
        es.close();
        cfInstallSource = null;
        if (payload.ok) {
          if (statusEl) statusEl.textContent = 'cloudflared selesai dipasang';
          uiToast('cloudflared berhasil dipasang', 'success');
        } else {
          if (statusEl) statusEl.textContent = `Instalasi gagal (kode ${payload.code ?? '?'})`;
          uiToast('Instalasi cloudflared gagal, cek log', 'error');
        }
        await loadCloudflare();
      }
    } catch {}
  };

  es.onerror = () => {
    if (cfInstallSource === es) {
      es.close();
      cfInstallSource = null;
      if (statusEl) statusEl.textContent = 'Koneksi stream terputus';
    }
  };
}

function closeCfInstallLog() {
  if (cfInstallSource) {
    try { cfInstallSource.close(); } catch {}
    cfInstallSource = null;
  }
  const wrap = document.getElementById('cf-install-log-wrap');
  if (wrap) wrap.classList.add('hidden');
}

async function uninstallCloudflared() {
  if (!(await uiConfirm({
    title: 'Hapus cloudflared',
    message: 'Hapus service dan paket cloudflared dari server?',
    confirmText: 'Hapus',
    danger: true
  }))) return;

  showLoading('Menghapus cloudflared...');
  try {
    const res = await fetch('/api/cloudflare/uninstall', { method: 'POST' });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus cloudflared', 'error');
    uiToast('cloudflared berhasil dihapus', 'success');
    await loadCloudflare();
  } finally {
    hideLoading();
  }
}

async function installCfService() {
  const token = (document.getElementById('cf-token')?.value || '').trim();
  if (!token) return uiToast('Masukkan token Cloudflare Tunnel terlebih dahulu', 'warn');

  showLoading('Memasang & menjalankan service Cloudflare Tunnel...');
  try {
    const res = await fetch('/api/cloudflare/service/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal memasang service', 'error');
    uiToast('Service Cloudflare Tunnel berhasil dipasang & dijalankan', 'success');
    document.getElementById('cf-token').value = '';
    await loadCloudflare();
  } finally {
    hideLoading();
  }
}

async function cfServiceAction(action) {
  if (action === 'uninstall') {
    const ok = await uiConfirm({
      title: 'Uninstall Service cloudflared',
      message: 'Hapus konfigurasi service systemd cloudflared saat ini?',
      confirmText: 'Uninstall',
      danger: true
    });
    if (!ok) return;
  }

  showLoading(`Menjalankan ${action} cloudflared...`);
  try {
    const res = await fetch('/api/cloudflare/service/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menjalankan aksi service', 'error');
    uiToast(`cloudflared berhasil di-${action}`, 'success');
    await loadCloudflare();
  } finally {
    hideLoading();
  }
}

async function startQuickTunnel() {
  const targetUrl = (document.getElementById('cf-quick-target')?.value || '').trim();
  if (!targetUrl) return uiToast('Masukkan URL lokal target terlebih dahulu', 'warn');

  showLoading('Menjalankan Quick Tunnel...');
  try {
    const res = await fetch('/api/cloudflare/quick/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUrl })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menjalankan Quick Tunnel', 'error');
    uiToast(data.publicUrl ? 'Quick Tunnel aktif!' : 'Quick Tunnel dimulai, menunggu URL...', 'success');
    await loadCloudflare();
    if (data.running && !data.publicUrl) {
      startQuickUrlPoll();
    }
  } finally {
    hideLoading();
  }
}

function startQuickUrlPoll() {
  if (cfQuickPoll) clearInterval(cfQuickPoll);
  let tries = 0;
  cfQuickPoll = setInterval(async () => {
    tries++;
    const res = await fetch('/api/cloudflare/logs');
    const data = await res.json();
    if (data.publicUrl || !data.quickRunning || tries > 10) {
      clearInterval(cfQuickPoll);
      cfQuickPoll = null;
      await loadCloudflare();
    }
  }, 1500);
}

async function stopQuickTunnel() {
  showLoading('Menghentikan Quick Tunnel...');
  try {
    const res = await fetch('/api/cloudflare/quick/stop', { method: 'POST' });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghentikan Quick Tunnel', 'error');
    uiToast('Quick Tunnel dihentikan', 'success');
    await loadCloudflare();
  } finally {
    hideLoading();
  }
}

async function loadCfLogs() {
  const res = await fetch('/api/cloudflare/logs');
  const data = await res.json();
  const svcEl = document.getElementById('cf-service-logs');
  const quickEl = document.getElementById('cf-quick-logs');
  if (svcEl) svcEl.textContent = data.serviceLogs || 'Belum ada log service.';
  if (quickEl) quickEl.textContent = data.quickLogs || 'Belum ada log Quick Tunnel.';
}

async function copyQuickUrl() {
  if (!currentQuickUrl) return;
  try {
    await navigator.clipboard.writeText(currentQuickUrl);
    uiToast('URL berhasil disalin', 'success');
  } catch {
    uiToast('Gagal menyalin URL', 'warn');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const targetInput = document.getElementById('cf-quick-target');
  if (targetInput) {
    targetInput.addEventListener('input', () => { targetInput.dataset.edited = '1'; });
  }
  loadCloudflare();
});
