/* MariaDB Route Script */
const DB_PRIVILEGES = [
  'SELECT', 'INSERT', 'UPDATE', 'DELETE',
  'CREATE', 'DROP', 'ALTER', 'INDEX',
  'CREATE VIEW', 'SHOW VIEW', 'CREATE ROUTINE', 'ALTER ROUTINE',
  'EXECUTE', 'EVENT', 'TRIGGER', 'LOCK TABLES',
  'REFERENCES', 'CREATE TEMPORARY TABLES'
];

let latestServerInfo = { host: '127.0.0.1', port: '3306' };

function renderPrivilegeCheckboxes() {
  const grid = document.getElementById('grant-priv-grid');
  if (!grid || grid.dataset.ready) return;
  grid.innerHTML = DB_PRIVILEGES.map(priv => `
    <label class="db-priv-item">
      <input type="checkbox" class="grant-priv-cb" value="${priv}" onchange="syncAllPrivToggle()">
      <span>${priv}</span>
    </label>
  `).join('');
  grid.dataset.ready = '1';
  applyPrivPreset('all');
}

function toggleAllPrivileges(checked) {
  document.querySelectorAll('.grant-priv-cb').forEach(cb => { cb.checked = checked; });
}

function syncAllPrivToggle() {
  const cbs = Array.from(document.querySelectorAll('.grant-priv-cb'));
  const allToggle = document.getElementById('grant-all-toggle');
  if (allToggle) allToggle.checked = cbs.length > 0 && cbs.every(cb => cb.checked);
}

function applyPrivPreset(preset) {
  const presets = {
    all: DB_PRIVILEGES,
    ro: ['SELECT', 'SHOW VIEW'],
    rw: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'SHOW VIEW'],
    dev: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX', 'CREATE VIEW', 'SHOW VIEW', 'CREATE ROUTINE', 'ALTER ROUTINE', 'EXECUTE', 'TRIGGER', 'REFERENCES', 'CREATE TEMPORARY TABLES']
  };
  const chosen = presets[preset] || [];
  document.querySelectorAll('.grant-priv-cb').forEach(cb => {
    cb.checked = chosen.includes(cb.value);
  });
  syncAllPrivToggle();
}

function updateConnPreview() {
  const snippetEl = document.getElementById('db-conn-snippet');
  if (!snippetEl) return;
  const db = document.getElementById('grant-db')?.value || 'nama_database';
  const userVal = document.getElementById('grant-user')?.value || 'appuser@%';
  const username = userVal.split('@')[0] || 'appuser';
  const host = latestServerInfo.host || window.location.hostname || '127.0.0.1';
  const port = latestServerInfo.port || '3306';
  snippetEl.textContent =
`DB_HOST=${host}
DB_PORT=${port}
DB_DATABASE=${db}
DB_USERNAME=${username}
DB_PASSWORD=PASSWORD_ANDA

# Connection URI:
mysql://${username}:PASSWORD_ANDA@${host}:${port}/${db}`;
}

async function copyConnSnippet() {
  const text = document.getElementById('db-conn-snippet')?.textContent || '';
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    uiToast('Snippet koneksi disalin ke clipboard', 'success');
  } catch {
    uiToast('Gagal menyalin otomatis, silakan salin manual', 'warn');
  }
}

