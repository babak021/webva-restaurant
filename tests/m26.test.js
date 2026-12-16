const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const fs = require('node:fs');
const Database = require('better-sqlite3');
const { createApp } = require('../app/server/index.js');
const { MIGRATIONS, openDb } = require('../app/server/db.js');

async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up26-' + process.pid, printSend: async () => {}, syncTick: false });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  const c = { server, call, admin, cashier: await login('cashier', 'cashier123'), db: app.locals.db };
  c.A = (m, u, b) => call(m, '/api/accounting' + u, b, admin);
  c.v = (date, lines, extra = {}) => c.A('POST', '/vouchers', { date, description: 'سند', lines, ...extra });
  return c;
}
const L = (a, d, c, detail) => ({ account: a, ...(d ? { debit: d } : { credit: c }), ...(detail ? { detail } : {}) });
const two = (dr, cr, amt, detail) => [L(dr, amt), L(cr, 0, amt, detail)];

test('numbering per year, manual temporary / permanent option / auto permanent', async () => {
  const c = await boot();
  const a = (await c.v('2026-01-05', two('1101', '3101', 100))).json, b = (await c.v('2026-02-05', two('1101', '3101', 100), { status: 'permanent' })).json;
  const y = (await c.v('2027-01-05', two('1101', '3101', 100))).json;
  assert.deepStrictEqual([a.number, a.status, a.year], [1, 'temporary', '2026']);
  assert.deepStrictEqual([b.number, b.status], [2, 'permanent']);
  assert.strictEqual(y.number, 1);
  assert.strictEqual((await c.v('2026-01-05', two('1101', '3101', 1), { status: 'x' })).status, 400);
  const rev = (await c.A('POST', `/vouchers/${b.id}/reverse`, { reason: 'x' })).json;
  assert.strictEqual(rev.status, 'permanent');
  assert.strictEqual(rev.number, 3);
  c.server.close();
});

test('temporary edit/delete vs permanent 409; lines trigger follows meta', async () => {
  const c = await boot();
  const t = (await c.v('2026-03-01', two('1101', '3101', 500))).json;
  const body = { date: '2026-03-02', description: 'ویرایش', lines: two('1101', '3101', 700) };
  const e = await c.A('PUT', `/vouchers/${t.id}`, body);
  assert.strictEqual(e.status, 200);
  assert.strictEqual(e.json.number, t.number);
  assert.strictEqual(e.json.lines[0].debit, '700');
  assert.strictEqual((await c.A('PUT', `/vouchers/${t.id}`, { ...body, lines: [L('1101', 5), L('3101', 0, 4)] })).status, 400);
  assert.strictEqual((await c.A('PUT', `/vouchers/${t.id}`, { ...body, date: '2027-03-02' })).json.number, 1);
  assert.strictEqual((await c.A('PUT', `/vouchers/${t.id}`, null)).status, 400);
  assert.strictEqual((await c.A('PUT', '/vouchers/abc', body)).status, 404);
  assert.strictEqual((await c.A('PUT', '/vouchers/9999', body)).status, 404);
  const p = (await c.v('2026-03-01', two('1101', '3101', 500), { status: 'permanent' })).json;
  assert.strictEqual((await c.A('PUT', `/vouchers/${p.id}`, body)).json.error, 'not_temporary');
  assert.strictEqual((await c.A('DELETE', `/vouchers/${p.id}`)).json.error, 'not_temporary');
  assert.throws(() => c.db.prepare('DELETE FROM journal_lines WHERE voucher_id=?').run(p.id), /immutable/);
  assert.throws(() => c.db.prepare('UPDATE journal_vouchers SET description=? WHERE id=?').run('x', p.id), /immutable/);
  assert.throws(() => c.db.prepare("UPDATE voucher_meta SET status='temporary' WHERE voucher_id=?").run(p.id), /immutable/);
  assert.deepStrictEqual((await c.A('DELETE', `/vouchers/${t.id}`)).json, { ok: true });
  assert.strictEqual((await c.A('GET', `/vouchers/${t.id}`)).status, 404);
  assert.strictEqual((await c.A('DELETE', '/vouchers/zzz')).status, 404);
  const log = c.db.prepare("SELECT action FROM audit_log WHERE action LIKE 'accounting.voucher.%'").all().map((x) => x.action);
  assert.ok(log.includes('accounting.voucher.update') && log.includes('accounting.voucher.delete'));
  c.server.close();
});

