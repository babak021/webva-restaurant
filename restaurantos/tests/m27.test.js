const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const fs = require('node:fs');
const Database = require('better-sqlite3');
const { createApp } = require('../app/server/index.js');
const { MIGRATIONS, openDb } = require('../app/server/db.js');
const { rdiv, toJalali } = require('../app/server/util.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up27-' + process.pid, printSend: async () => {}, syncTick: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, headers: res.headers };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  const c = { server, call, admin, cashier: await login('cashier', 'cashier123'), db: app.locals.db };
  c.A = (m, u, b) => call(m, '/api/accounting' + u, b, admin);
  const mk = async (p, b) => (await call('POST', p, b, admin)).json;
  const cat = await mk('/api/menu/categories', { name: 'منو' });
  c.item = await mk('/api/menu/items', { name: 'کباب', category_id: cat.id, station: 'kitchen', price_toman: 110 });
  c.table = await mk('/api/tables', { name: 'میز ۱' });
  c.sell = async (qty = 1, method = 'cash') => {
    await call('POST', '/api/pos/shifts/open', { opening_cash: 0 }, c.cashier);
    const o = await call('POST', '/api/orders', { table_id: c.table.id, items: [{ item_id: c.item.id, qty }] }, c.cashier);
    const s = await call('POST', `/api/pos/invoices/${o.json.invoice_id}/settle`, { payments: [{ method, amount: 110 * qty }] }, c.cashier);
    assert.strictEqual(s.status, 200);
    return o.json.invoice_id;
  };
  c.bal = (acc) => { const x = c.db.prepare('SELECT COALESCE(SUM(debit),0) d, COALESCE(SUM(credit),0) c FROM journal_lines WHERE account=?').get(acc); return x.d - x.c; };
  c.saleLines = (inv) => c.db.prepare("SELECT l.account, l.debit, l.credit FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id WHERE v.idempotency_key=? ORDER BY l.id").all('sale:' + inv);
  return c;
}
const today = () => new Date().toISOString().slice(0, 10);
const bal = (v) => v.lines.reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0);

test('rdiv rounding + Jalali known dates', () => {
  assert.strictEqual(rdiv(110, 10, 110), 10);
  assert.strictEqual(rdiv(1, 10, 110), 0); // 0.09
  assert.strictEqual(rdiv(6, 10, 110), 1); // 0.545
  assert.strictEqual(rdiv(5, 10, 110), 0); // 0.4545
  assert.strictEqual(rdiv(1, 1, 2), 1); // .5 up
  assert.deepStrictEqual(toJalali(2026, 3, 21), [1405, 1, 1]);
  assert.deepStrictEqual(toJalali(2025, 3, 21), [1404, 1, 1]);
  assert.deepStrictEqual(toJalali(2024, 3, 20), [1403, 1, 1]);
  assert.deepStrictEqual(toJalali(2026, 3, 20), [1404, 12, 29]);
});

test('VAT off: sale voucher unchanged; inclusive: split, balanced, 4101+2103 = old 4101', async () => {
  const c = await boot();
  const i1 = await c.sell();
  assert.deepStrictEqual(c.saleLines(i1), [{ account: '1101', debit: 110, credit: 0 }, { account: '4101', debit: 0, credit: 110 }]);
  assert.strictEqual(c.db.prepare('SELECT vat_toman FROM invoices WHERE id=?').get(i1).vat_toman, null);
  assert.strictEqual((await c.A('GET', '/vat/settings')).json.vat_mode, 'off');
  assert.strictEqual((await c.A('PUT', '/vat/settings', { vat_mode: 'x' })).status, 400);
  assert.strictEqual((await c.A('PUT', '/vat/settings', { vat_rate: 31 })).status, 400);
  assert.strictEqual((await c.A('PUT', '/vat/settings', { vat_rate: 1.5 })).status, 400);
  assert.deepStrictEqual((await c.A('PUT', '/vat/settings', { vat_mode: 'inclusive', vat_rate: 10 })).json, { vat_mode: 'inclusive', vat_rate: 10 });
  const i2 = await c.sell();
  assert.deepStrictEqual(c.saleLines(i2), [{ account: '1101', debit: 110, credit: 0 }, { account: '4101', debit: 0, credit: 100 }, { account: '2103', debit: 0, credit: 10 }]);
  assert.deepStrictEqual(c.db.prepare('SELECT vat_toman, vat_rate FROM invoices WHERE id=?').get(i2), { vat_toman: 10, vat_rate: 10 });
  c.server.close();
});

