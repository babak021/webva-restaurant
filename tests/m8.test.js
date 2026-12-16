const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');

async function boot(opts = {}) {
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up8-' + process.pid, ...opts });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json;
  return { server, call, login };
}

test('enforcePasswordChange: default password blocks everything except change-password until changed', async () => {
  const c = await boot({ enforcePasswordChange: true });
  const l = await c.login('admin', 'admin123');
  assert.strictEqual(l.must_change_password, true);
  assert.strictEqual((await c.call('GET', '/api/menu/tree', null, l.token)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/menu/tree', null, l.token)).json.error, 'password_change_required');
  assert.strictEqual((await c.call('GET', '/api/me', null, l.token)).status, 200);
  assert.strictEqual((await c.call('POST', '/api/me/password', { current: 'wrong', next: 'Str0ng-pass-1' }, l.token)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/me/password', { current: 'admin123', next: 'short' }, l.token)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/me/password', { current: 'admin123', next: 'admin123' }, l.token)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/me/password', { current: 'admin123', next: 'Str0ng-pass-1' }, l.token)).status, 200);
  assert.strictEqual((await c.call('GET', '/api/menu/tree', null, l.token)).status, 200);
  assert.strictEqual((await c.call('POST', '/api/login', { username: 'admin', password: 'admin123' })).status, 401);
  const again = await c.login('admin', 'Str0ng-pass-1');
  assert.strictEqual(again.must_change_password, false);
  c.server.close();
});

test('password change kills the user other sessions', async () => {
  const c = await boot({ enforcePasswordChange: true });
  const a = await c.login('cashier', 'cashier123'), b = await c.login('cashier', 'cashier123');
  await c.call('POST', '/api/me/password', { current: 'cashier123', next: 'Another-pass-9' }, a.token);
  assert.strictEqual((await c.call('GET', '/api/me', null, b.token)).status, 401);
  assert.strictEqual((await c.call('GET', '/api/me', null, a.token)).status, 200);
  c.server.close();
});

test('without enforcePasswordChange (tests/dev) default login works normally', async () => {
  const c = await boot();
  const l = await c.login('admin', 'admin123');
  assert.strictEqual((await c.call('GET', '/api/menu/tree', null, l.token)).status, 200);
  c.server.close();
});
