#!/usr/bin/env node
// Demo: throwaway DB in the OS temp dir, filled with sample data. Usage: npm run demo  (PORT=8801 by default)
const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
const { createApp } = require('../app/server/index.js');

async function seed(base, log = () => {}) {
  const call = async (m, u, b, t) => { const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: b == null ? undefined : JSON.stringify(b) }); const j = await r.json().catch(() => null); if (r.status >= 400) throw new Error(`${m} ${u} ${r.status} ${JSON.stringify(j)}`); return j; };
  const soft = async (...a) => call(...a).catch((e) => { log(e.message); return null; });
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).token;
  const A = await login('admin', 'admin123');
  await soft('POST', '/api/menu/seed-defaults', {}, A);
  const walk = (ns, out = []) => { for (const n of ns) { out.push(n); walk(n.children || [], out); } return out; };
  const cats = walk(await call('GET', '/api/menu/tree', null, A));
  const byName = (n) => cats.find((c) => c.name === n)?.id;
  const SAMPLE = [['چلوکباب کوبیده', 420000, 'ایرانی'], ['جوجه کباب', 380000, 'ایرانی'], ['زرشک‌پلو با مرغ', 320000, 'ایرانی'], ['قیمه نثار', 290000, 'ایرانی'], ['قورمه‌سبزی', 310000, 'ایرانی'], ['برگر ویژه', 350000, 'فرنگی'], ['پاستا آلفردو', 330000, 'فرنگی'], ['سالاد شیرازی', 90000, 'پیش غذا'], ['ماست و خیار', 70000, 'پیش غذا'], ['سوپ جو', 85000, 'پیش غذا'], ['شله‌زرد', 110000, 'دسر'], ['فرنی', 95000, 'دسر'], ['چای', 40000, 'گرم'], ['قهوه ترک', 75000, 'گرم'], ['دوغ محلی', 60000, 'سرد'], ['نوشابه', 45000, 'سرد'], ['جگر کباب', 360000, 'جگرسرا'], ['قلیان دو سیب', 250000, 'قلیان‌سرا']];
  for (const [i, [name, price, c]] of SAMPLE.entries()) await soft('POST', '/api/menu/items', { name, price_toman: price, category_id: byName(c), popular: i < 4, prep_min: 10 + (i % 4) * 5 }, A);
  const items = walk(await call('GET', '/api/menu/tree', null, A)).flatMap((c) => c.items);
  const hall = await call('POST', '/api/tables/zones', { name: 'سالن اصلی', color: '#2f6f4f' }, A);
  const yard = await call('POST', '/api/tables/zones', { name: 'حیاط', color: '#b4691f' }, A);
  const tables = []; for (let i = 1; i <= 10; i++) tables.push(await call('POST', '/api/tables', { name: 'میز ' + i, seats: i % 3 ? 4 : 6, zone_id: i <= 6 ? hall.id : yard.id, shape: i % 2 ? 'square' : 'round' }, A));
  await soft('POST', '/api/pos/shifts/open', { opening_cash: 500000 }, A);
  const pick = (i) => ({ item_id: items[i % items.length].id, qty: 1 + (i % 3) });
  const inv = [];
  for (let k = 0; k < 9; k++) inv.push(await call('POST', '/api/orders', { table_id: tables[k].id, items: [pick(k), pick(k + 4), pick(k + 7), pick(k + 11)] }, A));
  for (const [k, o] of inv.entries()) {
    if (k < 5) { const t = (await call('GET', `/api/pos/invoices/${o.invoice_id}`, null, A)).total_toman; await soft('POST', `/api/pos/invoices/${o.invoice_id}/settle`, { payments: k % 2 ? [{ method: 'card', amount: t }] : [{ method: 'cash', amount: t }] }, A); }
    else for (const [j, id] of o.item_ids.entries()) for (let s = 0; s < (k + j) % 4; s++) await soft('PUT', `/api/orders/items/${id}/status`, { status: ['preparing', 'ready', 'delivered'][s] }, A);
  }
  for (const [n, m] of [['سارا احمدی', '09120000001'], ['علی رضایی', '09120000002'], ['مریم کریمی', '09120000003'], ['رضا محمدی', '09120000004'], ['نگار حسینی', '09120000005']]) { const c = await soft('POST', '/api/crm/customers', { name: n, mobile: m, sms_consent: true }, A); if (c) await soft('POST', `/api/crm/customers/${c.id}/points`, { delta: 50 + c.id * 30, reason: 'امتیاز اولیه' }, A); }
  await soft('POST', '/api/crm/cards', { name: 'کارت طلایی', discount_percent: 10, price_toman: 500000, duration_days: 365, color: '#d4a017' }, A);
  const sup = await call('POST', '/api/inventory/suppliers', { name: 'تامین‌کننده نمونه', phone: '02100000000' }, A);
  const inItems = []; for (const [n, u, q, c] of [['برنج', 'kg', 60, 95000], ['مرغ', 'kg', 35, 180000], ['گوشت چرخ‌کرده', 'kg', 30, 520000], ['روغن', 'lt', 20, 110000], ['چای', 'kg', 8, 450000]]) inItems.push(await soft('POST', '/api/inventory/items', { name: n, unit: u, min_qty: 10, qty: q, unit_cost_toman: c }, A));
  const [rice, chick, beef] = inItems;
  if (rice && chick && beef) {
    await soft('POST', '/api/inventory/purchases', { supplier_id: sup.id, payment: 'credit', lines: [{ item_id: beef.id, qty: 10, total_cost_toman: 5200000 }, { item_id: chick.id, qty: 15, total_cost_toman: 2700000 }] }, A);
    await soft('POST', '/api/inventory/waste', { item_id: chick.id, qty: 2, reason: 'خرابی' }, A);
    await soft('PUT', `/api/inventory/recipes/${items[0].id}`, { lines: [{ item_id: beef.id, qty: 1 }, { item_id: rice.id, qty: 1 }] }, A);
    await soft('PUT', `/api/inventory/recipes/${items[1].id}`, { lines: [{ item_id: chick.id, qty: 1 }, { item_id: rice.id, qty: 1 }] }, A);
  }
  const d = new Date(Date.now() + 864e5), p = (n) => String(n).padStart(2, '0');
  await soft('POST', '/api/reservations', { table_id: tables[5].id, customer_name: 'خانواده کریمی', mobile: '09120000003', party_size: 4, start_at: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T20:00` }, A);
  return { A, tables, items };
}

if (require.main === module) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restaurant-demo-'));
  const app = createApp({ dbPath: path.join(dir, 'demo.db'), uploadDir: path.join(dir, 'up'), backupDir: path.join(dir, 'bk'), printSend: async () => {}, syncTick: false });
  const server = app.listen(Number(process.env.PORT || 8801), '127.0.0.1', async () => {
    app.locals.db.prepare('UPDATE users SET must_change_password=0').run(); // demo only
    const base = `http://127.0.0.1:${server.address().port}`;
    await seed(base, (m) => console.warn('seed:', m));
    console.log(`\nRestaurant demo on ${base}\nusers: admin / cashier (demo data only, resets on restart)\n`);
  });
}
module.exports = { seed };