test('VAT summary / return / settle / pay + input VAT + idempotency + dashboard', async () => {
  const c = await boot();
  await c.A('PUT', '/vat/settings', { vat_mode: 'inclusive', vat_rate: 10 });
  await c.sell(); await c.sell(2); // vat 10 + 20
  const t = today();
  let s = (await c.A('GET', `/vat/summary?from=${t}&to=${t}`)).json;
  assert.deepStrictEqual([s.output_vat, s.input_vat, s.net_payable, s.taxable_sales, s.invoices, s.rate, s.mode], ['30', '0', '30', '300', 2, 10, 'inclusive']);
  // input VAT 1: base 100 default vat 10, paid cash
  const vi = await c.A('POST', '/vat/input', { account: '6107', base_toman: 100, paid_with: 'cash', idempotency_key: 'k1' });
  assert.strictEqual(vi.status, 201); assert.strictEqual(bal(vi.json), 0);
  assert.deepStrictEqual(vi.json.lines.map((l) => [l.account, l.debit, l.credit]), [['6107', '100', '0'], ['1106', '10', '0'], ['1101', '0', '110']]);
  const rep = await c.A('POST', '/vat/input', { account: '6107', base_toman: 100, paid_with: 'cash', idempotency_key: 'k1' });
  assert.deepStrictEqual([rep.status, rep.json.id], [200, vi.json.id]);
  assert.strictEqual((await c.A('POST', '/vat/input', { account: '6107', base_toman: 100, vat_toman: 31, paid_with: 'cash' })).status, 400); // > 30%
  assert.strictEqual((await c.A('POST', '/vat/input', { account: '4101', base_toman: 100, paid_with: 'cash' })).status, 400);
  assert.strictEqual((await c.A('POST', '/vat/input', { account: '6107', base_toman: 100, paid_with: 'credit', supplier_id: 999 })).status, 400);
  s = (await c.A('GET', `/vat/summary?from=${t}&to=${t}`)).json;
  assert.deepStrictEqual([s.output_vat, s.input_vat, s.net_payable], ['30', '10', '20']);
  assert.strictEqual(s.by_month.length, 1);
  const ret = (await c.A('GET', `/vat/return?from=${t}&to=${t}`)).json;
  assert.deepStrictEqual([ret.sales_base, ret.output_vat, ret.purchase_base, ret.input_vat, ret.payable_or_credit, ret.carry_credit, ret.settled], ['300', '30', '100', '10', '20', '0', false]);
  const d = (await c.A('GET', '/reports/dashboard')).json;
  assert.strictEqual(d.vat_payable, '20'); assert.strictEqual(d.payroll_payable, '0');
  // settle
  assert.strictEqual((await c.A('POST', '/vat/settle', { from: t, to: '2000-01-01' })).status, 400);
  const st = await c.A('POST', '/vat/settle', { from: t, to: t });
  assert.strictEqual(st.status, 201);
  assert.deepStrictEqual(st.json.lines.map((l) => [l.account, l.debit, l.credit]), [['2103', '10', '0'], ['1106', '0', '10']]);
  assert.strictEqual((await c.A('POST', '/vat/settle', { from: t, to: t })).json.error, 'already_settled');
  assert.strictEqual((await c.A('POST', '/vat/settle', { from: t, to: '2099-01-01' })).json.error, 'overlap');
  // summary unchanged after settle (settle excluded)
  s = (await c.A('GET', `/vat/summary?from=${t}&to=${t}`)).json;
  assert.deepStrictEqual([s.output_vat, s.input_vat], ['30', '10']);
  assert.strictEqual((await c.A('GET', `/vat/return?from=${t}&to=${t}`)).json.settled, true);
  assert.strictEqual(c.bal('2103'), -20); assert.strictEqual(c.bal('1106'), 0);
  // pay
  assert.strictEqual((await c.A('POST', '/vat/pay', { amount_toman: 21, from: 'cash' })).json.error, 'exceeds_payable');
  assert.strictEqual((await c.A('POST', '/vat/pay', { amount_toman: 20, from: 'wire' })).status, 400);
  assert.strictEqual((await c.A('POST', '/vat/pay', { amount_toman: 20, from: 'cash' })).status, 201);
  assert.strictEqual(c.bal('2103'), 0);
  const led = (await c.A('GET', `/reports/vat-ledger?from=${t}&to=${t}`)).json;
  assert.deepStrictEqual(led.accounts.map((a) => [a.account.code, a.closing_balance]), [['2103', '0'], ['1106', '0']]);
  // credit case: input > output in a later range
  await c.A('POST', '/vat/input', { date: '2030-02-01', account: '6107', base_toman: 1000, paid_with: 'bank' });
  const cr = (await c.A('GET', '/vat/return?from=2030-01-01&to=2030-03-31')).json;
  assert.deepStrictEqual([cr.payable_or_credit, cr.carry_credit], ['-100', '100']);
  assert.strictEqual((await c.A('POST', '/vat/settle', { from: '2030-01-01', to: '2030-03-31' })).json.error, 'nothing_to_settle');
  c.server.close();
});

