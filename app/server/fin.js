// Ledger aggregation shared by accounting reports and the financial reports module.
// Carry-forward closing voucher (ref carry:N) zeroes balance-sheet accounts at period end; reports as of a date before its opening voucher must not see it.
const CARRY_HIDE = "AND NOT (v.source='closing' AND v.ref LIKE 'carry:%' AND EXISTS(SELECT 1 FROM journal_vouchers o WHERE o.source='opening' AND o.ref=v.ref AND o.date > ?))";
const agg = (db, from, to, { skipClosing = false } = {}) => db.prepare(`
  SELECT a.code, a.name, a.nature, COALESCE(x.d,0) d, COALESCE(x.c,0) c FROM accounts a
  JOIN (SELECT l.account, SUM(l.debit) d, SUM(l.credit) c FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id
        WHERE v.date BETWEEN ? AND ? ${skipClosing ? "AND v.source!='closing'" : ''} ${CARRY_HIDE} GROUP BY l.account) x ON x.account=a.code
  WHERE a.level=3 ORDER BY a.code`).all(from, to, to);
const net = (rows, pred, side) => rows.filter(pred).reduce((s, x) => s + (side === 'credit' ? x.c - x.d : x.d - x.c), 0);
function income(db, from, to) {
  const rows = agg(db, from, to, { skipClosing: true });
  const discounts = net(rows, (x) => x.code === '4102', 'debit');
  const netSales = net(rows, (x) => x.code === '4101', 'credit') - discounts;
  const other = net(rows, (x) => x.code[0] === '4' && !['4101', '4102'].includes(x.code), 'credit'); // user-added 4xxx accounts too, same as closing
  const cogs = net(rows, (x) => x.code[0] === '5', 'debit');
  const exp = net(rows, (x) => x.code[0] === '6', 'debit');
  return { net_sales: netSales, other_income: other, cogs, gross: netSales - cogs, expenses: exp, net: netSales + other - cogs - exp };
}

// ---- cash flow: every cash movement classified by its counterpart account (direct method by account class).
const CASH = ['1101', '1102'];
const FINANCING = (code) => code.startsWith('3') || code === '2102';
const INVESTING = (code) => code.startsWith('14');
function cashFlow(db, from, to) {
  const vs = db.prepare(`SELECT DISTINCT v.id, v.date FROM journal_vouchers v JOIN journal_lines l ON l.voucher_id=v.id
    WHERE v.date BETWEEN ? AND ? AND v.source NOT IN ('closing','opening') AND l.account IN (${CASH.map(() => '?').join(',')}) ORDER BY v.date, v.id`).all(from, to, ...CASH);
  const linesOf = db.prepare('SELECT account, debit, credit FROM journal_lines WHERE voucher_id=?');
  const out = { operating: 0, investing: 0, financing: 0, net: 0, by_account: new Map() };
  for (const v of vs) {
    const ls = linesOf.all(v.id);
    const cash = ls.filter((l) => CASH.includes(l.account)).reduce((s, l) => s + l.debit - l.credit, 0);
    if (!cash) continue;
    const others = ls.filter((l) => !CASH.includes(l.account)).reduce((s, l) => s + l.credit - l.debit, 0);
    // Counterparts may not add up exactly to the cash leg when several cash accounts swap; scale is unnecessary —
    // the classification only distributes the voucher's own cash change.
    const total = others || cash;
    for (const l of ls.filter((x) => !CASH.includes(x.account))) {
      const share = l.credit - l.debit, part = total ? (share / total) * cash : 0;
      const bucket = FINANCING(l.account) ? 'financing' : INVESTING(l.account) ? 'investing' : 'operating';
      out[bucket] += part;
      const k = bucket + ':' + l.account; out.by_account.set(k, (out.by_account.get(k) || 0) + part);
    }
    out.net += cash;
  }
  out.operating = Math.round(out.operating); out.investing = Math.round(out.investing); out.financing = Math.round(out.financing);
  out.net = Math.round(out.net);
  out.rows = [...out.by_account].map(([k, v]) => { const [bucket, account] = k.split(':'); const a = db.prepare('SELECT name FROM accounts WHERE code=?').get(account); return { bucket, account, name: a?.name || account, amount: Math.round(v) }; })
    .sort((a, b) => a.bucket.localeCompare(b.bucket) || Math.abs(b.amount) - Math.abs(a.amount));
  delete out.by_account;
  // The three buckets must reconstruct the actual cash movement, otherwise the report is lying.
  out.reconciles = out.operating + out.investing + out.financing === out.net;
  return out;
}

