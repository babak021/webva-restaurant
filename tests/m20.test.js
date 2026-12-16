const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');
const sync = require('../app/server/sync.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up20-' + process.pid, printSend: async () => {}, syncFetch: async () => ({ ok: true, status: 200 }), syncTick: false });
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
  const mk = async (name, price) => (await call('POST', '/api/menu/items', { name, category_id: tree[0].id, station: 'kitchen', price_toman: String(price) }, admin)).json;
  const item = await mk('کباب کوبیده', 320000), item2 = await mk('نوشابه', 35000);
  const t = (await call('POST', '/api/tables', { name: 'میز ۹', seats: 4 }, admin)).json;
  return { app, server, call, admin, cashier: await login('cashier', 'cashier123'), item, item2, t, db: app.locals.db };
}

test('many phones, one table: concurrent submissions land on a single active bill as separate rounds', async () => {
  const c = await boot();
  const url = '/api/public/order/' + c.t.code;
  const ok = (k, i) => c.call('POST', url, { items: [{ item_id: i, qty: 1 }], submit_key: k });
  // 5 distinct phones in parallel + 3 retries of the same request
  const results = await Promise.all([
    ok('phone-a-0001', c.item.id), ok('phone-b-0002', c.item.id), ok('phone-c-0003', c.item.id),
    ok('phone-d-0004', c.item2.id), ok('phone-e-0005', c.item2.id),
    ok('phone-a-0001', c.item.id), ok('phone-a-0001', c.item.id), ok('phone-a-0001', c.item.id)]);
  assert.ok(results.every((r) => r.status === 200 || r.status === 201), JSON.stringify(results.map((r) => [r.status, r.json])));
  const ids = new Set(results.map((r) => r.json.invoice_number));
  assert.strictEqual(ids.size, 1, 'one bill for the table');
  assert.strictEqual(results.filter((r) => r.json.duplicate).length, 3, 'retries answered as duplicates');
  assert.deepStrictEqual([...new Set(results.map((r) => r.json.round_no))].sort(), [1, 2, 3, 4, 5]);
  const open = c.db.prepare("SELECT COUNT(*) n FROM invoices WHERE table_id=? AND status NOT IN ('paid','void')").get(c.t.id).n;
  assert.strictEqual(open, 1);
  const rows = c.db.prepare('SELECT COUNT(*) n FROM invoice_items WHERE invoice_id=?').get([...ids][0]).n;
  assert.strictEqual(rows, 5, 'one row per distinct round, retries added nothing');
});

test('settling the bill closes the round-trip: scan shows no open bill, next order starts a fresh bill', async () => {
  const c = await boot();
  const first = (await c.call('POST', '/api/public/order/' + c.t.code, { items: [{ item_id: c.item.id, qty: 2 }], submit_key: 'settle-case-1' })).json;
  assert.strictEqual((await c.call('GET', '/api/public/menu/' + c.t.code)).json.has_open_bill, true);
  assert.strictEqual((await c.call('POST', '/api/pos/shifts/open', { opening_cash_toman: '0' }, c.admin)).status, 201);
  const paid = await c.call('POST', `/api/pos/invoices/${first.invoice_number}/settle`, { payments: [{ method: 'cash', amount: '640000' }] }, c.admin);
  assert.strictEqual(paid.status, 200, JSON.stringify(paid.json));
  const after = (await c.call('GET', '/api/public/menu/' + c.t.code)).json;
  assert.strictEqual(after.has_open_bill, false);
  const second = (await c.call('POST', '/api/public/order/' + c.t.code, { items: [{ item_id: c.item2.id, qty: 1 }], submit_key: 'settle-case-2' })).json;
  assert.notStrictEqual(second.invoice_number, first.invoice_number, 'a new bill, not the settled one');
  assert.strictEqual(second.round_no, 1);
  // an order can no longer be pushed into the settled bill
  assert.strictEqual(c.db.prepare('SELECT status FROM invoices WHERE id=?').get(first.invoice_number).status, 'settled');
});

test('display-only holds even when an open bill already exists', async () => {
  const c = await boot();
  await c.call('POST', '/api/public/order/' + c.t.code, { items: [{ item_id: c.item.id, qty: 1 }], submit_key: 'mode-open-01' });
  await c.call('PUT', '/api/themes/display-mode', { mode: 'display' }, c.admin);
  const r = await c.call('POST', '/api/public/order/' + c.t.code, { items: [{ item_id: c.item.id, qty: 1 }], submit_key: 'mode-open-02' });
  assert.strictEqual(r.status, 403); assert.strictEqual(r.json.error, 'display_only');
  const menu = (await c.call('GET', '/api/public/menu/' + c.t.code)).json;
  assert.strictEqual(menu.can_order, false); assert.strictEqual(menu.has_open_bill, true);
});

test('authorization: staff cannot publish or reconfigure, anonymous cannot read sync state', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('GET', '/api/sync/status')).status, 401);
  assert.strictEqual((await c.call('GET', '/api/sync/status', null, c.cashier)).status, 403);
  assert.strictEqual((await c.call('POST', '/api/sync/now', null, c.cashier)).status, 403);
  assert.strictEqual((await c.call('PUT', '/api/sync/settings', { public_base: 'https://evil.test' }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('PUT', '/api/themes/display-mode', { mode: 'display' }, c.cashier)).status, 403);
  const th = (await c.call('POST', '/api/themes', { name: 'تست', config: {} }, c.admin)).json;
  assert.strictEqual((await c.call('POST', `/api/themes/${th.id}/publish`, null, c.cashier)).status, 403);
});

test('dashboard exposes what customers see and how each channel is doing', async () => {
  const c = await boot();
  await c.call('GET', '/api/public/menu/' + c.t.code);
  const d = (await c.call('GET', '/api/dashboard', null, c.admin)).json;
  assert.strictEqual(d.menu.display_mode, 'display_order');
  assert.strictEqual(d.menu.tables, 1);
  assert.strictEqual(d.menu.items, 2);
  assert.ok(d.menu.theme_name);
  assert.strictEqual(d.sync.local.active_version, 1);
  assert.strictEqual(d.sync.local.sync_status, 'synced');
  assert.strictEqual(d.sync.online.sync_status, 'not_configured');
});

test('a structurally broken payload never replaces the live snapshot', () => {
  const good = { restaurant: { name: 'x' }, categories: [{ items: [] }], theme: { primary: '#000' }, display_mode: 'display' };
  assert.deepStrictEqual(sync.validatePayload(good), []);
  assert.deepStrictEqual(sync.validatePayload({ ...good, categories: 'nope' }), ['invalid_categories']);
  assert.deepStrictEqual(sync.validatePayload({ ...good, categories: [{}] }), ['invalid_categories']);
  assert.deepStrictEqual(sync.validatePayload({ ...good, theme: null }), ['invalid_theme']);
  assert.deepStrictEqual(sync.validatePayload({ ...good, display_mode: 'anything' }), ['invalid_display_mode']);
  assert.deepStrictEqual(sync.validatePayload(null), ['not_an_object']);
});