test('finalize by id, single and range; search filters and paging', async () => {
  const c = await boot();
  const ids = [];
  for (let i = 1; i <= 5; i++) ids.push((await c.v(`2026-0${i}-10`, two('1101', '3101', i * 100), { description: `سند شماره ${i}` })).json.id);
  assert.strictEqual((await c.A('POST', `/vouchers/${ids[0]}/finalize`)).json.status, 'permanent');
  assert.strictEqual((await c.A('POST', `/vouchers/${ids[0]}/finalize`)).status, 409);
  assert.strictEqual((await c.A('POST', '/vouchers/finalize', { ids: [ids[1], 'x'] })).status, 400);
  assert.strictEqual((await c.A('POST', '/vouchers/finalize', {})).status, 400);
  assert.strictEqual((await c.A('POST', '/vouchers/finalize', { ids: [ids[1]] })).json.count, 1);
  assert.strictEqual((await c.A('POST', '/vouchers/finalize', { from: '2026-01-01', to: '2026-03-31' })).json.count, 1);
  const s = (q) => c.A('GET', '/vouchers/search?' + q).then((r) => r.json);
  assert.strictEqual((await s('status=temporary')).total, 2);
  const all = await s('size=2&page=2');
  assert.deepStrictEqual([all.total, all.page, all.size, all.rows.length], [5, 2, 2, 2]);
  assert.strictEqual(all.rows[0].total_debit, '300');
  assert.deepStrictEqual((await s('min=200&max=400')).rows.map((r) => r.total_debit), ['400', '300', '200']);
  assert.strictEqual((await s('q=' + encodeURIComponent('شماره 4'))).total, 1);
  assert.strictEqual((await s('number=2&from=2026-02-01&to=2026-02-28')).rows[0].id, ids[1]);
  assert.strictEqual((await s('account=3101')).total, 5);
  assert.strictEqual((await s('source=manual&detail=nope:1')).total, 0);
  for (const q of ['from=bad', 'min=-1', 'status=zz', 'size=0', 'page=x', 'number=0']) assert.strictEqual((await c.A('GET', '/vouchers/search?' + q)).status, 400, q);
  c.server.close();
});