async function loadMariadb() {
  renderPrivilegeCheckboxes();
  const res = await fetch('/api/mariadb/overview');
  const data = await res.json();
  if (data.error) return uiToast(data.error, 'error');

  const dbs = data.databases || [];
  const users = data.users || [];
  const grants = data.grants || [];
  const info = data.serverInfo || {};
  latestServerInfo = info;

  const dbCountEl = document.getElementById('db-count');
  const userCountEl = document.getElementById('db-user-count');
  const dbCountBadge = document.getElementById('db-count-badge');
  const userCountBadge = document.getElementById('db-user-count-badge');
  if (dbCountEl) dbCountEl.textContent = String(dbs.length);
  if (userCountEl) userCountEl.textContent = String(users.length);
  if (dbCountBadge) dbCountBadge.textContent = String(dbs.length);
  if (userCountBadge) userCountBadge.textContent = String(users.length);

  const grantOptions = document.getElementById('db-grant-options');
  if (grantOptions) {
    grantOptions.innerHTML = dbs.map(db => `<option value="${escapeHtml(db)}"></option>`).join('');
  }

  const importDbSel = document.getElementById('db-import-target');
  if (importDbSel) {
    const prevImp = importDbSel.value;
    importDbSel.innerHTML = dbs.length
      ? dbs.map(db => `<option value="${escapeHtml(db)}">${escapeHtml(db)}</option>`).join('')
      : '<option value="">(Belum ada database)</option>';
    if (prevImp && dbs.includes(prevImp)) importDbSel.value = prevImp;
  }

  const grantDbSel = document.getElementById('grant-db');
  if (grantDbSel) {
    const prevDb = grantDbSel.value;
    grantDbSel.innerHTML = dbs.length
      ? dbs.map(db => `<option value="${escapeHtml(db)}">${escapeHtml(db)}</option>`).join('')
      : '<option value="">(Belum ada database)</option>';
    if (prevDb && dbs.includes(prevDb)) grantDbSel.value = prevDb;
  }

  const grantUserSel = document.getElementById('grant-user');
  if (grantUserSel) {
    const prevUser = grantUserSel.value;
    const userOptions = users.map(u => `${u.User}@${u.Host}`);
    grantUserSel.innerHTML = userOptions.length
      ? userOptions.map(val => `<option value="${escapeHtml(val)}">${escapeHtml(val)}</option>`).join('')
      : '<option value="">(Belum ada user)</option>';
    if (prevUser && userOptions.includes(prevUser)) grantUserSel.value = prevUser;
  }

  document.getElementById('db-list').innerHTML = dbs.map(db => `
    <div class="panel-row">
      <div class="flex items-center gap-3 min-w-0">
        <span class="w-8 h-8 rounded-lg bg-[#1A222A] border border-[#2A3440] flex items-center justify-center shrink-0">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8FB7A8" stroke-width="1.6"><ellipse cx="12" cy="6" rx="6" ry="2.2"/><path d="M6 6v6c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2V6"/><path d="M6 12v6c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2v-6"/></svg>
        </span>
        <div class="min-w-0">
          <div class="font-mono text-[12px] text-[#DDEFE9] truncate">${escapeHtml(db)}</div>
          <div class="text-[11px] text-[#718192] mt-0.5">Database</div>
        </div>
      </div>
      <div class="flex items-center gap-1.5">
        <a href="/api/mariadb/export?db=${encodeURIComponent(db)}" class="btn btn-secondary btn-sm !px-2.5">Export .sql</a>
        <button onclick="dropDb('${escapeJs(db)}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
      </div>
    </div>`).join('') || '<div class="text-sm text-[#7E8D9C] py-6 text-center border border-dashed border-[#2A3440] rounded-lg">Belum ada database.</div>';

  document.getElementById('db-user-list').innerHTML = users.map(u => `
    <div class="panel-row">
      <div class="flex items-center gap-3 min-w-0">
        <span class="w-8 h-8 rounded-lg bg-[#1A222A] border border-[#2A3440] flex items-center justify-center shrink-0">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#9AA8B6" stroke-width="1.6"><path d="M12 12a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"/><path d="M5.5 18.2c0-2.6 2.9-4.4 6.5-4.4s6.5 1.8 6.5 4.4"/></svg>
        </span>
        <div class="min-w-0">
          <div class="font-mono text-[12px] text-[#D7E2EC] truncate">${escapeHtml(u.User)}<span class="text-[#718192]">@</span>${escapeHtml(u.Host)}</div>
          <div class="text-[11px] text-[#718192] mt-0.5">User MariaDB</div>
        </div>
      </div>
      <button onclick="dropDbUser('${escapeJs(u.User)}', '${escapeJs(u.Host)}')" class="btn btn-danger btn-sm !px-2.5">Hapus</button>
    </div>`).join('') || '<div class="text-sm text-[#7E8D9C] py-6 text-center border border-dashed border-[#2A3440] rounded-lg">Belum ada user.</div>';

  const grantsListEl = document.getElementById('db-grants-list');
  if (grantsListEl) {
    grantsListEl.innerHTML = grants.map(g => `
      <div class="panel-row">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-mono text-[12px] text-[#DDEFE9]">${escapeHtml(g.user)}@${escapeHtml(g.host)}</span>
            <span class="text-[#718192]">→</span>
            <span class="font-mono text-[12px] text-[#3DD6B3]">${escapeHtml(g.db)}</span>
            ${g.grantOption ? '<span class="badge badge-warn">GRANT OPTION</span>' : ''}
          </div>
          <div class="text-[11px] text-[#8B99A7] mono mt-1 break-words">${g.allPrivileges ? 'ALL PRIVILEGES' : escapeHtml(g.privileges.join(', '))}</div>
        </div>
        <button onclick="quickRevoke('${escapeJs(g.user)}', '${escapeJs(g.host)}', '${escapeJs(g.db)}')" class="btn btn-danger btn-sm !px-2.5">Cabut</button>
      </div>
    `).join('') || '<div class="text-sm text-[#7E8D9C] py-4 text-center border border-dashed border-[#2A3440] rounded-lg">Belum ada hak akses per database yang terdaftar.</div>';
  }

  const settingsEl = document.getElementById('db-server-settings');
  if (settingsEl) {
    const rows = [
      ['Versi MariaDB', info.version || '-'],
      ['Host / Port', `${info.host || '127.0.0.1'} : ${info.port || '3306'}`],
      ['Bind Address', info.bindAddress || '-'],
      ['Socket', info.socket || '-'],
      ['Data Directory', info.datadir || '-'],
      ['Default Charset', info.charset || '-'],
      ['Default Collation', info.collation || '-'],
      ['Max Connections', info.maxConnections || '-'],
      ['SQL Mode', info.sqlMode || '-']
    ];
    settingsEl.innerHTML = rows.map(([k, v]) => `
      <div class="db-setting-row">
        <span class="db-setting-key">${escapeHtml(k)}</span>
        <span class="db-setting-val">${escapeHtml(v)}</span>
      </div>
    `).join('');
  }

  updateConnPreview();
}

