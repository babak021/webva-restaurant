const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up5-' + process.pid });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123'), cashier = await login('cashier', 'cashier123');
  const mk = async (path, b) => (await call('POST', path, b, admin)).json;
  const cat = await mk('/api/menu/categories', { name: 'منو' });
  const kebab = await mk('/api/menu/items', { name: 'کباب', category_id: cat.id, station: 'kitchen', price_toman: 100000 });
  const table = await mk('/api/tables', { name: 'میز ۱' });
  const meat = await mk('/api/inventory/items', { name: 'گوشت', unit: 'g' });
  const sup = await mk('/api/inventory/suppliers', { name: 'الف' });
  return { server, app, call, admin, cashier, kebab, table, meat, sup };
}
const today = () => new Date().toISOString().slice(0, 10);
const J = (c, lines, extra = {}) => c.call('POST', '/api/accounting/vouchers', { description: 'test', lines, ...extra }, c.admin);
const tb = async (c, q = '') => (await c.call('GET', `/api/accounting/reports/trial-balance${q}`, null, c.admin)).json;
const row = (t, code) => t.rows.find((r) => r.code === code);
const sell = async (c, qty = 1) => {
  await c.call('POST', '/api/pos/shifts/open', { opening_cash: 0 }, c.cashier);
  const o = await c.call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.kebab.id, qty }] }, c.cashier);
  const s = await c.call('POST', `/api/pos/invoices/${o.json.invoice_id}/settle`, { payments: [{ method: 'cash', amount: 60000 * qty }, { method: 'card', amount: 40000 * qty }] }, c.cashier);
  assert.strictEqual(s.status, 200);
  return o.json.invoice_id;
};

