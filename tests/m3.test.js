const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up3-' + process.pid });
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
  const admin = await login('admin', 'admin123');
  const cashier = await login('cashier', 'cashier123');
  const mk = async (path, b) => (await call('POST', path, b, admin)).json;
  const cat = await mk('/api/menu/categories', { name: 'منو' });
  const kebab = await mk('/api/menu/items', { name: 'کباب', category_id: cat.id, station: 'kitchen', price_toman: 100000 });
  const cola = await mk('/api/menu/items', { name: 'نوشابه', category_id: cat.id, station: 'bar', price_toman: 10000 });
  const jigar = await mk('/api/menu/items', { name: 'جگر', category_id: cat.id, station: 'jigar', price_toman: 80000 });
  const table = await mk('/api/tables', { name: 'میز ۱' });
  return { server, call, admin, cashier, kebab, cola, jigar, table };
}
const order = (c, items, tableId = c.table.id, token = c.cashier) => c.call('POST', '/api/orders', { table_id: tableId, items }, token);
const openShift = (c) => c.call('POST', '/api/pos/shifts/open', { opening_cash: 500000 }, c.cashier);
const deliverAll = async (c, invId) => {
  const inv = (await c.call('GET', `/api/pos/invoices/${invId}`, null, c.cashier)).json;
  for (const it of inv.items) for (const s of ['preparing', 'ready', 'delivered']) await c.call('PUT', `/api/orders/items/${it.id}/status`, { status: s }, c.cashier);
};

test('orders on same table share ONE invoice number; table becomes occupied', async () => {
  const c = await boot();
  const a = await order(c, [{ item_id: c.kebab.id, qty: 2 }, { item_id: c.cola.id, qty: 1 }]);
  assert.strictEqual(a.status, 201);
  const b = await order(c, [{ item_id: c.jigar.id, qty: 1 }]);
  assert.strictEqual(b.json.invoice_id, a.json.invoice_id);
  assert.strictEqual(b.json.invoice_number, a.json.invoice_number);
  assert.strictEqual((await c.call('GET', '/api/tables?status=occupied', null, c.admin)).json.length, 1);
  const inv = (await c.call('GET', `/api/pos/invoices/${a.json.invoice_id}`, null, c.cashier)).json;
  assert.strictEqual(inv.items.length, 3);
  assert.strictEqual(inv.total_toman, '290000');
  c.server.close();
});

test('invoice keeps price snapshot after menu price change', async () => {
  const c = await boot();
  const a = await order(c, [{ item_id: c.kebab.id, qty: 1 }]);
  await c.call('PUT', `/api/menu/items/${c.kebab.id}`, { price_toman: 999999 }, c.admin);
  const inv = (await c.call('GET', `/api/pos/invoices/${a.json.invoice_id}`, null, c.cashier)).json;
  assert.strictEqual(inv.total_toman, '100000');
  const b = await order(c, [{ item_id: c.kebab.id, qty: 1 }]);
  assert.strictEqual((await c.call('GET', `/api/pos/invoices/${b.json.invoice_id}`, null, c.cashier)).json.total_toman, '1099999');
  c.server.close();
});

test('station view: only own station items, never any price', async () => {
  const c = await boot();
  await order(c, [{ item_id: c.kebab.id, qty: 1 }, { item_id: c.cola.id, qty: 3 }]);
  const bar = (await c.call('GET', '/api/orders/station/bar', null, c.cashier)).json;
  assert.strictEqual(bar.length, 1);
  assert.strictEqual(bar[0].name, 'نوشابه');
  assert.strictEqual(bar[0].qty, 3);
  assert.ok(!/price|total|toman/i.test(JSON.stringify(bar)), 'station payload must not expose money');
  assert.strictEqual((await c.call('GET', '/api/orders/station/hookah', null, c.cashier)).json.length, 0);
  assert.strictEqual((await c.call('GET', '/api/orders/station/bogus', null, c.cashier)).status, 400);
  c.server.close();
});

test('station user: bound to own station, cannot touch others, cannot reach POS', async () => {
  const c = await boot();
  await c.call('POST', '/api/users', { username: 'barman', password: 'bar-pass-1', role: 'station', station: 'bar' }, c.admin);
  const bt = (await c.call('POST', '/api/login', { username: 'barman', password: 'bar-pass-1' })).json.token;
  const a = await order(c, [{ item_id: c.kebab.id, qty: 1 }, { item_id: c.cola.id, qty: 1 }]);
  assert.strictEqual((await c.call('GET', '/api/orders/station/kitchen', null, bt)).status, 403);
  assert.strictEqual((await c.call('GET', '/api/orders/station/bar', null, bt)).json.length, 1);
  const inv = (await c.call('GET', `/api/pos/invoices/${a.json.invoice_id}`, null, c.cashier)).json;
  const k = inv.items.find((i) => i.station === 'kitchen'), b = inv.items.find((i) => i.station === 'bar');
  assert.strictEqual((await c.call('PUT', `/api/orders/items/${k.id}/status`, { status: 'preparing' }, bt)).status, 403);
  assert.strictEqual((await c.call('PUT', `/api/orders/items/${b.id}/status`, { status: 'preparing' }, bt)).status, 200);
  assert.strictEqual((await c.call('GET', `/api/pos/invoices/${a.json.invoice_id}`, null, bt)).status, 403);
  c.server.close();
});

