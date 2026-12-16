const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app/server/index.js');

async function boot(opts = {}) {
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-m9-' + process.pid, enforceSetup: true, ...opts });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  return { server, call };
}

// 1x1 1-pixel valid PNG base64
const VALID_PNG_BASE64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('fresh install with enforceSetup requires setup, provisions superadmin and company, then rejects repeat setup', async () => {
  const c = await boot();
  assert.deepEqual((await c.call('GET', '/api/setup/status')).json, { required: true });
  assert.equal((await c.call('POST', '/api/login', { username: 'admin', password: 'admin123' })).status, 403);
  const payload = { username: 'babak', password: 'MySecure-42!', restaurant_name: 'کافه وارنا', phone: '09121234567', address: 'تهران', logo: VALID_PNG_BASE64 };
  assert.equal((await c.call('POST', '/api/setup', { ...payload, phone: 'bad' })).status, 400);
  assert.equal((await c.call('POST', '/api/setup', payload)).status, 201);
  assert.deepEqual((await c.call('GET', '/api/setup/status')).json, { required: false });
  assert.equal((await c.call('POST', '/api/setup', payload)).status, 409);
  assert.equal((await c.call('POST', '/api/login', { username: 'admin', password: 'admin123' })).status, 401);
  const l = await c.call('POST', '/api/login', { username: payload.username, password: payload.password });
  assert.equal(l.status, 200);
  assert.equal(l.json.role, 'admin');
  assert.equal(l.json.must_change_password, false);
  const p = await c.call('GET', '/api/company/profile', null, l.json.token);
  assert.equal(p.status, 200);
  assert.equal(p.json.restaurant_name, payload.restaurant_name);
  assert.equal(p.json.phone, payload.phone);
  c.server.close();
});

test('logo accepts only valid image header and rejects non-image or fake headers', async () => {
  const c = await boot();
  const base = { username: 'owner', password: 'Strong-Password-1', restaurant_name: 'رستوران', phone: '09121234567', address: '', logo: 'data:text/html;base64,PHNjcmlwdD4=' };
  assert.equal((await c.call('POST', '/api/setup', base)).status, 400);
  assert.equal((await c.call('POST', '/api/setup', { ...base, username: 'x' })).status, 400);
  assert.equal((await c.call('POST', '/api/setup', { ...base, username: 'owner', logo: 'data:image/png;base64,aGVsbG8=' })).status, 400);
  c.server.close();
});

test('default (dev/test mode without enforceSetup) skips setup so existing tests run', async () => {
  const { createApp } = require('../app/server/index.js');
  const app = createApp({ dbPath: ':memory:' });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(`${base}/api/setup/status`);
  assert.deepEqual(await r.json(), { required: false });
  const l = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
  assert.equal(l.status, 200);
  server.close();
});

test('setup works on a DB where seed users already have sessions/shifts (FK) and seeds do not return after reboot', async () => {
  const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
  const { createApp } = require('../app/server/index.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rest-m9fk-')), dbPath = path.join(dir, 'r.db');
  const mk = () => createApp({ dbPath, uploadDir: dir + '/up', backupDir: dir + '/bk', stateDir: dir + '/st', enforcePasswordChange: true, enforceSetup: false });
  const a1 = mk(); const db = require('../app/server/db.js').openDb(dbPath);
  db.prepare("INSERT INTO sessions(token,user_id) VALUES ('t',(SELECT id FROM users WHERE username='admin'))").run();
  db.prepare("INSERT INTO shifts(user_id) SELECT id FROM users WHERE username='admin'").run();
  db.close();
  const a2 = createApp({ dbPath, uploadDir: dir + '/up', backupDir: dir + '/bk', stateDir: dir + '/st', enforcePasswordChange: true, enforceSetup: true });
  const srv = a2.listen(0); const base = 'http://127.0.0.1:' + srv.address().port;
  const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const r = await post('/api/setup', { username: 'owner', password: 'Pass1234', restaurant_name: 'x', phone: '09128671807' });
  assert.equal(r.status, 201);
  srv.close();
  const a3 = createApp({ dbPath, uploadDir: dir + '/up', backupDir: dir + '/bk', stateDir: dir + '/st', enforcePasswordChange: true, enforceSetup: true });
  const s3 = a3.listen(0); const b3 = 'http://127.0.0.1:' + s3.address().port;
  const p3 = (b) => fetch(b3 + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await p3({ username: 'owner', password: 'Pass1234' })).status, 200);
  assert.equal((await p3({ username: 'admin', password: 'admin123' })).status, 401);
  s3.close();
});

test('setup works on a legacy DB created before company_profile existed (root cause of server_error)', async () => {
  const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
  const { createApp } = require('../app/server/index.js'), { openDb } = require('../app/server/db.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rest-m9legacy-')), dbPath = path.join(dir, 'r.db');
  // Simulate a DB shipped before company_profile existed: build it by applying ONLY the migrations that preceded it (exact historical schema).
  const Database = require('better-sqlite3'); const { MIGRATIONS } = require('../app/server/db.js');
  const idx = MIGRATIONS.findIndex((m) => m.includes('company_profile'));
  const d = new Database(dbPath); d.pragma('foreign_keys = ON');
  for (let i = 0; i < idx; i++) d.exec(MIGRATIONS[i]);
  d.pragma('user_version = ' + idx); d.close();
  const srv = createApp({ dbPath, uploadDir: dir + '/up', backupDir: dir + '/bk', stateDir: dir + '/st', enforcePasswordChange: true, enforceSetup: true }).listen(0);
  const base = 'http://127.0.0.1:' + srv.address().port;
  const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await post('/api/setup', { username: 'owner', password: 'Pass1234', restaurant_name: 'ژیوار', phone: '09128671807' })).status, 201);
  assert.equal((await fetch(base + '/api/setup/status').then((r) => r.json())).required, false);
  const h = (await fetch(base + '/')).headers;
  assert.match(h.get('content-security-policy'), /default-src 'self'/);
  for (let i = 0; i < 5; i++) await post('/api/login', { username: 'owner', password: 'wrong' });
  assert.equal((await post('/api/login', { username: 'owner', password: 'Pass1234' })).status, 429);
  srv.close();
});
