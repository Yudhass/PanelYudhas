/* Nginx Route Script */
let currentEditingVhost = '';

    function toggleNxType() {
      const type = document.getElementById('nx-type').value;
      document.getElementById('nx-target-wrap').classList.toggle('hidden', type !== 'proxy');
      document.getElementById('nx-root-wrap').classList.toggle('hidden', type !== 'php');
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
            <button onclick="editVhost('${escapeJs(s.name)}')" class="btn btn-ghost btn-sm !px-2.5">Edit</button>
            <button onclick="toggleVhost('${escapeJs(s.name)}')" class="btn btn-secondary btn-sm !px-2.5">${s.enabled ? 'Disable' : 'Enable'}</button>
            <button onclick="deleteVhost('${escapeJs(s.name)}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
          </div>
        </div>`).join('');
    }

    async function createVhost() {
      await fetch('/api/nginx/sites', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: document.getElementById('nx-name').value,
          domain: document.getElementById('nx-domain').value,
          type: document.getElementById('nx-type').value,
          target: document.getElementById('nx-target').value,
          rootPath: document.getElementById('nx-root').value
        })
      });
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
