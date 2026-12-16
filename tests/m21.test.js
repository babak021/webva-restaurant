const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');

const stub = { calls: [], fail: false };
const syncFetch = async (url, opt) => { stub.calls.push({ url, opt }); if (stub.fail) return { ok: false, status: 500 }; return { ok: true, status: 200 }; };

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up21-' + process.pid, printSend: async () => {}, syncFetch, syncTick: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, ct, headers: res.headers, json: ct.includes('json') ? await res.json().catch(() => null) : null, text: ct.includes('json') ? null : await res.text() };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  await call('POST', '/api/menu/seed-defaults', null, admin);
  const tree = (await call('GET', '/api/menu/tree', null, admin)).json;
  const item = (await call('POST', '/api/menu/items', { name: 'کباب', category_id: tree[0].id, station: 'kitchen', price_toman: '50000' }, admin)).json;
  const t1 = (await call('POST', '/api/tables', { name: 'میز ۱', seats: 4 }, admin)).json;
  const t2 = (await call('POST', '/api/tables', { name: 'میز ۲', seats: 2 }, admin)).json;
  return { server, call, admin, cashier: await login('cashier', 'cashier123'), item, t1, t2 };
}

test('version history lists both channels, and a stale rollback is refused rather than serving old prices', async () => {
  const c = await boot();
  await c.call('GET', '/api/public/menu/' + c.t1.code);           // local v1 @ 50000
  await c.call('PUT', '/api/menu/items/' + c.item.id, { price_toman: '61000' }, c.admin);
  await c.call('GET', '/api/public/menu/' + c.t1.code);           // local v2 @ 61000
  let vs = (await c.call('GET', '/api/sync/versions', null, c.admin)).json;
  assert.deepStrictEqual(vs.filter((v) => v.channel === 'local').map((v) => v.version), [2, 1]);
  assert.strictEqual(vs.find((v) => v.version === 1).status, 'superseded');
  assert.strictEqual(vs.find((v) => v.version === 2).status, 'active');

  const v1 = vs.find((v) => v.version === 1);
  const refused = await c.call('POST', `/api/sync/versions/${v1.id}/activate`, null, c.admin);
  assert.strictEqual(refused.status, 409);
  assert.strictEqual(refused.json.error, 'live_changed');

  // put the data back where it was: the old snapshot matches the live menu again, so the rollback is honest
  await c.call('PUT', '/api/menu/items/' + c.item.id, { price_toman: '50000' }, c.admin);
  await c.call('GET', '/api/public/menu/' + c.t1.code);           // local v3, same content as v1
  const ok = (await c.call('POST', `/api/sync/versions/${v1.id}/activate`, null, c.admin)).json;
  assert.strictEqual(ok.ok, true); assert.strictEqual(ok.version, 1);
  const pub = (await c.call('GET', '/api/public/menu/' + c.t1.code)).json;
  assert.strictEqual(pub.menu_version, 1);
  assert.strictEqual(pub.categories.flatMap((x) => x.items).find((i) => i.id === c.item.id).price_toman, '50000');
  vs = (await c.call('GET', '/api/sync/versions?channel=local', null, c.admin)).json;
  assert.deepStrictEqual(vs.map((v) => [v.version, v.status]), [[3, 'superseded'], [2, 'superseded'], [1, 'active']]);
});

test('online versions are recorded when published and can be re-published later', async () => {
  const c = await boot();
  await c.call('PUT', '/api/sync/settings', { online_publish_url: 'https://menu.example.test/publish', online_token: 'sign-key' }, c.admin);
  await c.call('GET', '/api/public/menu/' + c.t1.code);
  await c.call('POST', '/api/sync/now', null, c.admin);          // online v1
  await c.call('PUT', '/api/menu/items/' + c.item.id, { price_toman: '72000' }, c.admin);
  await c.call('GET', '/api/public/menu/' + c.t1.code);
  await c.call('POST', '/api/sync/now', null, c.admin);          // online v2
  const vs = (await c.call('GET', '/api/sync/versions?channel=online', null, c.admin)).json;
  assert.deepStrictEqual(vs.map((v) => [v.version, v.status]), [[2, 'active'], [1, 'superseded']]);
  stub.calls.length = 0;
  const re = (await c.call('POST', `/api/sync/versions/${vs[1].id}/activate`, null, c.admin)).json;
  assert.strictEqual(re.ok, true); assert.strictEqual(re.version, 1);
  assert.strictEqual(stub.calls.length, 1, 'one signed re-publish');
  const sent = JSON.parse(stub.calls[0].opt.body);
  assert.strictEqual(sent.version, 1);
  assert.strictEqual(sent.payload.categories.flatMap((x) => x.items).find((i) => i.id === c.item.id).price_toman, '50000');
  // local was not disturbed by an online rollback
  assert.strictEqual((await c.call('GET', '/api/sync/status', null, c.admin)).json.local.active_version, 2);
});

test('printable QR sheet: one page per channel, every active table, admin only', async () => {
  const c = await boot();
  const local = await c.call('GET', '/api/tables/qr-sheet?channel=local', null, c.admin);
  assert.strictEqual(local.status, 200);
  assert.match(local.ct, /text\/html/);
  assert.ok(local.text.includes('میز ۱') && local.text.includes('میز ۲'));
  assert.strictEqual((local.text.match(/data:image\/svg\+xml;base64/g) || []).length, 2, 'one QR image per table');
  assert.ok(local.text.includes('کانال محلی'));
  const firstQr = Buffer.from(local.text.match(/data:image\/svg\+xml;base64,([^"]+)/)[1], 'base64').toString();
  assert.ok(firstQr.includes('<svg'), 'the QR image decodes to real SVG');

  assert.strictEqual((await c.call('GET', '/api/tables/qr-sheet', null, c.cashier)).status, 403);
  // online sheet needs the public base and says so honestly when it is missing
  const noBase = await c.call('GET', '/api/tables/qr-sheet?channel=online', null, c.admin);
  assert.ok(noBase.text.includes('آدرس عمومی تنظیم نشده است'));
  await c.call('PUT', '/api/sync/settings', { public_base: 'https://menu.example.test' }, c.admin);
  const online = await c.call('GET', '/api/tables/qr-sheet?channel=online', null, c.admin);
  const urls = [...online.text.matchAll(/alt="([^"]*)"/g)].length;
  assert.strictEqual(urls, 2);
  const decoded = [...online.text.matchAll(/data:image\/svg\+xml;base64,([^"]+)/g)].length;
  assert.strictEqual(decoded, 2);
  assert.ok(online.text.includes('menu.example.test'));
});