test('item status must follow new->preparing->ready->delivered', async () => {
  const c = await boot();
  const a = await order(c, [{ item_id: c.kebab.id, qty: 1 }]);
  const it = (await c.call('GET', `/api/pos/invoices/${a.json.invoice_id}`, null, c.cashier)).json.items[0];
  assert.strictEqual((await c.call('PUT', `/api/orders/items/${it.id}/status`, { status: 'delivered' }, c.cashier)).status, 409);
  assert.strictEqual((await c.call('PUT', `/api/orders/items/${it.id}/status`, { status: 'preparing' }, c.cashier)).status, 200);
  c.server.close();
});

test('table cycle: delivered -> awaiting_settle; new order -> occupied + still unsettled; settle -> free', async () => {
  const c = await boot();
  const a = await order(c, [{ item_id: c.kebab.id, qty: 1 }]);
  await deliverAll(c, a.json.invoice_id);
  let t = (await c.call('GET', '/api/tables', null, c.admin)).json[0];
  assert.strictEqual(t.status, 'awaiting_settle');
  assert.strictEqual(t.unsettled, true);
  await order(c, [{ item_id: c.cola.id, qty: 1 }]);
  t = (await c.call('GET', '/api/tables', null, c.admin)).json[0];
  assert.strictEqual(t.status, 'occupied');
  assert.strictEqual(t.unsettled, true);
  assert.strictEqual(t.new_order, true);
  await deliverAll(c, a.json.invoice_id);
  await openShift(c);
  const s = await c.call('POST', `/api/pos/invoices/${a.json.invoice_id}/settle`, { payments: [{ method: 'cash', amount: 110000 }] }, c.cashier);
  assert.strictEqual(s.status, 200);
  t = (await c.call('GET', '/api/tables', null, c.admin)).json[0];
  assert.strictEqual(t.status, 'free');
  assert.strictEqual(t.unsettled, false);
  c.server.close();
});

test('settle: needs open shift, exact amount, normalizes method, only once', async () => {
  const c = await boot();
  const a = await order(c, [{ item_id: c.kebab.id, qty: 1 }]);
  const url = `/api/pos/invoices/${a.json.invoice_id}/settle`;
  assert.strictEqual((await c.call('POST', url, { payments: [{ method: 'cash', amount: 100000 }] }, c.cashier)).status, 409); // no shift
  await openShift(c);
  assert.strictEqual((await c.call('POST', url, { payments: [{ method: 'cash', amount: 90000 }] }, c.cashier)).status, 400);
  assert.strictEqual((await c.call('POST', url, { payments: [{ method: 'bitcoin', amount: 100000 }] }, c.cashier)).status, 400);
  const ok = await c.call('POST', url, { payments: [{ method: 'کارتخوان', amount: '۶۰٬۰۰۰' }, { method: 'نقدی', amount: 40000 }] }, c.cashier);
  assert.strictEqual(ok.status, 200);
  assert.deepStrictEqual(ok.json.payments.map((p) => p.method).sort(), ['card', 'cash']);
  assert.strictEqual((await c.call('POST', url, { payments: [{ method: 'cash', amount: 100000 }] }, c.cashier)).status, 409);
  c.server.close();
});

test('shift close: Z-report with cash/card split and difference', async () => {
  const c = await boot();
  await openShift(c);
  const a = await order(c, [{ item_id: c.kebab.id, qty: 1 }]);
  await c.call('POST', `/api/pos/invoices/${a.json.invoice_id}/settle`, { payments: [{ method: 'cash', amount: 70000 }, { method: 'card', amount: 30000 }] }, c.cashier);
  const z = await c.call('POST', '/api/pos/shifts/close', { counted_cash: 560000 }, c.cashier);
  assert.strictEqual(z.status, 200);
  assert.strictEqual(z.json.cash_sales_toman, '70000');
  assert.strictEqual(z.json.card_sales_toman, '30000');
  assert.strictEqual(z.json.expected_cash_toman, '570000');
  assert.strictEqual(z.json.difference_toman, '-10000');
  assert.strictEqual((await c.call('POST', '/api/pos/shifts/close', { counted_cash: 1 }, c.cashier)).status, 409);
  c.server.close();
});

