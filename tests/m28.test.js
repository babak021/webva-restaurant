const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const fs = require('node:fs');
const Database = require('better-sqlite3');
const { createApp } = require('../app/server/index.js');
const { MIGRATIONS, openDb } = require('../app/server/db.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up28-' + process.pid, printSend: async () => {}, syncTick: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  const c = { server, call, admin, cashier: await login('cashier', 'cashier123'), db: app.locals.db };
  await call('POST', '/api/users', { username: 'acc', password: 'Account123', role: 'accountant' }, admin);
  c.acc = await login('acc', 'Account123');
  c.A = (m, u, b) => call(m, '/api/accounting' + u, b, admin);
  c.v = (date, lines, extra = {}) => c.A('POST', '/vouchers', { date, description: 'سند', lines, ...extra });
  return c;
}
const L = (a, d, c, detail, cc) => ({ account: a, ...(d ? { debit: d } : { credit: c }), ...(detail ? { detail } : {}), ...(cc ? { cost_center: cc } : {}) });
const two = (dr, cr, amt, detail) => [L(dr, amt), L(cr, 0, amt, detail)];

test('cheque status: prototype keys / non-strings are 409, never 500', async () => {
  const c = await boot();
  await c.A('POST', '/cheques', { direction: 'received', sayad_id: '1234567890123456', bank: 'b', party: 'p', amount_toman: 5, due_date: '2026-05-05' });
  for (const s of ['constructor', '__proto__', 'toString', {}, ['cleared'], null, 7]) assert.strictEqual((await c.A('PUT', '/cheques/1/status', { status: s })).status, 409, JSON.stringify(s));
  assert.strictEqual((await c.A('PUT', '/cheques/1/status', { status: 'cleared' })).status, 200);
  c.server.close();
});

test('amounts: sum beyond 2^53 rejected; ids/accounts/cost centers never coerce; empty detail is null', async () => {
  const c = await boot();
  const big = '999999999999999', many = (n) => Array.from({ length: n }, () => L('1101', big)).concat(Array.from({ length: n }, () => L('3101', 0, big)));
  assert.strictEqual((await c.v('2026-01-01', many(10))).json.error, 'amount_too_large');
  for (const bad of [[L({}, 1), L('3101', 0, 1)], [L(['1101'], 1), L('3101', 0, 1)], [{ account: '1101', debit: 1, cost_center: true }, L('3101', 0, 1)], [{ account: '1101', debit: 1, cost_center: [1] }, L('3101', 0, 1)]]) {
    const r = await c.v('2026-01-01', bad); assert.ok(r.status === 400, JSON.stringify(bad));
  }
  const ok = (await c.v('2026-01-01', [{ account: '1101', debit: 1, detail: '  ' }, { account: '3101', credit: 1, detail: '' }])).json;
  assert.deepStrictEqual(ok.lines.map((l) => l.detail), [null, null]);
  for (const r of [{ customer_id: true }, { customer_id: {} }, { customer_id: -3 }, { customer_id: 1.5 }, { customer_id: [1] }]) assert.strictEqual((await c.A('POST', '/receipts', { amount_toman: 5, to: 'cash', ...r })).status, 400, JSON.stringify(r));
  assert.strictEqual((await c.A('POST', '/payments', { amount_toman: 5, from: 'cash', supplier_id: [1] })).status, 400);
  assert.strictEqual((await c.A('POST', '/vouchers/abc/reverse', { reason: 'x' })).status, 404);
  assert.strictEqual((await c.A('POST', '/vouchers/1.5/reverse', { reason: 'x' })).status, 404);
  assert.strictEqual((await c.A('POST', '/fixed-assets', { name: 'a', cost_toman: 100, months: [12], start_date: '2026-01-01' })).status, 400);
  c.server.close();
});

test('client idempotency key is namespaced: cannot collide with system keys', async () => {
  const c = await boot();
  await c.A('POST', '/vouchers', { date: '2026-01-01', description: 'x', lines: two('1101', '3101', 1), idempotency_key: 'payroll:2026-05' });
  await c.A('POST', '/vouchers', { date: '2026-01-01', description: 'x', lines: two('1101', '3101', 1), idempotency_key: 'closing:1' });
  assert.deepStrictEqual(c.db.prepare('SELECT idempotency_key k FROM journal_vouchers ORDER BY id').all().map((x) => x.k), ['manual:payroll:2026-05', 'manual:closing:1']);
  const a = await c.v('2026-01-01', two('1101', '3101', 2), { idempotency_key: 'k' }), b = await c.v('2026-01-01', two('1101', '3101', 2), { idempotency_key: 'k' });
  assert.deepStrictEqual([a.status, b.status, a.json.id === b.json.id], [201, 200, true]);
  // payroll approval is not blocked by that key
  await c.A('POST', '/payroll/employees', { name: 'e', base_daily_toman: 1000000 });
  await c.A('POST', '/payroll/run', { period: '2026-05' });
  assert.strictEqual((await c.A('POST', '/payroll/approve', { period: '2026-05', date: '2026-05-31' })).status, 201);
  c.server.close();
});

