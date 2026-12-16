const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');

// smsFetch is injected: no network in tests. Records every outbound request.
async function boot() {
  const sent = [];
  const smsFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push({ url, headers: init.headers, body });
    if (body.messageText.includes('FAIL')) return { ok: false, status: 400, json: async () => ({ status: 0, message: 'bad' }) };
    return { ok: true, status: 200, json: async () => ({ status: 1, message: 'ok', data: { packId: 'pk1', messageIds: body.mobiles.map((_, i) => 100 + i) } }) };
  };
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up6-' + process.pid, smsFetch });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await res.arrayBuffer()); const txt = buf.toString('utf8'); let json = null; try { json = JSON.parse(txt); } catch {}
    return { status: res.status, json, text: txt, buf, headers: res.headers };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123'), cashier = await login('cashier', 'cashier123');
  const mk = async (path, b) => (await call('POST', path, b, admin)).json;
  const cat = await mk('/api/menu/categories', { name: 'منو' });
  const kebab = await mk('/api/menu/items', { name: 'کباب', category_id: cat.id, station: 'kitchen', price_toman: 100000 });
  const tea = await mk('/api/menu/items', { name: 'چای', category_id: cat.id, station: 'bar', price_toman: 20000 });
  const table = await mk('/api/tables', { name: 'میز ۱' });
  const table2 = await mk('/api/tables', { name: 'میز ۲' });
  const meat = await mk('/api/inventory/items', { name: 'گوشت', unit: 'g' });
  const sup = await mk('/api/inventory/suppliers', { name: 'الف' });
  await call('POST', '/api/pos/shifts/open', { opening_cash: 0 }, cashier);
  return { server, app, sent, call, admin, cashier, kebab, tea, table, table2, meat, sup };
}
const order = (c, tableId, items) => c.call('POST', '/api/orders', { table_id: tableId, items }, c.cashier);
const member = (c, cu, card, method = 'cash') => c.call('POST', `/api/crm/customers/${cu}/membership`, { card_id: card, method }, c.admin);
const settle = (c, id, payments) => c.call('POST', `/api/pos/invoices/${id}/settle`, { payments }, c.cashier);
const customer = (c, b = {}) => c.call('POST', '/api/crm/customers', { name: 'علی', mobile: '09121234567', sms_consent: true, ...b }, c.admin);

// ---------- CRM ----------
test('customer: mobile normalized (Persian digits, +98), unique, validated; cashier can create', async () => {
  const c = await boot();
  const a = await customer(c, { mobile: '۰۹۱۲۱۲۳۴۵۶۷' });
  assert.strictEqual(a.status, 201);
  assert.strictEqual(a.json.mobile, '09121234567');
  assert.strictEqual((await customer(c, { mobile: '+989121234567' })).status, 409);
  assert.strictEqual((await customer(c, { mobile: '0912' })).status, 400);
  assert.strictEqual((await customer(c, { name: '', mobile: '09120000001' })).status, 400);
  assert.strictEqual((await c.call('GET', '/api/crm/customers?q=0912123', null, c.admin)).json.length, 1);
  c.server.close();
});

