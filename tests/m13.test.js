const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up13-' + process.pid, printSend: async () => {} });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined || body === null ? undefined : JSON.stringify(body)
    });
    let json = null;
    try { json = await res.json(); } catch {}
    return { status: res.status, json, text: res.statusText };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  const cashier = await login('cashier', 'cashier123');
  return { server, call, admin, cashier };
}

test('inventory: item creation with barcode, configurable min_qty threshold via PUT', async () => {
  const c = await boot();
  // Create item
  const r1 = await c.call('POST', '/api/inventory/items', { name: 'برنج ایرانی', unit: 'کیلوگرم', min_qty: 15, barcode: '626123456789' }, c.admin);
  assert.strictEqual(r1.status, 201);
  assert.strictEqual(r1.json.name, 'برنج ایرانی');
  assert.strictEqual(r1.json.min_qty, 15);
  assert.strictEqual(r1.json.barcode, '626123456789');
  assert.strictEqual(r1.json.low, true); // 0 <= 15

  // Lookup by barcode
  const r2 = await c.call('GET', '/api/inventory/items/by-barcode/626123456789', null, c.admin);
  assert.strictEqual(r2.status, 200);
  assert.strictEqual(r2.json.id, r1.json.id);

  // Update threshold (e.g. from 15 to 5) and barcode
  const r3 = await c.call('PUT', `/api/inventory/items/${r1.json.id}`, { min_qty: 5, barcode: 'BAR-999' }, c.admin);
  assert.strictEqual(r3.status, 200);
  assert.strictEqual(r3.json.min_qty, 5);
  assert.strictEqual(r3.json.barcode, 'BAR-999');

  // Cashier cannot update inventory threshold
  const r4 = await c.call('PUT', `/api/inventory/items/${r1.json.id}`, { min_qty: 2 }, c.cashier);
  assert.strictEqual(r4.status, 403);

  c.server.close();
});

test('mobile scanner bridge: session token, phone post scan, desktop poll', async () => {
  const c = await boot();
  const item = (await c.call('POST', '/api/inventory/items', { name: 'روغن سرخ‌کردنی', unit: 'لیتر', min_qty: 10, barcode: 'OIL-100' }, c.admin)).json;

  // Desktop creates scan session
  const s = await c.call('POST', '/api/inventory/scanner/session', null, c.admin);
  assert.strictEqual(s.status, 200);
  assert.ok(s.json.token && s.json.scan_url);

  // Initial poll: empty
  const p1 = await c.call('GET', `/api/inventory/scanner/poll/${s.json.token}`, null, c.admin);
  assert.strictEqual(p1.status, 200);
  assert.strictEqual(p1.json.barcode, null);

  // Mobile phone scans and posts barcode without auth
  const pPhone = await c.call('POST', `/api/public/scan/${s.json.token}`, { barcode: 'OIL-100' });
  assert.strictEqual(pPhone.status, 200);
  assert.strictEqual(pPhone.json.item.id, item.id);

  // Desktop polls again: receives the scanned item and clears it
  const p2 = await c.call('GET', `/api/inventory/scanner/poll/${s.json.token}`, null, c.admin);
  assert.strictEqual(p2.status, 200);
  assert.strictEqual(p2.json.barcode, 'OIL-100');
  assert.strictEqual(p2.json.item.id, item.id);

  // Next poll: cleared
  const p3 = await c.call('GET', `/api/inventory/scanner/poll/${s.json.token}`, null, c.admin);
  assert.strictEqual(p3.status, 200);
  assert.strictEqual(p3.json.barcode, null);

  c.server.close();
});

test('purchase receipt and history list (GET /purchases)', async () => {
  const c = await boot();
  const sup = (await c.call('POST', '/api/inventory/suppliers', { name: 'فروشگاه برنج هاشمی', phone: '09120000000' }, c.admin)).json;
  const it = (await c.call('POST', '/api/inventory/items', { name: 'برنج طارم', unit: 'کیلوگرم', min_qty: 20 }, c.admin)).json;

  const pur = await c.call('POST', '/api/inventory/purchases', {
    supplier_id: sup.id,
    payment: 'cash',
    lines: [{ item_id: it.id, qty: 50, total_cost_toman: 4500000 }]
  }, c.admin);
  assert.strictEqual(pur.status, 201);

  // Item stock updated
  const itUpdated = (await c.call('GET', `/api/inventory/items/by-barcode/${it.id}`, null, c.admin)).json;
  assert.strictEqual(itUpdated.qty, 50);
  assert.strictEqual(itUpdated.low, false); // 50 > 20

  // History list
  const hist = (await c.call('GET', '/api/inventory/purchases', null, c.admin)).json;
  assert.strictEqual(hist.length, 1);
  assert.strictEqual(hist[0].supplier_name, 'فروشگاه برنج هاشمی');
  assert.strictEqual(hist[0].total_toman, '4500000');

  c.server.close();
});