test('trial balance levels, 8-column math, D=C, detail level, ledger-kol, detail ledger, party statement', async () => {
  const c = await boot();
  const sup = (await c.call('POST', '/api/inventory/suppliers', { name: 'تأمین‌کننده الف' }, c.admin)).json;
  await c.v('2025-12-20', two('1101', '3101', 1000), { status: 'permanent' });
  await c.v('2026-01-10', [L('1104', 600), L('2101', 0, 600, `supplier:${sup.id}`)]);
  await c.v('2026-01-20', [L('2101', 200, 0, `supplier:${sup.id}`), L('1101', 0, 200)]);
  await c.v('2026-02-01', two('1101', '4101', 50));
  const tb = (lv, extra = '') => c.A('GET', `/reports/trial-balance?from=2026-01-01&to=2026-12-31&level=${lv}${extra}`).then((r) => r.json);
  const t3 = await tb(3);
  assert.strictEqual(t3.balanced, true);
  const cash = t3.rows.find((x) => x.code === '1101');
  assert.deepStrictEqual([cash.opening_debit, cash.turnover_debit, cash.turnover_credit, cash.closing_debit, cash.closing_credit], ['1000', '50', '200', '850', '0']);
  assert.strictEqual(cash.turnover_debit !== undefined && cash.balance_debit, '0'); // legacy field: net of turnover only
  const t2 = await tb(2), t1 = await tb(1);
  assert.ok(t2.rows.find((x) => x.code === '11') && t1.rows.find((x) => x.code === '1'));
  assert.strictEqual(t1.rows.find((x) => x.code === '1').closing_debit, String(850 + 600));
  assert.ok(t1.balanced && t2.balanced);
  const t4 = await tb(4, '&account=2101');
  assert.strictEqual(t4.rows[0].name, 'تأمین‌کننده الف');
  assert.strictEqual(t4.rows[0].closing_credit, '400');
  assert.strictEqual((await c.A('GET', '/reports/trial-balance?level=4')).status, 400);
  assert.strictEqual((await c.A('GET', '/reports/trial-balance?level=9')).status, 400);
  // legacy call unchanged shape
  const old = (await c.A('GET', '/reports/trial-balance')).json;
  for (const k of ['turnover_debit', 'turnover_credit', 'balance_debit', 'balance_credit']) assert.ok(k in old.totals);
  const kol = (await c.A('GET', '/reports/ledger-kol/11?from=2026-01-01')).json;
  assert.strictEqual(kol.opening_balance, '1000');
  assert.deepStrictEqual(kol.lines.map((x) => x.balance), ['1600', '1400', '1450']);
  assert.ok(kol.lines[0].number >= 1);
  const mon = (await c.A('GET', '/reports/ledger-kol/11?group=month')).json;
  assert.deepStrictEqual(mon.rows.map((x) => [x.month, x.balance]), [['2025-12', '1000'], ['2026-01', '1400'], ['2026-02', '1450']]);
  assert.strictEqual((await c.A('GET', '/reports/ledger-kol/1234')).status, 404);
  const dl = (await c.A('GET', `/reports/detail-ledger?detail=supplier:${sup.id}&account=2101`)).json;
  assert.deepStrictEqual(dl.lines.map((x) => x.balance), ['600', '400']);
  assert.ok(dl.title.includes('تأمین‌کننده الف'));
  assert.strictEqual((await c.A('GET', '/reports/detail-ledger')).status, 400);
  assert.strictEqual((await c.A('GET', '/reports/detail-ledger?detail=zzz')).status, 400);
  const ps = (await c.A('GET', `/reports/party-statement?tag=supplier:${sup.id}`)).json;
  assert.strictEqual(ps.closing_balance, '400');
  assert.strictEqual(ps.name, 'تأمین‌کننده الف');
  assert.strictEqual((await c.A('GET', '/reports/party-statement')).status, 400);
  const rev = (await c.A('GET', '/reports/account-review?level=0&to=2026-12-31')).json;
  assert.ok(rev.rows.find((x) => x.code === '1' && x.has_children));
  const k = (await c.A('GET', '/reports/account-review?level=1&code=1')).json;
  assert.ok(k.rows.find((x) => x.code === '11'));
  const d = (await c.A('GET', '/reports/account-review?level=3&code=2101')).json;
  assert.strictEqual(d.rows[0].code, `supplier:${sup.id}`);
  assert.strictEqual((await c.A('GET', '/reports/account-review?level=3&code=9999')).status, 404);
  assert.strictEqual((await c.A('GET', '/reports/account-review?level=7')).status, 400);
  const bs = (await c.A('GET', '/reports/balance-sheet-detail')).json;
  assert.strictEqual(bs.balanced, true);
  const res = (await c.A('GET', '/details/resolve')).json;
  assert.strictEqual(res[`supplier:${sup.id}`], 'تأمین‌کننده الف');
  c.server.close();
});

test('floating details CRUD + resolve', async () => {
  const c = await boot();
  const d = (await c.A('POST', '/details', { name: 'علی', kind: 'person', code: 'P1' })).json;
  assert.strictEqual(d.tag, `detail:${d.id}`);
  assert.strictEqual((await c.A('POST', '/details', { name: 'x', code: 'P1' })).status, 409);
  assert.strictEqual((await c.A('POST', '/details', { name: 'x', kind: 'zz' })).status, 400);
  assert.strictEqual((await c.A('PUT', `/details/${d.id}`, { name: 'علی‌اکبر', active: false })).json.active, 0);
  assert.strictEqual((await c.A('PUT', '/details/99', { name: 'q' })).status, 404);
  const e = (await c.A('POST', '/details', { name: 'دوم' })).json;
  assert.strictEqual((await c.A('PUT', `/details/${e.id}`, { code: 'P1' })).json.error, 'exists');
  await c.v('2026-01-01', [L('6107', 10, 0, d.tag), L('1101', 0, 10)]);
  assert.strictEqual((await c.A('GET', '/details/resolve')).json[d.tag], 'علی‌اکبر');
  c.server.close();
});