test('chart of accounts seeded with 3 levels; add moein needs existing kol; cashier forbidden', async () => {
  const c = await boot();
  const a = (await c.call('GET', '/api/accounting/accounts', null, c.admin)).json;
  assert.ok(['1101', '1102', '2101', '4101', '5101', '6103'].every((k) => a.some((x) => x.code === k && x.level === 3)));
  assert.ok(a.some((x) => x.code === '11' && x.level === 2) && a.some((x) => x.code === '1' && x.level === 1));
  assert.strictEqual((await c.call('POST', '/api/accounting/accounts', { code: '6190', name: 'هزینه تبلیغات' }, c.admin)).status, 201);
  assert.strictEqual((await c.call('POST', '/api/accounting/accounts', { code: '9901', name: 'x' }, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/accounting/accounts', { code: '6190', name: 'dup' }, c.admin)).status, 409);
  assert.strictEqual((await c.call('GET', '/api/accounting/accounts', null, c.cashier)).status, 403);
  c.server.close();
});

test('manual voucher: validation (balance, accounts, level, amounts, line count)', async () => {
  const c = await boot();
  const ok = [{ account: '1101', debit: '100000' }, { account: '3101', credit: '100000' }];
  assert.strictEqual((await J(c, ok)).status, 201);
  assert.strictEqual((await J(c, [{ account: '1101', debit: 100 }, { account: '3101', credit: 99 }])).status, 400); // unbalanced
  assert.strictEqual((await J(c, [{ account: '1101', debit: 100 }])).status, 400); // single line
  assert.strictEqual((await J(c, [{ account: '1101', debit: 100 }, { account: '9999', credit: 100 }])).status, 400); // unknown
  assert.strictEqual((await J(c, [{ account: '11', debit: 100 }, { account: '3101', credit: 100 }])).status, 400); // not moein
  assert.strictEqual((await J(c, [{ account: '1101', debit: '1.5' }, { account: '3101', credit: '1.5' }])).status, 400);
  assert.strictEqual((await J(c, [{ account: '1101', debit: 100, credit: 100 }, { account: '3101', credit: 0 }])).status, 400); // both sides
  assert.strictEqual((await J(c, [{ account: '1101', debit: 0 }, { account: '3101', credit: 0 }])).status, 400); // zero
  assert.strictEqual((await J(c, ok, { date: '2026-13-45' })).status, 400);
  c.server.close();
});

test('idempotency key replays same voucher; vouchers and lines are immutable at DB level', async () => {
  const c = await boot();
  const ok = [{ account: '1101', debit: 500 }, { account: '3101', credit: 500 }];
  const a = await J(c, ok, { idempotency_key: 'k1', status: 'permanent' }), b = await J(c, ok, { idempotency_key: 'k1', status: 'permanent' });
  assert.strictEqual(a.status, 201);
  assert.strictEqual(b.status, 200);
  assert.strictEqual(a.json.id, b.json.id);
  const db = c.app.locals.db;
  assert.throws(() => db.prepare('UPDATE journal_lines SET debit=1').run(), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM journal_lines').run(), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM journal_vouchers').run(), /immutable/);
  assert.throws(() => db.prepare('UPDATE journal_vouchers SET description=?').run('x'), /immutable/);
  c.server.close();
});

test('reversal posts opposite voucher once; net effect zero', async () => {
  const c = await boot();
  const v = (await J(c, [{ account: '1101', debit: 700 }, { account: '3101', credit: 700 }])).json;
  assert.strictEqual((await c.call('POST', `/api/accounting/vouchers/${v.id}/reverse`, {}, c.admin)).status, 400); // reason required
  const r = await c.call('POST', `/api/accounting/vouchers/${v.id}/reverse`, { reason: 'اشتباه' }, c.admin);
  assert.strictEqual(r.status, 201);
  assert.strictEqual((await c.call('POST', `/api/accounting/vouchers/${v.id}/reverse`, { reason: 'again' }, c.admin)).status, 409);
  const t = await tb(c);
  assert.strictEqual(row(t, '1101').balance_debit, '0');
  assert.strictEqual(t.totals.turnover_debit, t.totals.turnover_credit);
  c.server.close();
});

test('sale auto-posts sales voucher (cash+card) and COGS voucher; trial balance balanced', async () => {
  const c = await boot();
  await c.call('POST', '/api/inventory/purchases', { supplier_id: c.sup.id, payment: 'cash', lines: [{ item_id: c.meat.id, qty: 1000, total_cost_toman: 600000 }] }, c.admin);
  await c.call('PUT', `/api/inventory/recipes/${c.kebab.id}`, { lines: [{ item_id: c.meat.id, qty: 100 }] }, c.admin); // 100g*600=60000
  await sell(c, 1);
  const t = await tb(c);
  assert.strictEqual(row(t, '1101').turnover_debit, '60000');
  assert.strictEqual(row(t, '1102').turnover_debit, '40000');
  assert.strictEqual(row(t, '4101').turnover_credit, '100000');
  assert.strictEqual(row(t, '5101').turnover_debit, '60000');
  assert.strictEqual(row(t, '1104').turnover_debit, '600000');
  assert.strictEqual(row(t, '1104').turnover_credit, '60000');
  assert.strictEqual(t.totals.turnover_debit, t.totals.turnover_credit);
  assert.strictEqual(t.totals.balance_debit, t.totals.balance_credit);
  c.server.close();
});

test('purchase on credit posts to payable with supplier detail; supplier payment clears it', async () => {
  const c = await boot();
  await c.call('POST', '/api/inventory/purchases', { supplier_id: c.sup.id, payment: 'credit', lines: [{ item_id: c.meat.id, qty: 10, total_cost_toman: 50000 }] }, c.admin);
  let t = await tb(c);
  assert.strictEqual(row(t, '2101').balance_credit, '50000');
  const p = (await c.call('GET', '/api/accounting/reports/parties?account=2101', null, c.admin)).json;
  assert.strictEqual(p[0].detail, `supplier:${c.sup.id}`);
  assert.strictEqual(p[0].balance_credit, '50000');
  const pay = await c.call('POST', '/api/accounting/payments', { supplier_id: c.sup.id, amount_toman: 30000, from: 'bank' }, c.admin);
  assert.strictEqual(pay.status, 201);
  t = await tb(c);
  assert.strictEqual(row(t, '2101').balance_credit, '20000');
  assert.strictEqual(row(t, '1102').balance_credit, '30000');
  c.server.close();
});

test('waste and stocktake post inventory loss/surplus vouchers', async () => {
  const c = await boot();
  await c.call('POST', '/api/inventory/purchases', { supplier_id: c.sup.id, payment: 'cash', lines: [{ item_id: c.meat.id, qty: 1000, total_cost_toman: 600000 }] }, c.admin);
  await c.call('POST', '/api/inventory/waste', { item_id: c.meat.id, qty: 100, reason: 'فاسد' }, c.admin);
  let t = await tb(c);
  assert.strictEqual(row(t, '6102').balance_debit, '60000');
  const st = (await c.call('POST', '/api/inventory/stocktakes', {}, c.admin)).json;
  await c.call('PUT', `/api/inventory/stocktakes/${st.id}/count`, { item_id: c.meat.id, counted_qty: 850 }, c.admin); // -50 @600
  await c.call('POST', `/api/inventory/stocktakes/${st.id}/close`, {}, c.admin);
  t = await tb(c);
  assert.strictEqual(row(t, '6103').balance_debit, '30000');
  assert.strictEqual(row(t, '1104').balance_debit, String(600000 - 60000 - 30000));
  assert.strictEqual(t.totals.turnover_debit, t.totals.turnover_credit);
  c.server.close();
});

test('expense: validated expense account, paid cash/bank/credit', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('POST', '/api/accounting/expenses', { account: '4101', amount_toman: 1000, paid_with: 'cash' }, c.admin)).status, 400); // not an expense account
  assert.strictEqual((await c.call('POST', '/api/accounting/expenses', { account: '6104', amount_toman: '۲۵٬۰۰۰', paid_with: 'cash', description: 'قبض برق' }, c.admin)).status, 201);
  const t = await tb(c);
  assert.strictEqual(row(t, '6104').balance_debit, '25000');
  assert.strictEqual(row(t, '1101').balance_credit, '25000');
  c.server.close();
});