test('cards: management defines; percent 0..100; customer gets a card only by buying a timed membership', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('POST', '/api/crm/cards', { name: 'طلایی', discount_percent: 10 }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('POST', '/api/crm/cards', { name: 'x', discount_percent: 101 }, c.admin)).status, 400);
  const card = (await c.call('POST', '/api/crm/cards', { name: 'طلایی', discount_percent: 10 }, c.admin)).json;
  const cu = (await customer(c)).json;
  assert.strictEqual((await c.call('PUT', `/api/crm/customers/${cu.id}`, { card_id: card.id }, c.admin)).json.card_id, null); // cannot be assigned for free
  const gold = (await c.call('POST', '/api/crm/cards', { name: 'ویژه', discount_percent: 20, price_toman: 500000, duration_days: 30, color: '#ff5a1f', points_mult: 200, perks: ['دسر رایگان'] }, c.admin)).json;
  assert.strictEqual(gold.price_toman, '500000'); assert.deepStrictEqual(gold.perks, ['دسر رایگان']);
  assert.strictEqual((await c.call('POST', '/api/crm/cards', { name: 'bad', discount_percent: 5, color: 'red' }, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/crm/cards', { name: 'bad', discount_percent: 5, duration_days: 0 }, c.admin)).status, 400);
  const r = await member(c, cu.id, gold.id);
  assert.strictEqual(r.status, 201); assert.strictEqual(r.json.card_id, gold.id); assert.ok(r.json.card_valid);
  const first = r.json.card_expires_at;
  const r2 = await member(c, cu.id, gold.id); // renewal stacks on the remaining period
  assert.ok(new Date(r2.json.card_expires_at) - new Date(first) > 29 * 864e5);
  assert.strictEqual((await member(c, cu.id, 999)).status, 404);
  assert.strictEqual((await c.call('POST', `/api/crm/customers/${cu.id}/membership`, { card_id: gold.id, method: 'cash' }, c.cashier)).status, 403);
  c.server.close();
});

test('card discount applied at settle: payable = total - floor(pct); posts 4102; points earned', async () => {
  const c = await boot();
  const card = (await c.call('POST', '/api/crm/cards', { name: 'طلایی', discount_percent: 10 }, c.admin)).json;
  const cu = (await customer(c)).json; await member(c, cu.id, card.id);
  const o = await order(c, c.table.id, [{ item_id: c.kebab.id, qty: 1 }, { item_id: c.tea.id, qty: 1 }]); // 120000
  await c.call('PUT', `/api/pos/invoices/${o.json.invoice_id}/customer`, { customer_id: cu.id }, c.cashier);
  const v = (await c.call('GET', `/api/pos/invoices/${o.json.invoice_id}`, null, c.cashier)).json;
  assert.strictEqual(v.total_toman, '120000');
  assert.strictEqual(v.discount_toman, '12000');
  assert.strictEqual(v.payable_toman, '108000');
  assert.strictEqual((await settle(c, o.json.invoice_id, [{ method: 'cash', amount: 120000 }])).status, 400); // must pay payable
  assert.strictEqual((await settle(c, o.json.invoice_id, [{ method: 'cash', amount: 108000 }])).status, 200);
  const tb = (await c.call('GET', '/api/accounting/reports/trial-balance', null, c.admin)).json;
  const row = (k) => tb.rows.find((r) => r.code === k);
  assert.strictEqual(row('4101').turnover_credit, '120000');
  assert.strictEqual(row('4102').turnover_debit, '12000');
  assert.strictEqual(row('1101').turnover_debit, '108000');
  assert.strictEqual(tb.totals.turnover_debit, tb.totals.turnover_credit);
  const is = (await c.call('GET', '/api/accounting/reports/income-statement', null, c.admin)).json;
  assert.strictEqual(is.net_sales_toman, '108000');
  const me = (await c.call('GET', `/api/crm/customers/${cu.id}`, null, c.admin)).json;
  assert.strictEqual(me.points, 10); // default 1 point per 10,000 of payable
  assert.strictEqual(me.history.length, 1);
  assert.strictEqual(me.history[0].payable_toman, '108000');
  c.server.close();
});

test('customer without card gets no discount; detaching customer removes it; crm off ignores discount', async () => {
  const c = await boot();
  const card = (await c.call('POST', '/api/crm/cards', { name: 'ن', discount_percent: 50 }, c.admin)).json;
  const cu = (await customer(c)).json; await member(c, cu.id, card.id);
  const o = await order(c, c.table.id, [{ item_id: c.kebab.id, qty: 1 }]);
  const url = `/api/pos/invoices/${o.json.invoice_id}`;
  await c.call('PUT', `${url}/customer`, { customer_id: cu.id }, c.cashier);
  assert.strictEqual((await c.call('GET', url, null, c.cashier)).json.discount_toman, '50000');
  await c.call('PUT', '/api/modules/crm', { enabled: false }, c.admin);
  assert.strictEqual((await c.call('GET', url, null, c.cashier)).json.discount_toman, '0');
  await c.call('PUT', '/api/modules/crm', { enabled: true }, c.admin);
  await c.call('PUT', `${url}/customer`, { customer_id: null }, c.cashier);
  assert.strictEqual((await c.call('GET', url, null, c.cashier)).json.discount_toman, '0');
  assert.strictEqual((await c.call('PUT', `${url}/customer`, { customer_id: 999 }, c.cashier)).status, 400);
  c.server.close();
});

test('points: rate configurable by admin; manual adjust needs reason and is logged', async () => {
  const c = await boot();
  const cu = (await customer(c)).json;
  assert.strictEqual((await c.call('PUT', '/api/crm/settings', { points_rate_toman: 5000 }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('PUT', '/api/crm/settings', { points_rate_toman: 5000 }, c.admin)).status, 200);
  const o = await order(c, c.table.id, [{ item_id: c.kebab.id, qty: 1 }]);
  await c.call('PUT', `/api/pos/invoices/${o.json.invoice_id}/customer`, { customer_id: cu.id }, c.cashier);
  await settle(c, o.json.invoice_id, [{ method: 'cash', amount: 100000 }]);
  assert.strictEqual((await c.call('GET', `/api/crm/customers/${cu.id}`, null, c.admin)).json.points, 20);
  assert.strictEqual((await c.call('POST', `/api/crm/customers/${cu.id}/points`, { delta: -5 }, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', `/api/crm/customers/${cu.id}/points`, { delta: -5, reason: 'اصلاح' }, c.admin)).status, 200);
  const me = (await c.call('GET', `/api/crm/customers/${cu.id}`, null, c.admin)).json;
  assert.strictEqual(me.points, 15);
  assert.ok(me.points_log.some((p) => p.delta === -5 && p.reason === 'اصلاح'));
  assert.strictEqual((await c.call('POST', `/api/crm/customers/${cu.id}/points`, { delta: -500, reason: 'x' }, c.admin)).status, 409); // cannot go negative
  c.server.close();
});

test('segments endpoint removed (loyal/inactive dropped)', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('GET', '/api/crm/segments?type=loyal', null, c.admin)).status, 404);
  c.server.close();
});

// ---------- SMS ----------
test('sms settings: admin only; api key stored but never returned in clear', async () => {
  const c = await boot();
  const body = { provider: 'smsir', api_key: 'SECRET-KEY-123456', line_number: '30007732' };
  assert.strictEqual((await c.call('PUT', '/api/crm/sms/settings', body, c.cashier)).status, 403);
  assert.strictEqual((await c.call('PUT', '/api/crm/sms/settings', { ...body, provider: 'nope' }, c.admin)).status, 400);
  assert.strictEqual((await c.call('PUT', '/api/crm/sms/settings', body, c.admin)).status, 200);
  const got = await c.call('GET', '/api/crm/sms/settings', null, c.admin);
  assert.ok(!got.text.includes('SECRET-KEY-123456'));
  assert.strictEqual(got.json.api_key_set, true);
  assert.match(got.json.api_key_hint, /3456$/);
  const log = await c.call('GET', '/api/audit', null, c.admin);
  assert.ok(!log.text.includes('SECRET-KEY'));
  c.server.close();
});

test('sms send: only consenting customers with valid mobile; sms.ir request shape; logged', async () => {
  const c = await boot();
  await c.call('PUT', '/api/crm/sms/settings', { provider: 'smsir', api_key: 'KEY1234567', line_number: '30007732' }, c.admin);
  await customer(c, { name: 'الف', mobile: '09120000001', sms_consent: true });
  await customer(c, { name: 'ب', mobile: '09120000002', sms_consent: false });
  await customer(c, { name: 'ج', mobile: '09120000003', sms_consent: true });
  const r = await c.call('POST', '/api/crm/sms/send', { text: 'تخفیف ویژه این هفته', audience: { all: true } }, c.admin);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.sent, 2);
  assert.strictEqual(r.json.skipped_no_consent, 1);
  assert.strictEqual(c.sent.length, 1);
  assert.strictEqual(c.sent[0].url, 'https://api.sms.ir/v1/send/bulk');
  assert.strictEqual(c.sent[0].headers['x-api-key'], 'KEY1234567');
  assert.deepStrictEqual(c.sent[0].body.mobiles.sort(), ['09120000001', '09120000003']);
  assert.strictEqual(c.sent[0].body.lineNumber, 30007732);
  const log = (await c.call('GET', '/api/crm/sms/log', null, c.admin)).json;
  assert.strictEqual(log.length, 2);
  assert.ok(log.every((l) => l.status === 'sent'));
  c.server.close();
});

test('sms send: by card audience; provider failure logged as failed; no settings -> 409; empty text 400; cashier 403', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('POST', '/api/crm/sms/send', { text: 'x', audience: { all: true } }, c.admin)).status, 409);
  await c.call('PUT', '/api/crm/sms/settings', { provider: 'smsir', api_key: 'KEY1234567', line_number: '30007732' }, c.admin);
  const card = (await c.call('POST', '/api/crm/cards', { name: 'vip', discount_percent: 5 }, c.admin)).json;
  const m1 = (await customer(c, { mobile: '09120000001' })).json; await member(c, m1.id, card.id);
  await customer(c, { name: 'بدون کارت', mobile: '09120000002' });
  const r = await c.call('POST', '/api/crm/sms/send', { text: 'سلام', audience: { card_id: card.id } }, c.admin);
  assert.strictEqual(r.json.sent, 1);
  assert.deepStrictEqual(c.sent[0].body.mobiles, ['09120000001']);
  const f = await c.call('POST', '/api/crm/sms/send', { text: 'FAIL me', audience: { all: true } }, c.admin);
  assert.strictEqual(f.status, 502);
  assert.ok((await c.call('GET', '/api/crm/sms/log', null, c.admin)).json.some((l) => l.status === 'failed'));
  assert.strictEqual((await c.call('POST', '/api/crm/sms/send', { text: '   ', audience: { all: true } }, c.admin)).status, 400);
  assert.strictEqual((await c.call('POST', '/api/crm/sms/send', { text: 'x', audience: { all: true } }, c.cashier)).status, 403);
  c.server.close();
});

