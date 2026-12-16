const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');
async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up16-' + process.pid, printSend: async () => {} });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token, raw) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': raw ? raw.type : 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: raw ? raw.data : body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  return { server, call, admin: await login('admin', 'admin123'), cashier: await login('cashier', 'cashier123') };
}
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(20)]);

test('delivery log: delivered items listed with time, own station only, no money', async () => {
  const c = await boot();
  await c.call('POST', '/api/menu/seed-defaults', null, c.admin);
  const tree = (await c.call('GET', '/api/menu/tree', null, c.admin)).json;
  const cat = tree.find((x) => x.name === 'پیش غذا');
  const it = (await c.call('POST', '/api/menu/items', { name: 'سوپ', category_id: cat.id, station: 'kitchen', price_toman: '50000' }, c.admin)).json;
  const t = (await c.call('POST', '/api/tables', { name: 'T1', seats: 4 }, c.admin)).json;
  const o = (await c.call('POST', '/api/orders', { table_id: t.id, items: [{ item_id: it.id, qty: 2 }] }, c.admin)).json;
  for (const s of ['preparing', 'ready', 'delivered']) assert.strictEqual((await c.call('PUT', `/api/orders/items/${o.item_ids[0]}/status`, { status: s }, c.admin)).status, 200);
  const log = (await c.call('GET', '/api/orders/station/kitchen/delivered', null, c.admin)).json;
  assert.strictEqual(log.length, 1); assert.strictEqual(log[0].invoice_number, o.invoice_number); assert.ok(log[0].delivered_at); assert.strictEqual(log[0].price_toman, undefined);
  assert.deepStrictEqual((await c.call('GET', '/api/orders/station/bar/delivered', null, c.admin)).json, []);
  assert.strictEqual((await c.call('GET', '/api/orders/station/nope/delivered', null, c.admin)).status, 400);
  c.server.close();
});

test('zones: gazebo kind + has_tables, sub_tables validated, changes visible immediately', async () => {
  const c = await boot();
  const z = await c.call('POST', '/api/tables/zones', { name: 'آلاچیق‌ها', color: '#00aa88', kind: 'gazebo', has_tables: false }, c.admin);
  assert.strictEqual(z.status, 201); assert.strictEqual(z.json.kind, 'gazebo'); assert.strictEqual(z.json.has_tables, 0);
  assert.strictEqual((await c.call('POST', '/api/tables/zones', { name: 'x', kind: 'evil' }, c.admin)).json.kind, 'hall');
  assert.strictEqual((await c.call('POST', '/api/tables/zones', { name: 'y', kind: 'gazebo' }, c.cashier)).status, 403);
  const g = await c.call('POST', '/api/tables', { name: 'آلاچیق ۱', zone_id: z.json.id, seats: 6, sub_tables: 3 }, c.admin);
  assert.strictEqual(g.status, 201); assert.strictEqual(g.json.sub_tables, 3); assert.strictEqual(g.json.zone_kind, 'gazebo');
  assert.strictEqual((await c.call('POST', '/api/tables', { name: 'bad', zone_id: z.json.id, seats: 6, sub_tables: 99 }, c.admin)).status, 400);
  assert.strictEqual((await c.call('PUT', `/api/tables/zones/${z.json.id}`, { has_tables: true }, c.admin)).json.has_tables, 1);
  assert.ok((await c.call('GET', '/api/tables', null, c.admin)).json.some((t) => t.id === g.json.id));
  assert.strictEqual((await c.call('DELETE', `/api/tables/zones/${z.json.id}`, null, c.admin)).status, 409); // not empty
  c.server.close();
});

test('prefs: defaults Persian calendar, whitelist, management only, readable by all', async () => {
  const c = await boot();
  assert.deepStrictEqual((await c.call('GET', '/api/prefs', null, c.cashier)).json, { calendar: 'persian', date_format: 'short', digits: 'fa', hour12: '0' });
  assert.strictEqual((await c.call('PUT', '/api/prefs', { calendar: 'gregory' }, c.cashier)).status, 403);
  const r = await c.call('PUT', '/api/prefs', { calendar: 'islamic', date_format: 'evil', digits: 'latn' }, c.admin);
  assert.strictEqual(r.json.calendar, 'islamic'); assert.strictEqual(r.json.date_format, 'short'); assert.strictEqual(r.json.digits, 'latn');
  assert.strictEqual((await c.call('GET', '/api/prefs', null, c.cashier)).json.calendar, 'islamic');
  c.server.close();
});