test('receipt from customer reduces receivable', async () => {
  const c = await boot();
  await J(c, [{ account: '1103', debit: 90000, detail: 'customer:7' }, { account: '4101', credit: 90000 }]);
  assert.strictEqual((await c.call('POST', '/api/accounting/receipts', { customer_id: 7, amount_toman: 40000, to: 'cash' }, c.admin)).status, 201);
  const t = await tb(c);
  assert.strictEqual(row(t, '1103').balance_debit, '50000');
  c.server.close();
});

test('trial balance date filter only counts vouchers inside range', async () => {
  const c = await boot();
  await J(c, [{ account: '1101', debit: 100 }, { account: '3101', credit: 100 }], { date: '2026-01-10' });
  await J(c, [{ account: '1101', debit: 900 }, { account: '3101', credit: 900 }], { date: '2026-03-10' });
  assert.strictEqual(row(await tb(c, '?from=2026-01-01&to=2026-01-31'), '1101').turnover_debit, '100');
  assert.strictEqual(row(await tb(c, '?from=2026-02-01&to=2026-12-31'), '1101').turnover_debit, '900');
  assert.strictEqual(row(await tb(c), '1101').turnover_debit, '1000');
  c.server.close();
});

test('income statement and balance sheet equation after sale, purchase, expense, waste', async () => {
  const c = await boot();
  await J(c, [{ account: '1101', debit: 1000000 }, { account: '3101', credit: 1000000 }]); // capital
  await c.call('POST', '/api/inventory/purchases', { supplier_id: c.sup.id, payment: 'cash', lines: [{ item_id: c.meat.id, qty: 1000, total_cost_toman: 600000 }] }, c.admin);
  await c.call('PUT', `/api/inventory/recipes/${c.kebab.id}`, { lines: [{ item_id: c.meat.id, qty: 100 }] }, c.admin);
  await sell(c, 2); // sales 200000, cogs 120000
  await c.call('POST', '/api/accounting/expenses', { account: '6104', amount_toman: 20000, paid_with: 'cash' }, c.admin);
  await c.call('POST', '/api/inventory/waste', { item_id: c.meat.id, qty: 10, reason: 'x' }, c.admin); // 6000
  const is = (await c.call('GET', '/api/accounting/reports/income-statement', null, c.admin)).json;
  assert.strictEqual(is.net_sales_toman, '200000');
  assert.strictEqual(is.cogs_toman, '120000');
  assert.strictEqual(is.gross_profit_toman, '80000');
  assert.strictEqual(is.expenses_toman, '26000');
  assert.strictEqual(is.net_profit_toman, '54000');
  const bs = (await c.call('GET', '/api/accounting/reports/balance-sheet', null, c.admin)).json;
  assert.strictEqual(BigInt(bs.assets_toman), BigInt(bs.liabilities_toman) + BigInt(bs.equity_toman) + BigInt(bs.net_profit_toman));
  assert.strictEqual(bs.balanced, true);
  c.server.close();
});

