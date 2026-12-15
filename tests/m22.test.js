const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up22-' + process.pid, printSend: async () => {}, syncTick: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  return { server, call, admin, cashier: await login('cashier', 'cashier123') };
}
const D = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

test('opening voucher: balanced, once per year, must precede other vouchers', async () => {
  const c = await boot();
  const v = (lines, date = D(2026, 1, 1)) => c.call('POST', '/api/accounting/opening-balances', { date, lines }, c.admin);
  assert.strictEqual((await v([{ account: '1101', debit: 500000 }, { account: '3101', credit: 400000 }])).json.error, 'unbalanced');
  const ok = await v([{ account: '1101', debit: 5000000 }, { account: '3101', credit: 5000000 }]);
  assert.strictEqual(ok.status, 201);
  assert.strictEqual(ok.json.source, 'opening');
  assert.strictEqual((await v([{ account: '1101', debit: 1 }, { account: '3101', credit: 1 }])).json.error, 'opening_exists');
  // a normal voucher post-dated after the opening is fine, but an opening after it is not
  await c.call('POST', '/api/accounting/vouchers', { date: D(2026, 3, 1), description: 'خرید', lines: [{ account: '6107', debit: 100000 }, { account: '1101', credit: 100000 }] }, c.admin);
  const late = await v([{ account: '1101', debit: 1 }, { account: '3101', credit: 1 }], D(2027, 1, 1));
  assert.strictEqual(late.status, 409);
  assert.strictEqual(late.json.error, 'not_first_voucher');
  const tb = (await c.call('GET', '/api/accounting/reports/trial-balance?from=2026-01-01&to=2026-12-31', null, c.admin)).json;
  assert.strictEqual(tb.totals.balance_debit, tb.totals.balance_credit);
});

test('cost centers: lines carry a dimension and the report accrues it', async () => {
  const c = await boot();
  const cc = (await c.call('POST', '/api/accounting/cost-centers', { name: 'شعبه ونک', code: 'VN' }, c.admin)).json;
  assert.ok(cc.id);
  assert.strictEqual((await c.call('POST', '/api/accounting/cost-centers', { name: 'x', code: 'VN' }, c.admin)).status, 409);
  const bad = await c.call('POST', '/api/accounting/vouchers', { date: D(2026, 2, 1), description: 'بدون مرکز', lines: [{ account: '6107', debit: 1000, cost_center: 999 }, { account: '1101', credit: 1000 }] }, c.admin);
  assert.strictEqual(bad.json.error, 'invalid_cost_center');
  const ok = await c.call('POST', '/api/accounting/vouchers', { date: D(2026, 2, 1), description: 'اجاره', lines: [{ account: '6105', debit: 900000, cost_center: cc.id }, { account: '1101', credit: 900000 }] }, c.admin);
  assert.strictEqual(ok.status, 201);
  assert.strictEqual(ok.json.lines[0].cost_center_name, 'شعبه ونک');
  const rep = (await c.call('GET', '/api/accounting/reports/by-cost-center?from=2026-01-01&to=2026-12-31', null, c.admin)).json;
  const row = rep.rows.find((r) => r.cost_center === cc.id);
  assert.strictEqual(row.debit, '900000');
  // the cashier has no business in the ledger
  assert.strictEqual((await c.call('POST', '/api/accounting/cost-centers', { name: 'y' }, c.cashier)).status, 403);
});

test('cash flow reconciles to the real cash movement, classified by counterpart', async () => {
  const c = await boot();
  const post = (date, description, lines) => c.call('POST', '/api/accounting/vouchers', { date, description, lines }, c.admin);
  await post(D(2026, 1, 5), 'فروش نقدی', [{ account: '1101', debit: 3000000 }, { account: '4101', credit: 3000000 }]);
  await post(D(2026, 1, 6), 'خرید صندلی', [{ account: '1401', debit: 1200000 }, { account: '1102', credit: 1200000 }]);
  await post(D(2026, 1, 7), 'آورده صاحب', [{ account: '1102', debit: 5000000 }, { account: '3101', credit: 5000000 }]);
  const cf = (await c.call('GET', '/api/accounting/reports/cash-flow?from=2026-01-01&to=2026-01-31', null, c.admin)).json;
  assert.strictEqual(cf.reconciles, true);
  assert.strictEqual(cf.net_toman, '6800000');
  assert.strictEqual(cf.operating_toman, '3000000');
  assert.strictEqual(cf.investing_toman, '-1200000');
  assert.strictEqual(cf.financing_toman, '5000000');
});

test('aging buckets receivables by age with FIFO settlement', async () => {
  const c = await boot();
  const today = new Date();
  const day = (ago) => { const d = new Date(today.getTime() - ago * 864e5); return d.toISOString().slice(0, 10); };
  const ar = (date, debit) => c.call('POST', '/api/accounting/vouchers', { date, description: 'فروش اعتباری',
    lines: [{ account: '1103', debit, detail: 'customer:7' }, { account: '4101', credit: debit }] }, c.admin);
  const pay = (date, amount) => c.call('POST', '/api/accounting/vouchers', { date, description: 'دریافت از مشتری',
    lines: [{ account: '1101', debit: amount }, { account: '1103', credit: amount, detail: 'customer:7' }] }, c.admin);
  await ar(day(120), 1000000);           // 120 days old
  await ar(day(40), 500000);             // 40 days
  await ar(day(5), 300000);              // 5 days
  await pay(day(4), 200000);             // settles the oldest invoice first (FIFO)
  const ag = (await c.call('GET', '/api/accounting/reports/aging?kind=receivable', null, c.admin)).json;
  assert.strictEqual(ag.rows.length, 1);
  const r = ag.rows[0];
  assert.strictEqual(r.total_toman, '1600000');
  assert.strictEqual(r['b90_plus'], '800000', 'oldest debit partially settled first');
  assert.strictEqual(r['b31_60'], '500000');
  assert.strictEqual(r['b0_30'], '300000');
});

