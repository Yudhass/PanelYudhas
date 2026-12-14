const express = require('express');
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { spawn } = require('child_process');
const { logAudit } = require('../lib/auditLog');
const router = express.Router();
const sqlUpload = multer({ dest: '/tmp/yudha-panel-sql/' });

const SYSTEM_DBS = ['information_schema', 'mysql', 'performance_schema', 'sys'];
const PROTECTED_DB_USERS = ['mariadb.sys', 'mysql.sys', 'mysql.infoschema', 'mysql.session'];

const ALLOWED_PRIVILEGES = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'DROP',
  'ALTER',
  'INDEX',
  'CREATE VIEW',
  'SHOW VIEW',
  'CREATE ROUTINE',
  'ALTER ROUTINE',
  'EXECUTE',
  'EVENT',
  'TRIGGER',
  'LOCK TABLES',
  'REFERENCES',
  'CREATE TEMPORARY TABLES'
];

const getConn = async () => {
  const socketPath = process.env.DB_SOCKET;
  if (socketPath && fs.existsSync(socketPath)) {
    return mysql.createConnection({
      socketPath,
      user: process.env.DB_ROOT_USER || 'root',
      password: process.env.DB_ROOT_PASS || ''
    });
  }
  return mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_ROOT_USER || 'root',
    password: process.env.DB_ROOT_PASS || ''
  });
};

