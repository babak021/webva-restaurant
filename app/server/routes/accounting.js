const express = require('express');
const ledger = require('../ledger');
const fin = require('../fin');
const { accounting2 } = require('./accounting2');
const { accounting3 } = require('./accounting3');
const { parseToman, str } = require('../util');
const { idOf } = require('../lib');

const FA = '۰۱۲۳۴۵۶۷۸۹';
const asciiDigits = (s) => String(s ?? '').replace(/[۰-۹]/g, (c) => FA.indexOf(c)).replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c));
const S = String;

function accountingRouter(db, audit) {
  const r = express.Router();
  const wrap = (fn) => (req, res) => {
    try { fn(req, res); } catch (e) { if (e instanceof ledger.AcctError) return res.status(e.status).json({ error: e.code }); throw e; }
  };
  const writer = (req, res, next) => (['admin', 'manager', 'accountant'].includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));

  r.use(accounting3(db, audit)); // tax / payroll / e-invoice (disjoint paths)
  r.use(accounting2(db, audit)); // v2 routes first: they refine /reports/trial-balance and own /vouchers/search|finalize

  // optional treasury account: must exist, be active and match the cash/bank choice; adds its detail tag to the cash/bank line
  const treasury = (b, kind) => {
    if (b.treasury_id == null) return { tag: null };
    const t = Number.isSafeInteger(b.treasury_id) && db.prepare('SELECT * FROM bank_accounts WHERE id=? AND active=1').get(b.treasury_id);
    return t && t.kind === kind ? { tag: `${kind === 'bank' ? 'bank' : 'cashbox'}:${t.id}` } : { error: true };
  };

  r.get('/ping', (req, res) => res.json({ ok: true, module: 'accounting' }));

  // ---- chart of accounts
  r.get('/accounts', (req, res) => res.json(db.prepare('SELECT * FROM accounts WHERE active=1 ORDER BY code').all()));
  r.post('/accounts', writer, (req, res) => {
    const code = asciiDigits(req.body?.code), name = str(req.body?.name, 100);
    if (!/^\d{4}$/.test(code) || !name || !db.prepare('SELECT 1 FROM accounts WHERE code=? AND level=2').get(code.slice(0, 2))) return res.status(400).json({ error: 'invalid' });
    if (db.prepare('SELECT 1 FROM accounts WHERE code=?').get(code)) return res.status(409).json({ error: 'exists' });
    const nature = db.prepare('SELECT nature FROM accounts WHERE code=?').get(code[0]).nature;
    db.prepare('INSERT INTO accounts(code, name, level, parent, nature) VALUES (?,?,3,?,?)').run(code, name, code.slice(0, 2), nature);
    audit(req.user, 'accounting.account.create', code);
    res.status(201).json({ code, name, level: 3, parent: code.slice(0, 2), nature });
  });

  // ---- vouchers
  r.post('/vouchers', writer, wrap((req, res) => {
    const b = req.body || {};
    if (b.status != null && !['temporary', 'permanent'].includes(b.status)) return res.status(400).json({ error: 'invalid_status' });
    const out = ledger.post(db, { date: b.date, description: b.description, lines: b.lines, source: 'manual', status: b.status || null, key: str(b.idempotency_key, 80) && 'manual:' + str(b.idempotency_key, 80), userId: req.user.id }); // namespaced: a client key must never collide with system keys (sale:N, payroll:P, closing:N ...)
    if (!out.replay) audit(req.user, 'accounting.voucher.create', S(out.id));
    res.status(out.replay ? 200 : 201).json(ledger.voucherView(db, out.id));
  }));
  r.get('/vouchers', (req, res) => res.json(db.prepare('SELECT id FROM journal_vouchers ORDER BY id DESC LIMIT 200').all().map((v) => ledger.voucherView(db, v.id))));
  r.get('/vouchers/:id', (req, res) => { const v = ledger.voucherView(db, req.params.id); v ? res.json(v) : res.status(404).json({ error: 'not_found' }); });
  r.post('/vouchers/:id/reverse', writer, wrap((req, res) => {
    const reason = str(req.body?.reason, 200);
    if (!reason) return res.status(400).json({ error: 'reason_required' });
    const out = ledger.reverse(db, idOf(req.params.id), reason, req.user.id);
    audit(req.user, 'accounting.voucher.reverse', req.params.id, { reason });
    res.status(201).json(ledger.voucherView(db, out.id));
  }));

  // ---- cash flows
  const cashAcc = (v) => ({ cash: '1101', bank: '1102' }[v]);
  r.post('/payments', writer, wrap((req, res) => {
    const amt = parseToman(req.body?.amount_toman), from = cashAcc(req.body?.from), sid = idOf(req.body?.supplier_id);
    // integer id only: '1.0' / objects would split the party detail or crash the bind
    if (!amt || !from || !sid || !db.prepare('SELECT 1 FROM suppliers WHERE id=?').get(sid)) return res.status(400).json({ error: 'invalid' });
    const tr = treasury(req.body, req.body.from === 'bank' ? 'bank' : 'cash'); if (tr.error) return res.status(400).json({ error: 'invalid_treasury' });
    const o = ledger.post(db, { description: `پرداخت به تأمین‌کننده ${sid}`, source: 'payment', userId: req.user.id,
      lines: [{ account: '2101', debit: amt, detail: `supplier:${sid}` }, { account: from, credit: amt, detail: tr.tag }] });
    audit(req.user, 'accounting.payment.create', S(o.id), { amount: amt });
    res.status(201).json(ledger.voucherView(db, o.id));
  }));
  r.post('/receipts', writer, wrap((req, res) => {
    const amt = parseToman(req.body?.amount_toman), to = cashAcc(req.body?.to), cid = idOf(req.body?.customer_id);
    if (!amt || !to || !cid) return res.status(400).json({ error: 'invalid' });
    const tr = treasury(req.body, req.body.to === 'bank' ? 'bank' : 'cash'); if (tr.error) return res.status(400).json({ error: 'invalid_treasury' });
    const o = ledger.post(db, { description: `دریافت از مشتری ${cid}`, source: 'receipt', userId: req.user.id,
      lines: [{ account: to, debit: amt, detail: tr.tag }, { account: '1103', credit: amt, detail: `customer:${cid}` }] });
    audit(req.user, 'accounting.receipt.create', S(o.id), { amount: amt });
    res.status(201).json(ledger.voucherView(db, o.id));
  }));
  r.post('/expenses', writer, wrap((req, res) => {
    const amt = parseToman(req.body?.amount_toman), acc = asciiDigits(req.body?.account);
    const paid = { cash: '1101', bank: '1102', credit: '2101' }[req.body?.paid_with];
    if (!amt || !paid || !/^6\d{3}$/.test(acc) || !db.prepare('SELECT 1 FROM accounts WHERE code=? AND level=3').get(acc)) return res.status(400).json({ error: 'invalid' });
    const tr = req.body.paid_with === 'credit' && req.body.treasury_id != null ? { error: true } : treasury(req.body, req.body.paid_with === 'bank' ? 'bank' : 'cash');
    if (tr.error) return res.status(400).json({ error: 'invalid_treasury' });
    const o = ledger.post(db, { description: str(req.body?.description, 200) || 'هزینه', source: 'expense', userId: req.user.id,
      lines: [{ account: acc, debit: amt }, { account: paid, credit: amt, detail: tr.tag }] });
    audit(req.user, 'accounting.expense.create', S(o.id), { amount: amt });
    res.status(201).json(ledger.voucherView(db, o.id));
  }));

  // ---- reports (all derived from journal lines; closing entries optionally excluded for P&L)
  const range = (q) => ({ from: ledger.isDate(q.from) ? q.from : '0000-01-01', to: ledger.isDate(q.to) ? q.to : '9999-12-31' });
  const agg = (...a) => fin.agg(db, ...a);
  r.get('/reports/trial-balance', (req, res) => {
    const { from, to } = range(req.query);
    const rows = agg(from, to).map((x) => ({ code: x.code, name: x.name, turnover_debit: S(x.d), turnover_credit: S(x.c),
      balance_debit: S(Math.max(0, x.d - x.c)), balance_credit: S(Math.max(0, x.c - x.d)) }));
    const t = (k) => S(rows.reduce((s, x) => s + Number(x[k]), 0));
    res.json({ rows, totals: { turnover_debit: t('turnover_debit'), turnover_credit: t('turnover_credit'), balance_debit: t('balance_debit'), balance_credit: t('balance_credit') } });
  });
  const net = fin.net;
  const income = (from, to) => fin.income(db, from, to);
  r.get('/reports/income-statement', (req, res) => {
    const { from, to } = range(req.query), i = income(from, to);
    res.json({ from, to, net_sales_toman: S(i.net_sales), other_income_toman: S(i.other_income), cogs_toman: S(i.cogs), gross_profit_toman: S(i.gross),
      expenses_toman: S(i.expenses), net_profit_toman: S(i.net),
      expense_breakdown: agg(from, to, { skipClosing: true }).filter((x) => x.code[0] === '6').map((x) => ({ code: x.code, name: x.name, amount_toman: S(x.d - x.c) })) });
  });
  r.get('/reports/balance-sheet', (req, res) => {
    const to = ledger.isDate(req.query.to) ? req.query.to : '9999-12-31';
    const rows = agg('0000-01-01', to);
    const assets = net(rows, (x) => x.code[0] === '1', 'debit'), liab = net(rows, (x) => x.code[0] === '2', 'credit'), eq = net(rows, (x) => x.code[0] === '3', 'credit');
    const profit = net(rows, (x) => '456'.includes(x.code[0]), 'credit'); // revenue(+) minus cogs/expenses; closing entries already zeroed closed periods
    res.json({ to, assets_toman: S(assets), liabilities_toman: S(liab), equity_toman: S(eq), net_profit_toman: S(profit), balanced: assets === liab + eq + profit });
  });
  r.get('/reports/ledger/:code', (req, res) => {
    const a = db.prepare('SELECT * FROM accounts WHERE code=? AND level=3').get(req.params.code);
    if (!a) return res.status(404).json({ error: 'not_found' });
    const { from, to } = range(req.query);
    // running balance carries everything before `from`, otherwise a filtered ledger shows a wrong balance column
    const pre = db.prepare('SELECT COALESCE(SUM(l.debit),0) d, COALESCE(SUM(l.credit),0) c FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE l.account=? AND v.date < ?').get(a.code, from);
    let bal = a.nature === 'debit' ? pre.d - pre.c : pre.c - pre.d;
    const opening = bal;
    const lines = db.prepare(`SELECT v.id voucher, v.date, v.description, l.debit, l.credit, l.detail FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id
      WHERE l.account=? AND v.date BETWEEN ? AND ? ORDER BY v.date, v.id, l.id`).all(a.code, from, to).map((l) => {
      bal += a.nature === 'debit' ? l.debit - l.credit : l.credit - l.debit;
      return { voucher: l.voucher, date: l.date, description: l.description, debit: S(l.debit), credit: S(l.credit), detail: l.detail, balance: S(bal) };
    });
    res.json({ account: { code: a.code, name: a.name, nature: a.nature }, opening_balance: S(opening), lines });
  });
  r.get('/reports/journal', (req, res) => {
    const { from, to } = range(req.query);
    res.json(db.prepare('SELECT id FROM journal_vouchers WHERE date BETWEEN ? AND ? ORDER BY date, id').all(from, to).map((v) => ledger.voucherView(db, v.id)));
  });
  r.get('/reports/parties', (req, res) => {
    const code = S(req.query.account || '');
    res.json(db.prepare(`SELECT l.detail, SUM(l.debit) d, SUM(l.credit) c FROM journal_lines l WHERE l.account=? AND l.detail IS NOT NULL GROUP BY l.detail ORDER BY l.detail`).all(code)
      .map((x) => ({ detail: x.detail, balance_debit: S(Math.max(0, x.d - x.c)), balance_credit: S(Math.max(0, x.c - x.d)) })));
  });

  // ---- fiscal periods
  r.get('/periods', (req, res) => res.json(db.prepare('SELECT * FROM fiscal_periods ORDER BY start_date').all()));
  r.post('/periods', writer, (req, res) => {
    const { name, start, end } = req.body || {};
    if (!str(name, 60) || !ledger.isDate(start) || !ledger.isDate(end) || start > end) return res.status(400).json({ error: 'invalid' });
    if (db.prepare('SELECT 1 FROM fiscal_periods WHERE ? <= end_date AND ? >= start_date').get(start, end)) return res.status(409).json({ error: 'overlap' }); // open AND closed
    const id = db.prepare('INSERT INTO fiscal_periods(name, start_date, end_date) VALUES (?,?,?)').run(name, start, end).lastInsertRowid;
    audit(req.user, 'accounting.period.create', S(id), { start, end });
    res.status(201).json(db.prepare('SELECT * FROM fiscal_periods WHERE id=?').get(id));
  });
  r.post('/periods/:id/close', writer, wrap((req, res) => {
    const p = db.prepare('SELECT * FROM fiscal_periods WHERE id=?').get(req.params.id);
    if (!p) return res.status(404).json({ error: 'not_found' });
    if (p.status !== 'open') return res.status(409).json({ error: 'already_closed' });
    db.transaction(() => {
      const rows = agg(p.start_date, p.end_date, { skipClosing: true }).filter((x) => '456'.includes(x.code[0]) && x.d !== x.c);
      const lines = rows.map((x) => (x.c > x.d ? { account: x.code, debit: x.c - x.d } : { account: x.code, credit: x.d - x.c }));
      const profit = rows.reduce((s, x) => s + x.c - x.d, 0);
      if (profit > 0) lines.push({ account: '3102', credit: profit }); else if (profit < 0) lines.push({ account: '3102', debit: -profit });
      if (lines.length) ledger.post(db, { date: p.end_date, description: `سند اختتامیه ${p.name}`, source: 'closing', ref: `period:${p.id}`, key: `closing:${p.id}`, userId: req.user.id, lines, force: true });
      db.prepare("UPDATE fiscal_periods SET status='closed' WHERE id=?").run(p.id);
    })();
    audit(req.user, 'accounting.period.close', S(p.id));
    res.json(db.prepare('SELECT * FROM fiscal_periods WHERE id=?').get(p.id));
  }));

  // ---- cheques (Sayad)
  const chq = (id) => db.prepare('SELECT * FROM cheques WHERE id=?').get(id);
  const chOut = (c) => ({ ...c, amount_toman: S(c.amount_toman) });
  r.get('/cheques/alerts', (req, res) => {
    const t = ledger.today(), soon = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const q = (sql, ...a) => db.prepare(sql).all(...a).map(chOut);
    res.json({ overdue: q("SELECT * FROM cheques WHERE status='in_progress' AND due_date < ? ORDER BY due_date", t),
      upcoming: q("SELECT * FROM cheques WHERE status='in_progress' AND due_date BETWEEN ? AND ? ORDER BY due_date", t, soon) });
  });
  r.get('/cheques', (req, res) => {
    const st = ['in_progress', 'cleared', 'bounced', 'endorsed'].includes(req.query.status) ? req.query.status : null;
    res.json(db.prepare(`SELECT * FROM cheques ${st ? 'WHERE status=?' : ''} ORDER BY due_date`).all(...(st ? [st] : [])).map(chOut));
  });
  r.post('/cheques', writer, wrap((req, res) => {
    const b = req.body || {}, sid = asciiDigits(b.sayad_id), amt = parseToman(b.amount_toman);
    if (!['received', 'issued'].includes(b.direction) || !/^\d{16}$/.test(sid) || !amt || !str(b.bank, 60) || !str(b.party, 80) || !ledger.isDate(b.due_date)) return res.status(400).json({ error: 'invalid' });
    if (db.prepare('SELECT 1 FROM cheques WHERE sayad_id=?').get(sid)) return res.status(409).json({ error: 'duplicate_sayad' });
    const id = db.transaction(() => {
      const cid = db.prepare('INSERT INTO cheques(direction, sayad_id, bank, party, amount_toman, due_date) VALUES (?,?,?,?,?,?)').run(b.direction, sid, b.bank, b.party, amt, b.due_date).lastInsertRowid;
      const lines = b.direction === 'received'
        ? [{ account: '1105', debit: amt, detail: `cheque:${cid}` }, { account: '1103', credit: amt, detail: `cheque:${cid}` }]
        : [{ account: '2101', debit: amt, detail: `cheque:${cid}` }, { account: '2102', credit: amt, detail: `cheque:${cid}` }];
      ledger.post(db, { description: `ثبت چک ${sid}`, source: 'cheque', ref: `cheque:${cid}`, userId: req.user.id, lines, force: true });
      return cid;
    })();
    audit(req.user, 'accounting.cheque.create', S(id));
    res.status(201).json(chOut(chq(id)));
  }));
  const FLOW = {
    received: { cleared: [{ a: '1102', s: 'd' }, { a: '1105', s: 'c' }], bounced: [{ a: '1103', s: 'd' }, { a: '1105', s: 'c' }], endorsed: [{ a: '2101', s: 'd' }, { a: '1105', s: 'c' }] },
    issued: { cleared: [{ a: '2102', s: 'd' }, { a: '1102', s: 'c' }], bounced: [{ a: '2102', s: 'd' }, { a: '2101', s: 'c' }] },
  };
  r.put('/cheques/:id/status', writer, wrap((req, res) => {
    const c = chq(req.params.id);
    if (!c) return res.status(404).json({ error: 'not_found' });
    const flow = typeof req.body?.status === 'string' && Object.hasOwn(FLOW[c.direction], req.body.status) ? FLOW[c.direction][req.body.status] : null; // 'constructor' / '__proto__' are not statuses
    if (!flow || c.status !== 'in_progress') return res.status(409).json({ error: 'invalid_transition' });
    db.transaction(() => {
      db.prepare('UPDATE cheques SET status=? WHERE id=?').run(req.body.status, c.id);
      ledger.post(db, { description: `چک ${c.sayad_id}: ${req.body.status}`, source: 'cheque', ref: `cheque:${c.id}`, userId: req.user.id, force: true,
        lines: flow.map((f) => ({ account: f.a, [f.s === 'd' ? 'debit' : 'credit']: c.amount_toman, detail: `cheque:${c.id}` })) });
    })();
    audit(req.user, 'accounting.cheque.status', S(c.id), { status: req.body.status });
    res.json(chOut(chq(c.id)));
  }));

  // ---- dimensions: cost centers (branch, kitchen, project) — optional on every journal line
  r.get('/cost-centers', (req, res) => res.json(db.prepare('SELECT * FROM cost_centers ORDER BY active DESC, name').all()));
  r.post('/cost-centers', writer, (req, res) => {
    const name = str(req.body?.name, 80), code = str(req.body?.code, 20) || null;
    if (!name) return res.status(400).json({ error: 'invalid' });
    if (code && db.prepare('SELECT 1 FROM cost_centers WHERE code=?').get(code)) return res.status(409).json({ error: 'exists' });
    const id = db.prepare('INSERT INTO cost_centers(code, name) VALUES (?,?)').run(code, name).lastInsertRowid;
    audit(req.user, 'accounting.cost_center.create', S(id));
    res.status(201).json(db.prepare('SELECT * FROM cost_centers WHERE id=?').get(id));
  });
  r.put('/cost-centers/:id', writer, (req, res) => {
    const cc = db.prepare('SELECT * FROM cost_centers WHERE id=?').get(req.params.id);
    if (!cc) return res.status(404).json({ error: 'not_found' });
    const name = str(req.body?.name, 80) || cc.name, active = req.body?.active === undefined ? cc.active : (req.body.active ? 1 : 0);
    db.prepare('UPDATE cost_centers SET name=?, active=? WHERE id=?').run(name, active, cc.id);
    audit(req.user, 'accounting.cost_center.update', S(cc.id), { active });
    res.json(db.prepare('SELECT * FROM cost_centers WHERE id=?').get(cc.id));
  });
  r.get('/reports/by-cost-center', (req, res) => {
    const { from, to } = range(req.query);
    const rows = db.prepare(`SELECT l.cost_center, cc.name, SUM(l.debit) d, SUM(l.credit) c, COUNT(*) n FROM journal_lines l
      JOIN journal_vouchers v ON v.id=l.voucher_id LEFT JOIN cost_centers cc ON cc.id=l.cost_center
      WHERE v.date BETWEEN ? AND ? GROUP BY l.cost_center ORDER BY cc.name`).all(from, to)
      .map((x) => ({ cost_center: x.cost_center, name: x.name || 'بدون مرکز هزینه', debit: S(x.d), credit: S(x.c), net: S(x.d - x.c), lines: x.n }));
    res.json({ from, to, rows });
  });

  // ---- chart of accounts with live balances (group → kol → moein)
  r.get('/accounts/tree', (req, res) => {
    const asOf = ledger.isDate(req.query.as_of) ? req.query.as_of : '9999-12-31';
    const tree = fin.accountsTree(db, asOf).map((g) => ({ ...g, balance: S(g.balance), children: g.children.map((k) => ({ ...k, balance: S(k.balance), children: k.children.map((m) => ({ ...m, balance: S(m.balance) })) })) }));
    res.json({ as_of: asOf, groups: tree });
  });

  // ---- opening balances: one balanced voucher per fiscal year, posted before anything else in that year
  r.post('/opening-balances', writer, wrap((req, res) => {
    const date = req.body?.date, lines = req.body?.lines;
    if (!ledger.isDate(date)) return res.status(400).json({ error: 'invalid_date' });
    const year = date.slice(0, 4);
    // item opening-stock vouchers (posting.opening, ref item:N) share source='opening' but are not the year's opening voucher
    if (db.prepare("SELECT 1 FROM journal_vouchers WHERE source='opening' AND (ref IS NULL OR ref NOT LIKE 'item:%') AND date BETWEEN ? AND ?").get(year + '-01-01', year + '-12-31')) return res.status(409).json({ error: 'opening_exists' });
    if (db.prepare('SELECT 1 FROM journal_vouchers WHERE source NOT IN (?,?) AND date < ?').get('opening', 'closing', date)) return res.status(409).json({ error: 'not_first_voucher' });
    const out = ledger.post(db, { date, description: str(req.body?.description, 200) || `سند افتتاحیه ${year}`, lines, source: 'opening', key: `opening_year:${year}`, // `opening:N` is taken by item opening stock (posting.opening)
      userId: req.user.id });
    audit(req.user, 'accounting.opening.post', S(out.id), { year });
    res.status(201).json(ledger.voucherView(db, out.id));
  }));

  // ---- statements built on the journal
  r.get('/reports/cash-flow', (req, res) => {
    const { from, to } = range(req.query);
    const cf = fin.cashFlow(db, from, to);
    res.json({ from, to, method: 'direct_classified', operating_toman: S(cf.operating), investing_toman: S(cf.investing),
      financing_toman: S(cf.financing), net_toman: S(cf.net), reconciles: cf.reconciles,
      rows: cf.rows.map((x) => ({ ...x, amount_toman: S(x.amount) })) });
  });
  r.get('/reports/aging', (req, res) => {
    const kind = req.query.kind === 'payable' ? 'payable' : 'receivable';
    const account = kind === 'payable' ? '2101' : '1103';
    const asOf = ledger.isDate(req.query.as_of) ? req.query.as_of : ledger.today();
    const rows = fin.aging(db, account, asOf).map((x) => ({ detail: x.detail, total_toman: S(x.total),
      'b0_30': S(x.buckets['0-30'] || 0), 'b31_60': S(x.buckets['31-60'] || 0), 'b61_90': S(x.buckets['61-90'] || 0), 'b90_plus': S(x.buckets['90+'] || 0) }));
    res.json({ kind, account, as_of: asOf, rows, total_toman: S(rows.reduce((s, x) => s + Number(x.total_toman), 0)) });
  });
  r.get('/reports/comparative', (req, res) => {
    const { from, to } = range(req.query);
    const c = fin.comparative(db, from === '0000-01-01' ? ledger.today().slice(0, 4) + '-01-01' : from, to === '9999-12-31' ? ledger.today() : to);
    const money = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? S(v) : v]));
    res.json({ ...c, current: money(c.current), previous: money(c.previous), delta: money(c.delta) });
  });

  // ---- budgets and budget-vs-actual
  r.get('/budgets', (req, res) => res.json(db.prepare('SELECT * FROM budgets ORDER BY start_date DESC, account').all().map((b) => ({ ...b, amount_toman: S(b.amount_toman) }))));
  r.post('/budgets', writer, (req, res) => {
    const acc = asciiDigits(req.body?.account), amount = parseToman(req.body?.amount_toman), from = req.body?.start_date, to = req.body?.end_date;
    if (!/^[456]\d{3}$/.test(acc) || !db.prepare('SELECT 1 FROM accounts WHERE code=? AND level=3').get(acc)) return res.status(400).json({ error: 'invalid_account' });
    if (!amount || amount <= 0 || !ledger.isDate(from) || !ledger.isDate(to) || from > to) return res.status(400).json({ error: 'invalid' });
    const id = db.prepare('INSERT INTO budgets(account, start_date, end_date, amount_toman, note) VALUES (?,?,?,?,?)').run(acc, from, to, amount, str(req.body?.note, 120)).lastInsertRowid;
    audit(req.user, 'accounting.budget.create', S(id), { account: acc, amount });
    res.status(201).json({ ...db.prepare('SELECT * FROM budgets WHERE id=?').get(id), amount_toman: S(amount) });
  });
  r.delete('/budgets/:id', writer, (req, res) => {
    const b = db.prepare('SELECT * FROM budgets WHERE id=?').get(req.params.id);
    if (!b) return res.status(404).json({ error: 'not_found' });
    db.prepare('DELETE FROM budgets WHERE id=?').run(b.id);
    audit(req.user, 'accounting.budget.delete', String(b.id));
    res.json({ ok: true });
  });
  r.get('/reports/budget-vs-actual', (req, res) => {
    const { from, to } = range(req.query);
    const b = fin.budgetActual(db, from, to);
    res.json({ ...b, rows: b.rows.map((x) => ({ ...x, budget_toman: S(x.budget), actual_toman: S(x.actual), variance_toman: S(x.variance) })), totals_toman: S(b.totals) });
  });

  // ---- fixed assets and straight-line monthly depreciation
  const assetOut = (a) => ({ ...a, cost_toman: S(a.cost_toman), salvage_toman: S(a.salvage_toman),
    monthly_toman: S(Math.round((a.cost_toman - a.salvage_toman) / a.months)),
    depreciation_toman: S(db.prepare('SELECT COALESCE(SUM(amount_toman),0) v FROM depreciations WHERE asset_id=?').get(a.id).v) });
  r.get('/fixed-assets', (req, res) => res.json(db.prepare('SELECT * FROM fixed_assets ORDER BY id DESC').all().map(assetOut)));
  r.post('/fixed-assets', writer, (req, res) => {
    const b = req.body || {}, cost = parseToman(b.cost_toman), salvage = parseToman(b.salvage_toman ?? 0), months = typeof b.months === 'number' || typeof b.months === 'string' ? Number(asciiDigits(b.months)) : NaN;
    if (!str(b.name, 80) || !cost || cost <= 0 || salvage == null || salvage < 0 || salvage >= cost || !Number.isInteger(months) || months < 1 || months > 600 || !ledger.isDate(b.start_date)) return res.status(400).json({ error: 'invalid' });
    const id = db.transaction(() => {
      const aid = db.prepare('INSERT INTO fixed_assets(name, cost_toman, salvage_toman, months, start_date) VALUES (?,?,?,?,?)').run(str(b.name, 80), cost, salvage, months, b.start_date).lastInsertRowid;
      ledger.post(db, { date: b.start_date, description: `خرید دارایی ثابت: ${str(b.name, 80)}`, source: 'asset', ref: `asset:${aid}`, key: `asset:${aid}`, userId: req.user.id, force: true,
        lines: [{ account: '1401', debit: cost }, { account: '1102', credit: cost }] });
      return aid;
    })();
    audit(req.user, 'accounting.asset.create', S(id), { cost });
    res.status(201).json(assetOut(db.prepare('SELECT * FROM fixed_assets WHERE id=?').get(id)));
  });
  r.post('/fixed-assets/:id/depreciate', writer, wrap((req, res) => {
    const a = db.prepare('SELECT * FROM fixed_assets WHERE id=?').get(req.params.id);
    if (!a) return res.status(404).json({ error: 'not_found' });
    if (a.status !== 'active') return res.status(409).json({ error: 'not_active' });
    const period = String(req.body?.period || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) return res.status(400).json({ error: 'invalid_period' });
    if (db.prepare('SELECT 1 FROM depreciations WHERE asset_id=? AND period=?').get(a.id, period)) return res.status(409).json({ error: 'already_depreciated' });
    const done = db.prepare('SELECT COUNT(*) n FROM depreciations WHERE asset_id=?').get(a.id).n;
    if (done >= a.months) return res.status(409).json({ error: 'fully_depreciated' });
    const monthly = Math.round((a.cost_toman - a.salvage_toman) / a.months);
    const amount = done === a.months - 1 ? (a.cost_toman - a.salvage_toman) - monthly * (a.months - 1) : monthly; // last period takes the rounding
    const date = period + '-01';
    if (date < a.start_date) return res.status(400).json({ error: 'before_start' });
    const out = db.transaction(() => {
      const v = ledger.post(db, { date, description: `استهلاک ${period} — ${a.name}`, source: 'depreciation', ref: `asset:${a.id}`, key: `dep:${a.id}:${period}`, userId: req.user.id, force: true,
        lines: [{ account: a.expense_account, debit: amount }, { account: a.dep_account, credit: amount }] });
      db.prepare('INSERT INTO depreciations(asset_id, period, amount_toman, voucher_id) VALUES (?,?,?,?)').run(a.id, period, amount, v.id);
      return v;
    })();
    audit(req.user, 'accounting.asset.depreciate', S(a.id), { period, amount });
    res.status(201).json({ asset_id: a.id, period, amount_toman: S(amount), voucher_id: out.id, voucher: ledger.voucherView(db, out.id) });
  }));

  return r;
}
module.exports = { accountingRouter };