async function applyDbAccess() {
  const dbName = document.getElementById('grant-db').value;
  const userFull = document.getElementById('grant-user').value;
  if (!dbName || !userFull) return uiToast('Pilih database dan user terlebih dahulu', 'warn');
  const [username, host] = userFull.split('@');
  const allPrivileges = document.getElementById('grant-all-toggle').checked;
  const privileges = Array.from(document.querySelectorAll('.grant-priv-cb:checked')).map(cb => cb.value);
  const withGrantOption = document.getElementById('grant-with-option').checked;

  if (!allPrivileges && !privileges.length) {
    return uiToast('Pilih minimal satu hak akses', 'warn');
  }

  showLoading('Menerapkan hak akses...');
  try {
    const res = await fetch('/api/mariadb/grant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, host, dbName, privileges, allPrivileges, withGrantOption })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menerapkan hak akses', 'error');
    uiToast(`Hak akses ${userFull} ke ${dbName} diperbarui`, 'success');
    await loadMariadb();
  } finally {
    hideLoading();
  }
}

async function revokeDbAccess() {
  const dbName = document.getElementById('grant-db').value;
  const userFull = document.getElementById('grant-user').value;
  if (!dbName || !userFull) return uiToast('Pilih database dan user terlebih dahulu', 'warn');
  const [username, host] = userFull.split('@');
  await quickRevoke(username, host, dbName);
}

async function quickRevoke(username, host, dbName) {
  if (!(await uiConfirm({
    title: 'Cabut Hak Akses',
    message: `Cabut seluruh hak akses ${username}@${host} pada database ${dbName}?`,
    confirmText: 'Cabut Akses',
    danger: true
  }))) return;

  showLoading('Mencabut hak akses...');
  try {
    const res = await fetch('/api/mariadb/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, host, dbName })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mencabut hak akses', 'error');
    uiToast(`Akses ${username}@${host} pada ${dbName} dicabut`, 'success');
    await loadMariadb();
  } finally {
    hideLoading();
  }
}

