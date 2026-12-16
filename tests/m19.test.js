const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');

const stub = { calls: [], fail: false, status: 200 };
const syncFetch = async (url, opt) => { stub.calls.push({ url, opt }); if (stub.fail) return { ok: false, status: 500 }; return { ok: stub.status < 400, status: stub.status }; };

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up19-' + process.pid, printSend: async () => {}, syncFetch });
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
async function seed(c) {
  await c.call('POST', '/api/menu/seed-defaults', null, c.admin);
  const tree = (await c.call('GET', '/api/menu/tree', null, c.admin)).json;
  const it = (await c.call('POST', '/api/menu/items', { name: 'سوپ', category_id: tree.find((x) => x.name === 'پیش غذا').id, station: 'kitchen', price_toman: '50000' }, c.admin)).json;
  const t = (await c.call('POST', '/api/tables', { name: 'میز ۷', seats: 4 }, c.admin)).json;
  return { it, t };
}

test('local channel: snapshot versions follow the live menu, old versions never overwritten', async () => {
  const c = await boot(); const { it, t } = await seed(c);
  const first = (await c.call('GET', '/api/public/menu/' + t.code)).json;
  assert.strictEqual(first.menu_version, 1);
  assert.strictEqual(first.theme.primary, '#d4a24c');
  // same menu again -> same version, no churn
  assert.strictEqual((await c.call('GET', '/api/public/menu/' + t.code)).json.menu_version, 1);
  // a price change is detected without republishing a theme
  await c.call('PUT', '/api/menu/items/' + it.id, { price_toman: '61000' }, c.admin);
  const second = (await c.call('GET', '/api/public/menu/' + t.code)).json;
  assert.strictEqual(second.menu_version, 2);
  assert.ok(second.categories.flatMap((x) => x.items).some((x) => x.price_toman === '61000'));
  const st = (await c.call('GET', '/api/sync/status', null, c.admin)).json;
  assert.strictEqual(st.local.sync_status, 'synced'); assert.strictEqual(st.local.active_version, 2);
  assert.strictEqual(st.online.configured, false); assert.strictEqual(st.online.sync_status, 'not_configured');
  const snaps = (await c.call('GET', '/api/sync/snapshots', null, c.admin)).json;
  assert.deepStrictEqual(snaps.filter((s) => s.channel === 'local').map((s) => s.version).sort(), [1, 2]);
  assert.strictEqual(snaps.find((s) => s.version === 1 && s.channel === 'local').status, 'superseded');
  c.server.close();
});

test('online channel: config is HTTPS-only, token never returns, signed publish drains the outbox', async () => {
  const c = await boot(); const { t } = await seed(c);
  await c.call('GET', '/api/public/menu/' + t.code); // local v1, one online event queued
  assert.strictEqual((await c.call('PUT', '/api/sync/settings', { online_publish_url: 'http://evil.example/x' }, c.admin)).status, 400);
  assert.strictEqual((await c.call('PUT', '/api/sync/settings', { online_publish_url: 'https://menu.example.test/publish', online_token: 'secret-token' }, c.admin)).status, 200);
  const cfg = (await c.call('GET', '/api/sync/settings', null, c.admin)).json;
  assert.strictEqual(cfg.has_token, true); assert.strictEqual(cfg.online_token, undefined);
  assert.strictEqual((await c.call('PUT', '/api/sync/settings', { online_publish_url: 'https://x.test/y' }, c.cashier)).status, 403);

  stub.calls.length = 0; stub.fail = false;
  const now = (await c.call('POST', '/api/sync/now', null, c.admin)).json;
  assert.strictEqual(now.online.sync_status, 'synced'); assert.strictEqual(now.online.active_version, 1);
  assert.strictEqual(stub.calls.length, 1);
  assert.match(stub.calls[0].url, /^https:\/\/menu\.example\.test\/publish$/);
  assert.match(stub.calls[0].opt.headers['x-webva-signature'], /^[0-9a-f]{64}$/);
  const body = JSON.parse(stub.calls[0].opt.body);
  assert.strictEqual(body.version, 1); assert.strictEqual(body.payload.display_mode, 'display_order');

  // a menu change produces a second event that fails, is retried, and lands without duplicating the first
  await c.call('PUT', '/api/menu/items/' + (await c.call('GET', '/api/menu/tree', null, c.admin)).json[1].items[0].id, { price_toman: '77000' }, c.admin);
  await c.call('GET', '/api/public/menu/' + t.code);
  stub.fail = true;
  const failed = (await c.call('POST', '/api/sync/now', null, c.admin)).json;
  assert.strictEqual(failed.online.sync_status, 'failed'); assert.strictEqual(failed.online.failed, 1);
  stub.fail = false; const before = stub.calls.length;
  const retried = (await c.call('POST', '/api/sync/retry', null, c.admin)).json;
  assert.strictEqual(retried.online.sync_status, 'synced'); assert.strictEqual(retried.online.pending, 0);
  assert.strictEqual(stub.calls.length, before + 1, 'only the failed event is sent again');
  c.server.close();
});

test('one logical table, two channel addresses; public base drives the online QR', async () => {
  const c = await boot(); const { t } = await seed(c);
  const local = (await c.call('GET', `/api/tables/${t.id}/qr-url`, null, c.admin)).json;
  assert.ok(local.local.includes('/m/' + t.code)); assert.strictEqual(local.online, null);
  await c.call('PUT', '/api/sync/settings', { public_base: 'https://menu.example.test' }, c.admin);
  const both = (await c.call('GET', `/api/tables/${t.id}/qr-url`, null, c.admin)).json;
  assert.strictEqual(both.online, 'https://menu.example.test/m/' + t.code);
  assert.ok(both.local.endsWith('/m/' + t.code)); assert.notStrictEqual(both.local, both.online);
  const res = await fetch('http://127.0.0.1:' + c.server.address().port + `/api/tables/${t.id}/qr.svg?channel=online`, { headers: { authorization: 'Bearer ' + c.admin } });
  assert.strictEqual(res.headers.get('x-qr-url'), encodeURI('https://menu.example.test/m/' + t.code));
  c.server.close();
});
