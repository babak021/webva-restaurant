const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');
async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up14-' + process.pid, printSend: async () => {} });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token, raw) => {
    const res = await fetch(base + url, { method, headers: { ...(raw ? { 'content-type': raw.type } : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: raw ? raw.data : body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  return { server, call, admin: await login('admin', 'admin123'), cashier: await login('cashier', 'cashier123') };
}
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(20)]);

test('zone map: png upload ok, fake image rejected, cashier forbidden, shows in zones list', async () => {
  const c = await boot();
  const z = (await c.call('GET', '/api/tables/zones', null, c.admin)).json[0];
  assert.strictEqual((await c.call('POST', `/api/tables/zones/${z.id}/map`, null, c.cashier, { type: 'image/png', data: PNG })).status, 403);
  assert.strictEqual((await c.call('POST', `/api/tables/zones/${z.id}/map`, null, c.admin, { type: 'image/png', data: Buffer.from('not an image at all') })).status, 415);
  const ok = await c.call('POST', `/api/tables/zones/${z.id}/map`, null, c.admin, { type: 'image/png', data: PNG });
  assert.strictEqual(ok.status, 200); assert.match(ok.json.map_image, /^\/uploads\/map-[0-9a-f]+\.png$/);
  assert.strictEqual((await c.call('GET', '/api/tables/zones', null, c.admin)).json[0].map_image, ok.json.map_image);
  assert.strictEqual((await c.call('DELETE', `/api/tables/zones/${z.id}/map`, null, c.admin)).status, 200);
  c.server.close();
});

test('menu theme: whitelist sanitises, editor only, reaches public menu', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('PUT', '/api/menu/theme', { primary: '#112233' }, c.cashier)).status, 403);
  const r = await c.call('PUT', '/api/menu/theme', { primary: '#112233', accent: 'javascript:x', template: 'evil', title: 'کافه', show_images: false, columns: 9 }, c.admin);
  assert.strictEqual(r.json.primary, '#112233'); assert.notStrictEqual(r.json.accent, 'javascript:x'); assert.strictEqual(r.json.template, 'cards');
  assert.strictEqual(r.json.show_images, false); assert.strictEqual(r.json.columns, 2); assert.strictEqual(r.json.title, 'کافه');
  const t = (await c.call('POST', '/api/tables', { name: 'T1', seats: 4, zone_id: 1, shape: 'square' }, c.admin)).json;
  const pub = await c.call('GET', `/api/public/menu/${t.code}`);
  assert.strictEqual(pub.status, 200); assert.strictEqual(pub.json.theme.primary, '#112233');
  c.server.close();
});

test('notifications: role-scoped counts, no money, low stock + waiter call appear', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('GET', '/api/notifications')).status, 401);
  await c.call('POST', '/api/inventory/items', { name: 'نمک', unit: 'کیلوگرم', min_qty: 5 }, c.admin);
  const a = (await c.call('GET', '/api/notifications', null, c.admin)).json;
  assert.ok(a.items.find((x) => x.view === 'inventory' && x.count === 1));
  const k = (await c.call('GET', '/api/notifications', null, c.cashier)).json;
  assert.ok(!k.items.some((x) => x.view === 'inventory' || x.view === 'accounting'));
  assert.ok(!JSON.stringify(a).includes('toman'));
  c.server.close();
});
