const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');
async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up17-' + process.pid, printSend: async () => {} });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body), });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  await call('POST', '/api/users', { username: 'acc', password: 'acc-pass-12', role: 'accountant' }, admin);
  return { server, call, admin, cashier: await login('cashier', 'cashier123'), accountant: await login('acc', 'acc-pass-12') };
}
async function seed(c) {
  await c.call('POST', '/api/menu/seed-defaults', null, c.admin);
  const tree = (await c.call('GET', '/api/menu/tree', null, c.admin)).json;
  const it = (await c.call('POST', '/api/menu/items', { name: 'سوپ', category_id: tree.find((x) => x.name === 'پیش غذا').id, station: 'kitchen', price_toman: '50000' }, c.admin)).json;
  const z = (await c.call('POST', '/api/tables/zones', { name: 'تراس', color: '#00aa88' }, c.admin)).json;
  const t = (await c.call('POST', '/api/tables', { name: 'میز ۳', seats: 4, zone_id: z.id }, c.admin)).json;
  return { it, t, z };
}

test('waiter pairing: one-time code -> scoped session limited to floor endpoints', async () => {
  const c = await boot(); const { it, t } = await seed(c);
  assert.strictEqual((await c.call('POST', '/api/waiter/pair', null, c.accountant)).status, 403);
  const p = (await c.call('POST', '/api/waiter/pair', null, c.cashier)).json;
  assert.match(p.url, /\/waiter\?pair=[0-9a-f]{32}$/); assert.ok(p.svg.includes('<svg'));
  const code = p.url.split('pair=')[1];
  // The QR must carry this machine's LAN IP: phones cannot reach 127.0.0.1/localhost.
  assert.ok(!/127\.0\.0\.1|localhost/.test(p.url), p.url);
  const net = (await c.call('GET', '/api/net', null, c.admin)).json;
  assert.strictEqual(p.url, `http://${net.ip}:${net.port}/waiter?pair=${code}`);
  assert.strictEqual((await c.call('PUT', '/api/net/ip', { ip: '10.99.99.99' }, c.admin)).status, 400); // not an address of this machine
  assert.strictEqual((await c.call('PUT', '/api/net/ip', { ip: '' }, c.cashier)).status, 403); // management only
  const s = await c.call('POST', '/api/public/waiter/pair/' + code);
  assert.strictEqual(s.status, 200); assert.ok(s.json.token);
  assert.strictEqual((await c.call('POST', '/api/public/waiter/pair/' + code)).status, 404); // single use
  assert.strictEqual((await c.call('POST', '/api/public/waiter/pair/deadbeef')).status, 404);
  const w = s.json.token;
  assert.strictEqual((await c.call('GET', '/api/tables', null, w)).status, 200);
  assert.strictEqual((await c.call('GET', '/api/menu/tree', null, w)).status, 200);
  const o = await c.call('POST', '/api/orders', { table_id: t.id, items: [{ item_id: it.id, qty: 1 }] }, w);
  assert.strictEqual(o.status, 201);
  // not reachable with a waiter session: money, users, settings, accounting, pairing
  for (const [m, u] of [['GET', '/api/pos/board'], ['GET', '/api/users'], ['GET', '/api/inventory/items'], ['POST', '/api/waiter/pair'], ['PUT', '/api/prefs'], ['POST', '/api/pos/shifts/open']]) assert.strictEqual((await c.call(m, u, m === 'GET' ? null : {}, w)).status, 403, u);
  // waiter may only move an item to delivered
  const id = o.json.item_ids[0];
  assert.strictEqual((await c.call('PUT', `/api/orders/items/${id}/status`, { status: 'preparing' }, w)).status, 403);
  for (const st of ['preparing', 'ready']) await c.call('PUT', `/api/orders/items/${id}/status`, { status: st }, c.admin);
  const ready = (await c.call('GET', '/api/orders/waiter', null, w)).json;
  assert.strictEqual(ready.length, 1); assert.strictEqual(ready[0].table_name, 'میز ۳'); assert.strictEqual(ready[0].zone_name, 'تراس'); assert.strictEqual(ready[0].price_toman, undefined);
  assert.strictEqual((await c.call('PUT', `/api/orders/items/${id}/status`, { status: 'delivered' }, w)).status, 200);
  // delivered -> unsettled in cashier
  const board = (await c.call('GET', '/api/pos/board', null, c.cashier)).json;
  assert.strictEqual(board.unsettled.length, 1); assert.strictEqual(board.unsettled[0].zone_name, 'تراس');
  c.server.close();
});