test('e-invoice: settings validation, build idempotent, export shape, sent_manual needs tax_id, readiness false', async () => {
  const c = await boot();
  await c.A('PUT', '/vat/settings', { vat_mode: 'inclusive' });
  const i1 = await c.sell(); await c.sell(2);
  const t = today();
  assert.strictEqual((await c.A('PUT', '/einvoice/settings', { tax_economic_code: '12' })).json.error, 'invalid_economic_code');
  assert.strictEqual((await c.A('PUT', '/einvoice/settings', { tax_memory_id: 'abc' })).json.error, 'invalid_memory_id');
  let rd = (await c.A('GET', '/einvoice/readiness')).json;
  assert.strictEqual(rd.ready, false); assert.ok(rd.missing.includes('tax_economic_code') && rd.missing.some((m) => /external/.test(m)));
  assert.strictEqual((await c.A('PUT', '/einvoice/settings', { tax_economic_code: '411111111111', tax_memory_id: 'A1B2C3', tax_postal_code: '1234567890', tax_branch: 'مرکزی' })).status, 200);
  rd = (await c.A('GET', '/einvoice/readiness')).json;
  assert.strictEqual(rd.ready, false); assert.ok(!rd.missing.includes('tax_economic_code'));
  assert.strictEqual((await c.A('POST', '/einvoice/build', { from: 'x', to: t })).status, 400);
  const b1 = await c.A('POST', '/einvoice/build', { from: t, to: t });
  assert.deepStrictEqual([b1.status, b1.json.created, b1.json.skipped], [201, 2, 0]);
  assert.ok(b1.json.missing.includes('sstid'));
  const b2 = await c.A('POST', '/einvoice/build', { from: t, to: t });
  assert.deepStrictEqual([b2.json.created, b2.json.skipped], [0, 2]);
  const list = (await c.A('GET', '/einvoice?status=draft')).json;
  assert.strictEqual(list.total, 2); assert.strictEqual((await c.A('GET', '/einvoice?status=zzz')).status, 400);
  const one = (await c.A('GET', `/einvoice/${list.rows.find((r) => r.invoice_id === i1).id}`)).json;
  assert.deepStrictEqual([one.payload.header.tvam, one.payload.header.tbill, one.payload.header.inno, one.payload.body[0].sstid, one.payload.body[0].vam], [10, 110, one.serial, null, 10]);
  const ex = await c.call('GET', `/api/accounting/einvoice/export?from=${t}&to=${t}`, null, c.admin);
  assert.strictEqual(ex.status, 200);
  assert.match(ex.headers.get('content-disposition'), /attachment; filename=".*\.json"/);
  assert.deepStrictEqual([ex.json.invoices.length, ex.json.meta.transmitted, ex.json.meta.count, ex.json.invoices[0].header.tins], [2, false, 2, '411111111111']);
  assert.strictEqual((await c.A('GET', '/einvoice?status=exported')).json.total, 2);
  assert.strictEqual((await c.A('GET', '/einvoice/export?from=2000-01-01&to=2000-01-02')).status, 404);
  assert.strictEqual((await c.A('PUT', `/einvoice/${one.id}`, { status: 'sent_manual' })).json.error, 'tax_id_required');
  assert.strictEqual((await c.A('PUT', `/einvoice/${one.id}`, { status: 'sent_manual', tax_id: '!!' })).status, 400);
  const ok = await c.A('PUT', `/einvoice/${one.id}`, { status: 'sent_manual', tax_id: 'A1B2C3D4E5F6' });
  assert.deepStrictEqual([ok.status, ok.json.status, ok.json.tax_id], [200, 'sent_manual', 'A1B2C3D4E5F6']);
  assert.strictEqual((await c.A('PUT', `/einvoice/${one.id}`, { status: 'draft' })).status, 409);
  assert.strictEqual((await c.A('GET', '/einvoice/9999')).status, 404);
  c.server.close();
});