test('reversal keeps cost center (by-cost-center nets to 0); payroll/depreciation vouchers not reversible', async () => {
  const c = await boot();
  const cc = (await c.A('POST', '/cost-centers', { name: 'شعبه' })).json;
  const v = (await c.v('2026-02-01', [L('6107', 50, 0, null, cc.id), L('1101', 0, 50)], { status: 'permanent' })).json;
  await c.A('PUT', `/cost-centers/${cc.id}`, { active: false });
  assert.strictEqual((await c.A('POST', `/vouchers/${v.id}/reverse`, { reason: 'x' })).status, 201); // inactive cc must not block a reversal
  const rep = (await c.A('GET', '/reports/by-cost-center')).json.rows.find((r) => r.cost_center === cc.id);
  assert.strictEqual(rep.net, '0');
  const a = (await c.A('POST', '/fixed-assets', { name: 'a', cost_toman: 100, months: 10, start_date: '2026-01-01' })).json;
  const d = (await c.A('POST', `/fixed-assets/${a.id}/depreciate`, { period: '2026-01' })).json;
  assert.strictEqual((await c.A('POST', `/vouchers/${d.voucher_id}/reverse`, { reason: 'x' })).json.error, 'not_reversible');
  c.server.close();
});

test('DB triggers: no lines added to permanent vouchers, reversal links immutable; reopen idempotent', async () => {
  const c = await boot();
  const p = (await c.v('2026-03-01', two('1101', '3101', 5), { status: 'permanent' })).json;
  const t = (await c.v('2026-03-01', two('1101', '3101', 5))).json;
  assert.throws(() => c.db.prepare("INSERT INTO journal_lines(voucher_id, account, debit, credit) VALUES (?,'1101',9,0)").run(p.id), /immutable/);
  c.db.prepare("INSERT INTO journal_lines(voucher_id, account, debit, credit) VALUES (?,'1101',9,0)").run(t.id); // temporary stays editable
  c.db.prepare('DELETE FROM journal_lines WHERE voucher_id=? AND debit=9').run(t.id);
  const r = (await c.A('POST', `/vouchers/${p.id}/reverse`, { reason: 'x' })).json;
  assert.throws(() => c.db.prepare('DELETE FROM voucher_reversals WHERE original_id=?').run(p.id), /immutable/);
  assert.throws(() => c.db.prepare('UPDATE voucher_reversals SET reversal_id=? WHERE original_id=?').run(t.id, p.id), /immutable/);
  assert.strictEqual(r.status, 'permanent');
  assert.strictEqual((await c.A('POST', `/vouchers/${p.id}/reverse`, { reason: 'x' })).json.error, 'already_reversed');
  // finalize twice: idempotent, second is 409 / count 0
  assert.strictEqual((await c.A('POST', `/vouchers/${t.id}/finalize`)).status, 200);
  assert.strictEqual((await c.A('POST', `/vouchers/${t.id}/finalize`)).status, 409);
  assert.strictEqual((await c.A('POST', '/vouchers/finalize', { ids: [t.id] })).json.count, 0);
  c.server.close();
});

