const fs = require('fs');
const path = require('path');

const AUDIT_LOG_PATH = path.join(__dirname, '..', 'config', 'audit-log.jsonl');
const MAX_AUDIT_BYTES = 5 * 1024 * 1024; // 5MB auto-trim

function getAuditLogPath() {
  return AUDIT_LOG_PATH;
}

function trimIfNeeded() {
  try {
    if (!fs.existsSync(AUDIT_LOG_PATH)) return;
    const st = fs.statSync(AUDIT_LOG_PATH);
    if (st.size <= MAX_AUDIT_BYTES) return;
    const lines = fs.readFileSync(AUDIT_LOG_PATH, 'utf8').split(/\r?\n/).filter(Boolean);
    const kept = lines.slice(-2000).join('\n') + '\n';
    fs.writeFileSync(AUDIT_LOG_PATH, kept, 'utf8');
  } catch {}
}

function logAudit({ req = null, user = null, action = '', target = '', detail = '' } = {}) {
  try {
    fs.mkdirSync(path.dirname(AUDIT_LOG_PATH), { recursive: true });
    const resolvedUser = user || (req && req.session && req.session.username) || 'system';
    const rawIp = req ? (req.ip || req.connection?.remoteAddress || '') : '';
    const ip = String(rawIp).replace(/^::ffff:/, '');
    const entry = {
      ts: new Date().toISOString(),
      user: String(resolvedUser),
      action: String(action),
      target: String(target || ''),
      ...(detail ? { detail: String(detail).slice(0, 500) } : {}),
      ...(ip ? { ip } : {})
    };
    fs.appendFileSync(AUDIT_LOG_PATH, JSON.stringify(entry) + '\n', 'utf8');
    trimIfNeeded();
  } catch {}
}

module.exports = {
  getAuditLogPath,
  logAudit
};