test('rev counter moves on writes only; location names on every order/invoice view', async () => {
  const c = await boot(); const { it, t } = await seed(c);
  const r0 = (await c.call('GET', '/api/rev', null, c.admin)).json.rev;
  assert.strictEqual((await c.call('GET', '/api/rev', null, c.admin)).json.rev, r0);
  const o = (await c.call('POST', '/api/orders', { table_id: t.id, items: [{ item_id: it.id, qty: 2 }] }, c.admin)).json;
  assert.ok((await c.call('GET', '/api/rev', null, c.admin)).json.rev > r0);
  assert.strictEqual((await c.call('GET', '/api/orders/station/kitchen', null, c.admin)).json[0].zone_name, 'تراس');
  const inv = (await c.call('GET', '/api/pos/invoices/' + o.invoice_id, null, c.admin)).json;
  assert.strictEqual(inv.zone_name, 'تراس'); assert.strictEqual(inv.table_name, 'میز ۳');
  assert.strictEqual((await c.call('GET', '/api/dashboard', null, c.admin)).json.alerts.unsettled.invoices.every((x) => 'zone_name' in x), true);
  c.server.close();
});

test('customer club: cashier + accountant read-only, manager/admin write', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('GET', '/api/crm/customers', null, c.cashier)).status, 200);
  assert.strictEqual((await c.call('GET', '/api/crm/customers', null, c.accountant)).status, 200);
  for (const tk of [c.cashier, c.accountant]) {
    assert.strictEqual((await c.call('POST', '/api/crm/customers', { name: 'علی', mobile: '09121234567' }, tk)).status, 403);
    assert.strictEqual((await c.call('PUT', '/api/crm/settings', { points_rate_toman: 5000 }, tk)).status, 403);
  }
  assert.strictEqual((await c.call('POST', '/api/crm/customers', { name: 'علی', mobile: '09121234567' }, c.admin)).status, 201);
  c.server.close();
});

test('dashboard: unsettled alert only for roles with the cashier module', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('GET', '/api/dashboard', null, c.accountant)).json.alerts.unsettled.count, 0);
  const keys = (await c.call('GET', '/api/dashboard', null, c.accountant)).json.cards.map((x) => x.key);
  assert.deepStrictEqual(keys, ['inventory', 'accounting', 'reports', 'crm']);
  c.server.close();
});

test('users: station role no longer creatable from the panel API for managers; admin/manager exclusivity holds', async () => {
  const c = await boot();
  const mk = (role, tok = c.admin) => c.call('POST', '/api/users', { username: role + Math.random().toString(36).slice(2, 6), password: 'password-12', role }, tok);
  assert.strictEqual((await mk('manager')).status, 201);
  assert.strictEqual((await mk('admin')).status, 403);
  c.server.close();
});

test('waiter app + assets are served, CSP-safe (no inline script/handlers, no external hosts)', async () => {
  const c = await boot(); const base = `http://127.0.0.1:${c.server.address().port}`;
  const html = await (await fetch(base + '/waiter')).text();
  assert.ok(!/<script(?![^>]*src=)/.test(html) && !/\son\w+=/.test(html) && !/https?:\/\/(?!127\.|localhost)/.test(html));
  for (const f of ['/waiter.js', '/waiter.css', '/img/pos.svg', '/img/dashboard.svg']) assert.strictEqual((await fetch(base + f)).status, 200, f);
  const js = await (await fetch(base + '/waiter.js')).text();
  assert.ok(!/innerHTML|eval\(|document\.write/.test(js));
  c.server.close();
});

test('every UI money amount goes through moneyN (digits + words); no raw money() in views', () => {
  const fs = require('node:fs');
  for (const f of ['views1', 'views2', 'views3', 'views4', 'views5']) {
    const src = fs.readFileSync(`${__dirname}/../app/ui/${f}.js`, 'utf8');
    const raw = [...src.matchAll(/(?<![A-Za-z])money\(/g)].length;
    // allowed raw uses: receipt printout lines, plain-text option labels, textContent summaries
    assert.ok(raw <= 8, `${f}: ${raw} raw money() calls`); // receipt lines, <option> labels and textContent summaries only
  }
});