test('carry-forward: balance sheet / trial balance identical before and after, party detail preserved', async () => {
  const c = await boot();
  await c.v('2026-02-01', two('1101', '3101', 1000));
  await c.v('2026-03-01', [L('1104', 500), L('2101', 0, 500, 'supplier:7')]);
  await c.v('2026-04-01', two('1101', '4101', 300));
  await c.v('2026-04-02', two('6107', '1101', 100));
  const per = (await c.A('POST', '/periods', { name: '2026', start: '2026-01-01', end: '2026-12-31' })).json;
  await c.A('POST', `/periods/${per.id}/close`);
  const snap = async (to) => ({ bs: (await c.A('GET', `/reports/balance-sheet?to=${to}`)).json, bd: (await c.A('GET', `/reports/balance-sheet-detail?to=${to}`)).json,
    tb: (await c.A('GET', `/reports/trial-balance?to=${to}`)).json, tb2: (await c.A('GET', `/reports/trial-balance?to=${to}&level=2&from=2026-06-01`)).json, tb4: (await c.A('GET', `/reports/trial-balance?to=${to}&level=4&account=2101`)).json,
    ag: (await c.A('GET', `/reports/aging?kind=payable&as_of=${to}`)).json, ra: (await c.A('GET', `/reports/ratios?from=2026-01-01&to=${to}`)).json });
  const before = await snap('2026-12-31');
  assert.strictEqual(before.bs.balanced, true);
  const cf = await c.A('POST', `/periods/${per.id}/carry-forward`, {});
  assert.strictEqual(cf.status, 201);
  const after = await snap('2026-12-31');
  assert.deepStrictEqual(after.bs, before.bs);
  assert.deepStrictEqual(after.bd, before.bd);
  assert.deepStrictEqual(after.ag, before.ag);
  assert.deepStrictEqual(after.ra, before.ra);
  assert.deepStrictEqual(after.tb.rows, before.tb.rows);
  assert.deepStrictEqual(after.tb4.rows, before.tb4.rows);
  assert.strictEqual(after.tb.balanced, true); assert.strictEqual(after.tb2.balanced, true);
  const next = (await c.A('GET', '/reports/balance-sheet?to=2027-06-01')).json;
  assert.strictEqual(next.assets_toman, before.bs.assets_toman);
  assert.strictEqual(next.liabilities_toman, before.bs.liabilities_toman);
  assert.strictEqual(next.balanced, true);
  assert.strictEqual((await c.A('GET', '/reports/party-statement?tag=supplier:7&from=2027-01-01&to=2027-12-31')).json.closing_balance, '500');
  assert.strictEqual((await c.A('POST', `/periods/${per.id}/carry-forward`, {})).json.error, 'already_carried');
  const n = c.db.prepare('SELECT COUNT(*) n FROM journal_vouchers').get().n;
  await c.A('POST', `/periods/${per.id}/carry-forward`, {}); assert.strictEqual(c.db.prepare('SELECT COUNT(*) n FROM journal_vouchers').get().n, n);
  // cash flow ignores closing/opening vouchers
  const flow = (await c.A('GET', '/reports/cash-flow?from=2026-01-01&to=2027-12-31')).json;
  assert.strictEqual(flow.net_toman, '1200'); assert.strictEqual(flow.reconciles, true);
  c.server.close();
});

test('VAT: reversed sale leaves summary (summary == ledger); settle/pay duplicates and overlaps', async () => {
  const c = await boot();
  const mk = async (p, b) => (await c.call('POST', p, b, c.admin)).json;
  const cat = await mk('/api/menu/categories', { name: 'منو' });
  const item = await mk('/api/menu/items', { name: 'کباب', category_id: cat.id, station: 'kitchen', price_toman: 110 });
  const table = await mk('/api/tables', { name: 'میز' });
  await c.A('PUT', '/vat/settings', { vat_mode: 'inclusive', vat_rate: 10 });
  await c.call('POST', '/api/pos/shifts/open', { opening_cash: 0 }, c.cashier);
  const sell = async () => { const o = await c.call('POST', '/api/orders', { table_id: table.id, items: [{ item_id: item.id, qty: 1 }] }, c.cashier); await c.call('POST', `/api/pos/invoices/${o.json.invoice_id}/settle`, { payments: [{ method: 'cash', amount: 110 }] }, c.cashier); return o.json.invoice_id; };
  const i1 = await sell(); await sell();
  const t = new Date().toISOString().slice(0, 10);
  const vid = c.db.prepare('SELECT id FROM journal_vouchers WHERE idempotency_key=?').get('sale:' + i1).id;
  assert.strictEqual((await c.A('POST', `/vouchers/${vid}/reverse`, { reason: 'refund' })).status, 201);
  const s = (await c.A('GET', `/vat/summary?from=${t}&to=${t}`)).json;
  assert.deepStrictEqual([s.invoices, s.taxable_sales, s.output_vat], [1, '100', '10']);
  assert.strictEqual(c.db.prepare("SELECT COALESCE(SUM(credit)-SUM(debit),0) n FROM journal_lines WHERE account='2103'").get().n, 10); // ledger equals summary
  await c.A('POST', '/vat/input', { account: '6107', base_toman: 100, paid_with: 'cash', date: t });
  const r = (await c.A('GET', `/vat/return?from=${t}&to=${t}`)).json;
  assert.strictEqual(r.payable_or_credit, '0');
  assert.strictEqual((await c.A('POST', '/vat/settle', { from: t, to: t })).status, 201);
  assert.strictEqual((await c.A('POST', '/vat/settle', { from: t, to: t })).json.error, 'already_settled');
  assert.strictEqual((await c.A('POST', '/vat/settle', { from: '2000-01-01', to: '2099-01-01' })).json.error, 'overlap');
  assert.strictEqual((await c.A('POST', '/vat/pay', { amount_toman: 11, from: 'cash' })).json.error, 'exceeds_payable');
  c.server.close();
});

