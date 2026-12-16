const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:' });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  return { server, call, login };
}

test('seed: admin and cashier can log in; bad password rejected', async () => {
  const { server, call, login } = await boot();
  assert.ok(await login('admin', 'admin123'));
  assert.ok(await login('cashier', 'cashier123'));
  assert.strictEqual((await call('POST', '/api/login', { username: 'admin', password: 'x' })).status, 401);
  server.close();
});

test('unauthenticated /api/me -> 401', async () => {
  const { server, call } = await boot();
  assert.strictEqual((await call('GET', '/api/me')).status, 401);
  server.close();
});

test('module gate: disabled module endpoint -> 403, re-enabled -> 200', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  assert.strictEqual((await call('GET', '/api/inventory/ping', null, t)).status, 200);
  assert.strictEqual((await call('PUT', '/api/modules/inventory', { enabled: false }, t)).status, 200);
  assert.strictEqual((await call('GET', '/api/inventory/ping', null, t)).status, 403);
  await call('PUT', '/api/modules/inventory', { enabled: true }, t);
  assert.strictEqual((await call('GET', '/api/inventory/ping', null, t)).status, 200);
  server.close();
});

test('dependency: disabling orders disables pos/kds dependents effectively', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  await call('PUT', '/api/modules/orders', { enabled: false }, t);
  assert.strictEqual((await call('GET', '/api/pos/ping', null, t)).status, 403);
  const mods = (await call('GET', '/api/modules', null, t)).json;
  assert.strictEqual(mods.find((m) => m.key === 'pos').effective, false);
  assert.strictEqual(mods.find((m) => m.key === 'pos').enabled, true); // own switch untouched
  await call('PUT', '/api/modules/orders', { enabled: true }, t);
  assert.strictEqual((await call('GET', '/api/pos/ping', null, t)).status, 200);
  server.close();
});

test('core modules cannot be disabled', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  assert.strictEqual((await call('PUT', '/api/modules/menu', { enabled: false }, t)).status, 400);
  assert.strictEqual((await call('PUT', '/api/modules/settings', { enabled: false }, t)).status, 400);
  server.close();
});

test('RBAC: cashier cannot change modules or reach accounting', async () => {
  const { server, call, login } = await boot();
  const c = await login('cashier', 'cashier123');
  assert.strictEqual((await call('PUT', '/api/modules/inventory', { enabled: false }, c)).status, 403);
  assert.strictEqual((await call('GET', '/api/accounting/ping', null, c)).status, 403);
  assert.strictEqual((await call('GET', '/api/pos/ping', null, c)).status, 200);
  server.close();
});

test('module changes are audited', async () => {
  const { server, call, login } = await boot();
  const t = await login('admin', 'admin123');
  await call('PUT', '/api/modules/crm', { enabled: false }, t);
  const log = (await call('GET', '/api/audit', null, t)).json;
  assert.ok(log.some((l) => l.action === 'module.disable' && l.target === 'crm'));
  server.close();
});

test('UI invariant: every sidebar data-view has #view-<slug> container, in required order', () => {
  const html = fs.readFileSync(path.join(__dirname, '../app/ui/index.html'), 'utf8');
  const nav = [...html.matchAll(/<button[^>]*data-view="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(nav, ['dashboard', 'pos', 'orders', 'tables', 'menu', 'inventory', 'accounting', 'reports', 'crm', 'settings']);
  for (const v of nav) assert.ok(html.includes(`id="view-${v}"`), `missing #view-${v}`);
});

test('GET /api/modules exposes allowed roles so the UI can hide what a role cannot use', async () => {
  const { server, call, login } = await boot();
  const t = await login('cashier', 'cashier123');
  const mods = (await call('GET', '/api/modules', null, t)).json;
  assert.deepStrictEqual(mods.find((m) => m.key === 'accounting').roles, ['admin', 'accountant', 'manager']);
  assert.ok(mods.find((m) => m.key === 'pos').roles.includes('cashier'));
  server.close();
});
