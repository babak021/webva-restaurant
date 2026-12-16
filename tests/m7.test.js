const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { createApp } = require('../app/server/index.js');

const DAY = 864e5;
const T0 = Date.UTC(2026, 0, 1);
let NEXT = null; // token the fake panel hands out
const CODE = { code: 'WVA-TESTCODE-1' };
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' });
const b64u = (b) => Buffer.from(b).toString('base64url');
const sign = (payload, key = privateKey) => { const p = b64u(JSON.stringify(payload)); return `${p}.${b64u(crypto.sign(null, Buffer.from(p), key))}`; };
const lic = (o = {}) => sign({ v: 1, hwid: 'HW-TEST', customer: 'رستوران نمونه', plan: 'pro', issued: '2026-01-01', expires: null, ...o });

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lic-')); }
async function boot({ dir = tmp(), clock = { t: T0 }, db = ':memory:', pub = PUB } = {}) {
  const app = createApp({
    dbPath: db, uploadDir: path.join(dir, 'up'), stateDir: path.join(dir, 'state'), backupDir: path.join(dir, 'bk'),
    licensePublicKey: pub, machineId: () => 'HW-TEST', clock: () => clock.t, smsFetch: async () => { throw new Error('no network'); }, licenseTick: false,
    licenseFetch: async () => ({ status: 200, json: async () => ({ token: NEXT }) }), licenseApi: 'http://127.0.0.1:1/api/v1',
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch {}
    return { status: res.status, json, buf };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123'), cashier = await login('cashier', 'cashier123');
  return { server, call, admin, cashier, clock, dir, app };
}
const status = async (c) => (await c.call('GET', '/api/license/status', null, c.admin)).json;
const day = (c, n) => { c.clock.t = T0 + n * DAY; };

test('fresh install: 30-day trial, hwid exposed to admin only', async () => {
  const c = await boot();
  const s = await status(c);
  assert.strictEqual(s.state, 'trial');
  assert.strictEqual(s.days_left, 30);
  assert.strictEqual(s.frozen, false);
  assert.strictEqual(s.hwid, 'HW-TEST');
  assert.strictEqual(s.activation_url, 'https://webva.ir');
  assert.strictEqual((await c.call('GET', '/api/license/status', null, c.cashier)).json.hwid, undefined);
  c.server.close();
});

test('warns near the end (<=7 days) and at expiry; public status has no hwid', async () => {
  const c = await boot();
  assert.strictEqual((await status(c)).warn, false);
  day(c, 25);
  const s = await status(c);
  assert.strictEqual(s.days_left, 5);
  assert.strictEqual(s.warn, true);
  assert.ok(s.message.length > 0);
  day(c, 31);
  const e = await status(c);
  assert.strictEqual(e.state, 'trial_expired');
  assert.strictEqual(e.warn, true);
  const pub = (await c.call('GET', '/api/public/license')).json;
  assert.strictEqual(pub.state, 'trial_expired');
  assert.strictEqual(pub.hwid, undefined);
  c.server.close();
});

test('frozen after trial: writes blocked (403 license_required), reads/login/license/backup allowed', async () => {
  const c = await boot();
  const cat = (await c.call('POST', '/api/menu/categories', { name: 'م' }, c.admin)).json;
  const it = (await c.call('POST', '/api/menu/items', { name: 'a', category_id: cat.id, station: 'bar', price_toman: 1 }, c.admin)).json;
  const tb = (await c.call('POST', '/api/tables', { name: 'T' }, c.admin)).json;
  day(c, 31);
  const blocked = await c.call('POST', '/api/orders', { table_id: tb.id, items: [{ item_id: it.id, qty: 1 }] }, c.cashier);
  assert.strictEqual(blocked.status, 403);
  assert.strictEqual(blocked.json.error, 'license_required');
  assert.strictEqual((await c.call('POST', `/api/public/order/${tb.code}`, { items: [{ item_id: it.id, qty: 1 }] })).status, 403);
  assert.strictEqual((await c.call('POST', '/api/menu/items', { name: 'b', category_id: cat.id, station: 'bar', price_toman: 1 }, c.admin)).status, 403);
  assert.strictEqual((await c.call('PUT', '/api/modules/crm', { enabled: false }, c.admin)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/menu/tree', null, c.cashier)).status, 200);
  assert.ok(await c.call('POST', '/api/login', { username: 'admin', password: 'admin123' }).then((r) => r.json.token));
  assert.strictEqual((await c.call('POST', '/api/backup', {}, c.admin)).status, 201);
  c.server.close();
});

test('reinstall (fresh DB, same machine state) does NOT restart the trial', async () => {
  const dir = tmp(), clock = { t: T0 };
  let c = await boot({ dir, clock });
  c.server.close();
  day(c, 31);
  c = await boot({ dir, clock });
  assert.strictEqual((await status(c)).state, 'trial_expired');
  c.server.close();
});

test('DB persisted but state files deleted: trial start survives (and state files are rewritten)', async () => {
  const dir = tmp(), clock = { t: T0 }, db = path.join(dir, 'r.db');
  let c = await boot({ dir, clock, db });
  c.server.close();
  fs.rmSync(path.join(dir, 'state'), { recursive: true, force: true });
  day(c, 31);
  c = await boot({ dir, clock, db });
  assert.strictEqual((await status(c)).state, 'trial_expired');
  assert.ok(fs.existsSync(path.join(dir, 'state')));
  c.server.close();
});

test('tampered state file fails closed (expired), never grants extra time', async () => {
  const dir = tmp(), clock = { t: T0 };
  let c = await boot({ dir, clock });
  c.server.close();
  const sd = path.join(dir, 'state');
  for (const f of fs.readdirSync(sd)) {
    const p = path.join(sd, f), j = JSON.parse(fs.readFileSync(p, 'utf8'));
    j.first_run = new Date(T0 + 365 * DAY).toISOString(); // try to push the start into the future
    fs.writeFileSync(p, JSON.stringify(j));
  }
  c = await boot({ dir, clock });
  assert.strictEqual((await status(c)).state, 'trial_expired');
  c.server.close();
});

test('clock rollback cannot extend the trial', async () => {
  const c = await boot();
  day(c, 20);
  assert.strictEqual((await status(c)).days_left, 10);
  day(c, 1); // user sets the clock back
  assert.strictEqual((await status(c)).days_left, 10);
  c.server.close();
});

test('activation: valid license unfreezes; persists across reboot', async () => {
  const dir = tmp(), clock = { t: T0 }, db = path.join(dir, 'a.db');
  let c = await boot({ dir, clock, db });
  day(c, 40);
  assert.strictEqual((await status(c)).frozen, true);
  assert.strictEqual((await c.call('POST', '/api/license/activate', (NEXT = lic(), CODE), c.cashier)).status, 403);
  const a = await c.call('POST', '/api/license/activate', (NEXT = lic(), CODE), c.admin);
  assert.strictEqual(a.status, 200);
  let s = await status(c);
  assert.strictEqual(s.state, 'licensed');
  assert.strictEqual(s.frozen, false);
  assert.strictEqual(s.customer, 'رستوران نمونه');
  assert.strictEqual((await c.call('POST', '/api/tables', { name: 'ok' }, c.admin)).status, 201);
  c.server.close();
  c = await boot({ dir, clock, db });
  assert.strictEqual((await status(c)).state, 'licensed');
  c.server.close();
});

test('activation rejects: wrong machine, tampered payload, foreign key, garbage, missing public key', async () => {
  const c = await boot();
  const act = (token) => { NEXT = token; return c.call('POST', '/api/license/activate', CODE, c.admin); };
  assert.strictEqual((await act(lic({ hwid: 'OTHER' }))).status, 400);
  const good = lic();
  const [p, s] = good.split('.');
  const forged = b64u(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), expires: '2099-01-01' })) + '.' + s;
  assert.strictEqual((await act(forged)).status, 400);
  const other = crypto.generateKeyPairSync('ed25519').privateKey;
  assert.strictEqual((await act(sign({ v: 1, hwid: 'HW-TEST', customer: 'x', plan: 'p', issued: '2026-01-01', expires: null }, other))).status, 400);
  assert.strictEqual((await act('not-a-token')).status, 400);
  assert.strictEqual((await act(undefined)).status, 400);
  assert.strictEqual((await status(c)).state, 'trial');
  c.server.close();
  const n = await boot({ pub: null });
  assert.strictEqual((await n.call('POST', '/api/license/activate', (NEXT = lic(), CODE), n.admin)).status, 409);
  n.server.close();
});

test('time-limited license: warns near end, freezes after; perpetual never expires', async () => {
  const c = await boot();
  await c.call('POST', '/api/license/activate', (NEXT = lic({ expires: '2026-03-01' }), CODE), c.admin);
  day(c, 55); // Feb 25 -> 4 days before 2026-03-01
  let s = await status(c);
  assert.strictEqual(s.state, 'licensed');
  assert.ok(s.days_left <= 7 && s.warn === true);
  day(c, 70); // Mar 12
  s = await status(c);
  assert.strictEqual(s.state, 'license_expired');
  assert.strictEqual(s.frozen, true);
  await c.call('POST', '/api/license/activate', (NEXT = lic({ expires: null }), CODE), c.admin);
  day(c, 4000);
  s = await status(c);
  assert.strictEqual(s.state, 'licensed');
  assert.strictEqual(s.frozen, false);
  assert.strictEqual(s.warn, false);
  c.server.close();
});

test('activation is audited without leaking the token', async () => {
  const c = await boot();
  const t = lic();
  await c.call('POST', '/api/license/activate', (NEXT = t, CODE), c.admin);
  const log = JSON.stringify((await c.call('GET', '/api/audit', null, c.admin)).json);
  assert.ok(log.includes('license.activate'));
  assert.ok(!log.includes(t.slice(10, 40)));
  c.server.close();
});

// ---------- dashboard ----------
test('dashboard: cards only for effective modules the role may use; counters; unsettled alert without money', async () => {
  const c = await boot();
  const cat = (await c.call('POST', '/api/menu/categories', { name: 'م' }, c.admin)).json;
  const it = (await c.call('POST', '/api/menu/items', { name: 'a', category_id: cat.id, station: 'bar', price_toman: 5000 }, c.admin)).json;
  const tb = (await c.call('POST', '/api/tables', { name: 'میز ۹' }, c.admin)).json;
  await c.call('POST', '/api/orders', { table_id: tb.id, items: [{ item_id: it.id, qty: 2 }] }, c.cashier);
  const d = (await c.call('GET', '/api/dashboard', null, c.cashier)).json;
  const keys = d.cards.map((x) => x.key);
  assert.deepStrictEqual(keys.filter((k) => ['pos', 'orders', 'tables', 'menu', 'crm'].includes(k)), ['pos', 'orders', 'tables', 'menu', 'crm']); // cashier: club is view-only
  assert.ok(!keys.includes('accounting') && !keys.includes('settings') && !keys.includes('dashboard'));
  assert.strictEqual(d.cards.find((x) => x.key === 'pos').count, 1);
  assert.strictEqual(d.cards.find((x) => x.key === 'orders').count, 1);
  assert.strictEqual(d.cards.find((x) => x.key === 'tables').count, 1);
  assert.strictEqual(d.alerts.unsettled.count, 1);
  assert.strictEqual(d.alerts.unsettled.invoices[0].table_name, 'میز ۹');
  assert.ok(!/toman|total|price/i.test(JSON.stringify(d.alerts)), 'dashboard alert must not leak money');
  const a = (await c.call('GET', '/api/dashboard', null, c.admin)).json;
  assert.ok(a.cards.some((x) => x.key === 'settings') && a.cards.some((x) => x.key === 'accounting'));
  await c.call('PUT', '/api/modules/inventory', { enabled: false }, c.admin);
  assert.ok(!(await c.call('GET', '/api/dashboard', null, c.admin)).json.cards.some((x) => x.key === 'inventory'));
  c.server.close();
});

test('dashboard: no unsettled -> zero alert; unauthenticated -> 401', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('GET', '/api/dashboard', null, c.admin)).json.alerts.unsettled.count, 0);
  assert.strictEqual((await c.call('GET', '/api/dashboard')).status, 401);
  c.server.close();
});