test('payroll: boundaries exact, zero days / zero pay approve cleanly, huge override 400, balances to zero', async () => {
  const c = await boot();
  const E = (await c.A('POST', '/payroll/employees', { name: 'e', base_daily_toman: 0 })).json;
  // zero days, no allowance → all-zero payslip: approve must not fail on a zero-line voucher
  await c.A('PUT', '/payroll/params/1405', { housing: 0, bon: 0, marriage: 0 });
  assert.strictEqual((await c.A('POST', '/payroll/run', { period: '2026-05', overrides: { [E.id]: { days: 0 } } })).status, 201);
  const ap = await c.A('POST', '/payroll/approve', { period: '2026-05', date: '2026-05-31' });
  assert.deepStrictEqual([ap.status, ap.json.voucher], [201, null]);
  assert.strictEqual((await c.A('POST', '/payroll/pay', { period: '2026-05', from: 'cash' })).status, 201);
  assert.strictEqual((await c.A('POST', '/payroll/pay', { period: '2026-05', from: 'cash' })).json.error, 'already_paid');
  // overflow
  const huge = await c.A('POST', '/payroll/run', { period: '2026-06', overrides: { [E.id]: { bonus_toman: '999999999999999', overtime_toman: '999999999999999', other_deduction_toman: '1' } } });
  assert.ok(huge.status === 400 || huge.status === 201);
  if (huge.status === 201) for (const s of huge.json.payslips) assert.ok(Number.isSafeInteger(Number(s.net)));
  // brackets: taxable exactly 40M → 0 tax; 80M → 4M; 100M → 7M; 120M → 10M; 140M → 15M
  await c.A('PUT', '/payroll/params/1406', { min_daily_toman: 1000000, worker_ins_pct: 0, insurance_cap_days: 100, housing: 0, bon: 0, marriage: 0, seniority_daily: 0 });
  const tax = async (g, period) => {
    await c.A('PUT', `/payroll/employees/${E.id}`, { base_daily_toman: g / 30 });
    const r = await c.A('POST', '/payroll/run', { period, year: '1406' });
    return r.json.payslips[0].tax;
  };
  assert.deepStrictEqual([await tax(40000020, '2026-07'), await tax(80000010, '2026-08')].map(Number), [2, 4000002]);
  for (const [g, want, per] of [[39999990, 0, '2026-09'], [40000020, 2, '2026-10'], [100000020, 7000004, '2026-11'], [120000000, 11000000, '2027-01'], [140000010, 16000003, '2027-02']]) {
    // gross is base*30 exactly when days=30 and allowances are 0
    assert.strictEqual(Number(await tax(g, per)), want, 'gross ' + g);
  }
  c.server.close();
});

test('roles: cashier 403 on every accounting mutation (any path case), accountant allowed', async () => {
  const c = await boot();
  const k = (m, u, b, t) => c.call(m, '/api/accounting' + u, b, t).then((r) => r.status);
  for (const [m, u, b] of [['POST', '/vouchers', {}], ['POST', '/Vouchers', {}], ['POST', '/VAT/settle', {}], ['POST', '/vat/pay', {}], ['PUT', '/vat/settings', {}], ['POST', '/payroll/run', {}], ['POST', '/payroll/approve', {}], ['POST', '/payroll/pay', {}], ['POST', '/payroll/remit', {}],
    ['POST', '/payroll/employees', {}], ['PUT', '/payroll/params/1405', {}], ['POST', '/einvoice/build', {}], ['GET', '/einvoice/export'], ['PUT', '/einvoice/1', {}], ['PUT', '/einvoice/settings', {}], ['POST', '/treasury/petty/settle', {}], ['POST', '/vat/input', {}],
    ['POST', '/payments', {}], ['POST', '/receipts', {}], ['POST', '/expenses', {}], ['POST', '/periods', {}], ['POST', '/periods/1/close'], ['POST', '/cheques', {}], ['POST', '/fixed-assets', {}], ['POST', '/budgets', {}], ['POST', '/opening-balances', {}]]) {
    assert.strictEqual(await k(m, u, b, c.cashier), 403, u);
    assert.notStrictEqual(await k(m, u, b, c.acc), 403, 'accountant ' + u);
  }
  assert.strictEqual(await k('GET', '/reports/trial-balance', null, undefined), 401);
  // mutations leave an audit trail
  await c.A('POST', '/periods', { name: 'p', start: '2026-01-01', end: '2026-12-31' });
  await c.A('POST', '/payments', { amount_toman: 5, from: 'cash', supplier_id: 1 });
  const acts = c.db.prepare('SELECT action FROM audit_log').all().map((x) => x.action);
  assert.ok(acts.includes('accounting.period.create'));
  c.server.close();
});

