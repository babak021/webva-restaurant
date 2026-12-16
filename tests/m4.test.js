const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up4-' + process.pid });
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
  const meat = await mk('/api/inventory/items', { name: 'گوشت', unit: 'g', min_qty: 1000 });
  const sup = await mk('/api/inventory/suppliers', { name: 'تأمین‌کننده الف', phone: '09120000000' });
  return { server, call, admin, cashier, kebab, table, meat, sup };
}
const buy = (c, qty, cost, extra = {}) => c.call('POST', '/api/inventory/purchases', { supplier_id: c.sup.id, payment: 'cash', lines: [{ item_id: c.meat.id, qty, total_cost_toman: cost, ...extra }] }, c.admin);
const stock = async (c) => (await c.call('GET', '/api/inventory/items', null, c.admin)).json.find((i) => i.id === c.meat.id);
const sell = async (c, qty = 1) => {
  await c.call('POST', '/api/pos/shifts/open', { opening_cash: 0 }, c.cashier);
  const o = await c.call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.kebab.id, qty }] }, c.cashier);
  await c.call('POST', `/api/pos/invoices/${o.json.invoice_id}/settle`, { payments: [{ method: 'cash', amount: 100000 * qty }] }, c.cashier);
  return o.json.invoice_id;
};

test('purchase raises qty and value; weighted-average cost across purchases', async () => {
  const c = await boot();
  assert.strictEqual((await buy(c, 1000, 500000)).status, 201);
  assert.strictEqual((await buy(c, 1000, 700000)).status, 201);
  const s = await stock(c);
  assert.strictEqual(s.qty, 2000);
  assert.strictEqual(s.value_toman, '1200000');
  assert.strictEqual(s.avg_cost_toman, '600'); // per base unit
  c.server.close();
});

test('purchase validation: positive integer qty and cost, known item and supplier; cashier forbidden', async () => {
  const c = await boot();
  assert.strictEqual((await buy(c, 0, 1000)).status, 400);
  assert.strictEqual((await buy(c, 10, -1)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/inventory/purchases', { supplier_id: 999, payment: 'cash', lines: [{ item_id: c.meat.id, qty: 1, total_cost_toman: 1 }] }, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/inventory/purchases', { supplier_id: c.sup.id, payment: 'cash', lines: [{ item_id: 999, qty: 1, total_cost_toman: 1 }] }, c.admin)).status, 400);
  assert.strictEqual((await c.call('GET', '/api/inventory/items', null, c.cashier)).status, 403);
  c.server.close();
});

test('recipe: sale consumes ingredients automatically and records COGS on the invoice', async () => {
  const c = await boot();
  await buy(c, 2000, 1200000); // 600/g
  const r = await c.call('PUT', `/api/inventory/recipes/${c.kebab.id}`, { lines: [{ item_id: c.meat.id, qty: 150 }] }, c.admin);
  assert.strictEqual(r.status, 200);
  const inv = await sell(c, 2);
  const s = await stock(c);
  assert.strictEqual(s.qty, 1700);
  assert.strictEqual(s.value_toman, '1020000');
  const cogs = (await c.call('GET', `/api/inventory/cogs/${inv}`, null, c.admin)).json;
  assert.strictEqual(cogs.cogs_toman, '180000'); // 300g * 600
  const moves = (await c.call('GET', `/api/inventory/moves?item_id=${c.meat.id}`, null, c.admin)).json;
  assert.ok(moves.some((m) => m.type === 'consume' && m.qty_delta === -300 && m.ref === `invoice:${inv}`));
  c.server.close();
});

test('sale with no recipe consumes nothing; voided invoice consumes nothing', async () => {
  const c = await boot();
  await buy(c, 1000, 600000);
  await sell(c, 1);
  assert.strictEqual((await stock(c)).qty, 1000);
  await c.call('PUT', `/api/inventory/recipes/${c.kebab.id}`, { lines: [{ item_id: c.meat.id, qty: 100 }] }, c.admin);
  const o = await c.call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.kebab.id, qty: 1 }] }, c.cashier);
  await c.call('POST', `/api/pos/invoices/${o.json.invoice_id}/void`, { reason: 'اشتباه' }, c.admin);
  assert.strictEqual((await stock(c)).qty, 1000);
  c.server.close();
});

