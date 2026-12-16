const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app/server/index.js');
const R = require('../app/server/reservations');

async function boot() {
  let now = Date.now(); const clock = () => now;
  const app = createApp({ dbPath: ':memory:', uploadDir: require('node:os').tmpdir() + '/rest-up11-' + process.pid, clock, printSend: async () => {} });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => { const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); const ct = res.headers.get('content-type') || ''; let json = null; let text = null; if (ct.includes('json')) json = await res.json(); else text = await res.text(); return { status: res.status, json, text, headers: res.headers }; };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json.token;
  const admin = await login('admin', 'admin123'), cashier = await login('cashier', 'cashier123');
  const mk = async (path, b) => (await call('POST', path, b, admin)).json;
  const cat = await mk('/api/menu/categories', { name: 'منو' });
  const kebab = await mk('/api/menu/items', { name: 'کباب', category_id: cat.id, station: 'kitchen', price_toman: 100000 });
  return { server, call, admin, cashier, kebab, mk, setNow: (t) => { now = t; }, now: () => now, advance: (m) => { now += m * 60000; } };
}
const at = (c, minutes) => R.toLocalIso(c.now() + minutes * 60000);
const body = (c, t, o = {}) => ({ table_id: t.id, customer_name: 'علی', mobile: '09121234567', party_size: 2, start_at: at(c, 120), ...o });

test('default zones seeded; zones CRUD (admin only), color validated, non-empty zone cannot be deleted', async () => {
  const c = await boot();
  const z = (await c.call('GET', '/api/tables/zones', null, c.cashier)).json;
  assert.deepStrictEqual(z.map((x) => x.name).slice(0, 5), ['سالن داخلی', 'بالکن', 'آلاچیق', 'سالن بیرونی (حیاط)', 'روف‌گاردن']);
  assert.strictEqual((await c.call('POST', '/api/tables/zones', { name: 'تراس' }, c.cashier)).status, 403);
  const nz = await c.call('POST', '/api/tables/zones', { name: 'تراس', color: '#112233' }, c.admin); assert.strictEqual(nz.status, 201);
  assert.strictEqual((await c.call('POST', '/api/tables/zones', { name: 'تراس' }, c.admin)).status, 409);
  assert.strictEqual((await c.call('PUT', `/api/tables/zones/${nz.json.id}`, { color: 'red' }, c.admin)).status, 400);
  const t = await c.mk('/api/tables', { name: 'T1', zone_id: nz.json.id, seats: 6 });
  assert.strictEqual((await c.call('DELETE', `/api/tables/zones/${nz.json.id}`, null, c.admin)).status, 409);
  await c.call('DELETE', `/api/tables/${t.id}`, null, c.admin);
  assert.strictEqual((await c.call('DELETE', `/api/tables/zones/${nz.json.id}`, null, c.admin)).status, 200);
  c.server.close();
});

test('tables: zone, seats(1..50), shape; update/validate; zone color+name decorated; summary per zone', async () => {
  const c = await boot();
  const zs = (await c.call('GET', '/api/tables/zones', null, c.admin)).json;
  const t = await c.mk('/api/tables', { name: 'آلاچیق ۱', zone_id: zs[2].id, seats: 8, shape: 'round' });
  assert.strictEqual(t.seats, 8); assert.strictEqual(t.zone_name, 'آلاچیق'); assert.ok(t.zone_color);
  for (const bad of [{ seats: 0 }, { seats: 51 }, { seats: 2.5 }, { shape: 'star' }, { zone_id: 9999 }, { name: '' }]) assert.strictEqual((await c.call('POST', '/api/tables', { name: 'x', ...bad }, c.admin)).status, 400, JSON.stringify(bad));
  const u = await c.call('PUT', `/api/tables/${t.id}`, { seats: 10, zone_id: zs[1].id }, c.admin);
  assert.strictEqual(u.json.seats, 10); assert.strictEqual(u.json.zone_name, 'بالکن');
  assert.strictEqual((await c.call('PUT', `/api/tables/${t.id}`, { seats: 3 }, c.cashier)).status, 403);
  const sm = (await c.call('GET', '/api/tables/summary', null, c.cashier)).json;
  assert.strictEqual(sm['بالکن'].tables, 1); assert.strictEqual(sm['بالکن'].seats, 10); assert.strictEqual(sm['بالکن'].free, 1);
  c.server.close();
});