// ---------- backup ----------
test('backup: admin creates a consistent SQLite copy while running; download works; cashier and path traversal blocked', async () => {
  const c = await boot();
  await c.call('POST', '/api/tables', { name: 'before-backup' }, c.admin);
  const r = await c.call('POST', '/api/backup', {}, c.admin);
  assert.strictEqual(r.status, 201);
  assert.match(r.json.name, /^backup-[\w-]+\.db$/);
  const file = path.join(c.dir, 'bk', r.json.name);
  const copy = new Database(file, { readonly: true });
  assert.strictEqual(copy.prepare("SELECT COUNT(*) n FROM tables WHERE name='before-backup'").get().n, 1);
  assert.ok(copy.prepare('SELECT 1 FROM users').get());
  copy.close();
  const dl = await c.call('GET', `/api/backup/${r.json.name}`, null, c.admin);
  assert.strictEqual(dl.status, 200);
  assert.strictEqual(dl.buf.subarray(0, 15).toString(), 'SQLite format 3');
  assert.strictEqual((await c.call('GET', '/api/backup/..%2Fetc%2Fpasswd', null, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/backup', {}, c.cashier)).status, 403);
  assert.strictEqual((await c.call('GET', `/api/backup/${r.json.name}`, null, c.cashier)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/backup', null, c.admin)).json.files.length, 1);
  c.server.close();
});