router.get('/overview', async (req, res) => {
  let conn;
  try {
    conn = await getConn();
    const [dbs] = await conn.query('SHOW DATABASES');
    const [users] = await conn.query('SELECT User, Host FROM mysql.user');
    const [grantRows] = await conn.query('SELECT * FROM mysql.db');
    const [verRows] = await conn.query('SELECT VERSION() AS version');
    const [varRows] = await conn.query(
      "SHOW VARIABLES WHERE Variable_name IN ('port','datadir','socket','character_set_server','collation_server','max_connections','bind_address','sql_mode')"
    );

    const vars = {};
    for (const row of varRows) {
      vars[row.Variable_name] = row.Value;
    }

    const filteredDbs = dbs.map((r) => r.Database).filter((d) => !SYSTEM_DBS.includes(d));

    const privColMap = [
      ['Select_priv', 'SELECT'],
      ['Insert_priv', 'INSERT'],
      ['Update_priv', 'UPDATE'],
      ['Delete_priv', 'DELETE'],
      ['Create_priv', 'CREATE'],
      ['Drop_priv', 'DROP'],
      ['Alter_priv', 'ALTER'],
      ['Index_priv', 'INDEX'],
      ['Create_view_priv', 'CREATE VIEW'],
      ['Show_view_priv', 'SHOW VIEW'],
      ['Create_routine_priv', 'CREATE ROUTINE'],
      ['Alter_routine_priv', 'ALTER ROUTINE'],
      ['Execute_priv', 'EXECUTE'],
      ['Event_priv', 'EVENT'],
      ['Trigger_priv', 'TRIGGER'],
      ['Lock_tables_priv', 'LOCK TABLES'],
      ['References_priv', 'REFERENCES'],
      ['Create_tmp_table_priv', 'CREATE TEMPORARY TABLES']
    ];

    const grants = grantRows.map((row) => {
      const privs = privColMap.filter(([col]) => row[col] === 'Y').map(([, label]) => label);
      return {
        user: row.User,
        host: row.Host,
        db: row.Db,
        privileges: privs,
        allPrivileges: privs.length === privColMap.length,
        grantOption: row.Grant_priv === 'Y'
      };
    });

    res.json({
      databases: filteredDbs,
      users,
      grants,
      serverInfo: {
        version: verRows[0]?.version || '-',
        host: process.env.DB_HOST || '127.0.0.1',
        port: vars.port || process.env.DB_PORT || '3306',
        socket: vars.socket || process.env.DB_SOCKET || '-',
        bindAddress: vars.bind_address || '-',
        datadir: vars.datadir || '-',
        charset: vars.character_set_server || '-',
        collation: vars.collation_server || '-',
        maxConnections: vars.max_connections || '-',
        sqlMode: vars.sql_mode || '-'
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end();
  }
});

router.post('/databases', async (req, res) => {
  const { dbName } = req.body;
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) return res.status(400).json({ error: 'Nama database tidak valid' });
  if (SYSTEM_DBS.includes(dbName.toLowerCase())) {
    return res.status(403).json({ error: 'Nama database sistem tidak diizinkan' });
  }
  let conn;
  try {
    conn = await getConn();
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end();
  }
});

function backupDatabaseBeforeDrop(dbName) {
  return new Promise((resolve) => {
    const backupDir = '/var/backups/yudhapanel';
    try { fs.mkdirSync(backupDir, { recursive: true }); } catch {}
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const outPath = path.join(backupDir, `pre-drop-${dbName}-${ts}.sql`);
    const args = [];
    if (process.env.DB_SOCKET && fs.existsSync(process.env.DB_SOCKET)) {
      args.push('--socket=' + process.env.DB_SOCKET);
    } else {
      args.push('-h', process.env.DB_HOST || '127.0.0.1', '-P', String(process.env.DB_PORT || 3306));
    }
    args.push('-u', process.env.DB_ROOT_USER || 'root');
    if (process.env.DB_ROOT_PASS) args.push(`-p${process.env.DB_ROOT_PASS}`);
    args.push('--single-transaction', '--routines', '--triggers', dbName);

    const out = fs.createWriteStream(outPath);
    const proc = spawn('mysqldump', args);
    proc.stdout.pipe(out);
    proc.on('error', () => resolve(null));
    proc.on('close', (code) => {
      out.end();
      if (code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
        resolve(outPath);
      } else {
        try { fs.unlinkSync(outPath); } catch {}
        resolve(null);
      }
    });
  });
}

router.delete('/databases/:name', async (req, res) => {
  const dbName = req.params.name;
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) return res.status(400).json({ error: 'Nama database tidak valid' });
  if (SYSTEM_DBS.includes(dbName.toLowerCase())) {
    return res.status(403).json({ error: 'Database sistem tidak boleh dihapus' });
  }
  let conn;
  try {
    const backupFile = await backupDatabaseBeforeDrop(dbName);
    conn = await getConn();
    await conn.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
    logAudit({ req, action: 'db:drop', target: dbName, detail: backupFile ? `auto-backup: ${backupFile}` : '' });
    res.json({ success: true, backupFile });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end();
  }
});

router.post('/users', async (req, res) => {
  const { username, password, host, dbName } = req.body;
  if (!/^[a-zA-Z0-9_]+$/.test(username)) return res.status(400).json({ error: 'Username tidak valid' });
  const targetHost = host || '%';
  let conn;
  try {
    conn = await getConn();
    await conn.query(`CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?`, [username, targetHost, password]);
    await conn.query(`ALTER USER ?@? IDENTIFIED BY ?`, [username, targetHost, password]);
    if (dbName && /^[a-zA-Z0-9_]+$/.test(dbName)) {
      await conn.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO ?@?`, [username, targetHost]);
    }
    await conn.query('FLUSH PRIVILEGES');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end();
  }
});

router.post('/grant', async (req, res) => {
  const { username, host, dbName, privileges, allPrivileges, withGrantOption } = req.body;
  if (!username || !/^[a-zA-Z0-9_.-]+$/.test(username)) return res.status(400).json({ error: 'Username tidak valid' });
  if (!dbName || !/^[a-zA-Z0-9_]+$/.test(dbName)) return res.status(400).json({ error: 'Nama database tidak valid' });
  const targetHost = host || '%';

  let privClause = 'ALL PRIVILEGES';
  if (!allPrivileges) {
    const selected = Array.isArray(privileges)
      ? privileges.filter((p) => ALLOWED_PRIVILEGES.includes(p))
      : [];
    if (!selected.length) return res.status(400).json({ error: 'Pilih minimal satu hak akses' });
    privClause = selected.join(', ');
  }

  let conn;
  try {
    conn = await getConn();
    try {
      await conn.query(`REVOKE ALL PRIVILEGES ON \`${dbName}\`.* FROM ?@?`, [username, targetHost]);
    } catch {}
    try {
      await conn.query(`REVOKE GRANT OPTION ON \`${dbName}\`.* FROM ?@?`, [username, targetHost]);
    } catch {}
    const grantSql = `GRANT ${privClause} ON \`${dbName}\`.* TO ?@?${withGrantOption ? ' WITH GRANT OPTION' : ''}`;
    await conn.query(grantSql, [username, targetHost]);
    await conn.query('FLUSH PRIVILEGES');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end();
  }
});

