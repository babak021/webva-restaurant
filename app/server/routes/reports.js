const express = require('express');
const fin = require('../fin');
const { isEffective } = require('../modules');
const { isDate } = require('../ledger');

const S = String;
const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  let s = S(v);
  if (typeof v !== 'number' && !/^-?\d+$/.test(s) && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralize spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (head, rows) => '\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

function reportsRouter(db) {
  const r = express.Router();
  const range = (q) => ({ from: isDate(q.from) ? q.from : '0000-01-01', to: isDate(q.to) ? q.to : '9999-12-31' });
  const SETTLED = "i.status='settled' AND date(i.settled_at) BETWEEN ? AND ?";

  const items = ({ from, to }) => db.prepare(`SELECT m.name, SUM(ii.qty) qty, SUM(ii.qty*ii.unit_price_toman) rev, SUM(ii.cost_toman) cost
    FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id JOIN menu_items m ON m.id=ii.menu_item_id
    WHERE ${SETTLED} AND ii.status!='cancelled' GROUP BY ii.menu_item_id ORDER BY rev DESC`).all(from, to)
    .map((x) => ({ name: x.name, qty: x.qty, revenue_toman: S(x.rev), cost_toman: S(x.cost), profit_toman: S(x.rev - x.cost) })); // ponytail: profit ignores invoice-level card discounts
  const byDay = ({ from, to }) => db.prepare(`SELECT date(i.settled_at) day, SUM(i.payable_toman) s, COUNT(*) n FROM invoices i WHERE ${SETTLED} GROUP BY day ORDER BY day`).all(from, to)
    .map((x) => ({ day: x.day, sales_toman: S(x.s), invoice_count: x.n }));
  const pays = ({ from, to }) => db.prepare(`SELECT p.method, SUM(p.amount_toman) a FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE ${SETTLED} GROUP BY p.method ORDER BY p.method`).all(from, to)
    .map((x) => ({ method: x.method, amount_toman: S(x.a) }));

  r.get('/summary', (req, res) => {
    const g = range(req.query);
    const t = db.prepare(`SELECT COALESCE(SUM(payable_toman),0) s, COUNT(*) n, COALESCE(SUM(discount_toman),0) d FROM invoices i WHERE ${SETTLED}`).get(g.from, g.to);
    const pm = Object.fromEntries(pays(g).map((p) => [p.method, p.amount_toman]));
    const voids = db.prepare("SELECT COUNT(*) n FROM invoices WHERE status='void' AND date(opened_at) BETWEEN ? AND ?").get(g.from, g.to).n;
    res.json({ from: g.from, to: g.to, sales_toman: S(t.s), invoice_count: t.n, average_invoice_toman: S(t.n ? Math.round(t.s / t.n) : 0),
      cash_toman: pm.cash ?? '0', card_toman: pm.card ?? '0', online_toman: pm.online ?? '0', discount_toman: S(t.d), void_count: voids,
      net_profit_toman: isEffective(db, 'accounting') ? S(fin.income(db, g.from, g.to).net) : null });
  });
  r.get('/items', (req, res) => res.json(items(range(req.query))));
  r.get('/sales-by-day', (req, res) => res.json(byDay(range(req.query))));
  r.get('/payments', (req, res) => res.json(pays(range(req.query))));
  r.get('/inventory-value', (req, res) => res.json({ total_toman: S(db.prepare('SELECT COALESCE(SUM(value_toman),0) s FROM inventory_items WHERE active=1').get().s) }));
  r.get('/supplier-debt', (req, res) => {
    if (!isEffective(db, 'accounting')) return res.json([]);
    const rows = db.prepare(`SELECT l.detail, SUM(l.credit) - SUM(l.debit) b FROM journal_lines l WHERE l.account='2101' AND l.detail LIKE 'supplier:%' GROUP BY l.detail HAVING b != 0`).all();
    res.json(rows.map((x) => {
      const id = Number(x.detail.split(':')[1]);
      return { supplier_id: id, name: db.prepare('SELECT name FROM suppliers WHERE id=?').get(id)?.name ?? null, balance_toman: S(x.b) };
    }));
  });

  const EXPORTS = {
    items: (g) => toCsv(['کالا', 'تعداد', 'فروش', 'بهای تمام‌شده', 'سود'], items(g).map((x) => [x.name, x.qty, x.revenue_toman, x.cost_toman, x.profit_toman])),
    'sales-by-day': (g) => toCsv(['روز', 'فروش', 'تعداد فاکتور'], byDay(g).map((x) => [x.day, x.sales_toman, x.invoice_count])),
    payments: (g) => toCsv(['روش پرداخت', 'مبلغ'], pays(g).map((x) => [x.method, x.amount_toman])),
  };
  r.get('/export/:name.csv', (req, res) => {
    const f = EXPORTS[req.params.name];
    if (!f) return res.status(404).json({ error: 'not_found' });
    res.type('text/csv; charset=utf-8').set('content-disposition', `attachment; filename="${req.params.name}.csv"`).send(f(range(req.query)));
  });
  return r;
}
module.exports = { reportsRouter };