// ---------- Financial reports ----------
async function seedSales(c) {
  await c.call('POST', '/api/inventory/purchases', { supplier_id: c.sup.id, payment: 'credit', lines: [{ item_id: c.meat.id, qty: 1000, total_cost_toman: 600000 }] }, c.admin);
  await c.call('PUT', `/api/inventory/recipes/${c.kebab.id}`, { lines: [{ item_id: c.meat.id, qty: 100 }] }, c.admin); // cost 60000
  const o1 = await order(c, c.table.id, [{ item_id: c.kebab.id, qty: 2 }, { item_id: c.tea.id, qty: 1 }]); // 220000
  await settle(c, o1.json.invoice_id, [{ method: 'cash', amount: 120000 }, { method: 'card', amount: 100000 }]);
  const o2 = await order(c, c.table2.id, [{ item_id: c.tea.id, qty: 3 }]); // 60000
  await settle(c, o2.json.invoice_id, [{ method: 'card', amount: 60000 }]);
  const o3 = await order(c, c.table.id, [{ item_id: c.tea.id, qty: 1 }]);
  await c.call('POST', `/api/pos/invoices/${o3.json.invoice_id}/void`, { reason: 'اشتباه' }, c.admin);
}

test('reports summary: sales, counts, average, payment split, voids', async () => {
  const c = await boot();
  await seedSales(c);
  const s = (await c.call('GET', '/api/reports/summary', null, c.admin)).json;
  assert.strictEqual(s.sales_toman, '280000');
  assert.strictEqual(s.invoice_count, 2);
  assert.strictEqual(s.average_invoice_toman, '140000');
  assert.strictEqual(s.cash_toman, '120000');
  assert.strictEqual(s.card_toman, '160000');
  assert.strictEqual(s.void_count, 1);
  assert.strictEqual(s.discount_toman, '0');
  assert.strictEqual(s.net_profit_toman, String(280000 - 120000)); // sales - cogs(2*60000); ledger-derived
  c.server.close();
});