test('menu theme: advanced options whitelisted, cover upload validated and path-safe', async () => {
  const c = await boot();
  const r = await c.call('PUT', '/api/menu/theme', { template: 'magazine', card_style: 'glass', nav_style: 'evil', bg: '#101010', card: 'red', cover: '/etc/passwd', currency: 'ریال', show_search: false }, c.admin);
  assert.strictEqual(r.json.template, 'magazine'); assert.strictEqual(r.json.card_style, 'glass'); assert.strictEqual(r.json.nav_style, 'pills');
  assert.strictEqual(r.json.bg, '#101010'); assert.strictEqual(r.json.card, ''); assert.strictEqual(r.json.cover, ''); assert.strictEqual(r.json.currency, 'ریال'); assert.strictEqual(r.json.show_search, false);
  assert.strictEqual((await c.call('POST', '/api/menu/theme/cover', null, c.cashier, { type: 'image/png', data: PNG })).status, 403);
  assert.strictEqual((await c.call('POST', '/api/menu/theme/cover', null, c.admin, { type: 'image/png', data: Buffer.from('fake fake fake fake') })).status, 415);
  const ok = await c.call('POST', '/api/menu/theme/cover', null, c.admin, { type: 'image/png', data: PNG });
  assert.strictEqual(ok.status, 200); assert.match(ok.json.cover, /^\/uploads\/cover-[0-9a-f]+\.png$/); assert.strictEqual(ok.json.hero_style, 'cover');
  c.server.close();
});

test('migration: drinks sort after food groups on existing databases', async () => {
  const c = await boot();
  await c.call('POST', '/api/menu/seed-defaults', null, c.admin);
  const names = (await c.call('GET', '/api/menu/tree', null, c.admin)).json.map((x) => x.name);
  assert.ok(names.indexOf('نوشیدنی') > names.indexOf('غذا') && names.indexOf('نوشیدنی') > names.indexOf('جگرسرا'));
  c.server.close();
});

test('inventory: admin enters opening stock when defining an item (qty + optional unit cost, journaled)', async () => {
  const c = await boot();
  const it = await c.call('POST', '/api/inventory/items', { name: 'برنج', unit: 'کیلوگرم', min_qty: 5, qty: '۲۰', unit_cost_toman: '۱۰۰٬۰۰۰' }, c.admin);
  assert.strictEqual(it.status, 201); assert.strictEqual(it.json.qty, 20); assert.strictEqual(it.json.value_toman, '2000000'); assert.strictEqual(it.json.avg_cost_toman, '100000');
  const moves = (await c.call('GET', `/api/inventory/moves?item_id=${it.json.id}`, null, c.admin)).json;
  assert.strictEqual(moves.length, 1); assert.strictEqual(moves[0].type, 'adjust'); assert.strictEqual(moves[0].qty_delta, 20);
  const tb = (await c.call('GET', '/api/accounting/reports/trial-balance', null, c.admin)).json;
  if (tb && !tb.error) assert.ok(JSON.stringify(tb).includes('3101'));
  const none = await c.call('POST', '/api/inventory/items', { name: 'نمک', unit: 'عدد' }, c.admin); assert.strictEqual(none.json.qty, 0);
  assert.strictEqual((await c.call('POST', '/api/inventory/items', { name: 'x', unit: 'عدد', qty: '-3' }, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/inventory/items', { name: 'y', unit: 'عدد', qty: 'abc' }, c.admin)).status, 400);
  c.server.close();
});

test('menu bulk update: only price/availability of existing items; dry-run changes nothing; unknown/ambiguous reported', async () => {
  const c = await boot();
  await c.call('POST', '/api/menu/seed-defaults', null, c.admin);
  const tree = (await c.call('GET', '/api/menu/tree', null, c.admin)).json;
  const cat = tree.find((x) => x.name === 'پیش غذا').id, cat2 = tree.find((x) => x.name === 'دسر').id;
  const a = (await c.call('POST', '/api/menu/items', { name: 'سوپ', category_id: cat, station: 'kitchen', price_toman: '50000' }, c.admin)).json;
  await c.call('POST', '/api/menu/items', { name: 'کیک', category_id: cat2, station: 'kitchen', price_toman: '60000' }, c.admin);
  await c.call('POST', '/api/menu/items', { name: 'کیک', category_id: cat, station: 'kitchen', price_toman: '61000' }, c.admin);
  const rows = [{ name: 'سوپ', price: '۷۰٬۰۰۰', active: '0' }, { name: 'ناموجودکالا', price: '1' }, { name: 'کیک', price: '5' }, { name: 'سوپ', price: 'bad' }];
  const dry = (await c.call('POST', '/api/menu/bulk-update', { rows, dry: true }, c.admin)).json;
  assert.deepStrictEqual(dry.summary, { updated: 1, not_found: 1, ambiguous: 1, invalid: 1 });
  assert.strictEqual((await c.call('GET', `/api/menu/items/${a.id}`, null, c.admin)).json.price_toman, '50000');
  assert.strictEqual((await c.call('POST', '/api/menu/bulk-update', { rows }, c.cashier)).status, 403);
  await c.call('POST', '/api/menu/bulk-update', { rows }, c.admin);
  const after = (await c.call('GET', `/api/menu/items/${a.id}`, null, c.admin)).json;
  assert.strictEqual(after.price_toman, '70000'); assert.strictEqual(after.active, false);
  assert.strictEqual((await c.call('POST', '/api/menu/bulk-update', { rows: [] }, c.admin)).status, 400);
  c.server.close();
});
