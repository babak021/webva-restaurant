const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up23-' + process.pid, printSend: async () => {}, syncTick: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  return { server, call, admin: await login('admin', 'admin123'), cashier: await login('cashier', 'cashier123') };
}

test('module gate is case-insensitive like Express routing (cashier cannot reach /api/ACCOUNTING)', async () => {
  const c = await boot();
  for (const p of ['/api/accounting/accounts', '/api/ACCOUNTING/accounts', '/api/Accounting/accounts', '/api/INVENTORY/items']) {
    assert.strictEqual((await c.call('GET', p, null, c.cashier)).status, 403, p);
  }
  assert.strictEqual((await c.call('GET', '/api/ACCOUNTING/accounts', null, c.admin)).status, 200);
  c.server.close();
});

test('module keys from Object.prototype are unknown, not 200', async () => {
  const c = await boot();
  for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const r = await c.call('PUT', '/api/modules/' + k, { enabled: true }, c.admin);
    assert.strictEqual(r.status, 404, k);
    assert.strictEqual(r.json.error, 'unknown_module');
  }
  c.server.close();
});

test('4xx thrown inside a route reports its code, not server_error', async () => {
  const c = await boot();
  const u = (await c.call('POST', '/api/users', { username: 'acc23', password: '12345678', role: 'accountant' }, c.admin)).json;
  const r = await c.call('PUT', '/api/users/' + u.id, { password: 'x' }, c.admin);
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.json.error, 'invalid');
  // malformed JSON keeps body-parser's type
  const bad = await fetch(`http://127.0.0.1:${c.server.address().port}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await bad.json()).error, 'entity.parse.failed');
  c.server.close();
});

test('electron shell: only http(s) goes to the OS, navigation pinned to the panel origin', () => {
  const src = fs.readFileSync(path.join(__dirname, '../app/main.js'), 'utf8');
  assert.match(src, /contextIsolation: true/);
  assert.match(src, /sandbox: true/);
  assert.doesNotMatch(src, /nodeIntegration: true/);
  assert.match(src, /if \(\/\^https\?:\\\/\\\/\/i\.test\(url\)\) shell\.openExternal\(url\)/);
  assert.match(src, /will-navigate/);
});
