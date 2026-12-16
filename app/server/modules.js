const MODULES = require('./modules.json');
const byKey = Object.assign(Object.create(null), Object.fromEntries(MODULES.map((m) => [m.key, m]))); // no prototype keys: /api/modules/constructor is unknown

function list(db) {
  const own = Object.fromEntries(db.prepare('SELECT key, enabled FROM module_flags').all().map((r) => [r.key, !!r.enabled]));
  const eff = {};
  const calc = (k) => (k in eff ? eff[k] : (eff[k] = (byKey[k].core || own[k] !== false) && byKey[k].deps.every(calc)));
  return MODULES.map((m) => ({ key: m.key, title: m.title, core: m.core, deps: m.deps, roles: m.roles, enabled: m.core ? true : own[m.key] !== false, effective: calc(m.key) }));
}
const isEffective = (db, key) => list(db).find((m) => m.key === key)?.effective === true;

// Gate: /api/<module>/... is refused (403) when module effectively off, or role not allowed.
function gate(db) {
  return (req, res, next) => {
    const key = req.path.split('/')[1].toLowerCase(); // Express routes match case-insensitively; the gate must too
    const mod = byKey[key];
    if (!mod) return next();
    if (!isEffective(db, key)) return res.status(403).json({ error: 'module_disabled', module: key });
    if (!mod.roles.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    next();
  };
}
module.exports = { list, isEffective, gate, byKey, MODULES };