test('ledger has running balance; journal book lists vouchers', async () => {
  const c = await boot();
  await J(c, [{ account: '1101', debit: 100 }, { account: '3101', credit: 100 }]);
  await J(c, [{ account: '3101', debit: 30 }, { account: '1101', credit: 30 }]);
  const l = (await c.call('GET', '/api/accounting/reports/ledger/1101', null, c.admin)).json;
  assert.deepStrictEqual(l.lines.map((x) => x.balance), ['100', '70']);
  assert.strictEqual((await c.call('GET', '/api/accounting/reports/journal', null, c.admin)).json.length, 2);
  assert.strictEqual((await c.call('GET', '/api/accounting/reports/ledger/9999', null, c.admin)).status, 404);
  c.server.close();
});

test('fiscal period: overlap rejected; closing posts closing entry; closed period locks posting', async () => {
  const c = await boot();
  const p = await c.call('POST', '/api/accounting/periods', { name: '2025', start: '2025-01-01', end: '2025-12-31' }, c.admin);
  assert.strictEqual(p.status, 201);
  assert.strictEqual((await c.call('POST', '/api/accounting/periods', { name: 'x', start: '2025-06-01', end: '2026-01-31' }, c.admin)).status, 409);
  await J(c, [{ account: '1101', debit: 500 }, { account: '4101', credit: 500 }], { date: '2025-05-05' });
  await J(c, [{ account: '6104', debit: 200 }, { account: '1101', credit: 200 }], { date: '2025-06-05' });
  const cl = await c.call('POST', `/api/accounting/periods/${p.json.id}/close`, {}, c.admin);
  assert.strictEqual(cl.status, 200);
  const t = await tb(c, '?from=2025-01-01&to=2025-12-31');
  assert.strictEqual(row(t, '4101').balance_credit, '0');
  assert.strictEqual(row(t, '3102').balance_credit, '300'); // retained earnings = profit
  assert.strictEqual(t.totals.turnover_debit, t.totals.turnover_credit);
  assert.strictEqual((await J(c, [{ account: '1101', debit: 1 }, { account: '3101', credit: 1 }], { date: '2025-07-01' })).status, 409);
  const is = (await c.call('GET', '/api/accounting/reports/income-statement?from=2025-01-01&to=2025-12-31', null, c.admin)).json;
  assert.strictEqual(is.net_profit_toman, '300'); // closing entry excluded from P&L
  assert.strictEqual((await c.call('POST', `/api/accounting/periods/${p.json.id}/close`, {}, c.admin)).status, 409);
  c.server.close();
});