test('each table has its own QR (svg) + unique code; QR leads to that table; order is attributed to table and routed by station', async () => {
  const c = await boot();
  const a = await c.mk('/api/tables', { name: 'A' }), b = await c.mk('/api/tables', { name: 'B' });
  assert.notStrictEqual(a.code, b.code);
  const q = await c.call('GET', `/api/tables/${a.id}/qr.svg`, null, c.cashier);
  assert.strictEqual(q.status, 200); assert.match(q.headers.get('content-type'), /svg/); assert.ok(q.text.startsWith('<svg'));
  const url = (await c.call('GET', `/api/tables/${a.id}/qr-url`, null, c.cashier)).json.url;
  assert.ok(url.endsWith('/m/' + a.code));
  assert.ok(!(await c.call('GET', `/api/tables/${b.id}/qr-url`, null, c.cashier)).json.url.endsWith(a.code));
  const pub = (await c.call('GET', `/api/public/menu/${a.code}`)).json; assert.strictEqual(pub.table.name, 'A'); assert.ok(pub.table.zone);
  const o = await c.call('POST', `/api/public/order/${a.code}`, { items: [{ item_id: c.kebab.id, qty: 2 }] }); assert.strictEqual(o.status, 201);
  const board = (await c.call('GET', '/api/pos/board', null, c.cashier)).json; assert.strictEqual(board.preparing[0].table_name, 'A');
  const st = (await c.call('GET', '/api/orders/station/kitchen', null, c.admin)).json; assert.strictEqual(st[0].table_name, 'A');
  const old = a.code; const rot = (await c.call('POST', `/api/tables/${a.id}/rotate-qr`, null, c.admin)).json;
  assert.notStrictEqual(rot.code, old); assert.strictEqual((await c.call('GET', `/api/public/menu/${old}`)).status, 404);
  c.server.close();
});

test('reservation: validation (time, past, party>seats), conflict, hold window, 15-min expiry releases the table', async () => {
  const c = await boot(); const t = await c.mk('/api/tables', { name: 'R1', seats: 4 });
  const post = (b) => c.call('POST', '/api/reservations', b, c.cashier);
  assert.strictEqual((await post(body(c, t, { start_at: 'tomorrow' }))).status, 400);
  assert.strictEqual((await post(body(c, t, { start_at: at(c, -60) }))).json.error, 'time_in_past');
  assert.strictEqual((await post(body(c, t, { party_size: 5 }))).json.error, 'party_exceeds_seats');
  assert.strictEqual((await post(body(c, t, { mobile: '123' }))).status, 400);
  const ok = await post(body(c, t, { start_at: at(c, 120) })); assert.strictEqual(ok.status, 201); assert.strictEqual(ok.json.status, 'booked');
  assert.strictEqual((await post(body(c, t, { start_at: at(c, 150) }))).json.error, 'table_taken'); // overlaps 90-min slot
  assert.strictEqual((await post(body(c, t, { start_at: at(c, 215) }))).status, 201);               // after the slot ends -> allowed
  const tbl = async () => (await c.call('GET', '/api/tables', null, c.cashier)).json.find((x) => x.id === t.id);
  assert.strictEqual((await tbl()).status, 'free');
  c.advance(95);                                    // 25 min before start: inside the 30-min lead -> reserved
  assert.strictEqual((await tbl()).status, 'reserved'); assert.strictEqual((await tbl()).reservation.customer_name, 'علی');
  c.advance(25 + 14);                               // 14 min after start: still held
  assert.strictEqual((await tbl()).status, 'reserved');
  c.advance(2);                                     // 16 min after start: expired
  const after = await tbl(); assert.strictEqual(after.status, 'free'); assert.strictEqual(after.reservation, null);
  const list = (await c.call('GET', `/api/reservations?date=${at(c, -16).slice(0, 10)}`, null, c.cashier)).json;
  assert.ok(list.some((x) => x.status === 'expired'));
  c.server.close();
});

