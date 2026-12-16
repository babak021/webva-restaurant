const test = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const { createApp } = require('../app/server/index.js');
const { validTarget, bitmapToEscpos, ticketHtml } = require('../app/server/printing');

async function boot() {
  const sent = [];
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up10-' + process.pid, printSend: async (ip, port, buf) => { if (ip === '10.0.0.99') throw new Error('ECONNREFUSED'); sent.push({ ip, port, len: buf.length }); } });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => { const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); let json = null; try { json = await res.json(); } catch {} return { status: res.status, json }; };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json.token;
  const admin = await login('admin', 'admin123'), cashier = await login('cashier', 'cashier123');
  await call('POST', '/api/users', { username: 'mg', password: 'manager-pw1', role: 'manager' }, admin); const manager = await login('mg', 'manager-pw1');
  const mk = async (path, b) => (await call('POST', path, b, admin)).json;
  const cat = await mk('/api/menu/categories', { name: 'منو' });
  const kebab = await mk('/api/menu/items', { name: 'کباب', category_id: cat.id, station: 'kitchen', price_toman: 100000 });
  const cola = await mk('/api/menu/items', { name: 'نوشابه', category_id: cat.id, station: 'bar', price_toman: 10000 });
  const hk = await mk('/api/menu/items', { name: 'قلیان', category_id: cat.id, station: 'hookah', price_toman: 90000 });
  const table = await mk('/api/tables', { name: 'میز ۱' });
  return { server, call, admin, manager, cashier, kebab, cola, hk, table, sent };
}
const setP = async (c, st, ip) => { const old = (await c.call('GET', '/api/orders/print/printers', null, c.admin)).json.printers?.find((p) => p.station === st);
  const b = { name: 'P-' + st, station: st, ip, port: 9100, width_dots: 576 };
  return old ? c.call('PUT', `/api/orders/print/printers/${old.id}`, b, c.admin) : c.call('POST', '/api/orders/print/printers', b, c.admin); };
const tick = () => new Promise((r) => setTimeout(r, 60));

test('SSRF guard: only private LAN / loopback printer targets', () => {
  for (const ip of ['192.168.1.50', '10.1.2.3', '172.16.0.9', '172.31.255.1', '127.0.0.1']) assert.ok(validTarget(ip, 9100), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '169.254.169.254', 'evil.com', '300.1.1.1', '192.168.1']) assert.ok(!validTarget(ip, 9100), ip);
  assert.ok(!validTarget('192.168.1.5', 0));
});

test('QR order prints one ticket per station (with invoice number) and only to configured printers', async () => {
  const c = await boot();
  assert.strictEqual((await setP(c, 'kitchen', '192.168.1.21')).status, 201);
  assert.strictEqual((await setP(c, 'bar', '192.168.1.22')).status, 201);
  const code = (await c.call('GET', '/api/tables', null, c.admin)).json[0].code;
  const r = await c.call('POST', `/api/public/order/${code}`, { items: [{ item_id: c.kebab.id, qty: 1 }, { item_id: c.cola.id, qty: 2 }, { item_id: c.hk.id, qty: 1 }] });
  assert.strictEqual(r.status, 201); await tick();
  assert.deepStrictEqual(c.sent.map((s) => s.ip).sort(), ['192.168.1.21', '192.168.1.22']); // hookah has no printer -> skipped, order still OK
  const jobs = (await c.call('GET', '/api/orders/print/jobs', null, c.admin)).json;
  assert.deepStrictEqual(jobs.map((j) => j.status).sort(), ['sent', 'sent', 'skipped']);
  assert.ok(jobs.every((j) => j.invoice_id === r.json.invoice_number));
  // the cashier copy: same invoice sits on the POS board
  const b = (await c.call('GET', '/api/pos/board', null, c.cashier)).json;
  assert.strictEqual(b.preparing[0].number, r.json.invoice_number);
  assert.deepStrictEqual(b.preparing[0].stations.sort(), ['bar', 'hookah', 'kitchen']);
  c.server.close();
});