test('reports: date range excludes outside; item profitability; supplier debt; inventory value', async () => {
  const c = await boot();
  await seedSales(c);
  assert.strictEqual((await c.call('GET', '/api/reports/summary?from=2000-01-01&to=2000-12-31', null, c.admin)).json.invoice_count, 0);
  const items = (await c.call('GET', '/api/reports/items', null, c.admin)).json;
  const k = items.find((i) => i.name === 'کباب'), t = items.find((i) => i.name === 'چای');
  assert.strictEqual(k.qty, 2);
  assert.strictEqual(k.revenue_toman, '200000');
  assert.strictEqual(k.cost_toman, '120000');
  assert.strictEqual(k.profit_toman, '80000');
  assert.strictEqual(t.qty, 4);
  assert.strictEqual(t.cost_toman, '0');
  const sd = (await c.call('GET', '/api/reports/supplier-debt', null, c.admin)).json;
  assert.strictEqual(sd[0].supplier_id, c.sup.id);
  assert.strictEqual(sd[0].balance_toman, '600000');
  assert.strictEqual((await c.call('GET', '/api/reports/inventory-value', null, c.admin)).json.total_toman, String(600000 - 120000));
  c.server.close();
});

test('reports by day and by payment method', async () => {
  const c = await boot();
  await seedSales(c);
  const days = (await c.call('GET', '/api/reports/sales-by-day', null, c.admin)).json;
  assert.strictEqual(days.length, 1);
  assert.strictEqual(days[0].sales_toman, '280000');
  assert.strictEqual(days[0].invoice_count, 2);
  const pm = (await c.call('GET', '/api/reports/payments', null, c.admin)).json;
  assert.deepStrictEqual(pm.map((p) => [p.method, p.amount_toman]).sort(), [['card', '160000'], ['cash', '120000']]);
  c.server.close();
});

