#!/usr/bin/env node
// Demo: throwaway DB in the OS temp dir, filled with sample data. Usage: npm run demo  (PORT=8801 by default)
const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
const { createApp } = require('../app/server/index.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restaurant-demo-'));
const app = createApp({ dbPath: path.join(dir, 'demo.db'), uploadDir: path.join(dir, 'up'), backupDir: path.join(dir, 'bk'), printSend: async () => {}, syncTick: false });
const server = app.listen(Number(process.env.PORT || 8801), '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, u, b, t) => { const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: b == null ? undefined : JSON.stringify(b) }); const j = await r.json().catch(() => null); if (r.status >= 400) throw new Error(`${m} ${u} ${r.status} ${JSON.stringify(j)}`); return j; };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).token;
  app.locals.db.prepare('UPDATE users SET must_change_password=0').run(); // demo only
  const A = await login('admin', 'admin123'), C = await login('cashier', 'cashier123');
  await call('POST', '/api/menu/seed-defaults', {}, A).catch(() => {});
  const walk = (ns, out = []) => { for (const n of ns) { out.push(n); walk(n.children || [], out); } return out; };
  const cats = walk(await call('GET', '/api/menu/tree', null, A));
  const byName = (n) => cats.find((c) => c.name === n)?.id;
  const SAMPLE = [['چلوکباب کوبیده', 420000, 'ایرانی'], ['جوجه کباب', 380000, 'ایرانی'], ['زرشک‌پلو با مرغ', 320000, 'ایرانی'], ['قیمه نثار', 290000, 'ایرانی'], ['برگر ویژه', 350000, 'فرنگی'], ['سالاد شیرازی', 90000, 'پیش غذا'], ['ماست و خیار', 70000, 'پیش غذا'], ['شله‌زرد', 110000, 'دسر'], ['چای', 40000, 'گرم'], ['دوغ محلی', 60000, 'سرد'], ['نوشابه', 45000, 'سرد']];
  for (const [i, [name, price, c]] of SAMPLE.entries()) await call('POST', '/api/menu/items', { name, price_toman: price, category_id: byName(c), popular: i < 3 }, A).catch((e) => console.warn(e.message));
  const items = walk(await call('GET', '/api/menu/tree', null, A)).flatMap((c) => c.items);
  const hall = await call('POST', '/api/tables/zones', { name: 'سالن اصلی', color: '#2f6f4f' }, A);
  const yard = await call('POST', '/api/tables/zones', { name: 'حیاط', color: '#b4691f' }, A);
  const tables = []; for (let i = 1; i <= 8; i++) tables.push(await call('POST', '/api/tables', { name: 'میز ' + i, seats: i % 3 ? 4 : 6, zone_id: i <= 5 ? hall.id : yard.id, shape: i % 2 ? 'square' : 'round' }, A));
  await call('POST', '/api/pos/shifts/open', { opening_cash: 0 }, C);
  const pick = (i) => ({ item_id: items[i % items.length].id, qty: 1 + (i % 3) });
  for (let k = 0; k < 6; k++) {
    const o = await call('POST', '/api/orders', { table_id: tables[k].id, items: [pick(k), pick(k + 3), pick(k + 5)] }, C);
    if (k < 3) await call('POST', `/api/pos/invoices/${o.invoice_id}/settle`, { payments: [{ method: k % 2 ? 'card' : 'cash', amount: (await call('GET', `/api/pos/invoices/${o.invoice_id}`, null, C)).total_toman }] }, C).catch((e) => console.warn('settle skipped:', e.message));
  }
  for (const [n, m] of [['سارا احمدی', '09120000001'], ['علی رضایی', '09120000002'], ['مریم کریمی', '09120000003']]) await call('POST', '/api/crm/customers', { name: n, mobile: m }, A).catch(() => {});
  const sup = await call('POST', '/api/inventory/suppliers', { name: 'تامین‌کننده نمونه', phone: '02100000000' }, A);
  for (const [n, u, q] of [['برنج', 'kg', 40], ['مرغ', 'kg', 25], ['گوشت چرخ‌کرده', 'kg', 15]]) await call('POST', '/api/inventory/items', { name: n, unit: u, min_qty: 10, qty: q, unit_cost_toman: 100000 }, A).catch((e) => console.warn(e.message));
  console.log(`\nRestaurant demo on ${base}\nusers: admin / cashier (demo data only, resets on restart)\n`);
});