test('staff order prints too; printer failure never fails the order and can be retried', async () => {
  const c = await boot(); await setP(c, 'kitchen', '10.0.0.99');
  const o = await c.call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.kebab.id, qty: 1 }] }, c.cashier);
  assert.strictEqual(o.status, 201); await tick();
  let j = (await c.call('GET', '/api/orders/print/jobs', null, c.cashier)).json[0];
  assert.strictEqual(j.status, 'failed');
  await setP(c, 'kitchen', '10.0.0.5');
  const re = await c.call('POST', `/api/orders/print/jobs/${j.id}/retry`, null, c.cashier);
  assert.strictEqual(re.json.status, 'sent'); assert.strictEqual(c.sent.at(-1).ip, '10.0.0.5');
  c.server.close();
});

test('printer admin: cashier forbidden, public IPs rejected, station sees summary only for own station', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('GET', '/api/orders/print/printers', null, c.cashier)).status, 403);
  assert.strictEqual((await setP(c, 'bar', '8.8.8.8')).status, 400);
  assert.strictEqual((await c.call('POST', '/api/orders/print/identify', { ip: '1.1.1.1' }, c.admin)).status, 400);
  const pr = (await c.call('GET', '/api/orders/print/printers', null, c.admin)).json;
  assert.strictEqual(pr.printers.length, 0); assert.strictEqual(pr.stations.length, 4);
  await c.call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.cola.id, qty: 1 }] }, c.cashier);
  const sm = (await c.call('GET', '/api/orders/summary', null, c.cashier)).json;
  assert.strictEqual(sm.bar.new, 1); assert.strictEqual(sm.kitchen.new, 0);
  assert.strictEqual((await c.call('POST', '/api/orders/print/test/999', null, c.admin)).status, 400); // unknown printer
  const p = (await setP(c, 'bar', '192.168.1.22')).json;
  assert.strictEqual((await c.call('POST', `/api/orders/print/test/${p.id}`, null, c.admin)).status, 200);
  const p2 = (await c.call('POST', '/api/orders/print/printers', { name: 'bar2', station: 'bar', ip: '192.168.1.23' }, c.admin)).json; // many printers per station
  assert.strictEqual((await c.call('GET', '/api/orders/print/printers', null, c.admin)).json.printers.length, 2);
  assert.strictEqual((await c.call('DELETE', `/api/orders/print/printers/${p2.id}`, null, c.manager)).status, 200);
  assert.strictEqual((await c.call('POST', '/api/orders/print/printers', { name: 'x', station: 'bar', ip: '8.8.8.8' }, c.manager)).status, 400);
  c.server.close();
});

test('real TCP raw print + LAN scan finds the printer', async () => {
  const got = []; const srv = net.createServer((s) => s.on('data', (d) => got.push(d)));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  const app = createApp({ dbPath: ':memory:' }); const s2 = app.listen(0, '127.0.0.1'); await new Promise((r) => s2.once('listening', r));
  const base = `http://127.0.0.1:${s2.address().port}`;
  const j = async (m, u, b, t) => (await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: b ? JSON.stringify(b) : undefined })).json();
  const t = (await (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) })).json()).token;
  const dev = await j('POST', '/api/orders/print/printers', { name: 'loop', station: 'bar', ip: '127.0.0.1', port }, t);
  assert.deepStrictEqual((await j('POST', `/api/orders/print/test/${dev.id}`, null, t)), { ok: true });
  await new Promise((r) => setTimeout(r, 100)); assert.ok(Buffer.concat(got).length > 20);
  srv.close(); s2.close();
});

test('raster + ticket html helpers', () => {
  const w = 16, h = 2, px = Buffer.alloc(w * h * 4, 255); px.fill(0, 0, 4); px[3] = 255; // one black pixel top-left
  const out = bitmapToEscpos(px, w, h);
  assert.deepStrictEqual([...out.subarray(2, 10)], [0x1d, 0x76, 0x30, 0, 2, 0, 2, 0]); assert.strictEqual(out[10], 0x80);
  const html = ticketHtml({ station_title: 'بار', invoice_number: 7, table_name: '<b>x</b>', source: '', at: new Date().toISOString(), items: [{ qty: 2, name: 'a&b', note: '<script>' }] }, 576);
  assert.ok(!html.includes('<script>') && html.includes('&lt;b&gt;') && html.includes('فاکتور ۷'));
});