const emp = (o = {}) => ({ name: 'علی', ...o });
test('payroll: hand-verified payslips, params editable, approve/pay/remit, duplicates', async () => {
  const c = await boot();
  // params seed + validation
  const p = (await c.A('GET', '/payroll/params/1405')).json;
  assert.deepStrictEqual([p.min_daily_toman, p.worker_ins_pct, p.tax_brackets[0], p.tax_brackets.at(-1)], ['554185', 7, ['40000000', 0], [null, 30]]);
  assert.strictEqual((await c.A('PUT', '/payroll/params/1405', { tax_brackets: [['80', 10], ['40', 20], [null, 30]] })).json.error, 'invalid_brackets');
  assert.strictEqual((await c.A('PUT', '/payroll/params/1405', { tax_brackets: [['80', 10]] })).json.error, 'invalid_brackets');
  assert.strictEqual((await c.A('PUT', '/payroll/params/1405', { worker_ins_pct: 101 })).status, 400);
  assert.strictEqual((await c.A('POST', '/payroll/employees', { name: '' })).status, 400);
  assert.strictEqual((await c.A('POST', '/payroll/employees', emp({ national_id: '123' }))).status, 400);
  const e1 = (await c.A('POST', '/payroll/employees', emp({ name: 'حداقل‌بگیر' }))).json;
  const e2 = (await c.A('POST', '/payroll/employees', emp({ name: 'مدیر', base_daily_toman: '2000000', married: true, children: 2 }))).json;
  assert.deepStrictEqual([e1.base_daily_toman, e1.married, e2.base_daily_toman, e2.children], ['0', false, '2000000', 2]);
  assert.strictEqual((await c.A('POST', '/payroll/run', { period: '2026-13' })).status, 400);
  assert.strictEqual((await c.A('POST', '/payroll/run', { period: '2026-04', year: '1399' })).json.error, 'no_params');
  const run = await c.A('POST', '/payroll/run', { period: '2026-04' }); // 1405
  assert.strictEqual(run.status, 201); assert.strictEqual(run.json.year, '1405');
  const [a, b] = run.json.payslips;
  // Example 1 (by hand): min wage 554185 x30 = 16,625,550; +housing 3,000,000 +bon 2,200,000 = gross/insurable 21,825,550
  // worker 7% = 1,527,788.5 -> 1,527,789; employer 20% = 4,365,110; unemployment 3% = 654,766.5 -> 654,767
  // taxable = 21,825,550 - 1,527,789 = 20,297,761 < 40M exempt -> tax 0; net = 20,297,761
  assert.deepStrictEqual([a.base, a.gross, a.insurable, a.worker_ins, a.employer_ins, a.unemployment, a.taxable, a.tax, a.net],
    ['16625550', '21825550', '21825550', '1527789', '4365110', '654767', '20297761', '0', '20297761']);
  // Example 2: 2,000,000 x30 = 60,000,000; +3,000,000 +2,200,000 +500,000 (married) = insurable 65,700,000
  // child 2 x 3 x 554,185 = 3,325,110 (not insurable) -> gross 69,025,110; worker 7% = 4,599,000; employer 20% = 13,140,000; unemployment 3% = 1,971,000
  // taxable 64,426,110: first 40M 0%, remaining 24,426,110 @10% = 2,442,611; net = 69,025,110 - 4,599,000 - 2,442,611 = 61,983,499
  assert.deepStrictEqual([b.base, b.child, b.gross, b.insurable, b.worker_ins, b.employer_ins, b.unemployment, b.taxable, b.tax, b.net],
    ['60000000', '3325110', '69025110', '65700000', '4599000', '13140000', '1971000', '64426110', '2442611', '61983499']);
  // rerun replaces drafts (still 2 slips) ; params editable changes result: 20% tax bracket for everything above 40M
  assert.strictEqual((await c.A('PUT', '/payroll/params/1405', { tax_brackets: [['40000000', 0], [null, 20]] })).status, 200);
  const run2 = (await c.A('POST', '/payroll/run', { period: '2026-04', employees: [e2.id] })).json;
  assert.strictEqual(run2.payslips[0].tax, '4885222'); // 24,426,110 x 20% = 4,885,222
  assert.strictEqual((await c.A('GET', '/payroll/payslips?period=2026-04')).json.length, 2);
  // override: 15 days, overtime, bonus, other deduction for e1 (daily 554185 x 15 = 8,312,775; housing 1.5M; bon 1.1M)
  const run3 = (await c.A('POST', '/payroll/run', { period: '2026-04', overrides: { [e1.id]: { days: 15, overtime_toman: '100000', bonus_toman: '50000', other_deduction_toman: '10000' } } })).json;
  const s1 = run3.payslips.find((x) => x.employee_id === e1.id);
  assert.deepStrictEqual([s1.base, s1.housing, s1.bon, s1.gross, s1.insurable, s1.net], ['8312775', '1500000', '1100000', '11062775', '11012775', '10281881']);
  assert.strictEqual((await c.A('POST', '/payroll/run', { period: '2026-04', overrides: { [e1.id]: { days: 40 } } })).json.error, 'invalid_overrides');
  assert.strictEqual((await c.A('POST', '/payroll/run', { period: '2026-04', overrides: { [e1.id]: { other_deduction_toman: '999999999' } } })).json.error, 'negative_net');
  // restore default-like brackets then rerun fresh
  await c.A('PUT', '/payroll/params/1405', { tax_brackets: [['40000000', 0], ['80000000', 10], [null, 30]] });
  const r4 = (await c.A('POST', '/payroll/run', { period: '2026-04' })).json;
  const g = (k) => r4.payslips.reduce((s, x) => s + Number(x[k]), 0);
  // approve
  assert.strictEqual((await c.A('POST', '/payroll/pay', { period: '2026-04', from: 'cash' })).json.error, 'not_approved');
  const ap = await c.A('POST', '/payroll/approve', { period: '2026-04' });
  assert.strictEqual(ap.status, 201); assert.strictEqual(ap.json.voucher.status, 'permanent'); assert.strictEqual(bal(ap.json.voucher), 0);
  const L = (acc) => ap.json.voucher.lines.filter((l) => l.account === acc).reduce((s, l) => s + Number(l.credit) - Number(l.debit), 0);
  assert.strictEqual(L('6106'), -g('gross') + g('other_deduction_toman'));
  assert.strictEqual(L('6110'), -(g('employer_ins') + g('unemployment')));
  assert.strictEqual(L('2107'), g('net')); assert.strictEqual(L('2105'), g('worker_ins') + g('employer_ins') + g('unemployment')); assert.strictEqual(L('2106'), g('tax'));
  assert.ok(ap.json.voucher.lines.some((l) => l.detail === `emp:${e1.id}`));
  assert.strictEqual((await c.A('POST', '/payroll/approve', { period: '2026-04' })).json.error, 'already_approved');
  assert.strictEqual((await c.A('POST', '/payroll/run', { period: '2026-04' })).json.error, 'period_approved');
  assert.strictEqual((await c.A('GET', '/reports/dashboard')).json.payroll_payable, String(g('net') + g('worker_ins') + g('employer_ins') + g('unemployment') + g('tax')));
  // pay / remit flows -> balances zero
  assert.strictEqual((await c.A('POST', '/payroll/pay', { period: '2026-04', from: 'bank', treasury_id: 999 })).json.error, 'invalid_treasury');
  const pay = await c.A('POST', '/payroll/pay', { period: '2026-04', from: 'bank' });
  assert.strictEqual(pay.status, 201); assert.strictEqual(bal(pay.json), 0);
  assert.strictEqual((await c.A('POST', '/payroll/pay', { period: '2026-04', from: 'bank' })).json.error, 'already_paid');
  assert.strictEqual((await c.A('POST', '/payroll/remit', { period: '2026-04', kind: 'bogus', from: 'bank' })).status, 400);
  assert.strictEqual((await c.A('POST', '/payroll/remit', { period: '2026-04', kind: 'insurance', from: 'bank' })).status, 201);
  assert.strictEqual((await c.A('POST', '/payroll/remit', { period: '2026-04', kind: 'insurance', from: 'bank' })).json.error, 'already_remitted');
  assert.strictEqual((await c.A('POST', '/payroll/remit', { period: '2026-04', kind: 'tax', from: 'cash' })).status, 201);
  assert.deepStrictEqual(['2107', '2105', '2106'].map(c.bal), [0, 0, 0]);
  const sm = (await c.A('GET', '/payroll/summary?from=2026-01-01&to=2026-12-31')).json;
  assert.deepStrictEqual([sm.count, sm.by_period[0].status, sm.by_period[0].insurance_remitted, sm.by_period[0].tax_remitted, sm.payable.salary], [2, 'paid', true, true, '0']);
  assert.strictEqual(sm.totals.net, String(g('net')));
  // payslip print data
  const det = (await c.A('GET', `/payroll/payslips/${r4.payslips[0].id}`)).json;
  assert.strictEqual(det.employee.name, 'حداقل‌بگیر'); assert.strictEqual(det.params.year, '1405');
  assert.strictEqual((await c.A('GET', '/payroll/payslips/99999')).status, 404);
  assert.strictEqual((await c.A('DELETE', `/payroll/employees/${e1.id}`)).json.error, 'has_payslips');
  assert.strictEqual((await c.A('GET', '/details/resolve')).json[`emp:${e1.id}`], 'حداقل‌بگیر');
  c.server.close();
});