test('void invoice: admin only, reason required, frees table', async () => {
  const c = await boot();
  const a = await order(c, [{ item_id: c.kebab.id, qty: 1 }]);
  const url = `/api/pos/invoices/${a.json.invoice_id}/void`;
  assert.strictEqual((await c.call('POST', url, { reason: 'x' }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('POST', url, {}, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', url, { reason: 'اشتباه ثبت' }, c.admin)).status, 200);
  assert.strictEqual((await c.call('GET', '/api/tables', null, c.admin)).json[0].status, 'free');
  c.server.close();
});

test('unsettled alert lists awaiting-settle invoices', async () => {
  const c = await boot();
  const a = await order(c, [{ item_id: c.kebab.id, qty: 1 }]);
  assert.strictEqual((await c.call('GET', '/api/pos/alerts/unsettled', null, c.cashier)).json.count, 1);
  await deliverAll(c, a.json.invoice_id);
  const al = (await c.call('GET', '/api/pos/alerts/unsettled', null, c.cashier)).json;
  assert.strictEqual(al.count, 1);
  assert.strictEqual(al.invoices[0].table_name, 'میز ۱');
  c.server.close();
});

test('QR order: server prices, no totals in response, joins table invoice; module off -> 403', async () => {
  const c = await boot();
  const url = `/api/public/order/${c.table.code}`;
  const r = await c.call('POST', url, { items: [{ item_id: c.kebab.id, qty: 2, price_toman: 1 }] });
  assert.strictEqual(r.status, 201);
  assert.ok(!/total|sum|price|toman|جمع/i.test(JSON.stringify(r.json)), 'QR response must not contain money');
  const inv = (await c.call('GET', `/api/pos/invoices/${r.json.invoice_number}`, null, c.cashier)).json;
  assert.strictEqual(inv.total_toman, '200000'); // client price ignored
  assert.strictEqual(inv.items[0].source, 'qr');
  const again = await c.call('POST', url, { items: [{ item_id: c.cola.id, qty: 1 }] });
  assert.strictEqual(again.json.invoice_number, r.json.invoice_number);
  assert.strictEqual((await c.call('POST', url, { items: [{ item_id: c.cola.id, qty: 999 }] })).status, 400);
  assert.strictEqual((await c.call('POST', '/api/public/order/NOPE', { items: [{ item_id: c.cola.id, qty: 1 }] })).status, 404);
  await c.call('PUT', '/api/modules/qr_order', { enabled: false }, c.admin);
  assert.strictEqual((await c.call('POST', url, { items: [{ item_id: c.cola.id, qty: 1 }] })).status, 403);
  c.server.close();
});

test('order rejects inactive item, empty list, unknown table', async () => {
  const c = await boot();
  await c.call('PUT', `/api/menu/items/${c.cola.id}`, { active: false }, c.admin);
  assert.strictEqual((await order(c, [{ item_id: c.cola.id, qty: 1 }])).status, 400);
  assert.strictEqual((await order(c, [])).status, 400);
  assert.strictEqual((await order(c, [{ item_id: c.kebab.id, qty: 1 }], 9999)).status, 404);
  c.server.close();
});

test('QR menu tells the page whether ordering is allowed (no money in flag)', async () => {
  const c = await boot();
  const r = await c.call('GET', `/api/public/menu/${c.table.code}`);
  assert.strictEqual(r.json.can_order, true);
  await c.call('PUT', '/api/modules/qr_order', { enabled: false }, c.admin);
  assert.strictEqual((await c.call('GET', `/api/public/menu/${c.table.code}`)).json.can_order, false);
  c.server.close();
});

test('cashier board splits preparing vs unsettled; online payment; receipt; delivered moves invoice to unsettled', async () => {
  const c = await boot(); await openShift(c);
  const o = await order(c, [{ item_id: c.kebab.id, qty: 1 }, { item_id: c.cola.id, qty: 2 }]);
  const board = async () => (await c.call('GET', '/api/pos/board', null, c.cashier)).json;
  let b = await board();
  assert.strictEqual(b.preparing.length, 1); assert.strictEqual(b.unsettled.length, 0);
  assert.strictEqual(b.preparing[0].table_name, 'میز ۱'); assert.strictEqual(b.preparing[0].counts.new, 3);
  await deliverAll(c, o.json.invoice_id);
  b = await board();
  assert.strictEqual(b.preparing.length, 0); assert.strictEqual(b.unsettled.length, 1); assert.strictEqual(b.unsettled[0].payable_toman, '120000');
  const rc = (await c.call('GET', `/api/pos/invoices/${o.json.invoice_id}/receipt`, null, c.cashier)).json;
  assert.ok(rc.company && rc.invoice.items.length === 2);
  const url = `/api/pos/invoices/${o.json.invoice_id}/settle`;
  const ok = await c.call('POST', url, { payments: [{ method: 'online', amount: 70000 }, { method: 'cash', amount: 30000 }, { method: 'card', amount: 20000 }] }, c.cashier);
  assert.strictEqual(ok.status, 200);
  assert.deepStrictEqual(ok.json.payments.map((p) => p.method).sort(), ['card', 'cash', 'online']);
  assert.strictEqual((await board()).unsettled.length, 0);
  const z = (await c.call('POST', '/api/pos/shifts/close', { counted_cash: 530000 }, c.cashier)).json;
  assert.strictEqual(z.online_sales_toman, '70000'); assert.strictEqual(z.difference_toman, '0');
  c.server.close();
});
