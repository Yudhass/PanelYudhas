/* Nginx Route Script */
let currentEditingVhost = '';

    function toggleNxType() {
      const type = document.getElementById('nx-type').value;
      document.getElementById('nx-target-wrap').classList.toggle('hidden', type !== 'proxy');
      document.getElementById('nx-root-wrap').classList.toggle('hidden', type === 'proxy');
    }

    async function loadNginx() {
      const res = await fetch('/api/nginx/sites');
      const data = await res.json();
      const box = document.getElementById('nginx-list');
      if (!data.sites || !data.sites.length) {
        box.innerHTML = '<div class="text-sm text-[#7E8D9C] py-4">Belum ada site.</div>';
        return;
      }
      box.innerHTML = data.sites.map(s => `
        <div class="panel-row">
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-mono text-[12px] text-[#E7EDF2]">${escapeHtml(s.name)}</span>
              <span class="badge ${s.enabled ? 'badge-on' : 'badge-off'}">${s.enabled ? 'Enabled' : 'Disabled'}</span>
            </div>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap justify-end">
            <button onclick="activateSsl('${escapeJs(s.name)}')" class="btn btn-primary btn-sm !px-2.5">Aktifkan HTTPS</button>
            <button onclick="editVhost('${escapeJs(s.name)}')" class="btn btn-ghost btn-sm !px-2.5">Edit</button>
            <button onclick="toggleVhost('${escapeJs(s.name)}')" class="btn btn-secondary btn-sm !px-2.5">${s.enabled ? 'Disable' : 'Enable'}</button>
            <button onclick="deleteVhost('${escapeJs(s.name)}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
          </div>
        </div>`).join('');
    }

    async function createVhost() {
      const res = await fetch('/api/nginx/sites', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: document.getElementById('nx-name').value,
          domain: document.getElementById('nx-domain').value,
          type: document.getElementById('nx-type').value,
          target: document.getElementById('nx-target').value,
          rootPath: document.getElementById('nx-root').value
        })
      });
      const data = await res.json();
      if (!res.ok || data.error) return uiToast(data.error || 'Gagal membuat vhost', 'error');
      uiToast('Vhost berhasil dibuat', 'success');
      loadNginx();
    }

    async function editVhost(name) {
      const res = await fetch('/api/nginx/sites/' + encodeURIComponent(name));
      const data = await res.json();
      currentEditingVhost = name;
      document.getElementById('editing-vhost-name').textContent = name;
      document.getElementById('nginx-editor').value = data.content || '';
      document.getElementById('nginx-editor-box').classList.remove('hidden');
    }

    async function saveVhostEdit() {
      await fetch('/api/nginx/sites/' + encodeURIComponent(currentEditingVhost), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: document.getElementById('nginx-editor').value })
      });
      uiToast('Vhost berhasil disimpan', 'success');
    }

    async function toggleVhost(name) {
      await fetch(`/api/nginx/sites/${encodeURIComponent(name)}/toggle`, { method: 'POST' });
      loadNginx();
    }

    async function deleteVhost(name) {
      if (!(await uiConfirm({ title: 'Hapus Virtual Host', message: 'Hapus konfigurasi ' + name + '?', confirmText: 'Hapus', danger: true }))) return;
      await fetch('/api/nginx/sites/' + encodeURIComponent(name), { method: 'DELETE' });
      loadNginx();
    }

    async function nginxAction(action) {
      showLoading('Menjalankan perintah Nginx...'); try { const res = await fetch('/api/nginx/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      const data = await res.json();
      await uiAlert((data.stdout || '') + (data.stderr ? '\n' + data.stderr : '') || 'Selesai', 'Output Nginx'); } finally { hideLoading(); }
    }


document.addEventListener('DOMContentLoaded', () => {
  loadNginx();
});

async function activateSsl(name) {
  const email = await uiPrompt({
    title: `Aktifkan HTTPS (${name})`,
    message: 'Pastikan domain sudah mengarah (A record) ke IP server ini. Masukkan email untuk Let\'s Encrypt (opsional, boleh kosong):',
    placeholder: 'admin@domain.com',
    confirmText: 'Aktifkan HTTPS'
  });
  if (email === null) return;
  showLoading(`Memasang sertifikat SSL Let's Encrypt untuk ${name}...`);
  try {
    const res = await fetch(`/api/nginx/sites/${encodeURIComponent(name)}/ssl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), redirectHttp: true })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengaktifkan HTTPS', 'error');
    uiToast(`HTTPS aktif untuk ${(data.domains || []).join(', ')}`, 'success');
    loadNginx();
  } finally {
    hideLoading();
  }
}

async function checkSslStatus() {
  showLoading('Memeriksa sertifikat SSL...');
  try {
    const res = await fetch('/api/nginx/ssl/status');
    const data = await res.json();
    await uiAlert(data.output || 'Tidak ada data sertifikat.', 'Status Sertifikat SSL');
  } finally {
    hideLoading();
  }
}

function openWebsiteWizard() {
  const modal = document.getElementById('nx-wizard-modal');
  if (modal) modal.classList.add('open');
}

function closeWebsiteWizard() {
  const modal = document.getElementById('nx-wizard-modal');
  if (modal) modal.classList.remove('open');
}

function onWizardDomainInput() {
  const dom = (document.getElementById('wiz-domain')?.value || '').trim().toLowerCase();
  const type = document.getElementById('wiz-type')?.value || 'laravel';
  const rootEl = document.getElementById('wiz-root');
  if (rootEl && dom) {
    rootEl.value = type === 'laravel' ? `/var/www/${dom}/public` : `/var/www/${dom}`;
  }
  const dbSlug = dom.replace(/[^a-z0-9]/g, '_').slice(0, 32);
  const dbNameEl = document.getElementById('wiz-db-name');
  const dbUserEl = document.getElementById('wiz-db-user');
  if (dbNameEl && dbSlug) dbNameEl.value = dbSlug;
  if (dbUserEl && dbSlug) dbUserEl.value = dbSlug;
}

function onWizardTypeChange() {
  const type = document.getElementById('wiz-type')?.value || 'laravel';
  document.getElementById('wiz-root-wrap')?.classList.toggle('hidden', type === 'proxy');
  document.getElementById('wiz-target-wrap')?.classList.toggle('hidden', type !== 'proxy');
  onWizardDomainInput();
}

async function submitWebsiteWizard() {
  const domain = (document.getElementById('wiz-domain')?.value || '').trim();
  const type = document.getElementById('wiz-type')?.value || 'laravel';
  const rootPath = (document.getElementById('wiz-root')?.value || '').trim();
  const target = (document.getElementById('wiz-target')?.value || '').trim();
  const createDb = Boolean(document.getElementById('wiz-create-db')?.checked);
  const dbName = (document.getElementById('wiz-db-name')?.value || '').trim();
  const dbUser = (document.getElementById('wiz-db-user')?.value || '').trim();
  const dbPass = document.getElementById('wiz-db-pass')?.value || '';
  const enableSsl = Boolean(document.getElementById('wiz-enable-ssl')?.checked);
  const sslEmail = (document.getElementById('wiz-ssl-email')?.value || '').trim();

  if (!domain) return uiToast('Domain website wajib diisi', 'warn');
  if (createDb && !dbPass) return uiToast('Password database wajib diisi jika membuat database', 'warn');

  showLoading(`Menyiapkan website ${domain}...`);
  try {
    const res = await fetch('/api/nginx/wizard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain, type, rootPath, target, createDb, dbName, dbUser, dbPass, enableSsl, sslEmail })
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      return uiToast(data.error || 'Wizard gagal', 'error');
    }
    closeWebsiteWizard();
    await uiAlert((data.steps || []).join('\n') || 'Website berhasil dibuat!', 'Wizard Selesai');
    loadNginx();
  } finally {
    hideLoading();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('wizard') === '1') {
    openWebsiteWizard();
  }
});
