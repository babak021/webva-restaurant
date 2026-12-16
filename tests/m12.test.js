const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');

async function boot(enforceSetup = false) {
  const sent = [];
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up12-' + process.pid, printSend: async (ip, port, buf) => { sent.push(ip); }, enforceSetup });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token, ctype) => { const res = await fetch(base + url, { method, headers: { 'content-type': ctype || 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined || body === null ? undefined : (ctype ? body : JSON.stringify(body)) }); let json = null; try { json = await res.json(); } catch {} return { status: res.status, json }; };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123'), cashier = await login('cashier', 'cashier123');
  const mgr = (await call('POST', '/api/users', { username: 'mgr', password: 'Manager123', role: 'manager' }, admin)).status === 201 ? await login('mgr', 'Manager123') : null;
  const acc = (await call('POST', '/api/users', { username: 'acc', password: 'Account123', role: 'accountant' }, admin)).status === 201 ? await login('acc', 'Account123') : null;
  return { server, call, admin, cashier, mgr, acc, sent };
}
const seed = async (c) => {
  await c.call('POST', '/api/menu/seed-defaults', null, c.admin);
  const tree = (await c.call('GET', '/api/menu/tree', null, c.admin)).json;
  const food = tree.find((x) => x.name === 'غذا'), iran = food.children.find((x) => x.name === 'ایرانی');
  return { tree, food, iran, drinks: tree.find((x) => x.name === 'نوشیدنی') };
};

test('default structure: 6 main categories, غذا>ایرانی/فرنگی, نوشیدنی>گرم/سرد, each with its production section', async () => {
  const c = await boot(); const { tree, food, drinks } = await seed(c);
  assert.deepStrictEqual(tree.map((x) => x.name), ['غذا', 'پیش غذا', 'دسر', 'جگرسرا', 'نوشیدنی', 'قلیان‌سرا']);
  assert.deepStrictEqual(food.children.map((x) => x.name), ['ایرانی', 'فرنگی']); assert.deepStrictEqual(drinks.children.map((x) => x.name), ['گرم', 'سرد']);
  assert.deepStrictEqual(tree.map((x) => x.default_station), ['kitchen', 'kitchen', 'kitchen', 'jigar', 'bar', 'hookah']);
  assert.strictEqual((await c.call('POST', '/api/menu/seed-defaults', null, c.admin)).status, 409); // idempotent
  c.server.close();
});

