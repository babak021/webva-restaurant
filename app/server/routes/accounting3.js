// Accounting v2 part 3: VAT, offline e-invoice export (never transmits), payroll, petty cash. Contract: docs/ACCOUNTING_V2_API3.md.
// Integer arithmetic only (rdiv = exact round-half-up); amounts leave as strings.
const express = require('express');
const ledger = require('../ledger');
const { parseToman, str, rdiv, toJalali } = require('../util');
const { getSetting, setSetting } = require('../lib');

const S = String;
const FA = '۰۱۲۳۴۵۶۷۸۹';
const ascii = (s) => S(s ?? '').replace(/[۰-۹]/g, (c) => FA.indexOf(c)).replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).trim();
const pid = (v) => (/^\d{1,12}$/.test(S(v)) ? Number(v) : null);
const isPeriod = (p) => typeof p === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
const lastDay = (p) => { const [y, m] = p.split('-').map(Number); return `${p}-${S(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
const CASH = { cash: ['1101', 'cashbox'], bank: ['1102', 'bank'] };
// vouchers that move/settle VAT itself must not count as output/input VAT
const EXCL = `v.source NOT IN ('vat_settle','vat_pay','closing','opening') AND NOT (v.source='reversal' AND EXISTS(SELECT 1 FROM voucher_reversals rv JOIN journal_vouchers o ON o.id=rv.original_id WHERE rv.reversal_id=v.id AND o.source IN ('vat_settle','vat_pay')))`;
const ECON_KEYS = ['tax_economic_code', 'tax_memory_id', 'tax_postal_code', 'tax_branch'];
const MONEY = ['min_daily_toman', 'housing', 'bon', 'marriage', 'seniority_daily', 'tax_exempt_monthly'];
const SMALL = { child_days_factor: [0, 100], worker_ins_pct: [0, 100], employer_ins_pct: [0, 100], unemployment_pct: [0, 100], insurance_cap_days: [1, 100] };

function accounting3(db, audit) {
  const r = express.Router();
  const wrap = (fn) => (req, res) => {
    try { fn(req, res); } catch (e) { if (e instanceof ledger.AcctError) return res.status(e.status).json({ error: e.code }); throw e; }
  };
  const writer = (req, res, next) => (['admin', 'manager', 'accountant'].includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));
  const bad = (res, code = 'invalid') => res.status(400).json({ error: code });
  const nf = (res) => res.status(404).json({ error: 'not_found' });
  const conflict = (res, code) => res.status(409).json({ error: code });
  const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
  // from/to required & valid
  const needRange = (src) => (ledger.isDate(src.from) && ledger.isDate(src.to) && src.from <= src.to ? { from: src.from, to: src.to } : null);
  const optRange = (q) => {
    for (const k of ['from', 'to']) if (q[k] !== undefined && q[k] !== '' && !ledger.isDate(q[k])) return null;
    return { from: q.from || '0000-01-01', to: q.to || '9999-12-31' };
  };
  const page = (q) => { const size = q.size === undefined ? 50 : pid(q.size), pg = q.page === undefined ? 1 : pid(q.page); return size && pg && size <= 200 ? { size, page: pg } : null; };
  const bal = (acc, sign = 1) => { const x = db.prepare('SELECT COALESCE(SUM(debit),0)-COALESCE(SUM(credit),0) b FROM journal_lines WHERE account=?').get(acc); return sign * x.b; };
  const vget = (id) => ledger.voucherView(db, id);
  // cash/bank source with optional treasury account (kind must match)
  const cashSide = (b) => {
    const c = typeof b.from === 'string' && Object.hasOwn(CASH, b.from) ? CASH[b.from] : null;
    if (!c) return { error: 'invalid' };
    if (b.treasury_id == null) return { account: c[0], tag: null };
    const t = pid(b.treasury_id) && db.prepare('SELECT * FROM bank_accounts WHERE id=? AND active=1').get(b.treasury_id);
    return t && t.kind === b.from ? { account: c[0], tag: `${c[1]}:${t.id}` } : { error: 'invalid_treasury' };
  };
  const dateOf = (b, def) => (b.date == null ? def : ledger.isDate(b.date) ? b.date : null);

  // ================= VAT =================
  const vatCfg = () => { const m = getSetting(db, 'vat_mode', 'off'), n = Number(getSetting(db, 'vat_rate', '10')); return { vat_mode: m === 'inclusive' ? 'inclusive' : 'off', vat_rate: Number.isInteger(n) && n >= 0 && n <= 30 ? n : 10 }; };
  r.get('/vat/settings', (req, res) => res.json(vatCfg()));
  r.put('/vat/settings', writer, (req, res) => {
    const b = body(req);
    if (b.vat_mode !== undefined && !['off', 'inclusive'].includes(b.vat_mode)) return bad(res, 'invalid_mode');
    let rate;
    if (b.vat_rate !== undefined) { rate = /^\d{1,2}$/.test(ascii(b.vat_rate)) ? Number(ascii(b.vat_rate)) : NaN; if (!(rate >= 0 && rate <= 30)) return bad(res, 'invalid_rate'); }
    db.transaction(() => { if (b.vat_mode !== undefined) setSetting(db, 'vat_mode', b.vat_mode); if (rate !== undefined) setSetting(db, 'vat_rate', rate); })();
    audit(req.user, 'accounting.vat.settings', null, { vat_mode: b.vat_mode, vat_rate: rate });
    res.json(vatCfg());
  });

  r.post('/vat/input', writer, wrap((req, res) => {
    const b = body(req), base = parseToman(b.base_toman), acc = ascii(b.account), paid = { cash: '1101', bank: '1102', credit: '2101' }[b.paid_with];
    const date = dateOf(b, ledger.today());
    if (!base || !paid || !date || !/^6\d{3}$/.test(acc) || !db.prepare('SELECT 1 FROM accounts WHERE code=? AND level=3 AND active=1').get(acc)) return bad(res);
    const vat = b.vat_toman == null ? rdiv(base, vatCfg().vat_rate, 100) : parseToman(b.vat_toman);
    if (vat === null || vat * 10 > base * 3) return bad(res, 'invalid_vat');
    let supplier = null;
    if (b.supplier_id != null) { const sid = pid(b.supplier_id); if (!sid || !db.prepare('SELECT 1 FROM suppliers WHERE id=?').get(sid)) return bad(res, 'invalid_supplier'); supplier = sid; }
    if (b.paid_with === 'credit' && b.treasury_id != null) return bad(res, 'invalid_treasury');
    let tag = null;
    if (b.paid_with !== 'credit') { const t = cashSide({ from: b.paid_with, treasury_id: b.treasury_id }); if (t.error) return bad(res, t.error); tag = t.tag; }
    const desc = b.description == null ? 'خرید با مالیات ارزش افزوده' : str(b.description, 200);
    if (!desc) return bad(res, 'invalid_description');
    const key = b.idempotency_key == null ? null : str(b.idempotency_key, 80);
    if (b.idempotency_key != null && !key) return bad(res, 'invalid_idempotency_key');
    const total = base + vat;
    const lines = [{ account: acc, debit: base }];
    if (vat) lines.push({ account: '1106', debit: vat });
    lines.push({ account: paid, credit: total, detail: b.paid_with === 'credit' ? (supplier ? `supplier:${supplier}` : null) : tag });
    const o = ledger.post(db, { date, description: desc, lines, source: 'vat_input', key: key && `vatin:${key}`, userId: req.user.id });
    if (!o.replay) audit(req.user, 'accounting.vat.input', S(o.id), { base, vat });
    res.status(o.replay ? 200 : 201).json(vget(o.id));
  }));

  const vatFigures = (from, to) => {
    const ln = (acc) => db.prepare(`SELECT COALESCE(SUM(l.debit),0) d, COALESCE(SUM(l.credit),0) c FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE l.account=? AND v.date BETWEEN ? AND ? AND ${EXCL}`).get(acc, from, to);
    const o = ln('2103'), i = ln('1106');
    return { output: o.c - o.d, input: i.d - i.c };
  };
  const taxable = (from, to) => db.prepare("SELECT COALESCE(SUM(i.payable_toman-i.vat_toman),0) s, COUNT(*) n FROM invoices i JOIN journal_vouchers v ON v.idempotency_key='sale:'||i.id WHERE i.vat_toman IS NOT NULL AND v.date BETWEEN ? AND ? AND NOT EXISTS(SELECT 1 FROM voucher_reversals rv WHERE rv.original_id=v.id)").get(from, to);
  const rangeQ = (req, res) => { const x = optRange(req.query); if (!x) { bad(res, 'invalid_date'); return null; } return x; };
  r.get('/vat/summary', (req, res) => {
    const x = rangeQ(req, res); if (!x) return;
    const f = vatFigures(x.from, x.to), t = taxable(x.from, x.to), cfg = vatCfg();
    const months = new Map();
    const rows = db.prepare(`SELECT substr(v.date,1,7) m, l.account, SUM(l.debit) d, SUM(l.credit) c FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE l.account IN ('2103','1106') AND v.date BETWEEN ? AND ? AND ${EXCL} GROUP BY m, l.account ORDER BY m`).all(x.from, x.to);
    for (const q of rows) { const m = months.get(q.m) || { month: q.m, output: 0, input: 0 }; if (q.account === '2103') m.output += q.c - q.d; else m.input += q.d - q.c; months.set(q.m, m); }
    res.json({ from: x.from, to: x.to, rate: cfg.vat_rate, mode: cfg.vat_mode, output_vat: S(f.output), input_vat: S(f.input), net_payable: S(f.output - f.input), taxable_sales: S(t.s), invoices: t.n,
      by_month: [...months.values()].map((m) => ({ month: m.month, output: S(m.output), input: S(m.input) })) });
  });
  const settleKey = (from, to) => `vatsettle:${from}:${to}`;
  r.get('/vat/return', (req, res) => {
    const x = rangeQ(req, res); if (!x) return;
    const f = vatFigures(x.from, x.to), t = taxable(x.from, x.to);
    const pb = db.prepare("SELECT COALESCE(SUM(l.debit),0) s FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE v.source='vat_input' AND l.account!='1106' AND v.date BETWEEN ? AND ? AND NOT EXISTS(SELECT 1 FROM voucher_reversals rv WHERE rv.original_id=v.id)").get(x.from, x.to).s;
    const rows = db.prepare(`SELECT v.id voucher, v.date, v.description, l.account, l.debit, l.credit FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE l.account IN ('2103','1106') AND v.date BETWEEN ? AND ? AND ${EXCL} ORDER BY v.date, v.id, l.id`).all(x.from, x.to)
      .map((l) => ({ ...l, debit: S(l.debit), credit: S(l.credit) }));
    const st = db.prepare('SELECT id FROM journal_vouchers WHERE idempotency_key=?').get(settleKey(x.from, x.to)), net = f.output - f.input;
    res.json({ from: x.from, to: x.to, sales_base: S(t.s), output_vat: S(f.output), purchase_base: S(pb), input_vat: S(f.input), payable_or_credit: S(net), carry_credit: S(Math.max(0, -net)),
      settled: !!st, settle_voucher_id: st?.id ?? null, rows });
  });
  r.post('/vat/settle', writer, wrap((req, res) => {
    const b = body(req), x = needRange(b);
    if (!x) return bad(res, 'invalid_range');
    const date = dateOf(b, x.to); if (!date) return bad(res, 'invalid_date');
    const key = settleKey(x.from, x.to);
    if (db.prepare('SELECT 1 FROM journal_vouchers WHERE idempotency_key=?').get(key)) return conflict(res, 'already_settled');
    for (const o of db.prepare("SELECT idempotency_key k, id FROM journal_vouchers WHERE idempotency_key LIKE 'vatsettle:%'").all()) {
      const [, f, t] = o.k.split(':');
      if (f <= x.to && t >= x.from && !db.prepare('SELECT 1 FROM voucher_reversals WHERE original_id=?').get(o.id)) return conflict(res, 'overlap');
    }
    const f = vatFigures(x.from, x.to), amt = Math.min(Math.max(0, f.output), Math.max(0, f.input));
    if (!amt) return conflict(res, 'nothing_to_settle');
    const o = ledger.post(db, { date, description: `تسویه مالیات ارزش افزوده ${x.from} تا ${x.to}`, source: 'vat_settle', ref: `vat:${x.from}:${x.to}`, key, userId: req.user.id,
      lines: [{ account: '2103', debit: amt }, { account: '1106', credit: amt }] });
    audit(req.user, 'accounting.vat.settle', S(o.id), { from: x.from, to: x.to, amount: amt });
    res.status(201).json(vget(o.id));
  }));
  r.post('/vat/pay', writer, wrap((req, res) => {
    const b = body(req), amt = parseToman(b.amount_toman), cs = cashSide(b), date = dateOf(b, ledger.today());
    if (!amt || !date) return bad(res);
    if (cs.error) return bad(res, cs.error);
    if (amt > bal('2103', -1)) return conflict(res, 'exceeds_payable');
    const o = ledger.post(db, { date, description: 'پرداخت مالیات بر ارزش افزوده', source: 'vat_pay', userId: req.user.id,
      lines: [{ account: '2103', debit: amt }, { account: cs.account, credit: amt, detail: cs.tag }] });
    audit(req.user, 'accounting.vat.pay', S(o.id), { amount: amt });
    res.status(201).json(vget(o.id));
  }));
  r.get('/reports/vat-ledger', (req, res) => {
    const x = rangeQ(req, res); if (!x) return;
    const accounts = ['2103', '1106'].map((code) => {
      const a = db.prepare('SELECT * FROM accounts WHERE code=?').get(code), sign = a.nature === 'debit' ? 1 : -1;
      const pre = db.prepare('SELECT COALESCE(SUM(l.debit),0) d, COALESCE(SUM(l.credit),0) c FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE l.account=? AND v.date<?').get(code, x.from);
      let b = sign * (pre.d - pre.c); const opening = b;
      const lines = db.prepare('SELECT v.id voucher, COALESCE(m.number, v.id) number, v.date, v.description, l.debit, l.credit FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id LEFT JOIN voucher_meta m ON m.voucher_id=v.id WHERE l.account=? AND v.date BETWEEN ? AND ? ORDER BY v.date, v.id, l.id').all(code, x.from, x.to)
        .map((l) => { b += sign * (l.debit - l.credit); return { ...l, debit: S(l.debit), credit: S(l.credit), balance: S(b) }; });
      return { account: { code, name: a.name, nature: a.nature }, opening_balance: S(opening), lines, closing_balance: S(b) };
    });
    res.json({ from: x.from, to: x.to, accounts });
  });

  // ================= e-invoice (offline) =================
  const econ = () => Object.fromEntries(ECON_KEYS.map((k) => [k, getSetting(db, k, null) || null]));
  r.get('/einvoice/settings', (req, res) => res.json(econ()));
  r.put('/einvoice/settings', writer, (req, res) => {
    const b = body(req), out = {}, rules = {
      tax_economic_code: [(v) => /^\d{10,14}$/.test(v), 'invalid_economic_code', ascii], tax_memory_id: [(v) => /^[A-Z0-9]{6}$/.test(v), 'invalid_memory_id', (v) => S(v ?? '').trim()],
      tax_postal_code: [(v) => /^\d{10}$/.test(v), 'invalid_postal_code', ascii], tax_branch: [(v) => v.length <= 60, 'invalid_branch', (v) => S(v ?? '').trim()] };
    for (const k of ECON_KEYS) {
      if (b[k] === undefined) continue;
      if (b[k] !== null && typeof b[k] !== 'string' && typeof b[k] !== 'number') return bad(res, rules[k][1]);
      const v = b[k] === null ? '' : rules[k][2](b[k]);
      if (v !== '' && !rules[k][0](v)) return bad(res, rules[k][1]);
      out[k] = v;
    }
    db.transaction(() => { for (const [k, v] of Object.entries(out)) v === '' ? db.prepare('DELETE FROM settings WHERE key=?').run(k) : setSetting(db, k, v); })();
    audit(req.user, 'accounting.einvoice.settings', null, { keys: Object.keys(out) });
    res.json(econ());
  });
  r.get('/einvoice/readiness', (req, res) => {
    const e = econ(), missing = ECON_KEYS.filter((k) => !e[k]);
    missing.push('sstid (شناسه کالا/خدمت هر قلم)', 'official API credentials/certificate (external)');
    res.json({ ready: false, missing, note: 'ارسال مستقیم به سامانه مؤدیان نیاز به گواهی و حافظه مالیاتی ثبت‌شده دارد؛ این بخش خروجی آماده می‌سازد. هیچ صورتحسابی به‌صورت خودکار ارسال نمی‌شود.' });
  });
  function payloadFor(inv, serial) {
    const e = econ(), items = db.prepare("SELECT name, qty, unit_price_toman p FROM invoice_items WHERE invoice_id=? AND status!='cancelled' ORDER BY id").all(inv.id);
    const total = items.reduce((s, i) => s + i.qty * i.p, 0), vat = inv.vat_toman || 0, rate = inv.vat_rate || 0;
    let left = vat;
    const body = items.map((i, k) => {
      const prdis = i.qty * i.p, vam = k === items.length - 1 ? left : (total ? rdiv(vat, prdis, total) : 0);
      left -= vam;
      return { sstid: null, sstt: i.name, am: i.qty, mu: null, fee: i.p, prdis, dis: 0, adis: prdis, vra: rate / 100, vam, tsstam: prdis };
    });
    const cash = db.prepare("SELECT COALESCE(SUM(amount_toman),0) s FROM payments WHERE invoice_id=? AND method='cash'").get(inv.id).s;
    const at = inv.settled_at ? Date.parse(inv.settled_at.replace(' ', 'T') + 'Z') : null;
    return { header: { indatim: at, inty: 2, inp: 1, ins: 1, inno: serial, tins: e.tax_economic_code, tprdis: total, tdis: inv.discount_toman || 0, tadis: inv.payable_toman ?? total, tvam: vat, todam: 0,
      tbill: inv.payable_toman ?? total, setm: 1, cap: cash, insp: (inv.payable_toman ?? total) - cash, tvop: vat, invoice_number: inv.id },
    body, notes: { prices_include_vat: vat > 0 || undefined, missing: ['sstid'] } };
  }
  r.post('/einvoice/build', writer, (req, res) => {
    const x = needRange(body(req)); if (!x) return bad(res, 'invalid_range');
    const invs = db.prepare("SELECT * FROM invoices WHERE status='settled' AND substr(settled_at,1,10) BETWEEN ? AND ? AND id NOT IN (SELECT invoice_id FROM einvoices) ORDER BY id").all(x.from, x.to);
    const skipped = db.prepare("SELECT COUNT(*) n FROM invoices WHERE status='settled' AND substr(settled_at,1,10) BETWEEN ? AND ? AND id IN (SELECT invoice_id FROM einvoices)").get(x.from, x.to).n;
    const ids = db.transaction(() => invs.map((inv) => {
      const serial = (db.prepare('SELECT MAX(serial) m FROM einvoices').get().m || 0) + 1;
      return db.prepare('INSERT INTO einvoices(invoice_id, serial, payload) VALUES (?,?,?)').run(inv.id, serial, JSON.stringify(payloadFor(inv, serial))).lastInsertRowid;
    }))();
    audit(req.user, 'accounting.einvoice.build', null, { from: x.from, to: x.to, created: ids.length });
    res.status(201).json({ created: ids.length, skipped, missing: ['sstid', ...ECON_KEYS.filter((k) => !econ()[k])], ids });
  });
  const ST = ['draft', 'exported', 'sent_manual', 'failed'];
  r.get('/einvoice', (req, res) => {
    const q = req.query, w = [], a = [], pg = page(q), x = optRange(q);
    if (!pg || !x) return bad(res, pg ? 'invalid_date' : 'invalid_page');
    if (q.status !== undefined && q.status !== '') { if (!ST.includes(q.status)) return bad(res, 'invalid_status'); w.push('e.status=?'); a.push(q.status); }
    w.push('substr(i.settled_at,1,10) BETWEEN ? AND ?'); a.push(x.from, x.to);
    const from = `FROM einvoices e JOIN invoices i ON i.id=e.invoice_id WHERE ${w.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) n ${from}`).get(...a).n;
    const rows = db.prepare(`SELECT e.id, e.invoice_id, e.serial, e.status, e.tax_id, e.error, i.payable_toman, i.vat_toman, i.settled_at, e.created_at, e.updated_at ${from} ORDER BY e.serial DESC LIMIT ? OFFSET ?`).all(...a, pg.size, (pg.page - 1) * pg.size)
      .map(({ payable_toman, vat_toman, ...e }) => ({ ...e, total_toman: S(payable_toman ?? 0), vat_toman: vat_toman == null ? null : S(vat_toman) }));
    res.json({ rows, total, page: pg.page, size: pg.size });
  });
  r.get('/einvoice/export', writer, (req, res) => {
    const x = optRange(req.query); if (!x) return bad(res, 'invalid_date');
    const st = req.query.status;
    if (st !== undefined && st !== '' && !ST.includes(st)) return bad(res, 'invalid_status');
    const rows = db.prepare(`SELECT e.* FROM einvoices e JOIN invoices i ON i.id=e.invoice_id WHERE substr(i.settled_at,1,10) BETWEEN ? AND ? ${st ? 'AND e.status=?' : ''} ORDER BY e.serial`).all(x.from, x.to, ...(st ? [st] : []));
    if (!rows.length) return nf(res);
    const e = econ();
    const mk = db.prepare("UPDATE einvoices SET status='exported', updated_at=CURRENT_TIMESTAMP WHERE status='draft' AND id=?");
    db.transaction(() => rows.forEach((q) => mk.run(q.id)))();
    audit(req.user, 'accounting.einvoice.export', null, { from: x.from, to: x.to, count: rows.length });
    const invoices = rows.map((q) => { const p = JSON.parse(q.payload); p.header.tins = e.tax_economic_code; p.header.serial = q.serial; return p; });
    res.set('Content-Disposition', `attachment; filename="einvoices-${x.from === '0000-01-01' ? 'all' : x.from}-${x.to === '9999-12-31' ? 'all' : x.to}.json"`);
    res.json({ meta: { generated_at: new Date().toISOString(), transmitted: false, note: 'Offline export only. Not submitted to Moodian; requires sstid, certificate and tax memory registration.', seller: e, count: invoices.length }, invoices });
  });
  const einView = (id) => { const e = db.prepare('SELECT * FROM einvoices WHERE id=?').get(id); return e && { id: e.id, invoice_id: e.invoice_id, serial: e.serial, status: e.status, tax_id: e.tax_id, error: e.error, created_at: e.created_at, updated_at: e.updated_at, payload: JSON.parse(e.payload) }; };
  r.get('/einvoice/:id', (req, res) => { const v = pid(req.params.id) && einView(Number(req.params.id)); v ? res.json(v) : nf(res); });
  r.put('/einvoice/:id', writer, (req, res) => {
    const id = pid(req.params.id), e = id && db.prepare('SELECT * FROM einvoices WHERE id=?').get(id);
    if (!e) return nf(res);
    const b = body(req);
    if (!ST.includes(b.status)) return bad(res, 'invalid_status');
    if (e.status === 'sent_manual') return conflict(res, 'already_sent_manual');
    let tax = e.tax_id;
    if (b.status === 'sent_manual') {
      if (b.tax_id == null || b.tax_id === '') return bad(res, 'tax_id_required');
      tax = ascii(b.tax_id); if (!/^[A-Za-z0-9]{6,30}$/.test(tax)) return bad(res, 'invalid_tax_id');
    }
    const err = b.error == null ? null : str(b.error, 300);
    if (b.error != null && !err) return bad(res);
    db.prepare('UPDATE einvoices SET status=?, tax_id=?, error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(b.status, tax, b.status === 'failed' ? err : null, id);
    audit(req.user, 'accounting.einvoice.update', S(id), { status: b.status });
    res.json(einView(id));
  });

  // ================= payroll =================
  const empOut = (e) => ({ id: e.id, name: e.name, national_id: e.national_id, position: e.position, hire_date: e.hire_date, base_daily_toman: S(e.base_daily_toman), married: !!e.married, children: e.children, insured: !!e.insured, active: !!e.active, bank_account: e.bank_account, created_at: e.created_at });
  const flag = (v) => (v === true || v === 1 ? 1 : v === false || v === 0 ? 0 : null);
  // returns normalized columns for employee body (partial when cur given) or null
  function empFields(b, cur) {
    const o = cur ? { ...cur } : { name: null, national_id: null, position: null, hire_date: null, base_daily_toman: 0, married: 0, children: 0, insured: 1, active: 1, bank_account: null };
    const opt = (k, max) => { if (b[k] === undefined) return true; if (b[k] === null) { o[k] = null; return true; } const v = str(b[k], max); if (!v) return false; o[k] = v; return true; };
    if (b.name !== undefined || !cur) { const n = str(b.name, 100); if (!n) return null; o.name = n; }
    if (!opt('position', 80) || !opt('bank_account', 40)) return null;
    if (b.national_id !== undefined) { if (b.national_id === null) o.national_id = null; else { const n = ascii(b.national_id); if (!/^\d{10}$/.test(n)) return null; o.national_id = n; } }
    if (b.hire_date !== undefined) { if (b.hire_date === null) o.hire_date = null; else if (ledger.isDate(b.hire_date)) o.hire_date = b.hire_date; else return null; }
    if (b.base_daily_toman !== undefined) { const n = parseToman(b.base_daily_toman); if (n === null) return null; o.base_daily_toman = n; }
    for (const k of ['married', 'insured', 'active']) if (b[k] !== undefined) { const f = flag(b[k]); if (f === null) return null; o[k] = f; }
    if (b.children !== undefined) { if (!Number.isInteger(b.children) || b.children < 0 || b.children > 20) return null; o.children = b.children; }
    return o;
  }
  r.get('/payroll/employees', (req, res) => res.json(db.prepare(`SELECT * FROM employees ${req.query.active === '1' ? 'WHERE active=1' : ''} ORDER BY active DESC, name, id`).all().map(empOut)));
  r.post('/payroll/employees', writer, (req, res) => {
    const o = empFields(body(req)); if (!o) return bad(res);
    const id = db.prepare('INSERT INTO employees(name, national_id, position, hire_date, base_daily_toman, married, children, insured, active, bank_account) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(o.name, o.national_id, o.position, o.hire_date, o.base_daily_toman, o.married, o.children, o.insured, o.active, o.bank_account).lastInsertRowid;
    audit(req.user, 'accounting.employee.create', S(id), { name: o.name });
    res.status(201).json(empOut(db.prepare('SELECT * FROM employees WHERE id=?').get(id)));
  });
  r.put('/payroll/employees/:id', writer, (req, res) => {
    const id = pid(req.params.id), cur = id && db.prepare('SELECT * FROM employees WHERE id=?').get(id);
    if (!cur) return nf(res);
    const o = empFields(body(req), cur); if (!o) return bad(res);
    db.prepare('UPDATE employees SET name=?, national_id=?, position=?, hire_date=?, base_daily_toman=?, married=?, children=?, insured=?, active=?, bank_account=? WHERE id=?')
      .run(o.name, o.national_id, o.position, o.hire_date, o.base_daily_toman, o.married, o.children, o.insured, o.active, o.bank_account, id);
    audit(req.user, 'accounting.employee.update', S(id));
    res.json(empOut(db.prepare('SELECT * FROM employees WHERE id=?').get(id)));
  });
  r.delete('/payroll/employees/:id', writer, (req, res) => {
    const id = pid(req.params.id), cur = id && db.prepare('SELECT 1 FROM employees WHERE id=?').get(id);
    if (!cur) return nf(res);
    if (db.prepare('SELECT 1 FROM payslips WHERE employee_id=?').get(id)) return conflict(res, 'has_payslips');
    db.prepare('DELETE FROM employees WHERE id=?').run(id);
    audit(req.user, 'accounting.employee.delete', S(id));
    res.json({ ok: true });
  });

  const parOut = (p) => ({ year: p.year, ...Object.fromEntries(MONEY.map((k) => [k, S(p[k])])), ...Object.fromEntries(Object.keys(SMALL).map((k) => [k, p[k]])),
    tax_brackets: JSON.parse(p.tax_brackets).map(([u, pc]) => [u == null ? null : S(u), pc]) });
  r.get('/payroll/params', (req, res) => res.json(db.prepare('SELECT * FROM payroll_params ORDER BY year DESC').all().map(parOut)));
  r.get('/payroll/params/:year', (req, res) => { const p = db.prepare('SELECT * FROM payroll_params WHERE year=?').get(req.params.year); p ? res.json(parOut(p)) : nf(res); });
  r.put('/payroll/params/:year', writer, (req, res) => {
    const year = req.params.year;
    if (!/^1[3-5]\d{2}$/.test(year)) return bad(res, 'invalid_year');
    const b = body(req), cur = db.prepare('SELECT * FROM payroll_params WHERE year=?').get(year) || db.prepare('SELECT * FROM payroll_params ORDER BY year DESC LIMIT 1').get();
    if (!cur) return bad(res);
    const o = { ...cur, year };
    for (const k of MONEY) if (b[k] !== undefined) { const n = parseToman(b[k]); if (n === null) return bad(res); o[k] = n; }
    for (const [k, [lo, hi]] of Object.entries(SMALL)) if (b[k] !== undefined) { if (!Number.isInteger(b[k]) || b[k] < lo || b[k] > hi) return bad(res); o[k] = b[k]; }
    if (!o.min_daily_toman) return bad(res);
    if (b.tax_brackets !== undefined) {
      const br = b.tax_brackets;
      if (!Array.isArray(br) || !br.length || br.length > 20) return bad(res, 'invalid_brackets');
      let prev = 0; const norm = [];
      for (let i = 0; i < br.length; i++) {
        const [u, pc] = Array.isArray(br[i]) ? br[i] : [];
        const last = i === br.length - 1, up = u == null ? null : parseToman(u);
        if (!Number.isInteger(pc) || pc < 0 || pc > 100 || (last ? up !== null : up === null || up <= prev)) return bad(res, 'invalid_brackets');
        if (up !== null) prev = up;
        norm.push([up, pc]);
      }
      o.tax_brackets = JSON.stringify(norm);
    }
    db.prepare(`INSERT INTO payroll_params(year, ${MONEY.join(',')}, ${Object.keys(SMALL).join(',')}, tax_brackets) VALUES (?,${[...MONEY, ...Object.keys(SMALL)].map(() => '?').join(',')},?)
      ON CONFLICT(year) DO UPDATE SET ${[...MONEY, ...Object.keys(SMALL), 'tax_brackets'].map((k) => `${k}=excluded.${k}`).join(',')}`).run(year, ...MONEY.map((k) => o[k]), ...Object.keys(SMALL).map((k) => o[k]), o.tax_brackets);
    audit(req.user, 'accounting.payroll.params', year, { keys: Object.keys(b) });
    res.json(parOut(db.prepare('SELECT * FROM payroll_params WHERE year=?').get(year)));
  });

  // Pure calculation (exported for hand-verified tests). All ints; rdiv = round half up.
  function calc(emp, p, { days, overtime_toman = 0, bonus_toman = 0, other_deduction_toman = 0 }, period) {
    const daily = emp.base_daily_toman || p.min_daily_toman, pr = (m) => rdiv(m, days, 30); // monthly allowances prorated by days/30
    const base = daily * days, housing = pr(p.housing), bon = pr(p.bon), marriage = emp.married ? pr(p.marriage) : 0;
    const child = emp.children * pr(p.child_days_factor * p.min_daily_toman);
    let years = 0;
    if (emp.hire_date) { const [y, m] = period.split('-').map(Number), [hy, hm, hd] = emp.hire_date.split('-').map(Number); years = Math.max(0, y - hy - ((m < hm || (m === hm && lastDay(period) < `${period}-${S(hd).padStart(2, '0')}`)) ? 1 : 0)); }
    const seniority = p.seniority_daily * days * years;
    const gross = base + housing + bon + marriage + child + seniority + overtime_toman + bonus_toman;
    const cap = p.insurance_cap_days * p.min_daily_toman * days;
    const insurable = emp.insured ? Math.min(base + housing + bon + marriage + seniority + overtime_toman, cap) : 0;
    const worker_ins = rdiv(insurable, p.worker_ins_pct, 100), employer_ins = rdiv(insurable, p.employer_ins_pct, 100), unemployment = rdiv(insurable, p.unemployment_pct, 100);
    const taxable = Math.max(0, gross - worker_ins);
    let tax = 0, prev = 0;
    for (const [up, pc] of JSON.parse(p.tax_brackets)) {
      const top = up == null ? taxable : Math.min(taxable, up);
      if (top > prev) tax += rdiv(top - prev, pc, 100);
      if (up == null || taxable <= up) break;
      prev = up;
    }
    return { days, daily_toman: daily, base, housing, bon, marriage, child, seniority, overtime_toman, bonus_toman, other_deduction_toman, gross, insurable, worker_ins, employer_ins, unemployment, taxable, tax, net: gross - worker_ins - tax - other_deduction_toman };
  }
  const PS_MONEY = ['daily_toman', 'base', 'housing', 'bon', 'marriage', 'child', 'seniority', 'overtime_toman', 'bonus_toman', 'other_deduction_toman', 'gross', 'insurable', 'worker_ins', 'employer_ins', 'unemployment', 'taxable', 'tax', 'net'];
  const psOut = (s) => ({ id: s.id, employee_id: s.employee_id, employee_name: s.employee_name, period: s.period, jalali_year: s.jalali_year, days: s.days, overtime_hours: s.overtime_hours,
    ...Object.fromEntries(PS_MONEY.map((k) => [k, S(s[k])])), voucher_id: s.voucher_id, status: s.status });
  const PS_SQL = 'SELECT s.*, e.name employee_name FROM payslips s JOIN employees e ON e.id=s.employee_id';
  const totalsOf = (rows) => Object.fromEntries(['gross', 'worker_ins', 'employer_ins', 'unemployment', 'tax', 'net', 'other_deduction_toman'].map((k) => [k === 'other_deduction_toman' ? 'other_deduction' : k, S(rows.reduce((s, x) => s + x[k], 0))]));

  r.post('/payroll/run', writer, (req, res) => {
    const b = body(req);
    if (!isPeriod(b.period)) return bad(res, 'invalid_period');
    const [py, pm] = b.period.split('-').map(Number), year = b.year === undefined ? S(toJalali(py, pm, 15)[0]) : b.year;
    if (typeof year !== 'string') return bad(res);
    const p = db.prepare('SELECT * FROM payroll_params WHERE year=?').get(year);
    if (!p) return conflict(res, 'no_params');
    if (db.prepare("SELECT 1 FROM payslips WHERE period=? AND status!='draft'").get(b.period)) return conflict(res, 'period_approved');
    let emps;
    if (b.employees !== undefined) {
      if (!Array.isArray(b.employees) || b.employees.length > 1000 || !b.employees.every((x) => Number.isSafeInteger(x) && x > 0)) return bad(res);
      emps = [...new Set(b.employees)].map((i) => db.prepare('SELECT * FROM employees WHERE id=? AND active=1').get(i));
      if (emps.some((e) => !e)) return bad(res);
    } else emps = db.prepare('SELECT * FROM employees WHERE active=1 ORDER BY id').all();
    if (!emps.length) return bad(res, 'no_employees');
    const ov = b.overrides === undefined ? {} : b.overrides;
    if (!ov || typeof ov !== 'object' || Array.isArray(ov)) return bad(res, 'invalid_overrides');
    const input = new Map();
    for (const e of emps) {
      const o = Object.hasOwn(ov, e.id) ? ov[e.id] : {};
      if (!o || typeof o !== 'object' || Array.isArray(o)) return bad(res, 'invalid_overrides');
      const days = o.days === undefined ? 30 : o.days;
      if (!Number.isInteger(days) || days < 0 || days > 31) return bad(res, 'invalid_overrides');
      const f = { days }, hrs = o.overtime_hours === undefined ? 0 : o.overtime_hours;
      if (!Number.isInteger(hrs) || hrs < 0 || hrs > 744) return bad(res, 'invalid_overrides');
      for (const k of ['overtime_toman', 'bonus_toman', 'other_deduction_toman']) { if (o[k] === undefined) { f[k] = 0; continue; } const n = parseToman(o[k]); if (n === null) return bad(res, 'invalid_overrides'); f[k] = n; }
      const c = calc(e, p, f, b.period);
      if (c.net < 0) return bad(res, 'negative_net');
      if (!Object.values(c).every(Number.isSafeInteger)) return bad(res, 'amount_too_large');
      input.set(e.id, { ...c, overtime_hours: hrs });
    }
    const ids = emps.map((e) => e.id);
    const out = db.transaction(() => {
      db.prepare(`DELETE FROM payslips WHERE period=? AND status='draft' ${b.employees !== undefined ? `AND employee_id IN (${ids.map(() => '?').join(',')})` : ''}`).run(b.period, ...(b.employees !== undefined ? ids : []));
      const ins = db.prepare(`INSERT INTO payslips(employee_id, period, jalali_year, days, daily_toman, base, housing, bon, marriage, child, seniority, overtime_hours, overtime_toman, bonus_toman, other_deduction_toman, gross, insurable, worker_ins, employer_ins, unemployment, taxable, tax, net)
        VALUES (@employee_id,@period,@jalali_year,@days,@daily_toman,@base,@housing,@bon,@marriage,@child,@seniority,@overtime_hours,@overtime_toman,@bonus_toman,@other_deduction_toman,@gross,@insurable,@worker_ins,@employer_ins,@unemployment,@taxable,@tax,@net)`);
      return ids.map((id) => ins.run({ employee_id: id, period: b.period, jalali_year: year, ...input.get(id) }).lastInsertRowid);
    })();
    const slips = out.map((i) => db.prepare(`${PS_SQL} WHERE s.id=?`).get(i));
    audit(req.user, 'accounting.payroll.run', b.period, { count: slips.length, year });
    res.status(201).json({ period: b.period, year, count: slips.length, payslips: slips.map(psOut), totals: totalsOf(slips) });
  });
  r.get('/payroll/payslips', (req, res) => {
    const q = req.query, w = [], a = [];
    if (q.period !== undefined && q.period !== '') { if (!isPeriod(q.period)) return bad(res, 'invalid_period'); w.push('s.period=?'); a.push(q.period); }
    if (q.status !== undefined && q.status !== '') { if (!['draft', 'approved', 'paid'].includes(q.status)) return bad(res, 'invalid_status'); w.push('s.status=?'); a.push(q.status); }
    if (q.employee_id !== undefined && q.employee_id !== '') { if (!pid(q.employee_id)) return bad(res); w.push('s.employee_id=?'); a.push(Number(q.employee_id)); }
    res.json(db.prepare(`${PS_SQL} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY s.period DESC, e.name, s.id`).all(...a).map(psOut));
  });
  r.get('/payroll/payslips/:id', (req, res) => {
    const id = pid(req.params.id), s = id && db.prepare(`${PS_SQL} WHERE s.id=?`).get(id);
    if (!s) return nf(res);
    res.json({ ...psOut(s), employee: empOut(db.prepare('SELECT * FROM employees WHERE id=?').get(s.employee_id)), params: (() => { const p = db.prepare('SELECT * FROM payroll_params WHERE year=?').get(s.jalali_year); return p ? parOut(p) : null; })() });
  });
  const periodSlips = (period, statuses) => db.prepare(`${PS_SQL} WHERE s.period=? AND s.status IN (${statuses.map(() => '?').join(',')}) ORDER BY s.employee_id`).all(period, ...statuses);
  const sum = (rows, k) => rows.reduce((s, x) => s + x[k], 0);

  r.post('/payroll/approve', writer, wrap((req, res) => {
    const b = body(req);
    if (!isPeriod(b.period)) return bad(res, 'invalid_period');
    const date = dateOf(b, lastDay(b.period)); if (!date) return bad(res, 'invalid_date');
    const rows = periodSlips(b.period, ['draft']);
    if (!rows.length) return conflict(res, db.prepare('SELECT 1 FROM payslips WHERE period=?').get(b.period) ? 'already_approved' : 'nothing_to_approve');
    const ins = sum(rows, 'worker_ins') + sum(rows, 'employer_ins') + sum(rows, 'unemployment'), emp = sum(rows, 'employer_ins') + sum(rows, 'unemployment');
    const lines = []; // zero-valued lines are invalid vouchers (all-zero payslips would make approve fail with 400 forever)
    if (sum(rows, 'gross') - sum(rows, 'other_deduction_toman') > 0) lines.push({ account: '6106', debit: sum(rows, 'gross') - sum(rows, 'other_deduction_toman') });
    if (emp) lines.push({ account: '6110', debit: emp });
    rows.filter((x) => x.net > 0).forEach((x) => lines.push({ account: '2107', credit: x.net, detail: `emp:${x.employee_id}` }));
    if (ins) lines.push({ account: '2105', credit: ins });
    if (sum(rows, 'tax')) lines.push({ account: '2106', credit: sum(rows, 'tax') });
    const out = db.transaction(() => {
      const o = lines.length ? ledger.post(db, { date, description: `سند حقوق و دستمزد ${b.period}`, lines, source: 'payroll', ref: `payroll:${b.period}`, key: `payroll:${b.period}`, userId: req.user.id }) : { id: null, replay: false };
      if (o.replay) return null;
      db.prepare("UPDATE payslips SET status='approved', voucher_id=? WHERE period=? AND status='draft'").run(o.id, b.period);
      return o;
    })();
    if (!out) return conflict(res, 'already_approved');
    audit(req.user, 'accounting.payroll.approve', b.period, { voucher: out.id, count: rows.length });
    res.status(201).json({ period: b.period, voucher: out.id ? vget(out.id) : null, count: rows.length, totals: totalsOf(rows) });
  }));
  r.post('/payroll/pay', writer, wrap((req, res) => {
    const b = body(req);
    if (!isPeriod(b.period)) return bad(res, 'invalid_period');
    const cs = cashSide(b), date = dateOf(b, ledger.today());
    if (cs.error) return bad(res, cs.error);
    if (!date) return bad(res, 'invalid_date');
    const rows = periodSlips(b.period, ['approved']);
    if (!rows.length) return conflict(res, periodSlips(b.period, ['paid']).length ? 'already_paid' : 'not_approved');
    const total = sum(rows, 'net');
    const lines = rows.filter((x) => x.net > 0).map((x) => ({ account: '2107', debit: x.net, detail: `emp:${x.employee_id}` }));
    const o = db.transaction(() => {
      const v = total > 0 ? ledger.post(db, { date, description: `پرداخت حقوق ${b.period}`, source: 'payroll_pay', ref: `payroll:${b.period}`, key: `payroll_pay:${b.period}`, userId: req.user.id,
        lines: [...lines, { account: cs.account, credit: total, detail: cs.tag }] }) : { id: null };
      db.prepare("UPDATE payslips SET status='paid' WHERE period=? AND status='approved'").run(b.period);
      return v;
    })();
    audit(req.user, 'accounting.payroll.pay', b.period, { voucher: o.id, total });
    res.status(201).json(o.id ? vget(o.id) : { id: null, lines: [] });
  }));
  r.post('/payroll/remit', writer, wrap((req, res) => {
    const b = body(req);
    if (!isPeriod(b.period) || !['insurance', 'tax'].includes(b.kind)) return bad(res);
    const cs = cashSide(b), date = dateOf(b, ledger.today());
    if (cs.error) return bad(res, cs.error);
    if (!date) return bad(res, 'invalid_date');
    const rows = periodSlips(b.period, ['approved', 'paid']);
    if (!rows.length) return conflict(res, 'not_approved');
    const key = `payroll_remit:${b.period}:${b.kind}`;
    if (db.prepare('SELECT 1 FROM journal_vouchers WHERE idempotency_key=?').get(key)) return conflict(res, 'already_remitted');
    const amt = b.kind === 'tax' ? sum(rows, 'tax') : sum(rows, 'worker_ins') + sum(rows, 'employer_ins') + sum(rows, 'unemployment');
    if (!amt) return conflict(res, 'nothing_to_remit');
    const o = ledger.post(db, { date, description: `${b.kind === 'tax' ? 'پرداخت مالیات حقوق' : 'پرداخت حق بیمه'} ${b.period}`, source: 'payroll_remit', ref: `payroll:${b.period}`, key, userId: req.user.id,
      lines: [{ account: b.kind === 'tax' ? '2106' : '2105', debit: amt }, { account: cs.account, credit: amt, detail: cs.tag }] });
    audit(req.user, 'accounting.payroll.remit', b.period, { kind: b.kind, amount: amt });
    res.status(201).json(vget(o.id));
  }));
  r.get('/payroll/summary', (req, res) => {
    const x = optRange(req.query); if (!x) return bad(res, 'invalid_date');
    const rows = db.prepare(`${PS_SQL} WHERE s.period BETWEEN ? AND ? ORDER BY s.period`).all(x.from.slice(0, 7), x.to.slice(0, 7));
    const by = new Map();
    rows.forEach((s) => by.set(s.period, [...(by.get(s.period) || []), s]));
    const has = (k) => !!db.prepare('SELECT 1 FROM journal_vouchers WHERE idempotency_key=?').get(k);
    res.json({ from: x.from, to: x.to, count: rows.length, totals: totalsOf(rows),
      by_period: [...by.entries()].map(([period, ss]) => ({ period, count: ss.length, status: ss.every((s) => s.status === 'paid') ? 'paid' : ss.some((s) => s.status !== 'draft') ? 'approved' : 'draft',
        gross: S(sum(ss, 'gross')), net: S(sum(ss, 'net')), tax: S(sum(ss, 'tax')), insurance: S(sum(ss, 'worker_ins') + sum(ss, 'employer_ins') + sum(ss, 'unemployment')),
        insurance_remitted: has(`payroll_remit:${period}:insurance`), tax_remitted: has(`payroll_remit:${period}:tax`) })),
      payable: { salary: S(bal('2107', -1)), insurance: S(bal('2105', -1)), tax: S(bal('2106', -1)) } });
  });

  // ================= petty cash settlement =================
  r.post('/treasury/petty/settle', writer, wrap((req, res) => {
    const b = body(req), tid = pid(b.treasury_id), t = tid && db.prepare("SELECT * FROM bank_accounts WHERE id=? AND kind='cash' AND active=1").get(tid), date = dateOf(b, ledger.today());
    if (!t || !date || !Array.isArray(b.lines) || !b.lines.length || b.lines.length > 50) return bad(res, t ? 'invalid' : 'invalid_treasury');
    let total = 0; const lines = [];
    for (const l of b.lines) {
      const acc = ascii(l?.account), amt = parseToman(l?.amount_toman ?? l?.amount);
      if (!amt || !/^6\d{3}$/.test(acc) || !db.prepare('SELECT 1 FROM accounts WHERE code=? AND level=3 AND active=1').get(acc) || (l.description != null && !str(l.description, 100))) return bad(res);
      total += amt; lines.push({ account: acc, debit: amt, detail: null });
    }
    lines.push({ account: '1101', credit: total, detail: `cashbox:${t.id}` });
    const desc = b.description == null ? `تسویه تنخواه ${t.name}` : str(b.description, 200);
    if (!desc) return bad(res, 'invalid_description');
    const o = ledger.post(db, { date, description: desc, lines, source: 'petty', userId: req.user.id });
    audit(req.user, 'accounting.petty.settle', S(o.id), { treasury: t.id, total });
    res.status(201).json(vget(o.id));
  }));

  return r;
}
module.exports = { accounting3 };