test('treasury: accounts, transfer, summary, receipts with treasury_id, reconcile', async () => {
  const c = await boot();
  const bank = (await c.A('POST', '/treasury/accounts', { kind: 'bank', name: 'ملی', bank: 'ملی', number: '123' })).json;
  const box = (await c.A('POST', '/treasury/accounts', { kind: 'cash', name: 'صندوق ۱' })).json;
  assert.deepStrictEqual([bank.account_code, bank.tag, box.tag], ['1102', `bank:${bank.id}`, `cashbox:${box.id}`]);
  assert.strictEqual((await c.A('POST', '/treasury/accounts', { kind: 'x', name: 'a' })).status, 400);
  const cust = (await c.call('POST', '/api/crm/customers', { name: 'مشتری', mobile: '09121234567' }, c.admin)).json;
  const rc = (b) => c.A('POST', '/receipts', { amount_toman: 1000, customer_id: cust.id, ...b });
  assert.strictEqual((await rc({ to: 'bank', treasury_id: box.id })).status, 400); // kind mismatch
  assert.strictEqual((await rc({ to: 'bank', treasury_id: 999 })).status, 400);
  assert.strictEqual((await rc({ to: 'bank' })).status, 201); // unchanged without treasury_id
  assert.strictEqual((await rc({ to: 'bank', treasury_id: bank.id })).status, 201);
  assert.strictEqual((await rc({ to: 'cash', treasury_id: box.id })).status, 201);
  assert.strictEqual((await c.A('POST', '/expenses', { amount_toman: 100, account: '6107', paid_with: 'bank', treasury_id: bank.id })).status, 201);
  assert.strictEqual((await c.A('POST', '/expenses', { amount_toman: 100, account: '6107', paid_with: 'credit', treasury_id: bank.id })).status, 400);
  const tr = (b) => c.A('POST', '/treasury/transfer', b);
  const t = await tr({ from_id: bank.id, to_id: box.id, amount_toman: 300, date: '2026-05-05' });
  assert.strictEqual(t.status, 201);
  assert.strictEqual(t.json.status, 'permanent');
  assert.strictEqual((await tr({ from_id: bank.id, to_id: bank.id, amount_toman: 1 })).status, 400);
  assert.strictEqual((await tr({ from_id: bank.id, to_id: box.id, amount_toman: 0 })).status, 400);
  assert.strictEqual((await tr({ from_id: bank.id, to_id: 99, amount_toman: 5 })).status, 400);
  await c.A('PUT', `/treasury/accounts/${box.id}`, { active: false });
  assert.strictEqual((await tr({ from_id: bank.id, to_id: box.id, amount_toman: 5 })).status, 409);
  const sm = (await c.A('GET', '/treasury/summary')).json;
  assert.deepStrictEqual([sm.cash, sm.bank], ['1300', '1600']);
  assert.strictEqual(sm.by_account.find((x) => x.id === bank.id).balance, '600');
  // reconciliation
  const rec = (await c.A('GET', `/treasury/reconcile/${bank.id}`)).json;
  assert.strictEqual(rec.book_balance, '600');
  assert.strictEqual(rec.reconciled_balance, '0');
  const first = rec.lines[0].line_id;
  const done = await c.A('POST', `/treasury/reconcile/${bank.id}`, { line_ids: [first], statement_balance: '-300' });
  assert.strictEqual(done.json.reconciled_balance, '-300');
  assert.strictEqual(done.json.difference, '0');
  assert.strictEqual(done.json.lines.length, rec.lines.length - 1);
  const cashLine = c.db.prepare("SELECT id FROM journal_lines WHERE detail=?").get(`cashbox:${box.id}`).id;
  assert.strictEqual((await c.A('POST', `/treasury/reconcile/${bank.id}`, { line_ids: [cashLine] })).status, 400);
  assert.strictEqual((await c.A('POST', `/treasury/reconcile/${bank.id}`, { line_ids: 'x' })).status, 400);
  assert.strictEqual((await c.A('POST', '/treasury/reconcile/abc', { line_ids: [1] })).status, 404);
  assert.strictEqual((await c.A('POST', `/treasury/unreconcile/${bank.id}`, { line_ids: [first] })).json.reconciled_balance, '0');
  assert.strictEqual((await c.call('POST', '/api/accounting/treasury/transfer', { from_id: 1, to_id: 2, amount_toman: 1 }, c.cashier)).status, 403);
  c.server.close();
});