test('fixed assets: purchase posts, monthly depreciation is idempotent and never over-depreciates', async () => {
  const c = await boot();
  const a = (await c.call('POST', '/api/accounting/fixed-assets', { name: 'یخچال صنعتی', cost_toman: '12000000', salvage_toman: '1200000', months: '12', start_date: '2026-01-01' }, c.admin)).json;
  assert.strictEqual(a.cost_toman, '12000000');
  assert.strictEqual(a.monthly_toman, '900000');
  const first = await c.call('POST', `/api/accounting/fixed-assets/${a.id}/depreciate`, { period: '2026-01' }, c.admin);
  assert.strictEqual(first.status, 201);
  assert.strictEqual(first.json.amount_toman, '900000');
  assert.strictEqual((await c.call('POST', `/api/accounting/fixed-assets/${a.id}/depreciate`, { period: '2026-01' }, c.admin)).json.error, 'already_depreciated');
  assert.strictEqual((await c.call('POST', `/api/accounting/fixed-assets/${a.id}/depreciate`, { period: '2025-12' }, c.admin)).json.error, 'before_start');
  for (let m = 2; m <= 12; m++) {
    const r = await c.call('POST', `/api/accounting/fixed-assets/${a.id}/depreciate`, { period: `2026-${String(m).padStart(2, '0')}` }, c.admin);
    assert.strictEqual(r.status, 201, `period ${m}`);
  }
  assert.strictEqual((await c.call('POST', `/api/accounting/fixed-assets/${a.id}/depreciate`, { period: '2027-01' }, c.admin)).json.error, 'fully_depreciated');
  const assets = (await c.call('GET', '/api/accounting/fixed-assets', null, c.admin)).json;
  assert.strictEqual(assets[0].depreciation_toman, '10800000');
  const tb = (await c.call('GET', '/api/accounting/reports/trial-balance?from=2026-01-01&to=2026-12-31', null, c.admin)).json;
  assert.strictEqual(tb.totals.balance_debit, tb.totals.balance_credit);
});

test('budget vs actual prorates the window and computes variance', async () => {
  const c = await boot();
  await c.call('POST', '/api/accounting/budgets', { account: '6105', amount_toman: '12000000', start_date: '2026-01-01', end_date: '2026-12-31', note: 'اجاره سالانه' }, c.admin);
  assert.strictEqual((await c.call('POST', '/api/accounting/budgets', { account: '1101', amount_toman: '1000', start_date: '2026-01-01', end_date: '2026-12-31' }, c.admin)).status, 400);
  await c.call('POST', '/api/accounting/vouchers', { date: '2026-07-01', description: 'اجاره شش‌ماهه', lines: [{ account: '6105', debit: 5000000 }, { account: '1101', credit: 5000000 }] }, c.admin);
  const r = (await c.call('GET', '/api/accounting/reports/budget-vs-actual?from=2026-01-01&to=2026-06-30', null, c.admin)).json;
  const row = r.rows.find((x) => x.account === '6105');
  assert.strictEqual(row.budget_toman, '5950685'); // 12,000,000 × 181/365 (Jan 1 – Jun 30, 2026) — prorated, not the whole year
  assert.strictEqual(row.actual_toman, '0');
  assert.strictEqual(r.totals_toman, '5950685');
});

test('comparative statements and the account tree agree with the trial balance', async () => {
  const c = await boot();
  const post = (date, lines, description = 'سند') => c.call('POST', '/api/accounting/vouchers', { date, description, lines }, c.admin);
  await post('2026-01-10', [{ account: '1101', debit: 2000000 }, { account: '4101', credit: 2000000 }], 'فروش دوره قبل');
  await post('2026-02-10', [{ account: '1101', debit: 3000000 }, { account: '4101', credit: 3000000 }], 'فروش دوره جاری');
  await post('2026-02-11', [{ account: '6107', debit: 500000 }, { account: '1101', credit: 500000 }], 'هزینه');
  const cmp = (await c.call('GET', '/api/accounting/reports/comparative?from=2026-02-01&to=2026-02-28', null, c.admin)).json;
  assert.strictEqual(cmp.current.net_sales, '3000000');
  assert.strictEqual(cmp.previous.net_sales, '2000000');
  assert.strictEqual(cmp.delta.net_sales, '1000000');
  assert.strictEqual(cmp.pct.net_sales, 50);
  const tree = (await c.call('GET', '/api/accounting/accounts/tree?as_of=2026-12-31', null, c.admin)).json;
  const cash = tree.groups.find((g) => g.code === '1').children.find((k) => k.code === '11').children.find((m) => m.code === '1101');
  assert.strictEqual(cash.balance, '4500000');
  const revenue = tree.groups.find((g) => g.code === '4').children.find((k) => k.code === '41').children.find((m) => m.code === '4101');
  assert.strictEqual(revenue.balance, '-5000000');
});