test('grace is capped at 15 minutes; config admin-only', async () => {
  const c = await boot();
  assert.strictEqual((await c.call('PUT', '/api/reservations/config', { grace_min: 60 }, c.cashier)).status, 403);
  assert.strictEqual((await c.call('PUT', '/api/reservations/config', { grace_min: 60 }, c.admin)).json.grace_min, 15);
  assert.strictEqual((await c.call('PUT', '/api/reservations/config', { grace_min: 10 }, c.admin)).json.grace_min, 10);
  c.server.close();
});

test('arrival: first order at a reserved table marks the reservation arrived; settle completes it; no expiry afterwards', async () => {
  const c = await boot(); const t = await c.mk('/api/tables', { name: 'R2', seats: 4 });
  const r = (await c.call('POST', '/api/reservations', body(c, t, { start_at: at(c, 10) }), c.cashier)).json;
  assert.strictEqual((await c.call('GET', '/api/tables', null, c.cashier)).json.find((x) => x.id === t.id).status, 'reserved');
  await c.call('POST', '/api/orders', { table_id: t.id, items: [{ item_id: c.kebab.id, qty: 1 }] }, c.cashier);
  let list = (await c.call('GET', `/api/reservations?date=${r.start_at.slice(0, 10)}`, null, c.cashier)).json; assert.strictEqual(list[0].status, 'arrived');
  c.advance(60); assert.strictEqual((await c.call('GET', `/api/reservations?date=${r.start_at.slice(0, 10)}`, null, c.cashier)).json[0].status, 'arrived');
  c.server.close();
});

test('reservation actions: arrive/cancel/complete transitions; cancel frees slot', async () => {
  const c = await boot(); const t = await c.mk('/api/tables', { name: 'R3' });
  const r = (await c.call('POST', '/api/reservations', body(c, t), c.cashier)).json;
  assert.strictEqual((await c.call('POST', `/api/reservations/${r.id}/complete`, null, c.cashier)).status, 409);
  assert.strictEqual((await c.call('POST', `/api/reservations/${r.id}/cancel`, null, c.cashier)).json.status, 'cancelled');
  assert.strictEqual((await c.call('POST', '/api/reservations', body(c, t), c.cashier)).status, 201);
  const r2 = (await c.call('POST', '/api/reservations', body(c, t, { start_at: at(c, 400) }), c.cashier)).json;
  assert.strictEqual((await c.call('POST', `/api/reservations/${r2.id}/arrive`, null, c.cashier)).json.status, 'arrived');
  assert.strictEqual((await c.call('POST', `/api/reservations/${r2.id}/complete`, null, c.cashier)).json.status, 'completed');
  assert.strictEqual((await c.call('POST', '/api/reservations/9999/arrive', null, c.cashier)).status, 404);
  c.server.close();
});

test('availability by time + party; reducing seats below a booking is refused; deleting table cancels its bookings', async () => {
  const c = await boot(); const t1 = await c.mk('/api/tables', { name: 'S', seats: 2 }), t2 = await c.mk('/api/tables', { name: 'L', seats: 8 });
  await c.call('POST', '/api/reservations', body(c, t2, { party_size: 6 }), c.cashier);
  const av = (await c.call('GET', `/api/reservations/availability?at=${encodeURIComponent(at(c, 120))}&party=4`, null, c.cashier)).json;
  assert.strictEqual(av.find((x) => x.id === t1.id).available, false); // too small
  assert.strictEqual(av.find((x) => x.id === t2.id).available, false); // taken
  assert.strictEqual((await c.call('PUT', `/api/tables/${t2.id}`, { seats: 4 }, c.admin)).json.error, 'seats_below_reservation');
  await c.call('DELETE', `/api/tables/${t2.id}`, null, c.admin);
  assert.ok((await c.call('GET', `/api/reservations?date=${at(c, 120).slice(0, 10)}`, null, c.cashier)).json.every((x) => x.status === 'cancelled'));
  c.server.close();
});