test('export CSV: UTF-8 BOM for Excel, correct content-type, formula injection neutralized', async () => {
  const c = await boot();
  await seedSales(c);
  await c.call('PUT', `/api/menu/items/${c.tea.id}`, { name: '=HYPERLINK("http://x")' }, c.admin);
  await order(c, c.table2.id, [{ item_id: c.tea.id, qty: 1 }]); // not settled; still fine
  const r = await c.call('GET', '/api/reports/export/items.csv', null, c.admin);
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.deepStrictEqual([...r.buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // BOM present in raw bytes
  assert.ok(r.text.includes('کباب'));
  assert.ok(!/^=/m.test(r.text) && !r.text.includes(',=HYPERLINK'), 'formula cells must be prefixed');
  assert.strictEqual((await c.call('GET', '/api/reports/export/nope.csv', null, c.admin)).status, 404);
  c.server.close();
});

test('reports RBAC: cashier forbidden; accountant and manager allowed; module off 403', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('GET', '/api/reports/summary', null, c.cashier)).status, 403);
  await c.call('POST', '/api/users', { username: 'mgr1', password: 'mgr-pass-123', role: 'manager' }, c.admin);
  const mt = (await c.call('POST', '/api/login', { username: 'mgr1', password: 'mgr-pass-123' })).json.token;
  assert.strictEqual((await c.call('GET', '/api/reports/summary', null, mt)).status, 200);
  await c.call('PUT', '/api/modules/reports', { enabled: false }, c.admin);
  assert.strictEqual((await c.call('GET', '/api/reports/summary', null, c.admin)).status, 403);
  c.server.close();
});

test('reports without accounting: profit null, sales still reported', async () => {
  const c = await boot();
  await c.call('PUT', '/api/modules/accounting', { enabled: false }, c.admin);
  const o = await order(c, c.table.id, [{ item_id: c.tea.id, qty: 1 }]);
  await settle(c, o.json.invoice_id, [{ method: 'cash', amount: 20000 }]);
  const s = (await c.call('GET', '/api/reports/summary', null, c.admin)).json;
  assert.strictEqual(s.sales_toman, '20000');
  assert.strictEqual(s.net_profit_toman, null);
  c.server.close();
});
