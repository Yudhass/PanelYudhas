let currentSettingsData = null;

function switchSetTab(tab) {
  document.querySelectorAll('.set-panel').forEach((el) => el.classList.add('hidden'));
  const target = document.getElementById(`set-panel-${tab}`);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('.set-tab-btn').forEach((btn) => {
    const active = btn.dataset.setTab === tab;
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-secondary', !active);
  });

  if (tab === 'runtime') {
    loadPanelLogs();
    loadSwapStatus();
  } else if (tab === 'firewall') {
    loadFirewall();
  } else if (tab === 'security') {
    loadLoginHistory();
  }
}

function showRestartBanner(show) {
  const el = document.getElementById('set-restart-banner');
  if (!el) return;
  el.classList.toggle('hidden', !show);
}

function formatUptime(sec) {
  const s = Number(sec) || 0;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const parts = [];
  if (d) parts.push(`${d}h`);
  if (h) parts.push(`${h}j`);
  if (m) parts.push(`${m}m`);
  parts.push(`${r}d`);
  return parts.join(' ');
}

async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    if (res.status === 401) return (window.location.href = '/login');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memuat pengaturan');
    currentSettingsData = data;

    const { settings, admin, runtime, env, rawEnv } = data;

    // General tab
    document.getElementById('set-panel-name').value = settings.panelName || 'YudhaPanel';
    document.getElementById('set-panel-subtitle').value = settings.panelSubtitle || 'Ubuntu Server Control';
    document.getElementById('set-panel-domain').value = settings.panelDomain || '';
    document.getElementById('set-port').value = env.PORT || '8888';
    document.getElementById('set-bind-host').value = env.BIND_HOST || '0.0.0.0';
    document.getElementById('set-file-root').value = env.DEFAULT_FILE_ROOT || '/var/www';
    document.getElementById('set-term-cwd').value = settings.terminalDefaultCwd || '/var/www';
    document.getElementById('set-term-shell').value = settings.terminalDefaultShell || 'bash';
    document.getElementById('set-upload-max').value = settings.uploadMaxSizeMb || 50;
    document.getElementById('set-monitor-interval').value = String(settings.monitorDefaultIntervalMs ?? 2000);
    document.getElementById('set-term-font').value = settings.terminalFontSize || 13;
    document.getElementById('set-mon-points').value = settings.monitorHistoryPoints || 30;
    document.getElementById('set-show-hidden').checked = settings.showHiddenFiles !== false;
    document.getElementById('set-traffic-retention').value = String(settings.trafficRetentionDays || 180);

    const portLabel = document.getElementById('sidebar-port-label');
    if (portLabel) portLabel.textContent = `Panel aktif di port ${env.PORT || '8888'}`;

    // Security tab
    document.getElementById('set-admin-current').textContent = admin.username || '-';
    document.getElementById('set-admin-username').value = admin.username || '';
    document.getElementById('set-session-secret-mask').value = `${env.SESSION_SECRET_MASKED} (${env.SESSION_SECRET_LEN} karakter)`;
    document.getElementById('set-session-hours').value = String(settings.sessionMaxAgeHours || 24);
    document.getElementById('set-trust-proxy').checked = Boolean(env.TRUST_PROXY);
    document.getElementById('set-ip-whitelist').value = settings.ipWhitelist || '';
    document.getElementById('set-login-max').value = settings.loginMaxAttempts || 5;
    document.getElementById('set-login-lock').value = settings.loginLockoutMinutes || 15;
    document.getElementById('set-secure-cookies').checked = Boolean(settings.secureCookies);

    // Cloudflare Turnstile
    const tsEnabled = Boolean(settings.turnstileEnabled);
    const tsEnEl = document.getElementById('set-turnstile-enabled');
    if (tsEnEl) tsEnEl.checked = tsEnabled;
    const tsSiteEl = document.getElementById('set-turnstile-site-key');
    if (tsSiteEl) tsSiteEl.value = settings.turnstileSiteKey || '';
    const tsSecEl = document.getElementById('set-turnstile-secret-key');
    if (tsSecEl) tsSecEl.value = settings.turnstileSecretKey || '';
    const tsBadge = document.getElementById('set-turnstile-badge');
    if (tsBadge) {
      const ready = tsEnabled && settings.turnstileSiteKey && settings.turnstileSecretKey;
      tsBadge.textContent = ready ? 'Aktif' : 'Nonaktif';
      tsBadge.className = 'badge ' + (ready ? 'badge-on' : 'badge-off');
    }

    // Services tab
    document.getElementById('set-nginx-avail').value = env.NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
    document.getElementById('set-nginx-enabled').value = env.NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';
    document.getElementById('set-pma-dir').value = env.PMA_DIR || '/var/www/phpmyadmin';
    document.getElementById('set-pma-domain').value = env.PMA_DOMAIN || '';
    document.getElementById('set-db-host').value = env.DB_HOST || '127.0.0.1';
    document.getElementById('set-db-port').value = env.DB_PORT || '3306';
    document.getElementById('set-db-socket').value = env.DB_SOCKET || '';
    document.getElementById('set-db-user').value = env.DB_ROOT_USER || 'root';
    document.getElementById('set-db-pass').value = '';
    document.getElementById('set-db-clear-pass').checked = false;
    document.getElementById('set-db-pass-badge').textContent = env.HAS_DB_ROOT_PASS ? '(tersimpan)' : '(kosong)';

    // Runtime tab
    const runtimeRows = [
      ['Versi YudhaPanel', `v${runtime.version}`],
      ['Node.js', runtime.nodeVersion],
      ['Sistem Operasi', runtime.platform],
      ['Hostname', runtime.hostname],
      ['PID Proses', runtime.pid],
      ['Uptime Panel', formatUptime(runtime.uptimeSec)],
      ['Memori RSS', `${runtime.memoryMb} MB`],
      ['Direktori Panel', runtime.cwd]
    ];
    document.getElementById('set-runtime-grid').innerHTML = runtimeRows
      .map(
        ([k, v]) => `
        <div class="panel-row !py-2 !px-3">
          <span class="text-[#8B99A7]">${escapeHtml(k)}</span>
          <span class="mono text-[#E7EDF2] text-right break-all">${escapeHtml(String(v))}</span>
        </div>`
      )
      .join('');

    document.getElementById('set-raw-env').value = rawEnv || '';

    // Notifications tab
    const tgTokenEl = document.getElementById('set-tg-token');
    if (tgTokenEl) tgTokenEl.value = settings.telegramBotToken || '';
    const tgChatEl = document.getElementById('set-tg-chat');
    if (tgChatEl) tgChatEl.value = settings.telegramChatId || '';
    const whEl = document.getElementById('set-alert-webhook');
    if (whEl) whEl.value = settings.alertWebhookUrl || '';
    const alertEnEl = document.getElementById('set-alert-enabled');
    if (alertEnEl) alertEnEl.checked = Boolean(settings.alertEnabled);
    const alertDiskEl = document.getElementById('set-alert-disk');
    if (alertDiskEl) alertDiskEl.value = settings.alertDiskThreshold ?? 90;
    const alertRamEl = document.getElementById('set-alert-ram');
    if (alertRamEl) alertRamEl.value = settings.alertRamThreshold ?? 90;
  } catch (err) {
    uiToast(err.message || 'Gagal memuat pengaturan panel', 'error');
  }
}

