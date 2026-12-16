// Double-entry posting. Every voucher must balance; vouchers/lines are append-only (DB triggers); fixes are reversals.
const { parseToman } = require('./util');

class AcctError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const MAX = Number.MAX_SAFE_INTEGER;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const today = () => new Date().toISOString().slice(0, 10); // ponytail: stored Gregorian; Jalali is a display-layer feature

const periodLocked = (db, date) => !!db.prepare("SELECT 1 FROM fiscal_periods WHERE status='closed' AND ? BETWEEN start_date AND end_date").get(date);

function voucherView(db, id) {
  const v = db.prepare('SELECT * FROM journal_vouchers WHERE id=?').get(id);
  if (!v) return null;
  const lines = db.prepare('SELECT l.account, a.name account_name, l.debit, l.credit, l.detail, l.cost_center, cc.name cost_center_name FROM journal_lines l JOIN accounts a ON a.code=l.account LEFT JOIN cost_centers cc ON cc.id=l.cost_center WHERE voucher_id=? ORDER BY l.id').all(id)
    .map((l) => ({ ...l, debit: String(l.debit), credit: String(l.credit) }));
  const rev = db.prepare('SELECT reversal_id FROM voucher_reversals WHERE original_id=?').get(id);
  const m = db.prepare('SELECT number, year, status FROM voucher_meta WHERE voucher_id=?').get(id);
  return { id: v.id, number: m?.number ?? v.id, status: m?.status ?? 'permanent', year: m?.year ?? v.date.slice(0, 4), date: v.date, description: v.description, source: v.source, ref: v.ref, reversed_by: rev?.reversal_id ?? null, lines };
}

// Only hand-keyed vouchers start as temporary; every automatic posting is permanent.
const nextNumber = (db, year) => (db.prepare('SELECT MAX(number) m FROM voucher_meta WHERE year=?').get(year).m || 0) + 1;
const insertLines = (db, id, norm) => {
  const ins = db.prepare('INSERT INTO journal_lines(voucher_id, account, debit, credit, detail, cost_center) VALUES (?,?,?,?,?,?)');
  norm.forEach((l) => ins.run(id, l.account, l.debit, l.credit, l.detail, l.cost_center));
};

// Validates and normalises voucher content (shared by post and replace).
function normalize(db, { date, description, lines }, { trustCc = false } = {}) {
  if (!isDate(date)) throw new AcctError(400, 'invalid_date');
  if (typeof description !== 'string' || !description.trim() || description.length > 300) throw new AcctError(400, 'invalid_description');
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > 100) throw new AcctError(400, 'invalid_lines');
  let d = 0, c = 0;
  const norm = lines.map((l) => {
    if (!l || typeof l !== 'object') throw new AcctError(400, 'invalid_line');
    const dr = l?.debit == null ? 0 : parseToman(l.debit), cr = l?.credit == null ? 0 : parseToman(l.credit);
    if (dr === null || cr === null || (dr > 0) === (cr > 0)) throw new AcctError(400, 'invalid_line');
    const acc = (typeof l.account === 'string' || typeof l.account === 'number') && db.prepare('SELECT level FROM accounts WHERE code=? AND active=1').get(String(l.account));
    if (!acc || acc.level !== 3) throw new AcctError(400, 'invalid_account');
    if (l.detail != null && (typeof l.detail !== 'string' || l.detail.length > 60)) throw new AcctError(400, 'invalid_detail');
    const detail = typeof l.detail === 'string' && l.detail.trim() ? l.detail : null; // '' would be a phantom party
    // Optional cost center / dimension: every line can be attributed to a branch, kitchen or project.
    let cc = null;
    if (l.cost_center != null && l.cost_center !== '') {
      cc = typeof l.cost_center === 'number' || (typeof l.cost_center === 'string' && /^\d{1,12}$/.test(l.cost_center)) ? Number(l.cost_center) : NaN; // true / [5] / '1e0' must not coerce to an id
      if (!Number.isInteger(cc) || !db.prepare(`SELECT 1 FROM cost_centers WHERE id=? ${trustCc ? '' : 'AND active=1'}`).get(cc)) throw new AcctError(400, 'invalid_cost_center');
    }
    d += dr; c += cr;
    if (d > MAX || c > MAX) throw new AcctError(400, 'amount_too_large'); // beyond 2^53 the balance check below would compare rounded floats
    return { account: String(l.account), debit: dr, credit: cr, detail, cost_center: cc };
  });
  if (d !== c) throw new AcctError(400, 'unbalanced');
  return norm;
}