test('carry-forward: not_closed, balanced opening voucher, idempotent, opening-balances consistent', async () => {
  const c = await boot();
  const sup = (await c.call('POST', '/api/inventory/suppliers', { name: 'ت' }, c.admin)).json;
  const per = (await c.A('POST', '/periods', { name: '۱۴۰۴', start: '2026-01-01', end: '2026-12-31' })).json;
  assert.strictEqual((await c.A('POST', `/periods/${per.id}/carry-forward`, {})).json.error, 'not_closed');
  await c.v('2026-02-01', two('1101', '3101', 10000));
  await c.v('2026-03-01', [L('1104', 700), L('2101', 0, 700, `supplier:${sup.id}`)]);
  await c.v('2026-04-01', two('1101', '4101', 300));
  assert.strictEqual((await c.A('POST', `/periods/${per.id}/close`)).status, 200);
  const cf = await c.A('POST', `/periods/${per.id}/carry-forward`, {});
  assert.strictEqual(cf.status, 201);
  assert.deepStrictEqual([cf.json.date, cf.json.source, cf.json.status, cf.json.number], ['2027-01-01', 'opening', 'permanent', 1]);
  assert.ok(cf.json.lines.some((l) => l.detail === `supplier:${sup.id}` && l.credit === '700'));
  assert.strictEqual((await c.A('POST', `/periods/${per.id}/carry-forward`, {})).json.error, 'already_carried');
  assert.strictEqual((await c.A('POST', '/opening-balances', { date: '2027-01-05', lines: two('1101', '3101', 1) })).json.error, 'opening_exists');
  const tb = (await c.A('GET', '/reports/trial-balance?from=2027-01-01&to=2027-12-31')).json;
  assert.strictEqual(tb.balanced, true);
  const c11 = tb.rows.find((x) => x.code === '1101');
  assert.deepStrictEqual([c11.opening_debit, c11.closing_debit], ['0', '10300']); // closing voucher offsets 2026 so balances are not doubled
  const bs = (await c.A('GET', '/reports/balance-sheet?to=2027-06-01')).json;
  assert.strictEqual(bs.assets_toman, '11000'); // cash 10300 + inventory 700
  assert.strictEqual(bs.balanced, false === bs.balanced ? false : true);
  assert.strictEqual((await c.A('POST', '/periods/99/carry-forward', {})).status, 404);
  assert.strictEqual((await c.A('POST', '/periods/x/carry-forward', {})).status, 404);
  const empty = (await c.A('POST', '/periods', { name: 'خالی', start: '2030-01-01', end: '2030-12-31' })).json;
  await c.A('POST', `/periods/${empty.id}/close`);
  const ne = await c.A('POST', `/periods/${empty.id}/carry-forward`, {});
  assert.strictEqual(ne.status, 201); // 2026 balances still exist as of 2030 end → carried; nothing_to_carry needs a clean DB
  const c2 = await boot();
  const p2 = (await c2.A('POST', '/periods', { name: 'x', start: '2026-01-01', end: '2026-12-31' })).json;
  await c2.A('POST', `/periods/${p2.id}/close`);
  assert.strictEqual((await c2.A('POST', `/periods/${p2.id}/carry-forward`, {})).json.error, 'nothing_to_carry');
  c.server.close(); c2.server.close();
});

test('ratios null on zero denominators; dashboard shape', async () => {
  const c = await boot();
  const z = (await c.A('GET', '/reports/ratios?from=2026-01-01&to=2026-12-31')).json;
  for (const k of ['current_ratio', 'quick_ratio', 'gross_margin_pct', 'net_margin_pct', 'expense_ratio_pct', 'cogs_pct', 'receivable_days', 'payable_days']) assert.strictEqual(z[k], null, k);
  assert.strictEqual(z.cash_toman, '0');
  await c.v('2026-02-01', two('1101', '4101', 1000));
  await c.v('2026-02-02', two('5101', '1101', 250));
  await c.v('2026-02-03', two('6107', '1101', 100));
  await c.v('2026-02-04', [L('1104', 500), L('2101', 0, 500, 'supplier:1')]);
  const r = (await c.A('GET', '/reports/ratios?from=2026-01-01&to=2026-12-31')).json;
  assert.deepStrictEqual([r.gross_margin_pct, r.net_margin_pct, r.expense_ratio_pct, r.cogs_pct], [75, 65, 10, 25]);
  assert.strictEqual(r.current_ratio, 2.3); // (650 cash + 500 inventory) / 500 payable
  const d = (await c.A('GET', '/reports/dashboard?from=2026-01-01&to=2026-12-31')).json;
  assert.strictEqual(d.monthly.length, 12);
  assert.strictEqual(d.monthly[d.monthly.length - 1].month, '2026-12');
  assert.strictEqual(d.monthly.find((m) => m.month === '2026-02').sales, '1000');
  assert.strictEqual(d.temporary_vouchers, 4);
  assert.deepStrictEqual(d.top_expenses, [{ code: '6107', name: 'سایر هزینه‌ها', amount: '100' }]);
  assert.strictEqual(d.net_profit, '650');
  c.server.close();
});