async function createDb() {
  const name = document.getElementById('db-new-name').value.trim();
  if (!name) return uiToast('Nama database wajib diisi', 'warn');
  showLoading('Membuat database...');
  try {
    const res = await fetch('/api/mariadb/databases', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dbName: name })
    });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal membuat database', 'error');
    uiToast('Database berhasil dibuat', 'success');
    document.getElementById('db-new-name').value = '';
    await loadMariadb();
  } finally {
    hideLoading();
  }
}

async function dropDb(name) {
  const typed = await uiPrompt({
    title: 'Konfirmasi Hapus Database',
    message: `Backup .sql otomatis akan dibuat sebelum DROP DATABASE. Ketik persis nama database "${name}" untuk melanjutkan:`,
    placeholder: name,
    confirmText: 'Drop Database'
  });
  if (typed === null) return;
  if (typed.trim() !== name) {
    return uiToast('Nama database tidak cocok. Penghapusan dibatalkan.', 'warn');
  }
  showLoading('Membuat backup & menghapus database...');
  try {
    const res = await fetch('/api/mariadb/databases/' + encodeURIComponent(name), { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus database', 'error');
    uiToast(data.backupFile ? `Database dihapus (backup: ${data.backupFile})` : 'Database dihapus', 'success');
    await loadMariadb();
  } finally {
    hideLoading();
  }
}

async function createDbUser() {
  const payload = {
    username: document.getElementById('db-user').value.trim(),
    password: document.getElementById('db-pass').value,
    host: document.getElementById('db-host').value.trim() || '%',
    dbName: document.getElementById('db-grant').value.trim()
  };
  if (!payload.username) return uiToast('Username wajib diisi', 'warn');
  showLoading('Menyimpan user MariaDB...');
  try {
    const res = await fetch('/api/mariadb/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menyimpan user', 'error');
    uiToast('User MariaDB disimpan', 'success');
    document.getElementById('db-pass').value = '';
    await loadMariadb();
  } finally {
    hideLoading();
  }
}

async function dropDbUser(username, host) {
  if (!(await uiConfirm({ title: 'Hapus User MariaDB', message: 'Hapus user ' + username + '@' + host + '?', confirmText: 'Hapus', danger: true }))) return;
  showLoading('Menghapus user...');
  try {
    const res = await fetch('/api/mariadb/users', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, host })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal menghapus user', 'error');
    uiToast('User dihapus', 'success');
    await loadMariadb();
  } finally {
    hideLoading();
  }
}

async function runSql() {
  const sql = document.getElementById('sql-input').value;
  const out = document.getElementById('sql-output');
  const status = document.getElementById('sql-status');
  if (!sql.trim()) return uiToast('Query tidak boleh kosong', 'warn');
  if (status) status.textContent = 'Menjalankan query...';
  out.textContent = 'Menjalankan...';
  try {
    const res = await fetch('/api/mariadb/query', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql })
    });
    const data = await res.json();
    out.textContent = JSON.stringify(data, null, 2);
    if (status) {
      if (data.error) status.textContent = 'Gagal';
      else if (Array.isArray(data.result)) status.textContent = 'Berhasil • ' + data.result.length + ' baris';
      else status.textContent = 'Berhasil';
    }
    loadMariadb();
  } catch (err) {
    out.textContent = String(err);
    if (status) status.textContent = 'Gagal';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadMariadb();
});

async function importDbSql() {
  const dbName = document.getElementById('db-import-target')?.value;
  const fileInput = document.getElementById('db-import-file');
  const file = fileInput?.files?.[0];
  if (!dbName) return uiToast('Pilih database tujuan terlebih dahulu', 'warn');
  if (!file) return uiToast('Pilih file .sql terlebih dahulu', 'warn');

  const formData = new FormData();
  formData.append('dbName', dbName);
  formData.append('sqlFile', file);

  showLoading(`Mengimpor SQL ke ${dbName}...`);
  try {
    const res = await fetch('/api/mariadb/import', { method: 'POST', body: formData });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) return uiToast(data.error || 'Import SQL gagal', 'error');
    fileInput.value = '';
    uiToast(`File SQL berhasil diimpor ke ${dbName}`, 'success');
    await loadMariadb();
  } finally {
    hideLoading();
  }
}
