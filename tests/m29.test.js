// Voiding a SETTLED invoice (refund): sale + COGS vouchers reversed, stock returned, points taken back, drawer refunded. All or nothing.
const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up29-' + process.pid, printSend: async () => {}, syncTick: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, json };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123'), cashier = await login('cashier', 'cashier123');
  const mk = async (path, b) => (await call('POST', path, b, admin)).json;
  const cat = await mk('/api/menu/categories', { name: 'منو' });
  const kebab = await mk('/api/menu/items', { name: 'کباب', category_id: cat.id, station: 'kitchen', price_toman: 100000 });
  const table = await mk('/api/tables', { name: 'میز ۱' });
  const meat = await mk('/api/inventory/items', { name: 'گوشت', unit: 'g' });
  const sup = await mk('/api/inventory/suppliers', { name: 'الف' });
  await call('POST', '/api/inventory/purchases', { supplier_id: sup.id, payment: 'cash', lines: [{ item_id: meat.id, qty: 1000, total_cost_toman: 600000 }] }, admin);
  await call('PUT', `/api/inventory/recipes/${kebab.id}`, { lines: [{ item_id: meat.id, qty: 150 }] }, admin);
  await call('PUT', '/api/modules/crm', { enabled: true }, admin);
  const cu = (await call('POST', '/api/crm/customers', { name: 'علی', mobile: '09121234567' }, admin)).json;
  await call('POST', '/api/pos/shifts/open', { opening_cash: 0 }, cashier);
  const db = app.locals.db;
  const c = { server, call, admin, cashier, db, kebab, table, meat, cu };
  c.sell = async (qty = 1, method = 'cash') => {
    const o = await call('POST', '/api/orders', { table_id: table.id, items: [{ item_id: kebab.id, qty }] }, cashier);
    await call('PUT', `/api/pos/invoices/${o.json.invoice_id}/customer`, { customer_id: cu.id }, cashier);
    const s = await call('POST', `/api/pos/invoices/${o.json.invoice_id}/settle`, { payments: [{ method, amount: 100000 * qty }] }, cashier);
    assert.strictEqual(s.status, 200);
    return o.json.invoice_id;
  };
  c.bal = (acc) => { const x = db.prepare('SELECT COALESCE(SUM(debit),0) d, COALESCE(SUM(credit),0) c FROM journal_lines WHERE account=?').get(acc); return x.d - x.c; };
  c.stock = () => db.prepare('SELECT qty, value_toman FROM inventory_items WHERE id=?').get(meat.id);
  c.points = () => db.prepare('SELECT points FROM customers WHERE id=?').get(cu.id).points;
  c.void = (id, token = admin, reason = 'برگشت مشتری') => call('POST', `/api/pos/invoices/${id}/void`, { reason }, token);
  return c;
}

test('settled invoice can be voided: ledger, stock, points and drawer all reversed', async () => {
  const c = await boot();
  const before = { cash: c.bal('1101'), rev: c.bal('4101'), cogs: c.bal('5101'), inv: c.bal('1104'), stock: c.stock(), points: c.points() };
  const id = await c.sell(2);
  assert.notDeepStrictEqual(c.stock(), before.stock);
  assert.ok(c.points() > before.points);
  assert.strictEqual(c.bal('1101') - before.cash, 200000);

  assert.strictEqual((await c.void(id, c.cashier)).status, 403); // management only
  assert.strictEqual((await c.call('POST', `/api/pos/invoices/${id}/void`, {}, c.admin)).status, 400); // reason required
  const r = await c.void(id);
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  assert.strictEqual(r.json.status, 'void');
  assert.strictEqual(r.json.void_reason, 'برگشت مشتری');

  // every account back to where it was; reversal vouchers are linked to the originals
  assert.deepStrictEqual([c.bal('1101'), c.bal('4101'), c.bal('5101'), c.bal('1104')], [before.cash, before.rev, before.cogs, before.inv]);
  const orig = c.db.prepare("SELECT id FROM journal_vouchers WHERE ref=? AND source IN ('sale','cogs')").all(`invoice:${id}`);
  assert.strictEqual(orig.length, 2);
  for (const v of orig) assert.ok(c.db.prepare('SELECT 1 FROM voucher_reversals WHERE original_id=?').get(v.id));
  assert.deepStrictEqual(c.stock(), before.stock);
  assert.strictEqual(c.points(), before.points);

  // second void refused; voided invoice leaves the settled list
  assert.strictEqual((await c.void(id)).status, 409);
  assert.ok(!(await c.call('GET', '/api/pos/invoices?status=settled', null, c.admin)).json.some((i) => i.id === id));

  // drawer: sale + refund in the same shift nets to zero; a kept sale still counts
  await c.sell(1);
  const z = await c.call('POST', '/api/pos/shifts/close', { counted_cash: 100000 }, c.cashier);
  assert.strictEqual(z.json.cash_sales_toman, '100000');
  assert.strictEqual(z.json.difference_toman, '0');
  c.server.close();
});

