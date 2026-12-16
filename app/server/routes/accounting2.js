// Accounting v2: voucher search/edit/finalize, floating details, treasury, reconciliation, drill-down reports, year-end carry-forward.
// Mounted first inside accountingRouter so these paths win over /vouchers/:id. Integer arithmetic only; amounts leave as strings.
const express = require('express');
const ledger = require('../ledger');
const fin = require('../fin');
const { parseToman, str } = require('../util');

const S = String;
const pid = (v) => (/^\d{1,12}$/.test(S(v)) ? Number(v) : null);
const tagOk = (t) => typeof t === 'string' && /^[a-z]+:\d{1,12}$/.test(t);
const like = (s) => '%' + s.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
// Integer ratio rounded half away from zero to `dec` decimals; null when the denominator is 0.
function ratio(a, b, dec = 1) {
  if (!b) return null;
  const k = 10n ** BigInt(dec), A = BigInt(a) * k, B = BigInt(b), neg = (A < 0n) !== (B < 0n);
  const q = ((A < 0n ? -A : A) * 2n + (B < 0n ? -B : B)) / (2n * (B < 0n ? -B : B));
  return Number(neg ? -q : q) / Number(k);
}
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
const ACC = { bank: '1102', cash: '1101' }, TAG = { bank: 'bank', cash: 'cashbox' };