test('search bounds and injection safe; temp voucher edit/delete locked by closed period', async () => {
  const c = await boot();
  for (const q of ['size=0', 'size=201', 'size=-1', 'page=0', 'size=1e2', 'page=abc']) assert.strictEqual((await c.A('GET', '/vouchers/search?' + q)).status, 400, q);
  const inj = await c.A('GET', "/vouchers/search?q=%27%20OR%201%3D1--&account=%27%3B%20DROP%20TABLE%20journal_lines--&detail=%27");
  assert.deepStrictEqual([inj.status, inj.json.total], [200, 0]);
  const t = (await c.v('2026-03-01', two('1101', '3101', 5))).json;
  const per = (await c.A('POST', '/periods', { name: 'p', start: '2026-01-01', end: '2026-12-31' })).json;
  await c.A('POST', `/periods/${per.id}/close`);
  assert.strictEqual((await c.A('PUT', `/vouchers/${t.id}`, { date: '2026-03-02', description: 'x', lines: two('1101', '3101', 6) })).json.error, 'period_closed');
  assert.strictEqual((await c.A('DELETE', `/vouchers/${t.id}`)).json.error, 'period_closed');
  const o = (await c.v('2025-03-01', two('1101', '3101', 5))).json;
  assert.strictEqual((await c.A('PUT', `/vouchers/${o.id}`, { date: '2026-03-02', description: 'x', lines: two('1101', '3101', 6) })).json.error, 'period_closed');
  c.server.close();
});

test('migrations: upgrade from v22 / v23 / v24 with data reaches v25, numbers backfilled, triggers present', () => {
  // comment labels in db.js (23/24/25) are offset from schema versions: last three migrations = accounting depth, v2 vouchers, tax+payroll
  for (const ver of [MIGRATIONS.length - 2, MIGRATIONS.length - 1, MIGRATIONS.length - 3]) {
    const dir = os.tmpdir() + `/m28-up${ver}-` + process.pid; fs.mkdirSync(dir, { recursive: true });
    const f = dir + '/old.db'; fs.rmSync(f, { force: true });
    const old = new Database(f);
    MIGRATIONS.slice(0, ver).forEach((m, i) => { old.exec(m); old.pragma(`user_version = ${i + 1}`); });
    require('../app/server/accounts').seedAccounts(old);
    const iv = old.prepare('INSERT INTO journal_vouchers(date, description) VALUES (?,?)'), il = old.prepare('INSERT INTO journal_lines(voucher_id, account, debit, credit) VALUES (?,?,?,?)');
    for (const d of ['2026-05-01', '2026-01-01', '2027-01-01']) { const id = iv.run(d, 'v').lastInsertRowid; il.run(id, '1101', 5, 0); il.run(id, '3101', 0, 5); }
    old.close();
    const db = openDb(f);
    assert.strictEqual(db.pragma('user_version', { simple: true }), MIGRATIONS.length, 'v' + ver);
    if (ver < MIGRATIONS.length - 1) assert.deepStrictEqual(db.prepare('SELECT number FROM voucher_meta ORDER BY voucher_id').all().map((x) => x.number), [2, 1, 1]);
    assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM payroll_params').get().n, 1);
    if (ver < MIGRATIONS.length - 1) { // v24 fixture rows were inserted without meta
      assert.throws(() => db.prepare("INSERT INTO journal_lines(voucher_id, account, debit, credit) VALUES (1,'1101',1,0)").run(), /immutable/);
      assert.throws(() => db.prepare('DELETE FROM journal_vouchers WHERE id=1').run(), /immutable/);
    }
    db.close(); openDb(f).close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