test('cheques: sayad id 16 digits unique; received lifecycle posts vouchers; illegal transitions rejected', async () => {
  const c = await boot();
  const mkc = (b) => c.call('POST', '/api/accounting/cheques', { direction: 'received', sayad_id: '1234567890123456', bank: 'ملی', party: 'آقای الف', amount_toman: 500000, due_date: '2026-12-01', ...b }, c.admin);
  assert.strictEqual((await mkc({ sayad_id: '123' })).status, 400);
  assert.strictEqual((await mkc({ sayad_id: '۱۲۳۴۵۶۷۸۹۰۱۲۳۴۵۶' })).status, 201); // Persian digits normalized
  assert.strictEqual((await mkc({})).status, 409); // duplicate
  const list = (await c.call('GET', '/api/accounting/cheques?status=in_progress', null, c.admin)).json;
  assert.strictEqual(list.length, 1);
  let t = await tb(c);
  assert.strictEqual(row(t, '1105').balance_debit, '500000');
  assert.strictEqual((await c.call('PUT', `/api/accounting/cheques/${list[0].id}/status`, { status: 'cleared' }, c.admin)).status, 200);
  t = await tb(c);
  assert.strictEqual(row(t, '1105').balance_debit, '0');
  assert.strictEqual(row(t, '1102').balance_debit, '500000');
  assert.strictEqual((await c.call('PUT', `/api/accounting/cheques/${list[0].id}/status`, { status: 'bounced' }, c.admin)).status, 409); // terminal
  c.server.close();
});

test('issued cheque: register -> cleared from bank; received can be endorsed, issued cannot', async () => {
  const c = await boot();
  const issued = (await c.call('POST', '/api/accounting/cheques', { direction: 'issued', sayad_id: '1111222233334444', bank: 'ملت', party: 'الف', amount_toman: 80000, due_date: '2026-12-01' }, c.admin)).json;
  assert.strictEqual((await c.call('PUT', `/api/accounting/cheques/${issued.id}/status`, { status: 'endorsed' }, c.admin)).status, 409);
  assert.strictEqual((await c.call('PUT', `/api/accounting/cheques/${issued.id}/status`, { status: 'cleared' }, c.admin)).status, 200);
  const t = await tb(c);
  assert.strictEqual(row(t, '2102').balance_credit, '0');
  assert.strictEqual(row(t, '1102').balance_credit, '80000');
  const rec = (await c.call('POST', '/api/accounting/cheques', { direction: 'received', sayad_id: '5555666677778888', bank: 'ملی', party: 'ب', amount_toman: 10, due_date: '2026-12-01' }, c.admin)).json;
  assert.strictEqual((await c.call('PUT', `/api/accounting/cheques/${rec.id}/status`, { status: 'endorsed' }, c.admin)).status, 200);
  c.server.close();
});

test('cheque due alerts: overdue and upcoming', async () => {
  const c = await boot();
  const d = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const mkc = (id, due) => c.call('POST', '/api/accounting/cheques', { direction: 'received', sayad_id: id, bank: 'x', party: 'p', amount_toman: 1, due_date: due }, c.admin);
  await mkc('1000000000000001', d(-2)); await mkc('1000000000000002', d(3)); await mkc('1000000000000003', d(40));
  const a = (await c.call('GET', '/api/accounting/cheques/alerts', null, c.admin)).json;
  assert.strictEqual(a.overdue.length, 1);
  assert.strictEqual(a.upcoming.length, 1);
  c.server.close();
});

test('accounting module off: sale still completes and posts nothing; reports locked', async () => {
  const c = await boot();
  await c.call('PUT', '/api/modules/accounting', { enabled: false }, c.admin);
  assert.strictEqual((await c.call('GET', '/api/accounting/accounts', null, c.admin)).status, 403);
  await sell(c, 1);
  await c.call('PUT', '/api/modules/accounting', { enabled: true }, c.admin);
  assert.strictEqual((await tb(c)).rows.length, 0);
  c.server.close();
});

test('accountant role may use accounting; accounts seed is idempotent across reboots', async () => {
  const c = await boot();
  await c.call('POST', '/api/users', { username: 'acc1', password: 'acc-pass-12', role: 'accountant' }, c.admin);
  const at = (await c.call('POST', '/api/login', { username: 'acc1', password: 'acc-pass-12' })).json.token;
  assert.strictEqual((await c.call('GET', '/api/accounting/accounts', null, at)).status, 200);
  assert.strictEqual((await c.call('PUT', '/api/modules/accounting', { enabled: false }, at)).status, 403);
  const { openDb } = require('../app/server/db');
  const db = c.app.locals.db;
  const n = db.prepare('SELECT COUNT(*) c FROM accounts').get().c;
  require('../app/server/accounts').seedAccounts(db);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM accounts').get().c, n);
  c.server.close();
});