test('selling beyond stock never blocks the sale; stock goes negative, value stays >= 0', async () => {
  const c = await boot();
  await buy(c, 100, 60000);
  await c.call('PUT', `/api/inventory/recipes/${c.kebab.id}`, { lines: [{ item_id: c.meat.id, qty: 150 }] }, c.admin);
  await sell(c, 1);
  const s = await stock(c);
  assert.strictEqual(s.qty, -50);
  assert.strictEqual(s.value_toman, '0');
  c.server.close();
});

test('waste and manual adjust require reason; both leave a traced move with user', async () => {
  const c = await boot();
  await buy(c, 1000, 600000);
  assert.strictEqual((await c.call('POST', '/api/inventory/waste', { item_id: c.meat.id, qty: 100 }, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/inventory/waste', { item_id: c.meat.id, qty: 100, reason: 'فاسد شد' }, c.admin)).status, 201);
  const s = await stock(c);
  assert.strictEqual(s.qty, 900);
  assert.strictEqual(s.value_toman, '540000');
  const m = (await c.call('GET', `/api/inventory/moves?item_id=${c.meat.id}`, null, c.admin)).json.find((x) => x.type === 'waste');
  assert.strictEqual(m.reason, 'فاسد شد');
  assert.ok(m.user_id);
  assert.strictEqual((await c.call('POST', '/api/inventory/waste', { item_id: c.meat.id, qty: 99999, reason: 'x' }, c.admin)).status, 409);
  c.server.close();
});

test('alerts: low stock and near-expiry', async () => {
  const c = await boot();
  assert.deepStrictEqual((await c.call('GET', '/api/inventory/alerts', null, c.admin)).json.low.map((i) => i.id), [c.meat.id]); // 0 <= min 1000
  const soon = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  await buy(c, 5000, 100, { expires_at: soon });
  const a = (await c.call('GET', '/api/inventory/alerts', null, c.admin)).json;
  assert.strictEqual(a.low.length, 0);
  assert.strictEqual(a.expiring[0].id, c.meat.id);
  c.server.close();
});

test('stocktake: snapshot, count, close adjusts stock; missing counts rejected; one open at a time', async () => {
  const c = await boot();
  await buy(c, 1000, 600000);
  const st = (await c.call('POST', '/api/inventory/stocktakes', {}, c.admin)).json;
  assert.strictEqual(st.lines[0].system_qty, 1000);
  assert.strictEqual((await c.call('POST', '/api/inventory/stocktakes', {}, c.admin)).status, 409);
  await buy(c, 500, 300000); // movement during count must not corrupt snapshot logic
  assert.strictEqual((await c.call('POST', `/api/inventory/stocktakes/${st.id}/close`, {}, c.admin)).status, 400); // no counts yet
  assert.strictEqual((await c.call('PUT', `/api/inventory/stocktakes/${st.id}/count`, { item_id: c.meat.id, counted_qty: 900 }, c.admin)).status, 200);
  const rep = (await c.call('GET', `/api/inventory/stocktakes/${st.id}`, null, c.admin)).json;
  assert.strictEqual(rep.lines[0].difference, -100);
  assert.strictEqual(rep.lines[0].diff_cost_toman, '-60000');
  const done = await c.call('POST', `/api/inventory/stocktakes/${st.id}/close`, {}, c.admin);
  assert.strictEqual(done.status, 200);
  assert.strictEqual((await stock(c)).qty, 1400); // 1500 now - 100 shortage (delta applied, not overwrite)
  const m = (await c.call('GET', `/api/inventory/moves?item_id=${c.meat.id}`, null, c.admin)).json.find((x) => x.type === 'audit');
  assert.strictEqual(m.qty_delta, -100);
  assert.strictEqual((await c.call('POST', `/api/inventory/stocktakes/${st.id}/close`, {}, c.admin)).status, 409);
  c.server.close();
});

test('inventory module off -> 403, and sales still work without consuming stock', async () => {
  const c = await boot();
  await buy(c, 1000, 600000);
  await c.call('PUT', `/api/inventory/recipes/${c.kebab.id}`, { lines: [{ item_id: c.meat.id, qty: 100 }] }, c.admin);
  await c.call('PUT', '/api/modules/inventory', { enabled: false }, c.admin);
  assert.strictEqual((await c.call('GET', '/api/inventory/items', null, c.admin)).status, 403);
  const inv = await sell(c, 1);
  assert.ok(inv);
  await c.call('PUT', '/api/modules/inventory', { enabled: true }, c.admin);
  assert.strictEqual((await stock(c)).qty, 1000);
  c.server.close();
});