test('payroll: insurance cap, period lock, new year params copy', async () => {
  const c = await boot();
  const e = (await c.A('POST', '/payroll/employees', emp({ base_daily_toman: '10000000' }))).json; // far above 7x min wage
  const s = (await c.A('POST', '/payroll/run', { period: '2026-05' })).json.payslips[0];
  assert.strictEqual(s.insurable, String(7 * 554185 * 30)); // cap 116,378,850
  assert.strictEqual(s.worker_ins, String(rdiv(7 * 554185 * 30, 7, 100)));
  const np = await c.A('PUT', '/payroll/params/1406', { min_daily_toman: '700000' });
  assert.deepStrictEqual([np.status, np.json.min_daily_toman, np.json.housing], [200, '700000', '3000000']);
  assert.strictEqual((await c.A('POST', '/payroll/run', { period: '2027-04', employees: [e.id] })).json.payslips[0].jalali_year, '1406');
  const per = (await c.A('POST', '/periods', { name: 'x', start: '2026-05-01', end: '2026-05-31' })).json;
  await c.A('POST', `/periods/${per.id}/close`);
  assert.strictEqual((await c.A('POST', '/payroll/approve', { period: '2026-05' })).json.error, 'period_closed');
  c.server.close();
});

test('petty cash settle', async () => {
  const c = await boot();
  const tr = (await c.A('POST', '/treasury/accounts', { kind: 'cash', name: 'تنخواه' })).json;
  const bank = (await c.A('POST', '/treasury/accounts', { kind: 'bank', name: 'ب' })).json;
  const ok = await c.A('POST', '/treasury/petty/settle', { treasury_id: tr.id, lines: [{ account: '6104', amount_toman: 300 }, { account: '6107', amount_toman: 200, description: 'x' }] });
  assert.strictEqual(ok.status, 201); assert.strictEqual(bal(ok.json), 0);
  assert.deepStrictEqual(ok.json.lines.at(-1), { ...ok.json.lines.at(-1), account: '1101', credit: '500', detail: `cashbox:${tr.id}` });
  assert.strictEqual((await c.A('GET', '/treasury/accounts')).json.find((a) => a.id === tr.id).balance, '-500');
  for (const b of [{ treasury_id: bank.id, lines: [{ account: '6104', amount_toman: 1 }] }, { treasury_id: tr.id, lines: [] }, { treasury_id: tr.id, lines: [{ account: '4101', amount_toman: 1 }] }, { treasury_id: tr.id, lines: [{ account: '6104', amount_toman: 'x' }] }, { treasury_id: tr.id, lines: 'x' }])
    assert.strictEqual((await c.A('POST', '/treasury/petty/settle', b)).status, 400);
  c.server.close();
});