// ---- aging: FIFO application of later credits against the earliest debits per party (detail tag).
const BUCKETS = [[0, 30, '0-30'], [31, 60, '31-60'], [61, 90, '61-90'], [91, Infinity, '90+']];
function aging(db, account, asOf, from = '0000-01-01') {
  const rows = db.prepare(`SELECT l.detail, v.date, l.debit, l.credit FROM journal_lines l JOIN journal_vouchers v ON v.id=l.voucher_id
    WHERE l.account=? AND l.detail IS NOT NULL AND v.date BETWEEN ? AND ? ${CARRY_HIDE} ORDER BY l.detail, v.date, v.id, l.id`).all(account, from, asOf, asOf);
  const byParty = new Map();
  for (const r of rows) {
    const p = byParty.get(r.detail) || { detail: r.detail, open: [], credit: 0 };
    if (r.debit) p.open.push({ date: r.date, amount: r.debit });
    else if (r.credit) p.credit += r.credit;
    byParty.set(r.detail, p);
  }
  const asOfMs = Date.parse(asOf + 'T00:00:00Z');
  const out = [];
  for (const p of byParty.values()) {
    let left = p.credit;
    for (const o of p.open) { if (!left) break; const use = Math.min(left, o.amount); o.amount -= use; left -= use; }
    const buckets = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
    for (const o of p.open) {
      if (o.amount <= 0) continue;
      const age = Math.max(0, Math.floor((asOfMs - Date.parse(o.date + 'T00:00:00Z')) / 864e5));
      const [, , label] = BUCKETS.find(([lo, hi]) => age >= lo && age <= hi) || [0, 0, '90+'];
      buckets[label] += o.amount;
    }
    const total = Object.values(buckets).reduce((s, v) => s + v, 0);
    if (total) out.push({ detail: p.detail, buckets, total });
  }
  return out.sort((a, b) => b.total - a.total);
}

// ---- budget vs actual: budgets are prorated to the requested window by day overlap.
function budgetActual(db, from, to) {
  const days = (a, b) => Math.max(0, Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1);
  const windowDays = days(from, to);
  const budgets = db.prepare('SELECT * FROM budgets WHERE start_date <= ? AND end_date >= ?').all(to, from);
  const rows = agg(db, from, to, { skipClosing: true });
  const byAcc = new Map();
  for (const b of budgets) {
    const overlap = days(b.start_date > from ? b.start_date : from, b.end_date < to ? b.end_date : to);
    const plan = Math.round((b.amount_toman * overlap) / days(b.start_date, b.end_date));
    const cur = byAcc.get(b.account) || { account: b.account, budget: 0 };
    cur.budget += plan; byAcc.set(b.account, cur);
  }
  const out = [...byAcc.values()].map((x) => {
    const r = rows.find((y) => y.code === x.account);
    const spent = r ? (x.account[0] === '4' ? r.c - r.d : r.d - r.c) : 0;
    return { account: x.account, name: r?.name || db.prepare('SELECT name FROM accounts WHERE code=?').get(x.account)?.name || x.account,
      budget: x.budget, actual: spent, variance: x.budget - spent, used_pct: x.budget ? Math.round((spent / x.budget) * 100) : null };
  }).sort((a, b) => b.used_pct - a.used_pct);
  return { from, to, window_days: windowDays, rows: out, totals: out.reduce((s, r) => s + r.budget, 0) };
}

// ---- comparative: current window vs the equally long window ending the day before it starts.
function comparative(db, from, to) {
  const span = Math.max(0, Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 864e5));
  const prevTo = new Date(Date.parse(from + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
  const prevFrom = new Date(Date.parse(prevTo + 'T00:00:00Z') - span * 864e5).toISOString().slice(0, 10);
  const pick = (x) => ({ net_sales: x.net_sales, cogs: x.cogs, gross: x.gross, expenses: x.expenses, net: x.net, other_income: x.other_income });
  const cur = pick(income(db, from, to)), prev = pick(income(db, prevFrom, prevTo));
  const delta = Object.fromEntries(Object.keys(cur).map((k) => [k, cur[k] - prev[k]]));
  const pct = Object.fromEntries(Object.keys(cur).map((k) => [k, prev[k] ? Math.round(((cur[k] - prev[k]) / Math.abs(prev[k])) * 100) : null]));
  return { current: { from, to, ...cur }, previous: { from: prevFrom, to: prevTo, ...prev }, delta, pct };
}

// ---- chart of accounts with balances up to a date (group → kol → moein).
function accountsTree(db, asOf) {
  const rows = agg(db, '0000-01-01', asOf);
  const bal = new Map(rows.map((r) => [r.code, r.d - r.c]));
  const accounts = db.prepare('SELECT * FROM accounts ORDER BY code').all();
  const kids = (code) => accounts.filter((a) => a.parent === code);
  return accounts.filter((a) => a.level === 1).map((g) => {
    const kols = kids(g.code).map((k) => {
      const meins = kids(k.code).map((m) => ({ code: m.code, name: m.name, nature: m.nature, balance: bal.get(m.code) || 0 }));
      return { code: k.code, name: k.name, children: meins, balance: meins.reduce((s, m) => s + m.balance, 0) };
    });
    return { code: g.code, name: g.name, nature: g.nature, children: kols, balance: kols.reduce((s, k) => s + k.balance, 0) };
  });
}

module.exports = { CARRY_HIDE, agg, net, income, cashFlow, aging, budgetActual, comparative, accountsTree, CASH };