async function saveGeneralSettings() {
  const payload = {
    panelName: document.getElementById('set-panel-name').value.trim(),
    panelSubtitle: document.getElementById('set-panel-subtitle').value.trim(),
    panelDomain: document.getElementById('set-panel-domain').value.trim(),
    port: Number(document.getElementById('set-port').value),
    bindHost: document.getElementById('set-bind-host').value,
    defaultFileRoot: document.getElementById('set-file-root').value.trim(),
    terminalDefaultCwd: document.getElementById('set-term-cwd').value.trim(),
    terminalDefaultShell: document.getElementById('set-term-shell').value,
    uploadMaxSizeMb: Number(document.getElementById('set-upload-max').value),
    monitorDefaultIntervalMs: Number(document.getElementById('set-monitor-interval').value),
    terminalFontSize: Number(document.getElementById('set-term-font').value),
    monitorHistoryPoints: Number(document.getElementById('set-mon-points').value),
    showHiddenFiles: document.getElementById('set-show-hidden').checked,
    trafficRetentionDays: Number(document.getElementById('set-traffic-retention').value || 180)
  };
  showLoading('Menyimpan pengaturan umum...');
  try {
    const res = await fetch('/api/settings/general', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan');
    uiToast('Pengaturan umum berhasil disimpan.');
    if (data.restartRequired) showRestartBanner(true);
    await loadSettings();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function uploadBranding() {
  const logoFile = document.getElementById('set-brand-logo').files[0];
  const bannerFile = document.getElementById('set-brand-banner').files[0];
  if (!logoFile && !bannerFile) {
    return uiToast('Pilih file logo atau banner terlebih dahulu.', 'warn');
  }
  const fd = new FormData();
  if (logoFile) fd.append('logo', logoFile);
  if (bannerFile) fd.append('banner', bannerFile);
  showLoading('Mengunggah branding panel...');
  try {
    const res = await fetch('/api/settings/branding', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal mengunggah branding');
    document.getElementById('set-brand-logo').value = '';
    document.getElementById('set-brand-banner').value = '';
    uiToast(`Branding (${data.updated.join(', ')}) berhasil diperbarui. Refresh halaman untuk melihat perubahan.`);
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

let fwInstalled = false;

async function loadFirewall() {
  const badge = document.getElementById('fw-status-badge');
  const rulesEl = document.getElementById('fw-rules-list');
  const catalogEl = document.getElementById('fw-catalog-list');
  if (badge) { badge.className = 'badge badge-off'; badge.textContent = 'Memeriksa...'; }
  if (rulesEl) rulesEl.innerHTML = '<div class="text-[#7E8D9C] py-2">Memuat aturan firewall...</div>';
  if (catalogEl) catalogEl.innerHTML = '<div class="text-[#7E8D9C] py-2">Memindai port kritis &amp; port aktif server...</div>';

  try {
    const res = await fetch('/api/settings/firewall');
    if (res.status === 401) return (window.location.href = '/login');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memuat firewall');

    const { ufw, catalog = [], panelPort, bindHost, ipWhitelist } = data;
    fwInstalled = Boolean(ufw.installed);
    const notInstBox = document.getElementById('fw-not-installed-box');
    const instBtn = document.getElementById('fw-install-btn');
    const enBtn = document.getElementById('fw-enable-btn');
    const disBtn = document.getElementById('fw-disable-btn');
    if (notInstBox) notInstBox.classList.toggle('hidden', fwInstalled);
    if (instBtn) instBtn.classList.toggle('hidden', fwInstalled);
    if (enBtn) enBtn.classList.toggle('hidden', !fwInstalled || ufw.active);
    if (disBtn) disBtn.classList.toggle('hidden', !fwInstalled || !ufw.active);

    if (badge) {
      if (!ufw.installed) {
        badge.className = 'badge badge-warn';
        badge.textContent = 'UFW Belum Terinstal';
      } else if (ufw.active) {
        badge.className = 'badge badge-on';
        badge.textContent = 'UFW Aktif';
      } else {
        badge.className = 'badge badge-off';
        badge.textContent = 'UFW Nonaktif';
      }
    }

    const modeLabel = bindHost === '127.0.0.1'
      ? 'Lokal / Tunnel Only'
      : (ipWhitelist ? `Khusus IP (${ipWhitelist})` : 'Terbuka Publik');
    document.getElementById('fw-panel-bind').textContent = `${bindHost}:${panelPort} (${modeLabel})`;
    document.getElementById('fw-default-policy').textContent = ufw.installed ? `in: ${ufw.defaultIncoming} | out: ${ufw.defaultOutgoing}` : '-';
    const ipInput = document.getElementById('fw-access-ip-list');
    if (ipInput && !ipInput.value && ipWhitelist) ipInput.value = ipWhitelist;

    // Render automatic critical & active ports catalog
    if (catalogEl) {
      if (!catalog.length) {
        catalogEl.innerHTML = '<div class="text-[#7E8D9C] py-2">Tidak ada port terdeteksi.</div>';
      } else {
        catalogEl.innerHTML = catalog.map((item) => {
          const expBadge = !item.active
            ? '<span class="badge badge-off">Tidak Aktif</span>'
            : (item.isLocalOnly
              ? '<span class="badge badge-on">Lokal Only (Aman)</span>'
              : '<span class="badge badge-warn">Terbuka Publik</span>');

          const riskBadge = item.risk === 'critical'
            ? `<span class="badge badge-err">${escapeHtml(item.category)}</span>`
            : (item.risk === 'high'
              ? `<span class="badge badge-warn">${escapeHtml(item.category)}</span>`
              : `<span class="badge badge-off">${escapeHtml(item.category)}</span>`);

          const ufwBadge = item.ufwRules && item.ufwRules.length
            ? item.ufwRules.map((r) => {
                const cls = /ALLOW/i.test(r.action) ? 'badge-on' : (/LIMIT/i.test(r.action) ? 'badge-warn' : 'badge-err');
                return `<span class="badge ${cls}">UFW: ${escapeHtml(r.action)} (${escapeHtml(r.from || 'Any')})</span>`;
              }).join(' ')
            : '<span class="badge badge-off">UFW: Belum diatur</span>';

          const procText = item.processes && item.processes.length ? item.processes.join(', ') : '-';
          const addrText = item.addrs && item.addrs.length ? item.addrs.join(', ') : '-';

          return `
            <div class="panel-row !py-2.5 !px-3.5">
              <div class="min-w-0 space-y-1">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="mono font-bold text-sm text-[#F1F5F8]">:${escapeHtml(item.port)}</span>
                  <span class="font-semibold text-[#E7EDF2]">${escapeHtml(item.label)}</span>
                  ${riskBadge}
                  ${expBadge}
                  ${ufwBadge}
                </div>
                <div class="text-[11px] text-[#8B99A7] flex flex-wrap gap-x-3 gap-y-0.5">
                  <span class="mono">Bind: ${escapeHtml(addrText)}</span>
                  <span class="mono">Proses: ${escapeHtml(procText)}</span>
                  <span>${escapeHtml(item.advice)}</span>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <button type="button" onclick="quickPortAction('${escapeJs(item.port)}', 'deny')" class="btn btn-danger btn-sm !py-1 !px-2.5">Blokir Luar</button>
                <button type="button" onclick="quickPortAction('${escapeJs(item.port)}', 'allow')" class="btn btn-secondary btn-sm !py-1 !px-2.5">Izinkan</button>
                <button type="button" onclick="quickPortAction('${escapeJs(item.port)}', 'limit')" class="btn btn-ghost btn-sm !py-1 !px-2.5">Limit</button>
                <button type="button" onclick="quickPortAction('${escapeJs(item.port)}', 'allow-ip')" class="btn btn-ghost btn-sm !py-1 !px-2.5">Khusus IP</button>
              </div>
            </div>`;
        }).join('');
      }
    }

    if (rulesEl) {
      if (!ufw.installed) {
        rulesEl.innerHTML = '<div class="text-[#8B99A7] py-2">UFW belum terinstal. Jalankan <code class="mono text-[#9FE8D6]">apt-get install -y ufw</code> di Terminal untuk mengaktifkan manajemen firewall.</div>';
      } else if (!ufw.rules.length) {
        rulesEl.innerHTML = '<div class="text-[#7E8D9C] py-2">Belum ada aturan UFW terdaftar.</div>';
      } else {
        rulesEl.innerHTML = ufw.rules.map((r) => {
          const actCls = /ALLOW/i.test(r.action) ? 'badge-on' : (/LIMIT/i.test(r.action) ? 'badge-warn' : 'badge-err');
          return `
            <div class="panel-row !py-2 !px-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="mono text-[#718192]">#${r.num}</span>
                  <span class="mono font-semibold text-[#F1F5F8]">${escapeHtml(r.to)}</span>
                  <span class="badge ${actCls}">${escapeHtml(r.action)}</span>
                </div>
                <div class="text-[11px] text-[#8B99A7] mono mt-0.5">Sumber: ${escapeHtml(r.from || 'Anywhere')}</div>
              </div>
              <button type="button" onclick="deleteFirewallRule(${r.num})" class="btn btn-danger btn-sm !py-1 !px-2.5">Hapus</button>
            </div>`;
        }).join('');
      }
    }
  } catch (err) {
    if (badge) { badge.className = 'badge badge-err'; badge.textContent = 'Gagal Memuat'; }
    if (rulesEl) rulesEl.innerHTML = `<div class="text-[#F28B83] py-2">Gagal memuat firewall: ${escapeHtml(err.message)}</div>`;
    if (catalogEl) catalogEl.innerHTML = `<div class="text-[#F28B83] py-2">Gagal memindai port: ${escapeHtml(err.message)}</div>`;
    uiToast(err.message || 'Gagal memuat info port & firewall', 'error');
  }
}


async function installUfw() {
  const ok = await uiConfirm({
    title: 'Install UFW Firewall',
    message: 'Panel akan menginstall paket UFW di server (apt-get install -y ufw). Lanjutkan?',
    confirmText: 'Install UFW'
  });
  if (!ok) return false;

  showLoading('Menginstall UFW di server...');
  try {
    const res = await fetch('/api/settings/firewall/install', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menginstall UFW');
    uiToast('UFW berhasil diinstall! Anda sekarang bisa mengatur aturan port & mengaktifkan firewall.');
    await loadFirewall();
    return true;
  } catch (err) {
    uiToast(err.message, 'error');
    return false;
  } finally {
    hideLoading();
  }
}

async function quickPortAction(port, action) {
  if (!fwInstalled) {
    const installedNow = await installUfw();
    if (!installedNow) return;
  }
  let fromIp = '';
  if (action === 'allow-ip') {
    const val = await uiPrompt({
      title: `Izinkan Port ${port} Khusus IP`,
      message: 'Masukkan IP atau subnet CIDR yang diizinkan (misal: 192.168.2.0/24 atau 103.10.10.5):',
      placeholder: '192.168.2.0/24'
    });
    if (!val) return;
    fromIp = val.trim();
  } else if (action === 'deny' && String(port) === '22') {
    const ok = await uiConfirm({
      title: 'Peringatan Port SSH (22)',
      message: 'Memblokir port 22 dapat memutus akses SSH Anda ke server! Yakin ingin memblokir port 22?',
      confirmText: 'Ya, Blokir 22',
      danger: true
    });
    if (!ok) return;
  }

  showLoading(`Menerapkan aturan UFW pada port ${port}...`);
  try {
    const res = await fetch('/api/settings/firewall/quick-port', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port, action, fromIp })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menerapkan aturan');
    uiToast(`Aturan port ${port} (${action}) berhasil diterapkan.`);
    await loadFirewall();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function setPanelAccessMode(mode) {
  const ipWhitelist = (document.getElementById('fw-access-ip-list')?.value || '').trim();
  const labels = {
    'local-tunnel': 'Panel akan di-bind ke 127.0.0.1 dan port panel diblokir dari publik. Pastikan Cloudflare Tunnel / Nginx Reverse Proxy sudah aktif.',
    'ip-only': `Panel hanya akan menerima akses dari IP: ${ipWhitelist || '(belum diisi)'} dan localhost.`,
    'public': 'Panel akan dibuka di 0.0.0.0 dan IP Whitelist dikosongkan.'
  };
  const ok = await uiConfirm({
    title: 'Ubah Mode Akses Panel',
    message: labels[mode] || 'Terapkan mode akses ini?',
    confirmText: 'Terapkan'
  });
  if (!ok) return;

  showLoading('Mengatur mode akses panel...');
  try {
    const res = await fetch('/api/settings/firewall/access-mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, ipWhitelist })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal mengatur mode akses');
    uiToast(data.message || 'Mode akses panel diperbarui.');
    if (data.restartRequired) showRestartBanner(true);
    await loadSettings();
    await loadFirewall();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function toggleFirewall(enable) {
  const ok = await uiConfirm({
    title: enable ? 'Aktifkan Firewall UFW' : 'Matikan Firewall UFW',
    message: enable
      ? 'Panel akan otomatis mengizinkan port SSH (22/tcp) sebelum mengaktifkan UFW agar Anda tidak terkunci. Lanjutkan?'
      : 'Menonaktifkan UFW akan membuka semua port sesuai konfigurasi layanan. Lanjutkan?',
    confirmText: enable ? 'Aktifkan UFW' : 'Matikan UFW',
    danger: !enable
  });
  if (!ok) return;

  showLoading(enable ? 'Mengaktifkan UFW...' : 'Menonaktifkan UFW...');
  try {
    const res = await fetch('/api/settings/firewall/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enable })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal mengubah status UFW');
    uiToast(enable ? 'Firewall UFW berhasil diaktifkan.' : 'Firewall UFW dinonaktifkan.');
    await loadFirewall();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function addFirewallRule() {
  const payload = {
    port: document.getElementById('fw-port').value.trim(),
    proto: document.getElementById('fw-proto').value,
    action: document.getElementById('fw-action').value,
    fromIp: document.getElementById('fw-from-ip').value.trim(),
    comment: document.getElementById('fw-comment').value.trim()
  };
  if (!payload.port) return uiToast('Masukkan nomor port terlebih dahulu.', 'warn');

  showLoading('Menambahkan aturan firewall...');
  try {
    const res = await fetch('/api/settings/firewall/rule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menambah aturan');
    document.getElementById('fw-port').value = '';
    document.getElementById('fw-from-ip').value = '';
    document.getElementById('fw-comment').value = '';
    uiToast('Aturan port firewall berhasil ditambahkan.');
    await loadFirewall();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function deleteFirewallRule(ruleNum) {
  const ok = await uiConfirm({
    title: 'Hapus Aturan Firewall',
    message: `Hapus aturan UFW #${ruleNum}?`,
    confirmText: 'Hapus',
    danger: true
  });
  if (!ok) return;

  showLoading('Menghapus aturan...');
  try {
    const res = await fetch('/api/settings/firewall/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ruleNum })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menghapus aturan');
    uiToast('Aturan firewall dihapus.');
    await loadFirewall();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function applyFirewallPreset(preset) {
  const ok = await uiConfirm({
    title: 'Terapkan Preset Keamanan',
    message: 'Preset ini akan mengatur default incoming DENY, limit SSH (22/tcp), serta allow HTTP (80) dan HTTPS (443). Lanjutkan?',
    confirmText: 'Terapkan'
  });
  if (!ok) return;

  showLoading('Menerapkan preset keamanan...');
  try {
    const res = await fetch('/api/settings/firewall/preset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menerapkan preset');
    uiToast(data.message || 'Preset keamanan diterapkan.');
    if (data.restartRequired) showRestartBanner(true);
    await loadSettings();
    await loadFirewall();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function generateRandomSecret() {
  const ok = await uiConfirm({
    title: 'Generate Session Secret Baru',
    message: 'Membuat secret baru akan mengakhiri semua sesi login aktif setelah panel direstart. Lanjutkan?',
    confirmText: 'Generate & Simpan'
  });
  if (!ok) return;

  showLoading('Membuat secret baru...');
  try {
    const res = await fetch('/api/settings/security', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        generateSecret: true,
        sessionMaxAgeHours: Number(document.getElementById('set-session-hours').value),
        trustProxy: document.getElementById('set-trust-proxy').checked
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal generate secret');
    uiToast('SESSION_SECRET baru berhasil dibuat.');
    showRestartBanner(true);
    await loadSettings();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function saveSecuritySettings() {
  const newSecret = document.getElementById('set-session-secret-new').value.trim();
  const payload = {
    sessionSecret: newSecret || undefined,
    sessionMaxAgeHours: Number(document.getElementById('set-session-hours').value),
    trustProxy: document.getElementById('set-trust-proxy').checked,
    ipWhitelist: document.getElementById('set-ip-whitelist').value.trim(),
    loginMaxAttempts: Number(document.getElementById('set-login-max').value),
    loginLockoutMinutes: Number(document.getElementById('set-login-lock').value),
    secureCookies: document.getElementById('set-secure-cookies').checked,
    turnstileEnabled: Boolean(document.getElementById('set-turnstile-enabled')?.checked),
    turnstileSiteKey: (document.getElementById('set-turnstile-site-key')?.value || '').trim(),
    turnstileSecretKey: (document.getElementById('set-turnstile-secret-key')?.value || '').trim()
  };
  showLoading('Menyimpan pengaturan keamanan...');
  try {
    const res = await fetch('/api/settings/security', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan pengaturan keamanan');
    document.getElementById('set-session-secret-new').value = '';
    uiToast('Pengaturan keamanan berhasil disimpan.');
    if (data.restartRequired) showRestartBanner(true);
    await loadSettings();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function saveAdminAccount() {
  const currentPassword = document.getElementById('set-admin-cur-pass').value;
  const newUsername = document.getElementById('set-admin-username').value.trim();
  const newPassword = document.getElementById('set-admin-new-pass').value;
  const confirmPass = document.getElementById('set-admin-confirm-pass').value;

  if (!currentPassword) {
    return uiToast('Masukkan password saat ini untuk verifikasi.', 'warn');
  }
  if (newPassword && newPassword !== confirmPass) {
    return uiToast('Konfirmasi password baru tidak cocok.', 'error');
  }

  showLoading('Memperbarui akun admin...');
  try {
    const res = await fetch('/api/settings/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newUsername, newPassword })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memperbarui akun');
    document.getElementById('set-admin-cur-pass').value = '';
    document.getElementById('set-admin-new-pass').value = '';
    document.getElementById('set-admin-confirm-pass').value = '';
    uiToast(`Akun admin "${data.username}" berhasil diperbarui.`);
    await loadSettings();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function saveServicesSettings() {
  const payload = {
    nginxSitesAvailable: document.getElementById('set-nginx-avail').value.trim(),
    nginxSitesEnabled: document.getElementById('set-nginx-enabled').value.trim(),
    pmaDir: document.getElementById('set-pma-dir').value.trim(),
    pmaDomain: document.getElementById('set-pma-domain').value.trim(),
    dbHost: document.getElementById('set-db-host').value.trim(),
    dbPort: document.getElementById('set-db-port').value.trim(),
    dbSocket: document.getElementById('set-db-socket').value.trim(),
    dbRootUser: document.getElementById('set-db-user').value.trim(),
    dbRootPass: document.getElementById('set-db-pass').value,
    clearDbPass: document.getElementById('set-db-clear-pass').checked
  };
  showLoading('Menyimpan konfigurasi layanan...');
  try {
    const res = await fetch('/api/settings/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan konfigurasi layanan');
    uiToast('Konfigurasi path & database berhasil disimpan.');
    await loadSettings();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function testDbConnection() {
  const box = document.getElementById('set-db-test-result');
  box.className = 'rounded-lg border border-[#2A3440] bg-[#11181E] px-3 py-2 text-xs mono text-[#9AA8B6]';
  box.textContent = 'Menguji koneksi MariaDB...';
  box.classList.remove('hidden');

  try {
    const res = await fetch('/api/settings/test-db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dbHost: document.getElementById('set-db-host').value.trim(),
        dbPort: document.getElementById('set-db-port').value.trim(),
        dbSocket: document.getElementById('set-db-socket').value.trim(),
        dbRootUser: document.getElementById('set-db-user').value.trim(),
        dbRootPass: document.getElementById('set-db-pass').value
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Koneksi gagal');
    box.className = 'rounded-lg border border-[#3DD6B3]/35 bg-[#3DD6B3]/10 px-3 py-2 text-xs mono text-[#7BE3C9]';
    box.textContent = `Terhubung via ${data.mode} — Versi: ${data.version}`;
  } catch (err) {
    box.className = 'rounded-lg border border-[#F07167]/35 bg-[#F07167]/10 px-3 py-2 text-xs mono text-[#F28B83]';
    box.textContent = `Gagal: ${err.message}`;
  }
}

async function loadPanelLogs() {
  const el = document.getElementById('set-panel-logs');
  el.textContent = 'Memuat log panel...';
  try {
    const res = await fetch('/api/settings/logs');
    const data = await res.json();
    el.textContent = data.logs || 'Tidak ada log.';
    el.scrollTop = el.scrollHeight;
  } catch (err) {
    el.textContent = `Gagal memuat log: ${err.message}`;
  }
}

async function saveRawEnv() {
  const ok = await uiConfirm({
    title: 'Simpan File .env',
    message: 'Pastikan format KEY=VALUE pada .env sudah benar sebelum menyimpan. Lanjutkan?',
    confirmText: 'Simpan .env'
  });
  if (!ok) return;

  showLoading('Menyimpan .env...');
  try {
    const res = await fetch('/api/settings/raw-env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawEnv: document.getElementById('set-raw-env').value })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan .env');
    uiToast('File .env berhasil disimpan.');
    showRestartBanner(true);
    await loadSettings();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function restartPanel() {
  const ok = await uiConfirm({
    title: 'Restart YudhaPanel',
    message: 'Panel akan dimuat ulang selama beberapa detik. Jika port diubah, buka panel lewat port baru tersebut. Lanjutkan?',
    confirmText: 'Restart Sekarang'
  });
  if (!ok) return;

  showLoading('Merestart YudhaPanel...');
  try {
    await fetch('/api/settings/restart-panel', { method: 'POST' });
  } catch {}

  let tries = 0;
  const poll = setInterval(async () => {
    tries++;
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        clearInterval(poll);
        hideLoading();
        showRestartBanner(false);
        uiToast('YudhaPanel berhasil direstart.');
        loadSettings();
      }
    } catch {}
    if (tries > 20) {
      clearInterval(poll);
      hideLoading();
      uiToast('Silakan refresh halaman secara manual jika panel berjalan di port baru.', 'warn');
    }
  }, 1000);
}

function exportPanelBackup() {
  if (!currentSettingsData) return;
  const backup = {
    exportedAt: new Date().toISOString(),
    settings: currentSettingsData.settings,
    env: currentSettingsData.env
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `yudhapanel-config-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  uiToast('Backup konfigurasi berhasil diunduh.');
}

loadSettings();
loadFirewall();

async function saveNotificationSettings() {
  showLoading('Menyimpan pengaturan notifikasi...');
  try {
    const res = await fetch('/api/settings/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        telegramBotToken: document.getElementById('set-tg-token')?.value || '',
        telegramChatId: document.getElementById('set-tg-chat')?.value || '',
        alertWebhookUrl: document.getElementById('set-alert-webhook')?.value || '',
        alertEnabled: Boolean(document.getElementById('set-alert-enabled')?.checked),
        alertDiskThreshold: Number(document.getElementById('set-alert-disk')?.value || 90),
        alertRamThreshold: Number(document.getElementById('set-alert-ram')?.value || 90)
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan pengaturan', 'error');
    uiToast('Pengaturan notifikasi & Telegram disimpan', 'success');
  } finally {
    hideLoading();
  }
}

async function testNotificationSettings() {
  showLoading('Mengirim pesan tes...');
  try {
    const res = await fetch('/api/settings/notifications/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        telegramBotToken: document.getElementById('set-tg-token')?.value || '',
        telegramChatId: document.getElementById('set-tg-chat')?.value || '',
        alertWebhookUrl: document.getElementById('set-alert-webhook')?.value || ''
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Tes notifikasi gagal', 'error');
    uiToast('Pesan tes berhasil dikirim!', 'success');
  } finally {
    hideLoading();
  }
}

async function checkAlertsNow() {
  showLoading('Memeriksa kesehatan server...');
  try {
    const res = await fetch('/api/settings/notifications/check-now', { method: 'POST' });
    const data = await res.json();
    const box = document.getElementById('set-alert-check-result');
    if (box) {
      box.classList.remove('hidden');
      if (!res.ok || data.error) {
        box.textContent = data.error || 'Gagal memeriksa kesehatan server';
      } else if (!data.issues || !data.issues.length) {
        box.textContent = 'Semua layanan (Disk, RAM, Nginx, MariaDB, PM2) dalam kondisi normal.';
      } else {
        box.textContent = data.issues.map(i => `[${i.level}] ${i.title}: ${i.message}`).join('\n');
      }
    }
    if (res.ok) uiToast(`Pengecekan selesai (${(data.issues || []).length} masalah terdeteksi)`, 'info');
  } finally {
    hideLoading();
  }
}


async function loadLoginHistory() {
  const tbody = document.getElementById('set-login-history-body');
  if (!tbody) return;
  try {
    const res = await fetch('/api/settings/login-history');
    const data = await res.json();
    const list = data.history || [];
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="py-3 text-[#7E8D9C]">Belum ada riwayat login tercatat.</td></tr>';
      return;
    }
    tbody.innerHTML = list.slice(0, 20).map((item) => {
      const dt = item.timestamp ? new Date(item.timestamp).toLocaleString('id-ID') : '-';
      const newBadge = item.isNewIp ? '<span class="ml-1.5 badge badge-warn">IP Baru</span>' : '';
      return `<tr>
        <td class="py-2 pr-3 mono text-[#9AA8B6] whitespace-nowrap">${escapeHtml(dt)}</td>
        <td class="py-2 pr-3 mono text-[#E7EDF2] whitespace-nowrap">${escapeHtml(item.ip || '-')}${newBadge}</td>
        <td class="py-2 pr-3 mono text-[#9FE8D6]">${escapeHtml(item.username || '-')}</td>
        <td class="py-2 text-[#8B99A7] truncate max-w-[260px]" title="${escapeHtml(item.userAgent || '')}">${escapeHtml(item.userAgent || '-')}</td>
      </tr>`;
    }).join('');
  } catch {
    tbody.innerHTML = '<tr><td colspan="4" class="py-3 text-[#F07167]">Gagal memuat riwayat login.</td></tr>';
  }
}

async function loadSwapStatus() {
  const badge = document.getElementById('set-swap-badge');
  const info = document.getElementById('set-swap-info');
  const remBtn = document.getElementById('set-swap-remove-btn');
  if (!badge || !info) return;
  try {
    const res = await fetch('/api/settings/swap');
    const data = await res.json();
    if (data.active) {
      badge.className = 'badge badge-on';
      badge.textContent = `Aktif (${data.totalMb} MB)`;
      info.textContent = `Swap terpakai: ${data.usedMb} MB / ${data.totalMb} MB` + (data.swaps?.length ? ` (${data.swaps.map(s => s.name).join(', ')})` : '');
    } else {
      badge.className = 'badge badge-off';
      badge.textContent = 'Tidak Ada Swap';
      info.textContent = 'Server belum memiliki swap aktif.';
    }
    if (remBtn) remBtn.classList.toggle('hidden', !data.hasSwapfile);
  } catch {
    badge.className = 'badge badge-off';
    badge.textContent = 'Error';
  }
}

async function createSwap(sizeGb) {
  const ok = await uiConfirm({
    title: `Buat Swap ${sizeGb} GB`,
    message: `Panel akan membuat /swapfile sebesar ${sizeGb} GB, mengaktifkannya dengan swapon, dan mendaftarkannya ke /etc/fstab. Lanjutkan?`,
    confirmText: `Buat Swap ${sizeGb} GB`
  });
  if (!ok) return;
  showLoading(`Membuat /swapfile (${sizeGb} GB)...`);
  try {
    const res = await fetch('/api/settings/swap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create', sizeGb })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal membuat swap');
    uiToast(data.message || 'Swap berhasil dibuat', 'success');
    await loadSwapStatus();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function removeSwap() {
  const ok = await uiConfirm({
    title: 'Hapus /swapfile',
    message: 'Menonaktifkan dan menghapus /swapfile dari server serta /etc/fstab. Lanjutkan?',
    confirmText: 'Hapus Swapfile',
    danger: true
  });
  if (!ok) return;
  showLoading('Menghapus /swapfile...');
  try {
    const res = await fetch('/api/settings/swap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'remove' })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menghapus swap');
    uiToast(data.message || 'Swapfile dihapus', 'success');
    await loadSwapStatus();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}

async function importPanelBackup(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const ok = await uiConfirm({
      title: 'Impor Konfigurasi Panel',
      message: `Terapkan konfigurasi dari "${file.name}" ke panel ini? Pengaturan umum, keamanan, dan path layanan akan diperbarui.`,
      confirmText: 'Impor Sekarang'
    });
    if (!ok) return;
    showLoading('Mengimpor konfigurasi...');
    const res = await fetch('/api/settings/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal mengimpor konfigurasi');
    uiToast(data.message || 'Konfigurasi berhasil diimpor', 'success');
    if (data.restartRequired) showRestartBanner(true);
    await loadSettings();
  } catch (err) {
    uiToast(err.message || 'File JSON tidak valid', 'error');
  } finally {
    hideLoading();
  }
}

function toggleTurnstileSecretVisibility() {
  const inp = document.getElementById('set-turnstile-secret-key');
  const openIcon = document.getElementById('ts-eye-open');
  const closedIcon = document.getElementById('ts-eye-closed');
  if (!inp) return;
  const isPass = inp.type === 'password';
  inp.type = isPass ? 'text' : 'password';
  if (openIcon) openIcon.classList.toggle('hidden', isPass);
  if (closedIcon) closedIcon.classList.toggle('hidden', !isPass);
}

async function saveTurnstileSettings() {
  const payload = {
    turnstileEnabled: Boolean(document.getElementById('set-turnstile-enabled')?.checked),
    turnstileSiteKey: (document.getElementById('set-turnstile-site-key')?.value || '').trim(),
    turnstileSecretKey: (document.getElementById('set-turnstile-secret-key')?.value || '').trim()
  };
  showLoading('Menyimpan konfigurasi Cloudflare Turnstile...');
  try {
    const res = await fetch('/api/settings/turnstile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan pengaturan Turnstile');
    uiToast('Pengaturan Cloudflare Turnstile tersimpan permanen di server (panel-settings.json & .env).', 'success');
    await loadSettings();
  } catch (err) {
    uiToast(err.message, 'error');
  } finally {
    hideLoading();
  }
}