test('role gate + bad input never 500', async () => {
  const c = await boot();
  const mgr = (await c.call('POST', '/api/users', { username: 'acc1', password: 'Password123', role: 'accountant' }, c.admin)).json;
  assert.ok(mgr.id);
  const acc = (await c.call('POST', '/api/login', { username: 'acc1', password: 'Password123' })).json.token;
  const muts = [['PUT', '/vat/settings', { vat_mode: 'off' }], ['POST', '/vat/input', {}], ['POST', '/vat/settle', {}], ['POST', '/vat/pay', {}], ['PUT', '/einvoice/settings', {}], ['POST', '/einvoice/build', {}], ['PUT', '/einvoice/1', {}],
    ['GET', '/einvoice/export', null], ['POST', '/payroll/employees', { name: 'x' }], ['PUT', '/payroll/employees/1', {}], ['DELETE', '/payroll/employees/1'], ['PUT', '/payroll/params/1405', {}], ['POST', '/payroll/run', {}],
    ['POST', '/payroll/approve', {}], ['POST', '/payroll/pay', {}], ['POST', '/payroll/remit', {}], ['POST', '/treasury/petty/settle', {}]];
  for (const [m, u, b] of muts) assert.strictEqual((await c.call(m, '/api/accounting' + u, b, c.cashier)).status, 403, 'cashier ' + u);
  assert.notStrictEqual((await c.call('PUT', '/api/accounting/vat/settings', { vat_rate: 10 }, acc)).status, 403);
  assert.strictEqual((await c.call('POST', '/api/accounting/payroll/employees', { name: 'x' }, acc)).status, 201);
  assert.strictEqual((await c.call('GET', '/api/accounting/vat/summary', null, c.cashier)).status, 403); // accounting module not allowed for cashier
  // junk bodies/params
  const junk = [null, 5, 'x', [], {}, { from: {}, to: [] }, { period: {} }, { period: '2026-01', overrides: [] }, { period: '2026-01', employees: 'x' }, { treasury_id: {}, lines: [null] }, { account: [], base_toman: {} }, { tax_brackets: 'x' }, { status: {} }];
  const paths = [['POST', '/vat/input'], ['POST', '/vat/settle'], ['POST', '/vat/pay'], ['PUT', '/vat/settings'], ['PUT', '/einvoice/settings'], ['POST', '/einvoice/build'], ['PUT', '/einvoice/1'], ['POST', '/payroll/employees'], ['PUT', '/payroll/employees/1'],
    ['PUT', '/payroll/params/1405'], ['PUT', '/payroll/params/abc'], ['POST', '/payroll/run'], ['POST', '/payroll/approve'], ['POST', '/payroll/pay'], ['POST', '/payroll/remit'], ['POST', '/treasury/petty/settle']];
  for (const [m, u] of paths) for (const b of junk) { const r = await c.A(m, u, b); assert.ok(r.status < 500, `${m} ${u} ${JSON.stringify(b)} -> ${r.status}`); }
  for (const u of ['/vat/summary?from=zz', '/vat/return?to=1', '/reports/vat-ledger?from=x', '/einvoice?page=0', '/einvoice?size=999', '/einvoice/abc', '/einvoice/export?from=x', '/payroll/payslips?period=bad', '/payroll/payslips/abc', '/payroll/summary?from=x', '/payroll/params/x', '/payroll/employees/abc'])
    assert.ok((await c.A('GET', u)).status < 500, u);
  // audit written
  assert.ok(c.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action LIKE 'accounting.vat.%' OR action LIKE 'accounting.employee.%'").get().n >= 2);
  c.server.close();
});

test('tax/payroll migration upgrade from the previous schema version with data: seeds params, keeps data, idempotent reopen', () => {
  const dir = os.tmpdir() + '/m27-up-' + process.pid; fs.mkdirSync(dir, { recursive: true });
  const f = dir + '/old.db'; fs.rmSync(f, { force: true });
  const old = new Database(f);
  MIGRATIONS.slice(0, -1).forEach((m, i) => { old.exec(m); old.pragma(`user_version = ${i + 1}`); });
  require('../app/server/accounts').seedAccounts(old);
  const ins = old.prepare('INSERT INTO journal_vouchers(date, description, source) VALUES (?,?,?)'), il = old.prepare('INSERT INTO journal_lines(voucher_id, account, debit, credit) VALUES (?,?,?,?)');
  const id = ins.run('2026-01-01', 'a', 'manual').lastInsertRowid; il.run(id, '1101', 5, 0); il.run(id, '3101', 0, 5);
  old.prepare("INSERT INTO settings(key,value) VALUES ('x','y')").run();
  old.prepare("INSERT INTO tables(code, name) VALUES ('t1','t1')").run();
  old.prepare("INSERT INTO invoices(table_id, status) VALUES (1,'open')").run();
  assert.strictEqual(old.pragma('user_version', { simple: true }), MIGRATIONS.length - 1);
  old.close();
  const db = openDb(f);
  assert.strictEqual(db.pragma('user_version', { simple: true }), MIGRATIONS.length);
  const p = db.prepare("SELECT * FROM payroll_params WHERE year='1405'").get();
  assert.deepStrictEqual([p.min_daily_toman, p.housing, p.worker_ins_pct], [554185, 3000000, 7]);
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM journal_lines').get().n, 2);
  assert.deepStrictEqual(db.prepare('SELECT vat_toman, vat_rate FROM invoices').get(), { vat_toman: null, vat_rate: null });
  for (const t of ['einvoices', 'employees', 'payslips']) assert.strictEqual(db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0);
  assert.ok(['1106', '2103', '2105', '2106', '2107', '6110'].every((a) => db.prepare('SELECT 1 FROM accounts WHERE code=? AND level=3').get(a)));
  db.close();
  const again = openDb(f);
  assert.strictEqual(again.prepare('SELECT COUNT(*) n FROM payroll_params').get().n, 1);
  assert.strictEqual(again.prepare("SELECT value FROM settings WHERE key='x'").get().value, 'y');
  again.close(); fs.rmSync(dir, { recursive: true, force: true });
});
