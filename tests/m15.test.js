const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { createApp } = require('../app/server/index.js');

async function boot(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm15-'));
  const app = createApp({ dbPath: ':memory:', uploadDir: dir + '/up', backupDir: dir + '/bk', printSend: async () => {}, ...extra });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  const mk = async (role) => { await call('POST', '/api/users', { username: role, password: role + '-pass-1', role }, admin); return login(role, role + '-pass-1'); };
  return { server, call, admin, dir, cashier: await login('cashier', 'cashier123'), manager: await mk('manager'), accountant: await mk('accountant') };
}

test('users: manager creates only cashier/accountant; nobody creates admin; cashier/accountant cannot manage users', async () => {
  const c = await boot();
  const mk = (tok, role) => c.call('POST', '/api/users', { username: 'u' + Math.random().toString(36).slice(2, 7), password: 'password-1', role }, tok);
  assert.strictEqual((await mk(c.manager, 'cashier')).status, 201);
  assert.strictEqual((await mk(c.manager, 'accountant')).status, 201);
  assert.strictEqual((await mk(c.manager, 'manager')).status, 403);
  assert.strictEqual((await mk(c.manager, 'admin')).status, 403);
  assert.strictEqual((await mk(c.admin, 'admin')).status, 403);
  assert.strictEqual((await mk(c.admin, 'manager')).status, 201);
  assert.strictEqual((await mk(c.cashier, 'cashier')).status, 403);
  assert.strictEqual((await mk(c.accountant, 'cashier')).status, 403);
  const list = (await c.call('GET', '/api/users', null, c.manager)).json;
  const mgr = list.find((u) => u.role === 'manager' && u.username === 'manager'), cash = list.find((u) => u.username === 'cashier');
  assert.strictEqual((await c.call('PUT', `/api/users/${mgr.id}`, { active: false }, c.manager)).status, 403); // manager cannot touch a manager
  assert.strictEqual((await c.call('PUT', `/api/users/${cash.id}`, { active: false }, c.manager)).status, 200);
  assert.strictEqual((await c.call('GET', '/api/menu/tree', null, c.cashier)).status, 401); // deactivated: session killed
  assert.strictEqual((await c.call('GET', '/api/users', null, c.cashier)).status, 401);
  c.server.close();
});

test('role scopes: cashier sees pos/tables/menu/orders only; accountant inventory/accounting/reports only; manager everything', async () => {
  const c = await boot();
  const keys = async (t) => (await c.call('GET', '/api/modules', null, t)).json.filter((m) => m.roles.includes(t === c.cashier ? 'cashier' : t === c.accountant ? 'accountant' : 'manager')).map((m) => m.key).filter((k) => !['qr_menu', 'qr_order', 'reservations', 'dashboard'].includes(k)).sort();
  assert.deepStrictEqual(await keys(c.cashier), ['crm', 'menu', 'orders', 'pos', 'tables']);
  assert.deepStrictEqual(await keys(c.accountant), ['accounting', 'crm', 'inventory', 'reports']);
  assert.strictEqual((await c.call('GET', '/api/crm/cards', null, c.cashier)).status, 200); // club: read-only for cashier
  assert.strictEqual((await c.call('POST', '/api/crm/customers', { name: 'x', mobile: '09121234567' }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('POST', '/api/crm/customers', { name: 'x', mobile: '09121234567' }, c.accountant)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/inventory/items', null, c.cashier)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/accounting/accounts', null, c.cashier)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/orders/print/printers', null, c.cashier)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/pos/shifts/current', null, c.accountant)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/menu/tree', null, c.accountant)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/inventory/items', null, c.accountant)).status, 200);
  assert.strictEqual((await c.call('GET', '/api/accounting/accounts', null, c.accountant)).status, 200);
  for (const u of ['/api/inventory/items', '/api/accounting/accounts', '/api/crm/cards', '/api/orders/print/printers', '/api/backup', '/api/users', '/api/menu/tree']) assert.strictEqual((await c.call('GET', u, null, c.manager)).status, 200, u);
  assert.strictEqual((await c.call('GET', '/api/pos/customers?q=', null, c.cashier)).status, 200);
  assert.strictEqual((await c.call('GET', '/api/license/status', null, c.cashier)).status, 200);
  assert.strictEqual((await c.call('PUT', '/api/modules/pos', { enabled: false }, c.cashier)).status, 403);
  c.server.close();
});

