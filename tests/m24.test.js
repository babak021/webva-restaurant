const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up24-' + process.pid, printSend: async () => {}, syncTick: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  await call('POST', '/api/menu/seed-defaults', null, admin);
  const tree = (await call('GET', '/api/menu/tree', null, admin)).json;
  const item = (await call('POST', '/api/menu/items', { name: 'کباب', price_toman: 1000, category_id: tree[0].children[0].id }, admin)).json;
  const table = (await call('POST', '/api/tables', { name: 'T1' }, admin)).json;
  return { server, call, admin, cashier: await login('cashier', 'cashier123'), tree, item, table };
}

test('non-scalar ids are rejected with 4xx, never 500', async () => {
  const c = await boot();
  const st = async (m, u, b) => (await c.call(m, u, b, c.admin)).status;
  assert.strictEqual(await st('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: {}, qty: 1 }] }), 400);
  assert.strictEqual(await st('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: true, qty: 1 }] }), 400);
  assert.strictEqual(await st('POST', '/api/orders', { table_id: {}, items: [{ item_id: c.item.id, qty: 1 }] }), 404);
  assert.strictEqual(await st('POST', '/api/menu/items', { name: 'y', price_toman: 1, category_id: {} }), 400);
  assert.strictEqual(await st('POST', '/api/menu/categories', { name: 'z', parent_id: {} }), 400);
  assert.strictEqual(await st('POST', '/api/tables', { name: 'T9', zone_id: {} }), 400);
  assert.strictEqual(await st('PUT', '/api/tables/layout', { tables: [null] }), 200);
  assert.strictEqual(await st('POST', `/api/tables/${c.table.id}/move`, { to_table_id: {} }), 400);
  assert.strictEqual(await st('POST', '/api/reservations', { table_id: {}, customer_name: 'a', mobile: '09121234567' }), 400);
  // string ids from forms still work
  assert.strictEqual(await st('POST', '/api/orders', { table_id: String(c.table.id), items: [{ item_id: String(c.item.id), qty: 1 }] }), 201);
  c.server.close();
});

test('settle: prototype keys are not payment methods', async () => {
  const c = await boot();
  await c.call('POST', '/api/pos/shifts/open', { opening_cash: 0 }, c.cashier);
  const o = (await c.call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.item.id, qty: 1 }] }, c.cashier)).json;
  for (const method of ['constructor', '__proto__', 'toString']) {
    const r = await c.call('POST', `/api/pos/invoices/${o.invoice_id}/settle`, { payments: [{ method, amount: 1000 }] }, c.cashier);
    assert.strictEqual(r.status, 400, method);
    assert.strictEqual(r.json.error, 'invalid_payments');
  }
  assert.strictEqual((await c.call('POST', `/api/pos/invoices/${o.invoice_id}/settle`, { payments: [{ method: 'cash', amount: 1000 }] }, c.cashier)).json.status, 'settled');
  c.server.close();
});

test('category edit keeps the two-level tree (no sub-of-sub, no cycle)', async () => {
  const c = await boot();
  const [food, starter] = c.tree, sub = food.children[0];
  assert.strictEqual((await c.call('PUT', '/api/menu/categories/' + starter.id, { parent_id: sub.id }, c.admin)).json.error, 'max_depth');
  assert.strictEqual((await c.call('PUT', '/api/menu/categories/' + food.id, { parent_id: sub.id }, c.admin)).json.error, 'max_depth');
  assert.strictEqual((await c.call('GET', '/api/menu/tree', null, c.admin)).json.length, c.tree.length);
  // legit: move a sub to another main
  assert.strictEqual((await c.call('PUT', '/api/menu/categories/' + sub.id, { parent_id: starter.id }, c.admin)).status, 200);
  c.server.close();
});