// lines: [{account, debit, credit, detail}] with integer amounts. force=true skips the closed-period lock (auto-postings must never block a sale).
function post(db, { date = today(), description, lines, source = 'manual', ref = null, key = null, userId = null, force = false, status = null, trustCc = false }) {
  const norm = normalize(db, { date, description, lines }, { trustCc });
  if (!force && periodLocked(db, date)) throw new AcctError(409, 'period_closed');
  return db.transaction(() => {
    if (key) {
      const ex = db.prepare('SELECT id FROM journal_vouchers WHERE idempotency_key=?').get(key);
      if (ex) return { id: ex.id, replay: true };
    }
    const id = db.prepare('INSERT INTO journal_vouchers(date, description, source, ref, idempotency_key, user_id) VALUES (?,?,?,?,?,?)')
      .run(date, description.trim(), source, ref, key, userId).lastInsertRowid;
    insertLines(db, id, norm);
    const year = date.slice(0, 4);
    db.prepare('INSERT INTO voucher_meta(voucher_id, number, year, status) VALUES (?,?,?,?)').run(id, nextNumber(db, year), year, status || (source === 'manual' ? 'temporary' : 'permanent'));
    return { id, replay: false };
  })();
}

// Temporary vouchers only: swap header + lines in place. Number is kept unless the year changes.
function replace(db, id, { date, description, lines }, { force = false } = {}) {
  const v = db.prepare('SELECT * FROM journal_vouchers WHERE id=?').get(id), m = v && db.prepare('SELECT * FROM voucher_meta WHERE voucher_id=?').get(id);
  if (!v) throw new AcctError(404, 'not_found');
  if (m?.status !== 'temporary') throw new AcctError(409, 'not_temporary');
  const norm = normalize(db, { date, description, lines });
  if (!force && (periodLocked(db, date) || periodLocked(db, v.date))) throw new AcctError(409, 'period_closed');
  if (db.prepare('SELECT 1 FROM voucher_reversals WHERE original_id=? OR reversal_id=?').get(id, id)) throw new AcctError(409, 'has_reversal');
  if (db.prepare('SELECT 1 FROM bank_reconciled r JOIN journal_lines l ON l.id=r.line_id WHERE l.voucher_id=?').get(id)) throw new AcctError(409, 'reconciled');
  db.transaction(() => {
    db.prepare('DELETE FROM journal_lines WHERE voucher_id=?').run(id);
    db.prepare('UPDATE journal_vouchers SET date=?, description=? WHERE id=?').run(date, description.trim(), id);
    insertLines(db, id, norm);
    const year = date.slice(0, 4);
    if (year !== m.year) db.prepare("UPDATE voucher_meta SET year=?, number=?, updated_at=CURRENT_TIMESTAMP WHERE voucher_id=?").run(year, nextNumber(db, year), id);
    else db.prepare('UPDATE voucher_meta SET updated_at=CURRENT_TIMESTAMP WHERE voucher_id=?').run(id);
  })();
}

function remove(db, id, { force = false } = {}) {
  const v = db.prepare('SELECT * FROM journal_vouchers WHERE id=?').get(id), m = v && db.prepare('SELECT status FROM voucher_meta WHERE voucher_id=?').get(id);
  if (!v) throw new AcctError(404, 'not_found');
  if (m?.status !== 'temporary') throw new AcctError(409, 'not_temporary');
  if (!force && periodLocked(db, v.date)) throw new AcctError(409, 'period_closed');
  if (db.prepare('SELECT 1 FROM voucher_reversals WHERE original_id=? OR reversal_id=?').get(id, id)) throw new AcctError(409, 'has_reversal');
  if (db.prepare('SELECT 1 FROM bank_reconciled r JOIN journal_lines l ON l.id=r.line_id WHERE l.voucher_id=?').get(id)) throw new AcctError(409, 'reconciled');
  db.transaction(() => {
    db.pragma('defer_foreign_keys = ON'); // voucher delete needs its meta row (trigger), meta FK needs the voucher: order within the txn is free
    db.prepare('DELETE FROM journal_lines WHERE voucher_id=?').run(id);
    db.prepare('DELETE FROM journal_vouchers WHERE id=?').run(id);
    db.prepare('DELETE FROM voucher_meta WHERE voucher_id=?').run(id);
  })();
}

function reverse(db, id, reason, userId) {
  const v = voucherView(db, id);
  if (!v) throw new AcctError(404, 'not_found');
  // payroll/depreciation keep tracking rows (payslip status, depreciations) that a reversal would leave pointing at a cancelled voucher
  if (['reversal', 'closing', 'payroll', 'payroll_pay', 'depreciation'].includes(v.source)) throw new AcctError(409, 'not_reversible');
  if (v.reversed_by) throw new AcctError(409, 'already_reversed');
  return db.transaction(() => {
    const r = post(db, { description: `ابطال سند ${id}: ${reason}`, source: 'reversal', ref: `voucher:${id}`, userId, trustCc: true,
      lines: v.lines.map((l) => ({ account: l.account, debit: l.credit, credit: l.debit, detail: l.detail, cost_center: l.cost_center })) }); // cost center kept so by-cost-center nets to zero
    db.prepare('INSERT INTO voucher_reversals(original_id, reversal_id, reason) VALUES (?,?,?)').run(id, r.id, reason);
    return r;
  })();
}
module.exports = { post, replace, remove, reverse, voucherView, AcctError, isDate, today };