test('membership: sale posts revenue (4104) when accounting is on; expired card gives no discount and no bonus points', async () => {
  const c = await boot();
  const card = (await c.call('POST', '/api/crm/cards', { name: 'نقره', discount_percent: 10, price_toman: 200000, duration_days: 30 }, c.manager)).json;
  const cu = (await c.call('POST', '/api/crm/customers', { name: 'علی', mobile: '09121234567' }, c.manager)).json;
  assert.strictEqual((await c.call('POST', `/api/crm/customers/${cu.id}/membership`, { card_id: card.id, method: 'bitcoin' }, c.manager)).status, 400);
  assert.strictEqual((await c.call('POST', `/api/crm/customers/${cu.id}/membership`, { card_id: card.id, method: 'cash' }, c.manager)).status, 201);
  const tb = await c.call('GET', '/api/accounting/reports/trial-balance', null, c.accountant);
  assert.strictEqual(tb.json.rows.find((r) => r.code === '4104').turnover_credit, '200000');
  assert.strictEqual(tb.json.rows.find((r) => r.code === '1101').turnover_debit, '200000');
  const net = (await c.call('GET', '/api/accounting/reports/income-statement', null, c.accountant)).json;
  assert.ok(Number(net.net_profit_toman) >= 200000);
  // expiry: push the card end into the past directly in the DB → no discount
  const db = c.server.listeners('request')[0].locals.db;
  db.prepare("UPDATE customers SET card_expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(cu.id);
  const v = (await c.call('GET', `/api/crm/customers/${cu.id}`, null, c.manager)).json;
  assert.strictEqual(v.card_valid, false);
  const pc = (await c.call('GET', '/api/pos/customers?q=0912', null, c.cashier)).json[0];
  assert.deepStrictEqual([pc.card_valid, 'points' in pc, 'history' in pc], [false, false, false]);
  c.server.close();
});

test('backup: user-chosen folder, listing, restore validates and stages; non-backup rejected', async () => {
  const staged = path.join(os.tmpdir(), 'staged-' + process.pid + '.db'); let relaunched = 0;
  const c = await boot({ host: { stage: staged, relaunch: () => { relaunched++; } } });
  const chosen = path.join(c.dir, 'my-usb', 'sub');
  assert.strictEqual((await c.call('POST', '/api/backup/dir', { dir: 'relative/path' }, c.manager)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/backup/dir', { dir: chosen }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('POST', '/api/backup/dir', { dir: chosen }, c.manager)).status, 200);
  await c.call('POST', '/api/tables', { name: 'T-restore' }, c.admin);
  const b = await c.call('POST', '/api/backup', {}, c.manager);
  assert.strictEqual(b.status, 201); assert.ok(fs.existsSync(path.join(chosen, b.json.name)));
  const l = (await c.call('GET', '/api/backup', null, c.manager)).json;
  assert.strictEqual(l.dir, chosen); assert.strictEqual(l.files.length, 1); assert.strictEqual(l.can_restore, true); assert.strictEqual(l.can_pick, false); // pick = local desktop only
  fs.writeFileSync(path.join(chosen, 'backup-evil-1.db'), 'not sqlite at all');
  assert.strictEqual((await c.call('POST', '/api/backup/restore', { name: 'backup-evil-1.db' }, c.manager)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/backup/restore', { name: '../../etc/passwd' }, c.manager)).status, 400);
  const bad = new Database(path.join(chosen, 'backup-other-2.db')); bad.exec('CREATE TABLE x(a)'); bad.close();
  assert.strictEqual((await c.call('POST', '/api/backup/restore', { name: 'backup-other-2.db' }, c.manager)).json.error, 'not_a_backup');
  const ok = await c.call('POST', '/api/backup/restore', { name: b.json.name }, c.manager);
  assert.strictEqual(ok.status, 200); assert.ok(fs.existsSync(staged));
  const st = new Database(staged, { readonly: true }); assert.ok(st.prepare("SELECT 1 FROM tables WHERE name='T-restore'").get()); st.close(); fs.rmSync(staged);
  await new Promise((r) => setTimeout(r, 800)); assert.strictEqual(relaunched, 1);
  assert.strictEqual((await c.call('POST', '/api/backup/restore', { name: b.json.name }, c.cashier)).status, 403);
  c.server.close();
});

test('printers: legacy single printer migrated; disabled printer skipped; multiple per station all receive the ticket', async () => {
  const sent = [];
  const c = await boot({ printSend: async (ip) => { sent.push(ip); } });
  for (const [n, ip] of [['a', '192.168.1.31'], ['b', '192.168.1.32']]) await c.call('POST', '/api/orders/print/printers', { name: n, station: 'bar', ip }, c.manager);
  const off = (await c.call('POST', '/api/orders/print/printers', { name: 'off', station: 'bar', ip: '192.168.1.33', enabled: false }, c.manager)).json;
  assert.strictEqual(off.enabled, false);
  const cat = (await c.call('POST', '/api/menu/categories', { name: 'م' }, c.admin)).json;
  const it = (await c.call('POST', '/api/menu/items', { name: 'نوشابه', category_id: cat.id, station: 'bar', price_toman: 1000 }, c.admin)).json;
  const tb = (await c.call('POST', '/api/tables', { name: 'T' }, c.admin)).json;
  await c.call('POST', '/api/orders', { table_id: tb.id, items: [{ item_id: it.id, qty: 1 }] }, c.cashier);
  await new Promise((r) => setTimeout(r, 150));
  assert.deepStrictEqual(sent.sort(), ['192.168.1.31', '192.168.1.32']);
  c.server.close();
});

test('scanner: https base used for the phone URL; phone connection is reported to the panel', async () => {
  const c = await boot({ httpsPort: 8801 });
  const s = (await c.call('POST', '/api/inventory/scanner/session', null, c.accountant)).json;
  assert.match(s.scan_url, /^https:\/\/.+:8801\/scanner\?session=[0-9a-f]+$/);
  assert.strictEqual((await c.call('GET', `/api/inventory/scanner/poll/${s.token}`, null, c.accountant)).json.connected, false);
  await c.call('GET', `/api/public/scan/info/${s.token}`);
  assert.strictEqual((await c.call('GET', `/api/inventory/scanner/poll/${s.token}`, null, c.accountant)).json.connected, true);
  assert.strictEqual((await c.call('POST', '/api/inventory/scanner/session', null, c.cashier)).status, 403);
  c.server.close();
});
