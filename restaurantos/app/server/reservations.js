// Table reservations. Times are server-local "YYYY-MM-DDTHH:MM" (same format as <input type=datetime-local>) plus an epoch for comparisons.
// Rule: a booked reservation holds the table until start + grace (max 15 min); after that it expires automatically and the table is released.
const pad = (n) => String(n).padStart(2, '0');
const toLocalIso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const parseLocal = (s) => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return NaN; const t = new Date(s).getTime(); return Number.isNaN(t) || toLocalIso(t) !== s ? NaN : t; };
const MIN = 60000;
const clampInt = (v, lo, hi, d) => { const n = Number(v); return Number.isInteger(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const get = (db, k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value;
const put = (db, k, v) => db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));

function config(db) {
  return { grace_min: clampInt(get(db, 'res_grace_min'), 5, 15, 15), duration_min: clampInt(get(db, 'res_duration_min'), 30, 300, 90),
    lead_min: clampInt(get(db, 'res_lead_min'), 0, 120, 30), online_booking: get(db, 'online_booking') === '1' };
}
function saveConfig(db, b) {
  if (b.grace_min != null) put(db, 'res_grace_min', clampInt(b.grace_min, 5, 15, 15));
  if (b.duration_min != null) put(db, 'res_duration_min', clampInt(b.duration_min, 30, 300, 90));
  if (b.lead_min != null) put(db, 'res_lead_min', clampInt(b.lead_min, 0, 120, 30));
  if (b.online_booking != null) put(db, 'online_booking', b.online_booking ? '1' : '0');
  return config(db);
}
// Cancels booked reservations whose grace window has passed. Cheap; called on every read that depends on it.
function sweep(db, now) {
  return db.prepare("UPDATE reservations SET status='expired' WHERE status='booked' AND start_ts + ? < ?").run(config(db).grace_min * MIN, now).changes;
}
// The booked reservation currently holding this table (from `lead` minutes before start until start + grace).
function holding(db, tableId, now) {
  const c = config(db);
  return db.prepare("SELECT * FROM reservations WHERE table_id=? AND status='booked' AND start_ts - ? <= ? AND start_ts + ? >= ? ORDER BY start_ts LIMIT 1").get(tableId, c.lead_min * MIN, now, c.grace_min * MIN, now);
}
function conflicts(db, tableId, startTs, durationMin, excludeId = 0) {
  return db.prepare("SELECT COUNT(*) n FROM reservations WHERE table_id=? AND id!=? AND status IN ('booked','arrived') AND start_ts < ? AND start_ts + duration_min * 60000 > ?").get(tableId, excludeId, startTs + durationMin * MIN, startTs).n > 0;
}
// Shared validation for staff and online bookings. Returns { error } or { startTs }.
function validate(db, { table, startAt, party, durationMin, now }) {
  const startTs = parseLocal(startAt);
  if (Number.isNaN(startTs)) return { error: 'invalid_time' };
  if (startTs < now - 5 * MIN) return { error: 'time_in_past' };
  if (startTs > now + 60 * 86400000) return { error: 'too_far' };
  if (!Number.isInteger(party) || party < 1 || party > table.seats) return { error: 'party_exceeds_seats' };
  if (conflicts(db, table.id, startTs, durationMin)) return { error: 'table_taken' };
  // a table that is occupied right now cannot start a reservation within the next 60 minutes
  if (startTs - now < 60 * MIN && db.prepare("SELECT 1 FROM invoices WHERE table_id=? AND status='open'").get(table.id)) return { error: 'table_busy_now' };
  return { startTs };
}
const autoArrive = (db, tableId, now) => { const r = holding(db, tableId, now); if (r) db.prepare("UPDATE reservations SET status='arrived', arrived_at=CURRENT_TIMESTAMP WHERE id=?").run(r.id); };
const completeArrived = (db, tableId) => db.prepare("UPDATE reservations SET status='completed' WHERE table_id=? AND status='arrived'").run(tableId);
module.exports = { toLocalIso, parseLocal, config, saveConfig, sweep, holding, conflicts, validate, autoArrive, completeArrived, MIN };