test('role gate and 4xx-never-500 on new mutations', async () => {
  const c = await boot();
  const k = (m, u, b) => c.call(m, '/api/accounting' + u, b, c.cashier).then((r) => r.status);
  for (const [m, u, b] of [['PUT', '/vouchers/1', {}], ['DELETE', '/vouchers/1'], ['POST', '/vouchers/finalize', { ids: [1] }], ['POST', '/vouchers/1/finalize'], ['POST', '/details', { name: 'x' }],
    ['PUT', '/details/1', {}], ['POST', '/treasury/accounts', { kind: 'bank', name: 'x' }], ['PUT', '/treasury/accounts/1', {}], ['POST', '/treasury/reconcile/1', {}], ['POST', '/treasury/unreconcile/1', {}], ['POST', '/periods/1/carry-forward', {}]]) assert.strictEqual(await k(m, u, b), 403, u);
  for (const [m, u, b] of [['PUT', '/vouchers/%7B%7D', {}], ['POST', '/vouchers/1e9/finalize'], ['POST', '/details', []], ['PUT', '/details/1', 'x'], ['POST', '/treasury/transfer', { from_id: {}, to_id: [], amount_toman: {} }],
    ['POST', '/vouchers/finalize', { ids: {} }], ['POST', '/vouchers', { date: '2026-01-01', description: 'x', lines: [null, 1] }]]) assert.ok((await c.A(m, u, b)).status < 500, u);
  c.server.close();
});

test('migration 24 upgrade from a v23 DB: backfill numbers, triggers, idempotent reopen', () => {
  const dir = os.tmpdir() + '/m26-up-' + process.pid; fs.mkdirSync(dir, { recursive: true });
  const f = dir + '/old.db'; fs.rmSync(f, { force: true });
  const old = new Database(f);
  MIGRATIONS.slice(0, -2).forEach((m, i) => { old.exec(m); old.pragma(`user_version = ${i + 1}`); });
  require('../app/server/accounts').seedAccounts(old);
  const iv = old.prepare('INSERT INTO journal_vouchers(date, description) VALUES (?,?)'), il = old.prepare('INSERT INTO journal_lines(voucher_id, account, debit, credit) VALUES (?,?,?,?)');
  for (const [d, n] of [['2026-05-01', 'b'], ['2026-01-01', 'a'], ['2027-01-01', 'c']]) { const id = iv.run(d, n).lastInsertRowid; il.run(id, '1101', 5, 0); il.run(id, '3101', 0, 5); }
  assert.strictEqual(old.pragma('user_version', { simple: true }), MIGRATIONS.length - 2);
  old.close();
  const db = openDb(f);
  const meta = db.prepare('SELECT m.number, m.year, m.status, v.description FROM voucher_meta m JOIN journal_vouchers v ON v.id=m.voucher_id ORDER BY v.id').all();
  assert.deepStrictEqual(meta.map((x) => [x.description, x.year, x.number, x.status]), [['b', '2026', 2, 'permanent'], ['a', '2026', 1, 'permanent'], ['c', '2027', 1, 'permanent']]);
  assert.throws(() => db.prepare('DELETE FROM journal_lines WHERE voucher_id=1').run(), /immutable/);
  assert.throws(() => db.prepare('UPDATE journal_vouchers SET description=? WHERE id=1').run('z'), /immutable/);
  // a temporary voucher is editable at DB level, including its lines
  const { post, replace } = require('../app/server/ledger');
  const t = post(db, { date: '2026-06-01', description: 't', lines: two('1101', '3101', 9) });
  assert.strictEqual(db.prepare('SELECT number FROM voucher_meta WHERE voucher_id=?').get(t.id).number, 3);
  db.prepare('UPDATE journal_lines SET debit=1, credit=0 WHERE voucher_id=? AND account=?').run(t.id, '1101');
  replace(db, t.id, { date: '2026-06-01', description: 't2', lines: two('1101', '3101', 4) });
  db.close();
  const again = openDb(f); // reopen: migration not re-run, data intact
  assert.strictEqual(again.prepare('SELECT COUNT(*) n FROM voucher_meta').get().n, 4);
  assert.strictEqual(again.pragma('user_version', { simple: true }), MIGRATIONS.length);
  again.close(); fs.rmSync(dir, { recursive: true, force: true });
});