function accounting2(db, audit) {
  const r = express.Router();
  const wrap = (fn) => (req, res) => {
    try { fn(req, res); } catch (e) { if (e instanceof ledger.AcctError) return res.status(e.status).json({ error: e.code }); throw e; }
  };
  const writer = (req, res, next) => (['admin', 'manager', 'accountant'].includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));
  const bad = (res, code = 'invalid') => res.status(400).json({ error: code });
  const nf = (res) => res.status(404).json({ error: 'not_found' });
  const range = (q) => ({ from: ledger.isDate(q.from) ? q.from : '0000-01-01', to: ledger.isDate(q.to) ? q.to : '9999-12-31' });
  // reports with ratios/dashboard default to the current year
  const yearRange = (q) => { const to = ledger.isDate(q.to) ? q.to : ledger.today(); return { to, from: ledger.isDate(q.from) ? q.from : to.slice(0, 4) + '-01-01' }; };

  // ---- tag → display name
  function resolve(tags) {
    const out = {}, one = (sql, id) => db.prepare(sql).get(id);
    for (const t of tags) {
      const [k, id] = t.split(':'); let n = null;
      if (/^\d+$/.test(id)) {
        if (k === 'supplier') n = one('SELECT name FROM suppliers WHERE id=?', id)?.name;
        else if (k === 'customer') n = one('SELECT name FROM customers WHERE id=?', id)?.name;
        else if (k === 'cheque') { const c = one('SELECT sayad_id FROM cheques WHERE id=?', id); n = c && `چک ${c.sayad_id}`; }
        else if (k === 'emp') n = one('SELECT name FROM employees WHERE id=?', id)?.name;
        else if (k === 'detail') n = one('SELECT name FROM detail_accounts WHERE id=?', id)?.name;
        else if (k === 'bank' || k === 'cashbox') n = one('SELECT name FROM bank_accounts WHERE id=?', id)?.name;
      }
      out[t] = n || t;
    }
    return out;
  }
  const usedTags = () => db.prepare('SELECT DISTINCT detail FROM journal_lines WHERE detail IS NOT NULL').all().map((x) => x.detail);
  r.get('/details/resolve', (req, res) => res.json(resolve(usedTags())));

  // ---- voucher search / edit / delete / finalize
  r.get('/vouchers/search', (req, res) => {
    const q = req.query, w = [], a = [];
    const size = q.size === undefined ? 50 : pid(q.size), page = q.page === undefined ? 1 : pid(q.page);
    if (!size || !page || size > 200) return bad(res, 'invalid_page');
    for (const k of ['from', 'to']) if (q[k] !== undefined && q[k] !== '') { if (!ledger.isDate(q[k])) return bad(res, 'invalid_date'); w.push(`v.date ${k === 'from' ? '>=' : '<='} ?`); a.push(q[k]); }
    if (q.number) { if (!pid(q.number)) return bad(res, 'invalid_number'); w.push('m.number=?'); a.push(Number(q.number)); }
    if (q.q) { if (typeof q.q !== 'string') return bad(res); w.push("v.description LIKE ? ESCAPE '\\'"); a.push(like(q.q)); }
    const td = '(SELECT COALESCE(SUM(debit),0) FROM journal_lines WHERE voucher_id=v.id)';
    for (const [k, op] of [['min', '>='], ['max', '<=']]) if (q[k] !== undefined && q[k] !== '') { const n = parseToman(q[k]); if (n === null) return bad(res, 'invalid_amount'); w.push(`${td} ${op} ?`); a.push(n); }
    if (q.source) { if (typeof q.source !== 'string') return bad(res); w.push('v.source=?'); a.push(q.source); }
    if (q.status) { if (!['temporary', 'permanent'].includes(q.status)) return bad(res, 'invalid_status'); w.push("COALESCE(m.status,'permanent')=?"); a.push(q.status); }
    if (q.account) { if (typeof q.account !== 'string') return bad(res); w.push('EXISTS(SELECT 1 FROM journal_lines l WHERE l.voucher_id=v.id AND l.account=?)'); a.push(q.account); }
    if (q.detail) { if (typeof q.detail !== 'string') return bad(res); w.push('EXISTS(SELECT 1 FROM journal_lines l WHERE l.voucher_id=v.id AND l.detail=?)'); a.push(q.detail); }
    const from = `FROM journal_vouchers v LEFT JOIN voucher_meta m ON m.voucher_id=v.id ${w.length ? 'WHERE ' + w.join(' AND ') : ''}`;
    const total = db.prepare(`SELECT COUNT(*) n ${from}`).get(...a).n;
    const rows = db.prepare(`SELECT v.id, ${td} td ${from} ORDER BY v.date DESC, v.id DESC LIMIT ? OFFSET ?`).all(...a, size, (page - 1) * size)
      .map((x) => ({ ...ledger.voucherView(db, x.id), total_debit: S(x.td) }));
    res.json({ rows, total, page, size });
  });

  r.put('/vouchers/:id', writer, wrap((req, res) => {
    const id = pid(req.params.id); if (!id) return nf(res);
    const b = req.body || {};
    ledger.replace(db, id, { date: b.date, description: b.description, lines: b.lines });
    audit(req.user, 'accounting.voucher.update', S(id));
    res.json(ledger.voucherView(db, id));
  }));
  r.delete('/vouchers/:id', writer, wrap((req, res) => {
    const id = pid(req.params.id); if (!id) return nf(res);
    ledger.remove(db, id);
    audit(req.user, 'accounting.voucher.delete', S(id));
    res.json({ ok: true });
  }));
  r.post('/vouchers/finalize', writer, (req, res) => {
    const b = req.body || {}; let sql, a;
    if (Array.isArray(b.ids)) {
      if (b.ids.length > 1000 || !b.ids.every((x) => Number.isSafeInteger(x) && x > 0)) return bad(res, 'invalid_ids');
      sql = `UPDATE voucher_meta SET status='permanent', updated_at=CURRENT_TIMESTAMP WHERE status='temporary' AND voucher_id IN (${b.ids.map(() => '?').join(',') || 'NULL'})`; a = b.ids;
    } else if (ledger.isDate(b.from) && ledger.isDate(b.to) && b.from <= b.to) {
      sql = "UPDATE voucher_meta SET status='permanent', updated_at=CURRENT_TIMESTAMP WHERE status='temporary' AND voucher_id IN (SELECT id FROM journal_vouchers WHERE date BETWEEN ? AND ?)"; a = [b.from, b.to];
    } else return bad(res);
    const count = db.prepare(sql).run(...a).changes;
    audit(req.user, 'accounting.voucher.finalize', null, { count, ids: b.ids, from: b.from, to: b.to });
    res.json({ count });
  });
  r.post('/vouchers/:id/finalize', writer, (req, res) => {
    const id = pid(req.params.id); if (!id) return nf(res);
    const m = db.prepare('SELECT status FROM voucher_meta WHERE voucher_id=?').get(id);
    if (!m) return nf(res);
    if (m.status !== 'temporary') return res.status(409).json({ error: 'not_temporary' });
    db.prepare("UPDATE voucher_meta SET status='permanent', updated_at=CURRENT_TIMESTAMP WHERE voucher_id=?").run(id);
    audit(req.user, 'accounting.voucher.finalize', S(id));
    res.json(ledger.voucherView(db, id));
  });

  // ---- floating details
  const detOut = (d) => ({ ...d, tag: `detail:${d.id}` });
  r.get('/details', (req, res) => res.json(db.prepare('SELECT * FROM detail_accounts ORDER BY active DESC, name').all().map(detOut)));
  r.post('/details', writer, (req, res) => {
    const b = req.body || {}, name = str(b.name, 100), kind = b.kind ?? 'other';
    if (!name || !['person', 'bank', 'cash', 'cost', 'other'].includes(kind) || (b.code != null && !str(b.code, 20))) return bad(res);
    const code = b.code != null ? str(b.code, 20) : S((db.prepare('SELECT MAX(id) m FROM detail_accounts').get().m || 0) + 1);
    if (db.prepare('SELECT 1 FROM detail_accounts WHERE code=?').get(code)) return res.status(409).json({ error: 'exists' });
    const id = db.prepare('INSERT INTO detail_accounts(code, name, kind) VALUES (?,?,?)').run(code, name, kind).lastInsertRowid;
    audit(req.user, 'accounting.detail.create', S(id), { code, name, kind });
    res.status(201).json(detOut(db.prepare('SELECT * FROM detail_accounts WHERE id=?').get(id)));
  });
  r.put('/details/:id', writer, (req, res) => {
    const id = pid(req.params.id), d = id && db.prepare('SELECT * FROM detail_accounts WHERE id=?').get(id);
    if (!d) return nf(res);
    const b = req.body || {};
    const name = b.name === undefined ? d.name : str(b.name, 100), code = b.code === undefined ? d.code : str(b.code, 20);
    const kind = b.kind === undefined ? d.kind : b.kind;
    if (!name || !code || !['person', 'bank', 'cash', 'cost', 'other'].includes(kind)) return bad(res);
    if (db.prepare('SELECT 1 FROM detail_accounts WHERE code=? AND id!=?').get(code, id)) return res.status(409).json({ error: 'exists' });
    db.prepare('UPDATE detail_accounts SET name=?, code=?, kind=?, active=? WHERE id=?').run(name, code, kind, b.active === undefined ? d.active : (b.active ? 1 : 0), id);
    audit(req.user, 'accounting.detail.update', S(id), { name, code, kind });
    res.json(detOut(db.prepare('SELECT * FROM detail_accounts WHERE id=?').get(id)));
  });

  // ---- treasury
  const balOf = (account, tag) => { const x = db.prepare('SELECT COALESCE(SUM(debit),0) d, COALESCE(SUM(credit),0) c FROM journal_lines WHERE account=? AND detail=?').get(account, tag); return x.d - x.c; };
  const accOut = (a) => ({ ...a, account_code: ACC[a.kind], tag: `${TAG[a.kind]}:${a.id}`, balance: S(balOf(ACC[a.kind], `${TAG[a.kind]}:${a.id}`)) });
  r.get('/treasury/accounts', (req, res) => res.json(db.prepare('SELECT * FROM bank_accounts ORDER BY active DESC, kind, name').all().map(accOut)));
  r.post('/treasury/accounts', writer, (req, res) => {
    const b = req.body || {}, name = str(b.name, 100);
    if (!name || !['bank', 'cash'].includes(b.kind) || (b.bank != null && !str(b.bank, 80)) || (b.number != null && !str(b.number, 60))) return bad(res);
    const id = db.prepare('INSERT INTO bank_accounts(kind, name, bank, number) VALUES (?,?,?,?)').run(b.kind, name, b.bank ?? null, b.number ?? null).lastInsertRowid;
    audit(req.user, 'accounting.treasury.create', S(id), { kind: b.kind, name });
    res.status(201).json(accOut(db.prepare('SELECT * FROM bank_accounts WHERE id=?').get(id)));
  });
  r.put('/treasury/accounts/:id', writer, (req, res) => {
    const id = pid(req.params.id), a = id && db.prepare('SELECT * FROM bank_accounts WHERE id=?').get(id);
    if (!a) return nf(res);
    const b = req.body || {}, name = b.name === undefined ? a.name : str(b.name, 100);
    const bank = b.bank === undefined ? a.bank : (b.bank === null ? null : str(b.bank, 80)), number = b.number === undefined ? a.number : (b.number === null ? null : str(b.number, 60));
    if (!name || (b.bank != null && !bank) || (b.number != null && !number)) return bad(res);
    db.prepare('UPDATE bank_accounts SET name=?, bank=?, number=?, active=? WHERE id=?').run(name, bank, number, b.active === undefined ? a.active : (b.active ? 1 : 0), id);
    audit(req.user, 'accounting.treasury.update', S(id), { name, active: b.active });
    res.json(accOut(db.prepare('SELECT * FROM bank_accounts WHERE id=?').get(id)));
  });
  r.post('/treasury/transfer', writer, wrap((req, res) => {
    const b = req.body || {}, amt = parseToman(b.amount_toman), fid = pid(b.from_id), tid = pid(b.to_id);
    const f = fid && db.prepare('SELECT * FROM bank_accounts WHERE id=?').get(fid), t = tid && db.prepare('SELECT * FROM bank_accounts WHERE id=?').get(tid);
    if (!amt || !f || !t) return bad(res);
    if (fid === tid) return bad(res, 'same_account');
    if (!f.active || !t.active) return res.status(409).json({ error: 'inactive' });
    if (b.description != null && !str(b.description, 200)) return bad(res, 'invalid_description');
    const date = b.date ?? ledger.today();
    const o = ledger.post(db, { date, description: b.description ?? `انتقال از ${f.name} به ${t.name}`, source: 'transfer', userId: req.user.id,
      lines: [{ account: ACC[t.kind], debit: amt, detail: `${TAG[t.kind]}:${t.id}` }, { account: ACC[f.kind], credit: amt, detail: `${TAG[f.kind]}:${f.id}` }] });
    audit(req.user, 'accounting.treasury.transfer', S(o.id), { from: fid, to: tid, amt });
    res.status(201).json(ledger.voucherView(db, o.id));
  }));
  r.get('/treasury/summary', (req, res) => {
    const bal = (acc) => { const x = db.prepare('SELECT COALESCE(SUM(debit),0)-COALESCE(SUM(credit),0) b FROM journal_lines WHERE account=?').get(acc); return x.b; };
    const chq = (dir) => db.prepare("SELECT COALESCE(SUM(amount_toman),0) s FROM cheques WHERE status='in_progress' AND direction=?").get(dir).s;
    res.json({ cash: S(bal('1101')), bank: S(bal('1102')), cheques_in_progress_received: S(chq('received')), cheques_in_progress_issued: S(chq('issued')),
      by_account: db.prepare('SELECT * FROM bank_accounts ORDER BY active DESC, kind, name').all().map(accOut) });
  });

  // ---- bank reconciliation (bank kind only; lines = 1102 with tag bank:<id>)
  const bankAcc = (req, res) => { const id = pid(req.params.id), a = id && db.prepare("SELECT * FROM bank_accounts WHERE id=? AND kind='bank'").get(id); if (!a) { nf(res); return null; } return a; };
  const recView = (a, to) => {
    const tag = `bank:${a.id}`;
    const lines = db.prepare(`SELECT l.id line_id, v.id voucher, COALESCE(m.number, v.id) number, v.date, v.description, l.debit, l.credit FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id
      LEFT JOIN voucher_meta m ON m.voucher_id=v.id WHERE l.account='1102' AND l.detail=? AND v.date<=? AND l.id NOT IN (SELECT line_id FROM bank_reconciled) ORDER BY v.date, v.id, l.id`).all(tag, to);
    const sum = (extra) => db.prepare(`SELECT COALESCE(SUM(l.debit),0)-COALESCE(SUM(l.credit),0) b FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE l.account='1102' AND l.detail=? AND v.date<=? ${extra}`).get(tag, to).b;
    return { lines, book_balance: sum(''), reconciled_balance: sum('AND l.id IN (SELECT line_id FROM bank_reconciled)') };
  };
  const recOut = (a, to, extra = {}) => { const v = recView(a, to); return { account: accOut(a), to, lines: v.lines.map((l) => ({ ...l, debit: S(l.debit), credit: S(l.credit) })), book_balance: S(v.book_balance), reconciled_balance: S(v.reconciled_balance), ...extra }; };
  r.get('/treasury/reconcile/:id', (req, res) => {
    const a = bankAcc(req, res); if (!a) return;
    res.json(recOut(a, ledger.isDate(req.query.to) ? req.query.to : '9999-12-31'));
  });
  const recMutate = (un) => (req, res) => {
    const a = bankAcc(req, res); if (!a) return;
    const ids = req.body?.line_ids, sb = req.body?.statement_balance;
    if (!Array.isArray(ids) || !ids.length || ids.length > 5000 || !ids.every((x) => Number.isSafeInteger(x) && x > 0)) return bad(res, 'invalid_line_ids');
    let stmt = null;
    if (sb != null && sb !== '') { const neg = typeof sb === 'string' && sb.trim().startsWith('-'); const n = parseToman(neg ? sb.trim().slice(1) : sb); if (n === null) return bad(res, 'invalid_statement_balance'); stmt = neg ? -n : n; }
    const own = db.prepare("SELECT 1 FROM journal_lines WHERE id=? AND account='1102' AND detail=?");
    if (!ids.every((i) => own.get(i, `bank:${a.id}`))) return bad(res, 'line_not_in_account');
    const n = db.transaction(() => ids.reduce((s, i) => s + (un ? db.prepare('DELETE FROM bank_reconciled WHERE line_id=?') : db.prepare('INSERT OR IGNORE INTO bank_reconciled(line_id) VALUES (?)')).run(i).changes, 0))();
    audit(req.user, un ? 'accounting.treasury.unreconcile' : 'accounting.treasury.reconcile', S(a.id), { count: n });
    const to = ledger.isDate(req.body?.to) ? req.body.to : '9999-12-31', out = recOut(a, to, { changed: n });
    if (stmt !== null) { out.statement_balance = S(stmt); out.difference = S(stmt - Number(out.reconciled_balance)); }
    res.json(out);
  };
  r.post('/treasury/reconcile/:id', writer, recMutate(false));
  r.post('/treasury/unreconcile/:id', writer, recMutate(true));

  // ---- trial balance (2/4/6/8-column data in one shape; UI picks columns)
  // per (account[, detail]) opening net before `from`, turnover inside [from,to]
  function bal(from, to, byDetail = false, account = null) {
    return db.prepare(`SELECT l.account, ${byDetail ? 'l.detail' : 'NULL detail'}, SUM(CASE WHEN v.date<? THEN l.debit-l.credit ELSE 0 END) o,
      SUM(CASE WHEN v.date>=? THEN l.debit ELSE 0 END) d, SUM(CASE WHEN v.date>=? THEN l.credit ELSE 0 END) c
      FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE v.date<=? ${fin.CARRY_HIDE} ${account ? 'AND l.account=?' : ''} GROUP BY l.account${byDetail ? ', l.detail' : ''}`)
      .all(from, from, from, to, to, ...(account ? [account] : []));
  }
  const dc = (n) => [Math.max(0, n), Math.max(0, -n)];
  function tbRow(code, name, o, d, c) {
    const [od, oc] = dc(o), [bd, bc] = dc(d - c), [cd, cc] = dc(o + d - c);
    return { code, name, opening_debit: od, opening_credit: oc, turnover_debit: d, turnover_credit: c, balance_debit: bd, balance_credit: bc, closing_debit: cd, closing_credit: cc };
  }
  const COLS = ['opening_debit', 'opening_credit', 'turnover_debit', 'turnover_credit', 'balance_debit', 'balance_credit', 'closing_debit', 'closing_credit'];
  r.get('/reports/trial-balance', (req, res) => {
    const { from, to } = range(req.query), level = req.query.level === undefined ? 3 : Number(req.query.level);
    if (![1, 2, 3, 4].includes(level)) return bad(res, 'invalid_level');
    const names = new Map(db.prepare('SELECT code, name FROM accounts').all().map((a) => [a.code, a.name]));
    const acc = req.query.account;
    if (level === 4 && !(typeof acc === 'string' && db.prepare('SELECT 1 FROM accounts WHERE code=? AND level=3').get(acc))) return bad(res, 'account_required');
    const groups = new Map();
    const add = (key, name, x) => { const g = groups.get(key) || { key, name, o: 0, d: 0, c: 0 }; g.o += x.o; g.d += x.d; g.c += x.c; groups.set(key, g); };
    if (level === 4) {
      const raw = bal(from, to, true, acc), tr = resolve(raw.map((x) => x.detail).filter(Boolean));
      raw.forEach((x) => add(x.detail ?? '', x.detail ? tr[x.detail] : 'بدون تفصیلی', x));
    } else bal(from, to).forEach((x) => { const k = x.account.slice(0, level === 1 ? 1 : level === 2 ? 2 : 4); add(k, names.get(k) || k, x); });
    const rows = [...groups.values()].sort((a, b) => (a.key < b.key ? -1 : 1)).map((g) => tbRow(g.key, g.name, g.o, g.d, g.c)).filter((x) => COLS.some((k) => x[k] !== 0));
    const tot = Object.fromEntries(COLS.map((k) => [k, rows.reduce((s, x) => s + x[k], 0)]));
    const out = rows.map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'number' ? S(v) : v])));
    res.json({ level, from, to, rows: out, totals: Object.fromEntries(COLS.map((k) => [k, S(tot[k])])),
      balanced: tot.opening_debit === tot.opening_credit && tot.turnover_debit === tot.turnover_credit && tot.closing_debit === tot.closing_credit });
  });

  // ---- ledger-kol / detail-ledger / party-statement share one statement builder
  function statement(where, args, from, to, sign) {
    const q = `FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id LEFT JOIN voucher_meta m ON m.voucher_id=v.id WHERE ${where}`;
    const pre = db.prepare(`SELECT COALESCE(SUM(l.debit),0) d, COALESCE(SUM(l.credit),0) c ${q} AND v.date<?`).get(...args, from);
    let b = sign * (pre.d - pre.c); const opening = b;
    const lines = db.prepare(`SELECT v.id voucher, COALESCE(m.number, v.id) number, v.date, v.description, l.account, l.detail, l.debit, l.credit ${q} AND v.date BETWEEN ? AND ? ORDER BY v.date, v.id, l.id`).all(...args, from, to)
      .map((l) => { b += sign * (l.debit - l.credit); return { ...l, debit: S(l.debit), credit: S(l.credit), balance: S(b) }; });
    return { opening, lines, closing: b };
  }
  r.get('/reports/ledger-kol/:code', (req, res) => {
    const a = /^\d{1,2}$/.test(req.params.code) && db.prepare('SELECT * FROM accounts WHERE code=? AND level IN (1,2)').get(req.params.code);
    if (!a) return nf(res);
    const { from, to } = range(req.query);
    const s = statement("l.account LIKE ? || '%'", [a.code], from, to, a.nature === 'debit' ? 1 : -1);
    const account = { code: a.code, name: a.name, nature: a.nature };
    if (req.query.group !== 'month') return res.json({ account, opening_balance: S(s.opening), lines: s.lines.map(({ detail, ...l }) => l) });
    const sign = a.nature === 'debit' ? 1 : -1, months = new Map();
    for (const l of s.lines) { const m = months.get(l.date.slice(0, 7)) || { month: l.date.slice(0, 7), d: 0, c: 0 }; m.d += Number(l.debit); m.c += Number(l.credit); months.set(m.month, m); }
    let b = s.opening;
    res.json({ account, opening_balance: S(s.opening), rows: [...months.values()].map((m) => { b += sign * (m.d - m.c); return { month: m.month, debit: S(m.d), credit: S(m.c), balance: S(b) }; }) });
  });
  r.get('/reports/detail-ledger', (req, res) => {
    const detail = req.query.detail, code = req.query.account;
    if (!tagOk(detail)) return bad(res, 'detail_required');
    let acc = null;
    if (code !== undefined) { acc = typeof code === 'string' && db.prepare('SELECT * FROM accounts WHERE code=? AND level=3').get(code); if (!acc) return bad(res, 'invalid_account'); }
    const { from, to } = range(req.query), name = resolve([detail])[detail];
    const s = statement(`l.detail=?${acc ? ' AND l.account=?' : ''}`, acc ? [detail, acc.code] : [detail], from, to, acc?.nature === 'credit' ? -1 : 1);
    res.json({ title: `تفصیلی ${name}${acc ? ' — ' + acc.name : ''}`, detail, name, account: acc && { code: acc.code, name: acc.name, nature: acc.nature }, opening_balance: S(s.opening), lines: s.lines, closing_balance: S(s.closing) });
  });
  r.get('/reports/party-statement', (req, res) => {
    const tag = req.query.tag;
    if (!tagOk(tag)) return bad(res, 'invalid_tag');
    const { from, to } = range(req.query), credit = tag.startsWith('supplier:');
    const s = statement("l.detail=? AND l.account IN ('1103','2101')", [tag], from, to, credit ? -1 : 1);
    res.json({ tag, name: resolve([tag])[tag], nature: credit ? 'credit' : 'debit', from, to, opening_balance: S(s.opening), lines: s.lines, closing_balance: S(s.closing) });
  });

  // ---- account review drill-down: balance_* is the closing balance up to `to`; empty rows hidden unless all=1
  r.get('/reports/account-review', (req, res) => {
    const level = Number(req.query.level ?? 0), code = req.query.code, { from, to } = range(req.query);
    if (![0, 1, 2, 3].includes(level)) return bad(res, 'invalid_level');
    const accounts = db.prepare('SELECT * FROM accounts WHERE active=1 ORDER BY code').all();
    let parent = null;
    if (level > 0) { parent = typeof code === 'string' && accounts.find((a) => a.code === code && a.level === (level === 3 ? 3 : level)); if (!parent) return level === 3 || code ? nf(res) : bad(res, 'code_required'); }
    const mk = (c, name, nature, lv, o, d, cr, kids) => { const [bd, bc] = dc(o + d - cr); return { code: c, name, level: lv, nature, debit: S(d), credit: S(cr), balance_debit: S(bd), balance_credit: S(bc), has_children: kids, _z: !o && !d && !cr }; };
    let out;
    const data = bal(from, to);
    const sum = (prefix) => data.filter((x) => x.account.startsWith(prefix)).reduce((s, x) => ({ o: s.o + x.o, d: s.d + x.d, c: s.c + x.c }), { o: 0, d: 0, c: 0 });
    if (level === 3) {
      const raw = bal(from, to, true, parent.code), tr = resolve(raw.map((x) => x.detail).filter(Boolean));
      out = raw.map((x) => mk(x.detail ?? '', x.detail ? tr[x.detail] : 'بدون تفصیلی', parent.nature, 3, x.o, x.d, x.c, false));
    } else {
      const lv = level === 0 ? 1 : level === 1 ? 2 : 3, kids = accounts.filter((a) => a.level === lv && (level === 0 || a.parent === parent.code));
      out = kids.map((a) => { const t = sum(a.code); return mk(a.code, a.name, a.nature, lv, t.o, t.d, t.c, lv < 3 || db.prepare('SELECT 1 FROM journal_lines WHERE account=? AND detail IS NOT NULL LIMIT 1').get(a.code) !== undefined); });
    }
    if (req.query.all !== '1') out = out.filter((x) => !x._z);
    res.json({ level, code: code ?? null, from, to, rows: out.map(({ _z, ...x }) => x) });
  });

  // ---- structured balance sheet
  r.get('/reports/balance-sheet-detail', (req, res) => {
    const to = ledger.isDate(req.query.to) ? req.query.to : '9999-12-31';
    const rows = fin.agg(db, '0000-01-01', to), accs = db.prepare('SELECT code, name, level FROM accounts').all(), nm = (c) => accs.find((a) => a.code === c)?.name ?? c;
    const groups = ['1', '2', '3'].map((g) => {
      const sign = g === '1' ? 1 : -1, kols = new Map();
      for (const x of rows.filter((y) => y.code[0] === g)) {
        const b = sign * (x.d - x.c); if (!b) continue;
        const k = kols.get(x.code.slice(0, 2)) || { code: x.code.slice(0, 2), name: nm(x.code.slice(0, 2)), balance: 0, moein: [] };
        k.balance += b; k.moein.push({ code: x.code, name: x.name, balance: S(b) }); kols.set(k.code, k);
      }
      const ks = [...kols.values()];
      return { code: g, name: nm(g), total: S(ks.reduce((s, k) => s + k.balance, 0)), kols: ks.map((k) => ({ ...k, balance: S(k.balance) })) };
    });
    const profit = fin.net(rows, (x) => '456'.includes(x.code[0]), 'credit');
    const [a, l, e] = groups.map((g) => Number(g.total));
    res.json({ to, groups, profit_of_period: S(profit), total_assets: S(a), total_liabilities_equity: S(l + e + profit), balanced: a === l + e + profit });
  });

  // ---- ratios + dashboard
  const accBal = (to, prefixes, sign = 1) => sign * db.prepare(`SELECT COALESCE(SUM(l.debit)-SUM(l.credit),0) b FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE v.date<=? ${fin.CARRY_HIDE} AND (${prefixes.map(() => 'l.account LIKE ?').join(' OR ')})`).get(to, to, ...prefixes.map((p) => p + '%')).b;
  r.get('/reports/ratios', (req, res) => {
    const { from, to } = yearRange(req.query), i = fin.income(db, from, to), days = Math.max(1, daysBetween(from, to));
    const cash = accBal(to, ['1101', '1102']), recv = accBal(to, ['1103']), pay = accBal(to, ['2101'], -1), inv = accBal(to, ['1104']);
    const cur = accBal(to, ['11', '12', '13']), curLiab = accBal(to, ['2'], -1);
    res.json({ from, to, current_ratio: ratio(cur, curLiab, 2), quick_ratio: ratio(cur - inv, curLiab, 2),
      gross_margin_pct: ratio(i.gross * 100, i.net_sales), net_margin_pct: ratio(i.net * 100, i.net_sales), expense_ratio_pct: ratio(i.expenses * 100, i.net_sales), cogs_pct: ratio(i.cogs * 100, i.net_sales),
      receivable_days: ratio(recv * days, i.net_sales), payable_days: ratio(pay * days, i.cogs),
      cash_toman: S(cash), receivable_toman: S(recv), payable_toman: S(pay), inventory_toman: S(inv) });
  });
  r.get('/reports/dashboard', (req, res) => {
    const { from, to } = yearRange(req.query), i = fin.income(db, from, to), t = ledger.today();
    const monthly = [];
    const [y0, m0] = to.split('-').map(Number);
    for (let k = 11; k >= 0; k--) {
      const idx = y0 * 12 + (m0 - 1) - k, y = Math.floor(idx / 12), m = (idx % 12) + 1, ms = `${y}-${S(m).padStart(2, '0')}`;
      const x = fin.income(db, ms + '-01', ms + '-31'); // ponytail: '-31' is a valid upper bound for string dates in every month
      monthly.push({ month: ms, sales: S(x.net_sales), expenses: S(x.expenses), profit: S(x.net) });
    }
    const top = fin.agg(db, from, to, { skipClosing: true }).filter((x) => x.code[0] === '6' && x.d - x.c > 0).sort((a, b) => (b.d - b.c) - (a.d - a.c)).slice(0, 5).map((x) => ({ code: x.code, name: x.name, amount: S(x.d - x.c) }));
    const cnt = (sql, ...a) => db.prepare(sql).get(...a).n;
    res.json({ from, to, cash: S(accBal(to, ['1101'])), bank: S(accBal(to, ['1102'])), receivable: S(accBal(to, ['1103'])), payable: S(accBal(to, ['2101'], -1)), inventory: S(accBal(to, ['1104'])),
      sales: S(i.net_sales), cogs: S(i.cogs), expenses: S(i.expenses), net_profit: S(i.net),
      cheques_overdue: cnt("SELECT COUNT(*) n FROM cheques WHERE status='in_progress' AND due_date < ?", t),
      cheques_upcoming: cnt("SELECT COUNT(*) n FROM cheques WHERE status='in_progress' AND due_date BETWEEN ? AND ?", t, addDays(t, 7)),
      vat_payable: S(accBal(to, ['2103'], -1) - accBal(to, ['1106'])), payroll_payable: S(accBal(to, ['2107', '2105', '2106'], -1)),
      temporary_vouchers: cnt("SELECT COUNT(*) n FROM voucher_meta WHERE status='temporary'"), monthly, top_expenses: top });
  });

  // ---- year-end carry-forward: closing balances of 1xxx/2xxx/3xxx (per account + detail) → one permanent opening voucher
  r.post('/periods/:id/carry-forward', writer, wrap((req, res) => {
    const id = pid(req.params.id), p = id && db.prepare('SELECT * FROM fiscal_periods WHERE id=?').get(id);
    if (!p) return nf(res);
    const date = req.body?.date ?? addDays(p.end_date, 1);
    if (!ledger.isDate(date) || date <= p.end_date) return bad(res, 'invalid_date');
    if (p.status !== 'closed') return res.status(409).json({ error: 'not_closed' });
    const year = date.slice(0, 4);
    if (db.prepare('SELECT 1 FROM journal_vouchers WHERE idempotency_key=?').get(`carry:${id}`)
      || db.prepare("SELECT 1 FROM journal_vouchers WHERE source='opening' AND (ref IS NULL OR ref NOT LIKE 'item:%') AND date BETWEEN ? AND ?").get(year + '-01-01', year + '-12-31')) return res.status(409).json({ error: 'already_carried' });
    const rows = db.prepare(`SELECT l.account, l.detail, SUM(l.debit)-SUM(l.credit) n FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id
      WHERE v.date<=? AND substr(l.account,1,1) IN ('1','2','3') GROUP BY l.account, l.detail HAVING n!=0`).all(p.end_date);
    // any P&L still open (earlier unclosed years) is folded into retained earnings so the voucher always balances
    const pl = db.prepare("SELECT COALESCE(SUM(l.credit)-SUM(l.debit),0) n FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE v.date<=? AND substr(l.account,1,1) IN ('4','5','6')").get(p.end_date).n;
    const lines = rows.map((x) => (x.n > 0 ? { account: x.account, debit: x.n, detail: x.detail } : { account: x.account, credit: -x.n, detail: x.detail }));
    if (pl) lines.push(pl > 0 ? { account: '3102', credit: pl } : { account: '3102', debit: -pl });
    if (lines.length < 2) return res.status(409).json({ error: 'nothing_to_carry' });
    // Balances are cumulative, so the opening voucher alone would double every balance-sheet account.
    // A permanent closing voucher at period end zeroes them first (standard Iranian اختتامیه حساب‌های دائمی).
    const o = db.transaction(() => {
      const flip = (l) => ({ account: l.account, detail: l.detail, ...(l.debit ? { credit: l.debit } : { debit: l.credit }) });
      ledger.post(db, { date: p.end_date, description: `سند اختتامیه حساب‌های دائمی ${p.name}`, lines: lines.map(flip), source: 'closing', ref: `carry:${id}`, key: `carry_close:${id}`, userId: req.user.id, force: true, status: 'permanent' });
      return ledger.post(db, { date, description: `سند افتتاحیه انتقالی از ${p.name}`, lines, source: 'opening', ref: `carry:${id}`, key: `carry:${id}`, userId: req.user.id, force: true, status: 'permanent' });
    })();
    audit(req.user, 'accounting.period.carry_forward', S(id), { voucher: o.id, lines: lines.length });
    res.status(201).json(ledger.voucherView(db, o.id));
  }));

  return r;
}
module.exports = { accounting2 };