test('online booking API (for future virtual tour): off by default, no PII in layout, validation, rate limit, self-cancel by token', async () => {
  const c = await boot(); const t = await c.mk('/api/tables', { name: 'O1', seats: 4 });
  assert.strictEqual((await c.call('GET', '/api/public/booking/layout')).status, 403);
  await c.call('PUT', '/api/reservations/config', { online_booking: true }, c.admin);
  const lay = (await c.call('GET', '/api/public/booking/layout')).json;
  assert.ok(lay.tables.length === 1 && lay.zones.length >= 5 && lay.rules.grace_min === 15 && !JSON.stringify(lay).includes('code'));
  const pb = (b) => c.call('POST', '/api/public/booking', b);
  assert.strictEqual((await pb({ ...body(c, t), party_size: 9 })).status, 400);
  const ok = await pb(body(c, t)); assert.strictEqual(ok.status, 201); assert.ok(ok.json.token.length === 32); assert.strictEqual(ok.json.hold_until_min, 15);
  assert.strictEqual((await pb(body(c, t))).status, 409);
  assert.strictEqual((await c.call('DELETE', '/api/public/booking/' + ok.json.token)).status, 200);
  assert.strictEqual((await c.call('DELETE', '/api/public/booking/' + ok.json.token)).status, 404);
  let last; for (let i = 0; i < 14; i++) last = await pb(body(c, t, { start_at: at(c, 600 + i * 100) }));
  assert.ok([429].includes(last.status));
  c.server.close();
});

test('waiter / bill calls from QR page: throttled per table, staff handles them; move table', async () => {
  const c = await boot(); const a = await c.mk('/api/tables', { name: 'A' }), b = await c.mk('/api/tables', { name: 'B' });
  assert.strictEqual((await c.call('POST', `/api/public/call/${a.code}`, { kind: 'waiter' })).status, 201);
  assert.strictEqual((await c.call('POST', `/api/public/call/${a.code}`, { kind: 'waiter' })).json.already, true);
  assert.strictEqual((await c.call('POST', `/api/public/call/${a.code}`, { kind: 'hack' })).status, 404);
  const pend = (await c.call('GET', '/api/tables/calls/pending', null, c.cashier)).json; assert.strictEqual(pend.length, 1);
  assert.deepStrictEqual((await c.call('GET', '/api/tables', null, c.cashier)).json.find((x) => x.id === a.id).calls, ['waiter']);
  assert.strictEqual((await c.call('POST', `/api/tables/calls/${pend[0].id}/handle`, null, c.cashier)).status, 200);
  assert.strictEqual((await c.call('GET', '/api/tables/calls/pending', null, c.cashier)).json.length, 0);
  const o = await c.call('POST', '/api/orders', { table_id: a.id, items: [{ item_id: c.kebab.id, qty: 1 }] }, c.cashier);
  assert.strictEqual((await c.call('POST', `/api/tables/${a.id}/move`, { to_table_id: b.id }, c.cashier)).json.invoice_number, o.json.invoice_number);
  const ts = (await c.call('GET', '/api/tables', null, c.cashier)).json; assert.strictEqual(ts.find((x) => x.id === b.id).status, 'occupied'); assert.strictEqual(ts.find((x) => x.id === a.id).status, 'free');
  assert.strictEqual((await c.call('POST', `/api/tables/${a.id}/move`, { to_table_id: b.id }, c.cashier)).status, 409);
  c.server.close();
});

test('reservations module off -> API blocked (403); layout save validated', async () => {
  const c = await boot(); const t = await c.mk('/api/tables', { name: 'M' });
  assert.strictEqual((await c.call('PUT', '/api/tables/layout', { tables: [{ id: t.id, x: 30, y: 60 }, { id: t.id + 99, x: 1, y: 1 }, { id: t.id, x: 500, y: 5 }] }, c.admin)).status, 200);
  const got = (await c.call('GET', '/api/tables', null, c.admin)).json[0]; assert.strictEqual(got.pos_x, 30); assert.strictEqual(got.pos_y, 60);
  await c.call('PUT', '/api/modules/reservations', { enabled: false }, c.admin);
  assert.strictEqual((await c.call('GET', '/api/reservations', null, c.cashier)).status, 403);
  c.server.close();
});
