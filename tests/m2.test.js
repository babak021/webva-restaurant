const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up-' + process.pid });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token, raw) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(raw ? { 'content-type': raw } : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: raw ? body : body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  return { server, call, login, base };
}

async function seedMenu(call, t) {
  const iran = (await call('POST', '/api/menu/categories', { name: 'غذای ایرانی' }, t)).json;
  const kebab = (await call('POST', '/api/menu/categories', { name: 'کباب', parent_id: iran.id }, t)).json;
  const item = (await call('POST', '/api/menu/items', { name: 'کباب کوبیده', category_id: kebab.id, station: 'kitchen', price_toman: '۱۲۰٬۰۰۰' }, t)).json;
  return { iran, kebab, item };
}

test('menu: category tree with subcategory; item price parsed from Persian digits, returned as string', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  const { item } = await seedMenu(call, t);
  assert.strictEqual(item.price_toman, '120000');
  const tree = (await call('GET', '/api/menu/tree', null, t)).json;
  assert.strictEqual(tree[0].name, 'غذای ایرانی');
  assert.strictEqual(tree[0].children[0].name, 'کباب');
  assert.strictEqual(tree[0].children[0].items[0].name, 'کباب کوبیده');
  server.close();
});

test('menu: item requires valid station and non-negative integer price', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  const c = (await call('POST', '/api/menu/categories', { name: 'x' }, t)).json;
  assert.strictEqual((await call('POST', '/api/menu/items', { name: 'a', category_id: c.id, station: 'nope', price_toman: 1 }, t)).status, 400);
  assert.strictEqual((await call('POST', '/api/menu/items', { name: 'a', category_id: c.id, station: 'bar', price_toman: -5 }, t)).status, 400);
  assert.strictEqual((await call('POST', '/api/menu/items', { name: 'a', category_id: c.id, station: 'bar', price_toman: '1.5' }, t)).status, 400);
  server.close();
});

test('menu: instant price change; cashier cannot edit menu', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  const { item } = await seedMenu(call, t);
  assert.strictEqual((await call('PUT', `/api/menu/items/${item.id}`, { price_toman: 150000 }, t)).json.price_toman, '150000');
  const c = await login('cashier', 'cashier123');
  assert.strictEqual((await call('PUT', `/api/menu/items/${item.id}`, { price_toman: 1 }, c)).status, 403);
  assert.strictEqual((await call('GET', '/api/menu/tree', null, c)).status, 200);
  server.close();
});

test('menu: image upload accepts png, rejects non-image and oversize', async () => {
  const { server, call, login, base } = await boot();
  const t = await login('admin', 'admin123');
  const { item } = await seedMenu(call, t);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const ok = await call('POST', `/api/menu/items/${item.id}/image`, png, t, 'image/png');
  assert.strictEqual(ok.status, 200);
  assert.match(ok.json.image, /^\/uploads\/.+\.png$/);
  assert.strictEqual((await fetch(base + ok.json.image)).status, 200);
  assert.strictEqual((await call('POST', `/api/menu/items/${item.id}/image`, Buffer.from('<svg/>'), t, 'image/svg+xml')).status, 415);
  assert.strictEqual((await call('POST', `/api/menu/items/${item.id}/image`, Buffer.from('not a png at all'), t, 'image/png')).status, 415);
  assert.strictEqual((await call('POST', `/api/menu/items/${item.id}/image`, Buffer.concat([png, Buffer.alloc(3 * 1024 * 1024)]), t, 'image/png')).status, 413);
  server.close();
});

test('tables: create, reserve, free; occupied/awaiting_settle not settable manually', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  const tb = (await call('POST', '/api/tables', { name: 'میز ۱' }, t)).json;
  assert.strictEqual(tb.status, 'free');
  assert.ok(tb.code && tb.code.length >= 8);
  const r = (await call('PUT', `/api/tables/${tb.id}/status`, { status: 'reserved', reserved_at: '2026-11-14T20:00' }, t)).json;
  assert.strictEqual(r.status, 'reserved');
  assert.strictEqual(r.reserved_at, '2026-11-14T20:00');
  assert.strictEqual((await call('PUT', `/api/tables/${tb.id}/status`, { status: 'occupied' }, t)).status, 400);
  assert.strictEqual((await call('PUT', `/api/tables/${tb.id}/status`, { status: 'free' }, t)).json.status, 'free');
  assert.strictEqual((await call('GET', '/api/tables?status=free', null, t)).json.length, 1);
  server.close();
});

test('QR public menu: no auth, item prices shown, NEVER a total; unknown table 404', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  await seedMenu(call, t);
  const tb = (await call('POST', '/api/tables', { name: 'میز ۲' }, t)).json;
  const r = await call('GET', `/api/public/menu/${tb.code}`);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.table.name, 'میز ۲');
  assert.strictEqual(r.json.categories[0].children[0].items[0].price_toman, '120000');
  const s = JSON.stringify(r.json);
  assert.ok(!/total|sum|subtotal|جمع/i.test(s), 'public payload must not contain totals');
  assert.ok(!('station' in r.json.categories[0].children[0].items[0]), 'internal fields hidden');
  assert.strictEqual((await call('GET', '/api/public/menu/NOPE')).status, 404);
  server.close();
});

test('QR public menu: hidden items excluded; module off -> 403', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  const { item } = await seedMenu(call, t);
  const tb = (await call('POST', '/api/tables', { name: 'T' }, t)).json;
  await call('PUT', `/api/menu/items/${item.id}`, { active: false }, t);
  assert.strictEqual((await call('GET', `/api/public/menu/${tb.code}`)).json.categories[0].children[0].items.length, 0);
  await call('PUT', '/api/modules/qr_menu', { enabled: false }, t);
  assert.strictEqual((await call('GET', `/api/public/menu/${tb.code}`)).status, 403);
  server.close();
});

test('QR page + panel views exist', () => {
  const fs = require('node:fs'), p = require('node:path');
  assert.ok(fs.existsSync(p.join(__dirname, '../app/ui/qr.html')));
});