router.post('/revoke', async (req, res) => {
  const { username, host, dbName } = req.body;
  if (!username || !dbName || !/^[a-zA-Z0-9_]+$/.test(dbName)) {
    return res.status(400).json({ error: 'Parameter tidak valid' });
  }
  const targetHost = host || '%';
  let conn;
  try {
    conn = await getConn();
    await conn.query(`REVOKE ALL PRIVILEGES ON \`${dbName}\`.* FROM ?@?`, [username, targetHost]);
    try {
      await conn.query(`REVOKE GRANT OPTION ON \`${dbName}\`.* FROM ?@?`, [username, targetHost]);
    } catch {}
    await conn.query('FLUSH PRIVILEGES');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end();
  }
});

router.delete('/users', async (req, res) => {
  const { username, host } = req.body;
  if (!username || typeof username !== 'string' || !/^[a-zA-Z0-9_.-]+$/.test(username)) {
    return res.status(400).json({ error: 'Username tidak valid' });
  }
  if (PROTECTED_DB_USERS.includes(username.toLowerCase())) {
    return res.status(403).json({ error: 'Akun sistem database tidak boleh dihapus' });
  }
  const targetHost = typeof host === 'string' && host.trim() ? host.trim() : '%';
  let conn;
  try {
    conn = await getConn();
    await conn.query(`DROP USER IF EXISTS ?@?`, [username, targetHost]);
    await conn.query('FLUSH PRIVILEGES');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end();
  }
});

router.post('/query', async (req, res) => {
  const { sql } = req.body;
  if (!sql) return res.status(400).json({ error: 'Query kosong' });
  let conn;
  try {
    conn = await getConn();
    const [result] = await conn.query(sql);
    logAudit({ req, action: 'db:query', target: 'mariadb', detail: String(sql).slice(0, 200) });
    res.json({ result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (conn) await conn.end();
  }
});


function buildMysqlCliConfig() {
  const args = [];
  const socketPath = process.env.DB_SOCKET;
  if (socketPath && fs.existsSync(socketPath)) {
    args.push(`--socket=${socketPath}`);
  } else {
    args.push(`--host=${process.env.DB_HOST || '127.0.0.1'}`);
    args.push(`--port=${Number(process.env.DB_PORT || 3306)}`);
  }
  args.push(`--user=${process.env.DB_ROOT_USER || 'root'}`);
  const env = { ...process.env };
  if (process.env.DB_ROOT_PASS) env.MYSQL_PWD = process.env.DB_ROOT_PASS;
  return { args, env };
}

router.get('/export', (req, res) => {
  const dbName = String(req.query.db || '').trim();
  if (!/^[a-zA-Z0-9_]+$/.test(dbName) || SYSTEM_DBS.includes(dbName.toLowerCase())) {
    return res.status(400).json({ error: 'Nama database tidak valid' });
  }

  const { args, env } = buildMysqlCliConfig();
  const dumpArgs = [...args, '--single-transaction', '--routines', '--triggers', dbName];
  const proc = spawn('mysqldump', dumpArgs, { env });

  const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${dbName}-${dateTag}.sql"`);

  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d.toString(); });
  proc.stdout.pipe(res);
  proc.on('error', (err) => {
    if (!res.headersSent) res.status(500).json({ error: err.message });
  });
  proc.on('close', (code) => {
    if (code !== 0 && !res.headersSent) {
      res.status(500).json({ error: stderr.trim() || `mysqldump gagal (kode ${code})` });
    }
  });
});

router.post('/import', sqlUpload.single('sqlFile'), (req, res) => {
  const dbName = String(req.body?.dbName || '').trim();
  const file = req.file;
  const cleanup = () => {
    try { if (file && file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch {}
  };

  if (!file) return res.status(400).json({ error: 'File .sql wajib dipilih' });
  if (!/^[a-zA-Z0-9_]+$/.test(dbName) || SYSTEM_DBS.includes(dbName.toLowerCase())) {
    cleanup();
    return res.status(400).json({ error: 'Nama database tujuan tidak valid' });
  }

  const { args, env } = buildMysqlCliConfig();
  const proc = spawn('mysql', [...args, dbName], { env });
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d.toString(); });

  const stream = fs.createReadStream(file.path);
  stream.on('error', (err) => {
    cleanup();
    res.status(500).json({ error: err.message });
  });
  proc.on('error', (err) => {
    cleanup();
    res.status(500).json({ error: err.message });
  });
  proc.on('close', (code) => {
    cleanup();
    if (code !== 0) return res.status(500).json({ error: stderr.trim() || `Import SQL gagal (kode ${code})` });
    res.json({ success: true });
  });
  stream.pipe(proc.stdin);
});

module.exports = router;
