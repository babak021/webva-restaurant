const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up25-' + process.pid, printSend: async () => {}, syncTick: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  return { server, call, admin, cashier: await login('cashier', 'cashier123') };
}

test('bad ids (objects, arrays, decimals) give 400/404, never 500', async () => {
  const c = await boot();
  await c.call('POST', '/api/inventory/suppliers', { name: 'تأمین' }, c.admin);
  const st = (m, u, b) => c.call(m, u, b, c.admin).then((r) => r.status);
  assert.strictEqual(await st('POST', '/api/accounting/payments', { amount_toman: 100, from: 'cash', supplier_id: {} }), 400);
  assert.strictEqual(await st('POST', '/api/accounting/payments', { amount_toman: 100, from: 'cash', supplier_id: '1.5' }), 400);
  assert.strictEqual(await st('POST', '/api/inventory/purchases', { supplier_id: {}, payment: 'cash', lines: [{}] }), 400);
  assert.strictEqual(await st('POST', '/api/inventory/purchases', { supplier_id: 1, payment: 'cash', lines: [{ item_id: {}, qty: 1, total_cost_toman: 1 }] }), 400);
  assert.strictEqual(await st('POST', '/api/inventory/waste', { item_id: true, qty: 1, reason: 'x' }), 400);
  await st('POST', '/api/inventory/stocktakes', {});
  assert.strictEqual(await st('PUT', '/api/inventory/stocktakes/1/count', { counted_qty: 1, item_id: {} }), 404);
  await st('POST', '/api/crm/customers', { name: 'x', mobile: '09121234567' });
  assert.strictEqual(await st('POST', '/api/crm/customers/1/membership', { method: 'cash', card_id: {} }), 404);
  await st('POST', '/api/crm/cards', { name: 'طلایی', discount_percent: 10 });
  const raw = await fetch(c.server.address && `http://127.0.0.1:${c.server.address().port}/api/crm/cards/1`, { method: 'PUT', headers: { authorization: 'Bearer ' + c.admin } });
  assert.strictEqual(raw.status, 200); // no body must not crash on req.body.active
  c.server.close();
});

test('recipe rejects the same item given as 1 and "1"', async () => {
  const c = await boot();
  await c.call('POST', '/api/inventory/items', { name: 'آرد', unit: 'g' }, c.admin);
  const cat = (await c.call('POST', '/api/menu/categories', { name: 'تست' }, c.admin)).json;
  const mi = (await c.call('POST', '/api/menu/items', { category_id: cat.id, name: 'نان', station: 'kitchen', price_toman: 1000 }, c.admin)).json;
  assert.ok(mi?.id, JSON.stringify(mi));
  const r = await c.call('PUT', `/api/inventory/recipes/${mi.id}`, { lines: [{ item_id: 1, qty: 1 }, { item_id: '1', qty: 2 }] }, c.admin);
  assert.strictEqual(r.status, 400);
  c.server.close();
});

test('item opening stock does not block the yearly opening voucher', async () => {
  const c = await boot();
  const y = new Date().toISOString().slice(0, 4);
  assert.strictEqual((await c.call('POST', '/api/inventory/items', { name: 'برنج', unit: 'kg', qty: 3, unit_cost_toman: 10 }, c.admin)).status, 201);
  const ok = await c.call('POST', '/api/accounting/opening-balances', { date: `${y}-01-01`, lines: [{ account: '1101', debit: 5 }, { account: '3101', credit: 5 }] }, c.admin);
  assert.strictEqual(ok.status, 201, JSON.stringify(ok.json));
  assert.strictEqual(ok.json.source, 'opening');
  assert.strictEqual((await c.call('POST', '/api/accounting/opening-balances', { date: `${y}-02-01`, lines: [{ account: '1101', debit: 5 }, { account: '3101', credit: 5 }] }, c.admin)).json.error, 'opening_exists');
  c.server.close();
});

test('ledger with a from-date carries the prior balance; P&L counts user-added income accounts', async () => {
  const c = await boot();
  const post = (date, lines) => c.call('POST', '/api/accounting/vouchers', { date, description: 'x', lines }, c.admin);
  await post('2026-01-05', [{ account: '1101', debit: 1000 }, { account: '4101', credit: 1000 }]);
  await post('2026-02-05', [{ account: '1101', debit: 200 }, { account: '4101', credit: 200 }]);
  const l = (await c.call('GET', '/api/accounting/reports/ledger/1101?from=2026-02-01&to=2026-02-28', null, c.admin)).json;
  assert.strictEqual(l.opening_balance, '1000');
  assert.deepStrictEqual(l.lines.map((x) => x.balance), ['1200']);
  assert.strictEqual((await c.call('POST', '/api/accounting/accounts', { code: '4105', name: 'درآمد اجاره' }, c.admin)).status, 201);
  await post('2026-03-01', [{ account: '1101', debit: 300 }, { account: '4105', credit: 300 }]);
  const is = (await c.call('GET', '/api/accounting/reports/income-statement?from=2026-01-01&to=2026-12-31', null, c.admin)).json;
  assert.strictEqual(is.other_income_toman, '300');
  assert.strictEqual(is.net_profit_toman, '1500');
  const bs = (await c.call('GET', '/api/accounting/reports/balance-sheet', null, c.admin)).json;
  assert.strictEqual(bs.net_profit_toman, is.net_profit_toman); // statements agree
  c.server.close();
});