test('only super admin and manager may edit menu; cashier & accountant forbidden on every write', async () => {
  const c = await boot(); const { iran } = await seed(c);
  const item = { name: 'کباب کوبیده', category_id: iran.id, price_toman: 120000 };
  for (const t of [c.cashier, c.acc]) {
    assert.strictEqual((await c.call('POST', '/api/menu/items', item, t)).status, 403);
    assert.strictEqual((await c.call('POST', '/api/menu/categories', { name: 'x' }, t)).status, 403);
  }
  const m = await c.call('POST', '/api/menu/items', item, c.mgr); assert.strictEqual(m.status, 201);
  assert.strictEqual(m.json.station, 'kitchen'); // inherited from the category: no manual station needed
  assert.strictEqual((await c.call('PUT', `/api/menu/items/${m.json.id}`, { price_toman: 130000 }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('PUT', `/api/menu/items/${m.json.id}`, { price_toman: '۱۳۰٬۰۰۰' }, c.mgr)).json.price_toman, '130000');
  assert.strictEqual((await c.call('DELETE', `/api/menu/items/${m.json.id}`, null, c.cashier)).status, 403);
  assert.strictEqual((await c.call('DELETE', `/api/menu/items/${m.json.id}`, null, c.mgr)).status, 200);
  c.server.close();
});

test('category depth limited to main>sub; duplicates refused; non-empty category cannot be deleted', async () => {
  const c = await boot(); const { food, iran } = await seed(c);
  assert.strictEqual((await c.call('POST', '/api/menu/categories', { name: 'کباب', parent_id: iran.id }, c.admin)).json.error, 'max_depth');
  assert.strictEqual((await c.call('POST', '/api/menu/categories', { name: 'ایرانی', parent_id: food.id }, c.admin)).status, 409);
  const it = (await c.call('POST', '/api/menu/items', { name: 'a', category_id: iran.id, price_toman: 1 }, c.admin)).json;
  assert.strictEqual((await c.call('DELETE', `/api/menu/categories/${iran.id}`, null, c.admin)).json.error, 'category_not_empty');
  assert.strictEqual((await c.call('DELETE', `/api/menu/categories/${food.id}`, null, c.admin)).json.error, 'category_not_empty');
  await c.call('DELETE', `/api/menu/items/${it.id}`, null, c.admin);
  assert.strictEqual((await c.call('DELETE', `/api/menu/categories/${iran.id}`, null, c.admin)).status, 200);
  c.server.close();
});

test('delete: unused item removed; item with sales history archived (hidden, history intact)', async () => {
  const c = await boot(); const { iran } = await seed(c);
  const a = (await c.call('POST', '/api/menu/items', { name: 'A', category_id: iran.id, price_toman: 5000 }, c.admin)).json;
  const b = (await c.call('POST', '/api/menu/items', { name: 'B', category_id: iran.id, price_toman: 7000 }, c.admin)).json;
  const t = (await c.call('POST', '/api/tables', { name: 'T' }, c.admin)).json;
  await c.call('POST', '/api/orders', { table_id: t.id, items: [{ item_id: b.id, qty: 1 }] }, c.cashier);
  assert.strictEqual((await c.call('DELETE', `/api/menu/items/${a.id}`, null, c.admin)).json.archived, false);
  assert.strictEqual((await c.call('DELETE', `/api/menu/items/${b.id}`, null, c.admin)).json.archived, true);
  const names = (await c.call('GET', '/api/menu/tree', null, c.admin)).json.flatMap((x) => x.children).flatMap((x) => x.items).map((x) => x.name);
  assert.ok(!names.includes('A') && !names.includes('B'));
  assert.strictEqual((await c.call('POST', '/api/orders', { table_id: t.id, items: [{ item_id: b.id, qty: 1 }] }, c.cashier)).status, 400); // cannot be ordered any more
  const inv = (await c.call('GET', '/api/pos/invoices?status=open', null, c.cashier)).json[0]; assert.strictEqual(inv.items[0].name, 'B'); // history intact
  c.server.close();
});

test('recipe with per-ingredient section; cost, margin and portions computed; sold-out blocks QR orders only', async () => {
  const c = await boot(); const { iran } = await seed(c);
  const item = (await c.call('POST', '/api/menu/items', { name: 'کباب', category_id: iran.id, price_toman: 100000 }, c.admin)).json;
  const meat = (await c.call('POST', '/api/inventory/items', { name: 'گوشت', unit: 'g', min_qty: 100 }, c.admin)).json;
  const mint = (await c.call('POST', '/api/inventory/items', { name: 'شربت نعنا', unit: 'ml', min_qty: 0 }, c.admin)).json;
  const sup = (await c.call('POST', '/api/inventory/suppliers', { name: 'S' }, c.admin)).json;
  await c.call('POST', '/api/inventory/purchases', { supplier_id: sup.id, payment: 'cash', lines: [{ item_id: meat.id, qty: 1000, total_cost_toman: 600000 }, { item_id: mint.id, qty: 100, total_cost_toman: 10000 }] }, c.admin);
  assert.strictEqual((await c.call('PUT', `/api/menu/items/${item.id}/recipe`, { lines: [{ item_id: meat.id, qty: 150 }] }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('PUT', `/api/menu/items/${item.id}/recipe`, { lines: [{ item_id: meat.id, qty: 150, station: 'nope' }] }, c.mgr)).status, 400);
  assert.strictEqual((await c.call('PUT', `/api/menu/items/${item.id}/recipe`, { lines: [{ item_id: meat.id, qty: 150, station: 'kitchen' }, { item_id: mint.id, qty: 50, station: 'bar' }] }, c.mgr)).status, 200);
  const it = (await c.call('GET', `/api/menu/items/${item.id}`, null, c.admin)).json;
  assert.deepStrictEqual(it.recipe.map((l) => [l.name, l.station]), [['گوشت', 'kitchen'], ['شربت نعنا', 'bar']]);
  assert.strictEqual(it.cost_toman, String(90000 + 5000)); assert.strictEqual(it.margin_toman, '5000'); assert.strictEqual(it.available_portions, 2); // min(1000/150=6, 100/50=2)
  const t = (await c.call('POST', '/api/tables', { name: 'Q' }, c.admin)).json, code = (await c.call('GET', '/api/tables', null, c.admin)).json[0].code;
  // support work for the bar (mint syrup for a kitchen dish) + ticket sent to the bar printer
  await c.call('POST', '/api/orders/print/printers', { name: 'bar', station: 'bar', ip: '192.168.1.22', port: 9100, width_dots: 576 }, c.admin);
  await c.call('POST', '/api/orders', { table_id: t.id, items: [{ item_id: item.id, qty: 1 }] }, c.cashier);
  const sup2 = (await c.call('GET', '/api/orders/station/bar/support', null, c.admin)).json; assert.strictEqual(sup2[0].ingredient, 'شربت نعنا'); assert.strictEqual(sup2[0].need, 50);
  await new Promise((r) => setTimeout(r, 60)); assert.ok(c.sent.includes('192.168.1.22'));
  assert.strictEqual((await c.call('GET', '/api/orders/station/bar/support', null, c.cashier)).status, 200);
  // low stock list
  await c.call('POST', '/api/inventory/waste', { item_id: meat.id, qty: 950, reason: 'test' }, c.admin);
  const low = (await c.call('GET', '/api/menu/low-stock', null, c.admin)).json; assert.ok(low.some((x) => x.name === 'گوشت' && x.used_in.includes('کباب')));
  const tr = (await c.call('GET', '/api/menu/tree', null, c.admin)).json.flatMap((x) => x.children).flatMap((x) => x.items).find((x) => x.id === item.id);
  assert.strictEqual(tr.sold_out, true); assert.strictEqual(tr.low_stock, true);
  const q = await c.call('POST', `/api/public/order/${code}`, { items: [{ item_id: item.id, qty: 1 }] }); assert.strictEqual(q.status, 409); assert.strictEqual(q.json.error, 'sold_out');
  assert.strictEqual((await c.call('POST', '/api/orders', { table_id: t.id, items: [{ item_id: item.id, qty: 1 }] }, c.cashier)).status, 201); // staff may still override
  c.server.close();
});

test('customer menu never exposes station, cost, stock, recipe or internal flags; sold-out flag only', async () => {
  const c = await boot(); const { iran } = await seed(c);
  const item = (await c.call('POST', '/api/menu/items', { name: 'کباب', category_id: iran.id, price_toman: 100000, popular: true, prep_min: 15, description: 'خوشمزه' }, c.admin)).json;
  const t = (await c.call('POST', '/api/tables', { name: 'Q' }, c.admin)).json, code = (await c.call('GET', '/api/tables', null, c.admin)).json[0].code;
  const pub = (await c.call('GET', `/api/public/menu/${code}`)).json;
  const raw = JSON.stringify(pub);
  for (const k of ['station', 'cost_toman', 'margin', 'recipe', 'available_portions', 'low_stock', 'ingredient', 'default_station', 'deleted', 'qty']) assert.ok(!raw.includes(k), 'leaked ' + k);
  const pi = pub.categories.flatMap((x) => x.children).flatMap((x) => x.items)[0];
  assert.deepStrictEqual(Object.keys(pi).sort(), ['description', 'id', 'image', 'name', 'popular', 'prep_min', 'price_toman', 'sold_out']);
  assert.ok(!/total/i.test(raw));
  c.server.close();
});

test('smart stock respects inventory module off (no sold-out logic, no ingredient endpoints)', async () => {
  const c = await boot(); const { iran } = await seed(c);
  const item = (await c.call('POST', '/api/menu/items', { name: 'x', category_id: iran.id, price_toman: 1000 }, c.admin)).json;
  await c.call('PUT', '/api/modules/inventory', { enabled: false }, c.admin);
  assert.strictEqual((await c.call('PUT', `/api/menu/items/${item.id}/recipe`, { lines: [] }, c.admin)).status, 403);
  assert.deepStrictEqual((await c.call('GET', '/api/menu/low-stock', null, c.admin)).json, []);
  const tr = (await c.call('GET', '/api/menu/tree', null, c.admin)).json[0].children[0].items[0]; assert.strictEqual(tr.available_portions, null); assert.strictEqual(tr.sold_out, false);
  c.server.close();
});

test('setup seeds the starter menu; image upload replaces old file and can be removed; validation', async () => {
  const c = await boot(); const { iran } = await seed(c);
  const it = (await c.call('POST', '/api/menu/items', { name: 'x', category_id: iran.id, price_toman: 1000 }, c.admin)).json;
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
  const up = await c.call('POST', `/api/menu/items/${it.id}/image`, png, c.mgr, 'image/png'); assert.strictEqual(up.status, 200); assert.match(up.json.image, /^\/uploads\//);
  assert.strictEqual((await c.call('POST', `/api/menu/items/${it.id}/image`, png, c.cashier, 'image/png')).status, 403);
  assert.strictEqual((await c.call('DELETE', `/api/menu/items/${it.id}/image`, null, c.mgr)).json.image, null);
  for (const bad of [{ price_toman: -1 }, { price_toman: '1.5' }, { prep_min: 0 }, { prep_min: 999 }, { name: '' }, { category_id: 99999 }, { station: 'x' }]) assert.strictEqual((await c.call('POST', '/api/menu/items', { name: 'v', category_id: iran.id, price_toman: 1, ...bad }, c.admin)).status, 400, JSON.stringify(bad));
  assert.strictEqual((await c.call('POST', '/api/menu/items', { name: 'x', category_id: iran.id, price_toman: 1 }, c.admin)).status, 409); // duplicate in same category
  c.server.close();
});