test('refund of an invoice from a closed shift comes out of the voiding cashier drawer', async () => {
  const c = await boot();
  const id = await c.sell(1, 'card');
  await c.call('POST', '/api/pos/shifts/close', { counted_cash: 0 }, c.cashier);
  await c.call('POST', '/api/pos/shifts/open', { opening_cash: 0 }, c.admin);
  assert.strictEqual((await c.void(id)).status, 200);
  const z = await c.call('POST', '/api/pos/shifts/close', { counted_cash: 0 }, c.admin);
  assert.strictEqual(z.json.card_sales_toman, '-100000');
  c.server.close();
});

test('e-invoice already sent to the tax system blocks the void; a draft one is dropped', async () => {
  const c = await boot();
  const t = new Date().toISOString().slice(0, 10);
  const a = await c.sell(1), b = await c.sell(1);
  await c.call('POST', '/api/accounting/einvoice/build', { from: t, to: t }, c.admin);
  c.db.prepare("UPDATE einvoices SET status='exported' WHERE invoice_id=?").run(a);
  const r = await c.void(a);
  assert.deepStrictEqual([r.status, r.json.error], [409, 'einvoice_sent']);
  assert.strictEqual(c.db.prepare('SELECT status FROM invoices WHERE id=?').get(a).status, 'settled'); // nothing changed
  assert.strictEqual((await c.void(b)).status, 200);
  assert.strictEqual(c.db.prepare('SELECT COUNT(*) n FROM einvoices WHERE invoice_id=?').get(b).n, 0);
  c.server.close();
});

test('open invoice void still works and frees the table', async () => {
  const c = await boot();
  const o = await c.call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.kebab.id, qty: 1 }] }, c.cashier);
  assert.strictEqual((await c.void(o.json.invoice_id)).status, 200);
  assert.strictEqual((await c.call('GET', '/api/tables', null, c.admin)).json[0].status, 'free');
  assert.deepStrictEqual(c.stock(), { qty: 1000, value_toman: 600000 });
  c.server.close();
});

test('correct a settled invoice: refunded, reopened with fixed qty, settles again; books match the corrected sale', async () => {
  const c = await boot();
  const before = { cash: c.bal('1101'), rev: c.bal('4101'), stock: c.stock() };
  const id = await c.sell(3); // wrong: customer had 2
  const item = c.db.prepare('SELECT id FROM invoice_items WHERE invoice_id=?').get(id).id;
  const url = `/api/pos/invoices/${id}/correct`;
  assert.strictEqual((await c.call('POST', url, { reason: 'x' }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('POST', url, { lines: [] }, c.admin)).status, 400); // reason required
  assert.strictEqual((await c.call('POST', url, { reason: 'x', lines: [{ id: 999999, qty: 1 }] }, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', url, { reason: 'x', lines: [{ id: item, qty: 0 }] }, c.admin)).json.error, 'empty_invoice');
  const busy = await c.call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.kebab.id, qty: 1 }] }, c.cashier);
  assert.strictEqual((await c.call('POST', url, { reason: 'x' }, c.admin)).json.error, 'table_busy');
  await c.void(busy.json.invoice_id);

  const r = await c.call('POST', url, { reason: 'تعداد اشتباه', lines: [{ id: item, qty: 2 }] }, c.admin);
  assert.strictEqual(r.status, 201, JSON.stringify(r.json));
  assert.strictEqual(r.json.voided.status, 'void');
  assert.match(r.json.voided.void_reason, new RegExp(`فاکتور جدید ${r.json.invoice.id}`));
  assert.deepStrictEqual([r.json.invoice.status, r.json.invoice.customer_id, r.json.invoice.payable_toman], ['open', c.cu.id, '200000']);
  assert.deepStrictEqual(r.json.invoice.items.map((i) => [i.qty, i.status]), [[2, 'delivered']]);
  assert.deepStrictEqual(c.stock(), before.stock); // refund returned all 3 portions
  assert.strictEqual((await c.call('POST', url, { reason: 'x' }, c.admin)).json.error, 'already_void');

  const s = await c.call('POST', `/api/pos/invoices/${r.json.invoice.id}/settle`, { payments: [{ method: 'card', amount: 200000 }] }, c.cashier);
  assert.strictEqual(s.status, 200);
  assert.strictEqual(c.bal('4101') - before.rev, -200000); // revenue = corrected sale only
  assert.strictEqual(c.bal('1101') - before.cash, 0); // cash refunded, paid by card instead
  assert.strictEqual(c.stock().qty, before.stock.qty - 300); // 2 × 150g
  c.server.close();
});

test('management can remove a delivered line from an open bill; cashier cannot', async () => {
  const c = await boot();
  const o = await c.call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.kebab.id, qty: 1 }, { item_id: c.kebab.id, qty: 2 }] }, c.cashier);
  const [a] = o.json.item_ids;
  for (const s of ['preparing', 'ready', 'delivered']) await c.call('PUT', `/api/orders/items/${a}/status`, { status: s }, c.admin);
  assert.strictEqual((await c.call('PUT', `/api/orders/items/${a}/status`, { status: 'cancelled' }, c.cashier)).status, 409);
  assert.strictEqual((await c.call('PUT', `/api/orders/items/${a}/status`, { status: 'cancelled' }, c.admin)).status, 200);
  assert.strictEqual((await c.call('GET', `/api/pos/invoices/${o.json.invoice_id}`, null, c.admin)).json.total_toman, '200000');
  c.server.close();
});
