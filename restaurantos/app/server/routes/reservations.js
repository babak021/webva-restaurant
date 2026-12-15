const express = require('express');
const MGMT = ['admin', 'manager']; // management tier: owner + manager
const crypto = require('node:crypto');
const { str, normalizeMobile } = require('../util');
const R = require('../reservations');
const { idOf } = require('../lib');

const view = (r) => ({ id: r.id, table_id: r.table_id, table_name: r.table_name, zone_name: r.zone_name, customer_name: r.customer_name, mobile: r.mobile, party_size: r.party_size, start_at: r.start_at,
  duration_min: r.duration_min, status: r.status, source: r.source, note: r.note, arrived_at: r.arrived_at });
const SELECT = 'SELECT r.*, t.name table_name, z.name zone_name FROM reservations r JOIN tables t ON t.id=r.table_id LEFT JOIN zones z ON z.id=t.zone_id';

// Staff API (module 'reservations').
function reservationsRouter(db, audit, clock = Date.now) {
  const r = express.Router();
  r.get('/config', (req, res) => res.json(R.config(db)));
  r.put('/config', (req, res) => { if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' }); res.json(R.saveConfig(db, req.body || {})); });
  r.get('/', (req, res) => {
    R.sweep(db, clock());
    const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : R.toLocalIso(clock()).slice(0, 10);
    res.json(db.prepare(`${SELECT} WHERE r.start_at LIKE ? ORDER BY r.start_ts`).all(day + '%').map(view));
  });
  r.get('/upcoming', (req, res) => { R.sweep(db, clock()); res.json(db.prepare(`${SELECT} WHERE r.status='booked' AND r.start_ts > ? ORDER BY r.start_ts LIMIT 100`).all(clock() - R.config(db).grace_min * R.MIN).map(view)); });
  r.get('/availability', (req, res) => {
    const now = clock(), c = R.config(db), at = String(req.query.at || ''), party = Number(req.query.party || 1);
    if (Number.isNaN(R.parseLocal(at))) return res.status(400).json({ error: 'invalid_time' });
    R.sweep(db, now);
    const tables = db.prepare('SELECT t.id, t.name, t.seats, t.zone_id FROM tables t WHERE t.active=1 ORDER BY t.zone_id, t.id').all();
    res.json(tables.map((t) => ({ ...t, available: !R.validate(db, { table: t, startAt: at, party, durationMin: c.duration_min, now }).error })));
  });
  r.post('/', (req, res) => {
    const b = req.body || {}, now = clock(), c = R.config(db);
    const table = db.prepare('SELECT * FROM tables WHERE id=? AND active=1').get(idOf(b.table_id));
    const name = str(b.customer_name, 80), mobile = normalizeMobile(String(b.mobile ?? ''));
    if (!table || !name || !mobile) return res.status(400).json({ error: 'invalid' });
    const dur = Number.isInteger(b.duration_min) ? Math.min(480, Math.max(15, b.duration_min)) : c.duration_min;
    R.sweep(db, now);
    const v = R.validate(db, { table, startAt: b.start_at, party: Number(b.party_size), durationMin: dur, now });
    if (v.error) return res.status(v.error === 'table_taken' || v.error === 'table_busy_now' ? 409 : 400).json({ error: v.error });
    const id = db.prepare('INSERT INTO reservations(table_id, customer_name, mobile, party_size, start_at, start_ts, duration_min, note, source, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(table.id, name, mobile, Number(b.party_size), b.start_at, v.startTs, dur, str(b.note, 200), 'staff', req.user.id).lastInsertRowid;
    audit(req.user, 'reservation.create', String(id)); res.status(201).json(view(db.prepare(`${SELECT} WHERE r.id=?`).get(id)));
  });
  const one = (req, res) => { const x = db.prepare(`${SELECT} WHERE r.id=?`).get(req.params.id); if (!x) res.status(404).json({ error: 'not_found' }); return x; };
  const move = (to, from) => (req, res) => {
    const x = one(req, res); if (!x) return;
    if (!from.includes(x.status)) return res.status(409).json({ error: 'invalid_transition' });
    db.prepare("UPDATE reservations SET status=?, arrived_at=CASE WHEN ?='arrived' THEN CURRENT_TIMESTAMP ELSE arrived_at END WHERE id=?").run(to, to, x.id);
    audit(req.user, 'reservation.' + to, String(x.id)); res.json(view(db.prepare(`${SELECT} WHERE r.id=?`).get(x.id)));
  };
  r.post('/:id/arrive', move('arrived', ['booked']));
  r.post('/:id/cancel', move('cancelled', ['booked']));
  r.post('/:id/complete', move('completed', ['arrived']));
  return r;
}

// Public API for the future customer-facing booking page / virtual tour. No auth: input is validated hard, no PII returned, tokens are random.
function publicBookingRouter(db, clock = Date.now, mods) {
  const r = express.Router();
  const hits = new Map();
  const limited = (req) => { const k = req.ip, now = clock(), a = (hits.get(k) || []).filter((t) => now - t < 3600e3); a.push(now); hits.set(k, a); return a.length > 12; };
  const on = (req, res, next) => (mods.isEffective(db, 'reservations') && R.config(db).online_booking ? next() : res.status(403).json({ error: 'module_disabled' }));
  r.use(on);
  r.get('/layout', (req, res) => {
    const c = R.config(db);
    res.json({ rules: { grace_min: c.grace_min, duration_min: c.duration_min }, zones: db.prepare('SELECT id, name, color FROM zones WHERE active=1 ORDER BY sort, id').all(),
      tables: db.prepare('SELECT id, name, seats, zone_id, shape, pos_x, pos_y FROM tables WHERE active=1 ORDER BY id').all() });
  });
  r.get('/availability', (req, res) => {
    const now = clock(), c = R.config(db), at = String(req.query.at || ''), party = Number(req.query.party || 1);
    if (Number.isNaN(R.parseLocal(at))) return res.status(400).json({ error: 'invalid_time' });
    R.sweep(db, now);
    res.json(db.prepare('SELECT id, seats FROM tables WHERE active=1').all().map((t) => ({ id: t.id, available: !R.validate(db, { table: t, startAt: at, party, durationMin: c.duration_min, now }).error })));
  });
  r.post('/', (req, res) => {
    if (limited(req)) return res.status(429).json({ error: 'too_many_requests' });
    const b = req.body || {}, now = clock(), c = R.config(db);
    const table = db.prepare('SELECT * FROM tables WHERE id=? AND active=1').get(idOf(b.table_id));
    const name = str(b.customer_name, 80), mobile = normalizeMobile(String(b.mobile ?? ''));
    if (!table || !name || !mobile) return res.status(400).json({ error: 'invalid' });
    if (db.prepare("SELECT COUNT(*) n FROM reservations WHERE mobile=? AND status='booked' AND start_ts > ?").get(mobile, now - 3600e3).n >= 3) return res.status(429).json({ error: 'too_many_active' });
    R.sweep(db, now);
    const v = R.validate(db, { table, startAt: b.start_at, party: Number(b.party_size), durationMin: c.duration_min, now });
    if (v.error) return res.status(v.error === 'table_taken' || v.error === 'table_busy_now' ? 409 : 400).json({ error: v.error });
    const token = crypto.randomBytes(16).toString('hex');
    const id = db.prepare('INSERT INTO reservations(table_id, customer_name, mobile, party_size, start_at, start_ts, duration_min, source, token) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(table.id, name, mobile, Number(b.party_size), b.start_at, v.startTs, c.duration_min, 'online', token).lastInsertRowid;
    res.status(201).json({ ok: true, id, token, table_name: table.name, start_at: b.start_at, hold_until_min: c.grace_min });
  });
  r.delete('/:token', (req, res) => {
    const n = db.prepare("UPDATE reservations SET status='cancelled' WHERE token=? AND status='booked'").run(String(req.params.token).slice(0, 64)).changes;
    res.status(n ? 200 : 404).json(n ? { ok: true } : { error: 'not_found' });
  });
  return r;
}
module.exports = { reservationsRouter, publicBookingRouter };
