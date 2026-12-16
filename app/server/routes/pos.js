const express = require('express');
const MGMT = ['admin', 'manager']; // management tier: owner + manager
const { invoiceView, invoiceTotal, recalcTable, discountFor, getSetting, openInvoice } = require('../lib');
const { parseToman, str, rdiv } = require('../util');
const { isEffective } = require('../modules');
const { consumeForInvoice, snapshotCosts, move } = require('../stock');
const posting = require('../posting');
const ledger = require('../ledger');

const METHODS = { cash: 'cash', 'نقدی': 'cash', card: 'card', pos: 'card', card_pos: 'card', 'کارتخوان': 'card', online: 'online', gateway: 'online', 'آنلاین': 'online', 'درگاه': 'online' };

function posRouter(db, audit) {
  const r = express.Router();
  const shiftOf = (user) => db.prepare('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL').get(user.id);

  r.get('/invoices', (req, res) => {
    const st = ['open', 'settled', 'void'].includes(req.query.status) ? req.query.status : 'open';
    const today = req.query.today === '1' ? " AND date(settled_at,'localtime')=date('now','localtime')" : '';
    const ids = db.prepare(`SELECT id FROM invoices WHERE status=?${today} ORDER BY id DESC LIMIT 200`).all(st);
    res.json(ids.map((x) => invoiceView(db, x.id)));
  });
  r.get('/invoices/:id', (req, res) => {
    const v = invoiceView(db, req.params.id);
    v ? res.json(v) : res.status(404).json({ error: 'not_found' });
  });

  // Cashier-safe customer lookup (the CRM module itself is management-only): id, name, mobile, card status. No points/history.
  r.get('/customers', (req, res) => {
    const q = typeof req.query.q === 'string' ? `%${req.query.q.replace(/[%_]/g, '')}%` : '%', now = new Date().toISOString();
    res.json(db.prepare('SELECT u.id, u.name, u.mobile, c.name card_name, u.card_expires_at FROM customers u LEFT JOIN customer_cards c ON c.id=u.card_id WHERE u.active=1 AND (u.name LIKE ? OR u.mobile LIKE ?) ORDER BY u.id DESC LIMIT 20').all(q, q)
      .map((x) => ({ id: x.id, name: x.name, mobile: x.mobile, card_name: x.card_name, card_valid: !!x.card_name && (!x.card_expires_at || x.card_expires_at > now) })));
  });
  r.put('/invoices/:id/customer', (req, res) => {
    const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(req.params.id);
    if (!inv) return res.status(404).json({ error: 'not_found' });
    if (inv.status !== 'open') return res.status(409).json({ error: 'not_open' });
    const cid = req.body?.customer_id;
    if (cid !== null && !(Number.isInteger(cid) && db.prepare('SELECT 1 FROM customers WHERE id=? AND active=1').get(cid))) return res.status(400).json({ error: 'invalid_customer' });
    db.prepare('UPDATE invoices SET customer_id=? WHERE id=?').run(cid, inv.id);
    audit(req.user, 'invoice.customer', String(inv.id), { customer_id: cid });
    res.json(invoiceView(db, inv.id));
  });

  // Cashier board: 'preparing' = open invoices with items still being made; 'unsettled' = everything delivered, waiting for payment.
  r.get('/board', (req, res) => {
    const opens = db.prepare("SELECT i.*, t.name table_name, z.name zone_name FROM invoices i JOIN tables t ON t.id=i.table_id LEFT JOIN zones z ON z.id=t.zone_id WHERE i.status='open' ORDER BY i.id").all();
    const cnt = db.prepare("SELECT status, SUM(qty) q FROM invoice_items WHERE invoice_id=? AND status!='cancelled' GROUP BY status");
    const stn = db.prepare("SELECT DISTINCT station FROM invoice_items WHERE invoice_id=? AND status IN ('new','preparing','ready')");
    const out = { unsettled: [], preparing: [] };
    for (const inv of opens) {
      const c = Object.fromEntries(cnt.all(inv.id).map((x) => [x.status, x.q]));
      const pending = (c.new || 0) + (c.preparing || 0) + (c.ready || 0), total = invoiceTotal(db, inv.id);
      const row = { id: inv.id, number: inv.id, table_name: inv.table_name, zone_name: inv.zone_name, opened_at: inv.opened_at, total_toman: String(total), payable_toman: String(total - discountFor(db, inv, total)),
        stations: stn.all(inv.id).map((x) => x.station), counts: { new: c.new || 0, preparing: c.preparing || 0, ready: c.ready || 0, delivered: c.delivered || 0 } };
      (pending ? out.preparing : out.unsettled).push(row);
    }
    res.json(out);
  });

  r.get('/invoices/:id/receipt', (req, res) => {
    const v = invoiceView(db, req.params.id);
    if (!v) return res.status(404).json({ error: 'not_found' });
    const c = db.prepare('SELECT restaurant_name, phone, address FROM company_profile WHERE id=1').get() || {};
    res.json({ company: { name: c.restaurant_name || '', phone: c.phone || '', address: c.address || '' }, invoice: v, printed_at: new Date().toISOString() });
  });

  r.get('/alerts/unsettled', (req, res) => {
    const rows = db.prepare("SELECT i.id, t.name table_name, z.name zone_name, i.opened_at FROM invoices i JOIN tables t ON t.id=i.table_id LEFT JOIN zones z ON z.id=t.zone_id WHERE i.status='open' ORDER BY i.id").all();
    res.json({ count: rows.length, invoices: rows.map((x) => ({ number: x.id, table_name: x.table_name, zone_name: x.zone_name, opened_at: x.opened_at, total_toman: String(invoiceTotal(db, x.id)) })) });
  });

  r.post('/invoices/:id/settle', (req, res) => {
    const shift = shiftOf(req.user);
    if (!shift) return res.status(409).json({ error: 'no_open_shift' });
    const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(req.params.id);
    if (!inv) return res.status(404).json({ error: 'not_found' });
    if (inv.status !== 'open') return res.status(409).json({ error: 'not_open' });
    const pays = req.body?.payments;
    if (!Array.isArray(pays) || pays.length > 10) return res.status(400).json({ error: 'invalid_payments' });
    const norm = pays.map((p) => ({ method: Object.hasOwn(METHODS, p?.method) ? METHODS[p.method] : undefined, amount: parseToman(p?.amount) }));
    if (norm.some((p) => !p.method || !p.amount)) return res.status(400).json({ error: 'invalid_payments' });
    const total = invoiceTotal(db, inv.id);
    const discount = discountFor(db, inv, total), payable = total - discount;
    if (total <= 0 || norm.reduce((s, p) => s + p.amount, 0) !== payable) return res.status(400).json({ error: 'amount_mismatch' });
    // VAT (default off): prices are VAT-inclusive, vat = round_half_up(total*rate/(100+rate)); invoice totals/payments unchanged
    const vatOn = getSetting(db, 'vat_mode', 'off') === 'inclusive', vatRate = vatOn ? ((r) => (Number.isInteger(r) && r >= 0 && r <= 30 ? r : 10))(Number(getSetting(db, 'vat_rate', '10'))) : null;
    const vat = vatOn ? rdiv(payable, vatRate, 100 + vatRate) : null; // base = amount customer pays (after discount)
    db.transaction(() => {
      db.prepare("UPDATE invoices SET status='settled', settled_at=CURRENT_TIMESTAMP, shift_id=?, discount_toman=?, payable_toman=?, vat_toman=?, vat_rate=? WHERE id=?").run(shift.id, discount, payable, vat, vatRate, inv.id);
      const ins = db.prepare('INSERT INTO payments(invoice_id, shift_id, method, amount_toman) VALUES (?,?,?,?)');
      norm.forEach((p) => ins.run(inv.id, shift.id, p.method, p.amount));
      recalcTable(db, inv.table_id);
      if (isEffective(db, 'inventory')) snapshotCosts(db, inv.id);
      const cogs = isEffective(db, 'inventory') ? consumeForInvoice(db, inv.id) : 0; // module off = no stock effect, sale still completes
      posting.sale(db, inv.id, norm, cogs, req.user.id, discount, vat || 0);
      if (inv.customer_id && isEffective(db, 'crm')) {
        const rate = Number(getSetting(db, 'points_rate_toman', '10000')) || 10000;
        const mult = db.prepare('SELECT c.points_mult m FROM customers u JOIN customer_cards c ON c.id=u.card_id WHERE u.id=? AND c.active=1 AND (u.card_expires_at IS NULL OR u.card_expires_at > ?)').get(inv.customer_id, new Date().toISOString())?.m ?? 100;
        const pts = Math.floor((payable / rate) * (mult / 100));
        if (pts > 0) {
          db.prepare('UPDATE customers SET points = points + ? WHERE id=?').run(pts, inv.customer_id);
          db.prepare('INSERT INTO points_log(customer_id, delta, reason, ref, user_id) VALUES (?,?,?,?,?)').run(inv.customer_id, pts, 'خرید', `invoice:${inv.id}`, req.user.id);
        }
      }
    })();
    audit(req.user, 'invoice.settle', String(inv.id), { total });
    res.json(invoiceView(db, inv.id));
  });

  // Settled invoice refund: reverse its sale/COGS vouchers, return consumed stock, take back loyalty points and take the money
  // out of the refunding cashier's drawer (shift close). Call inside a transaction.
  const refund = (inv, reason, user, ein) => {
    const ref = `invoice:${inv.id}`, own = shiftOf(user), orig = db.prepare('SELECT id FROM shifts WHERE id=? AND closed_at IS NULL').get(inv.shift_id);
    for (const v of db.prepare("SELECT id FROM journal_vouchers WHERE ref=? AND source IN ('sale','cogs') AND id NOT IN (SELECT original_id FROM voucher_reversals)").all(ref))
      ledger.reverse(db, v.id, `ابطال فاکتور ${inv.id}: ${reason}`, user.id);
    for (const m of db.prepare("SELECT item_id, qty_delta, value_delta_toman FROM stock_moves WHERE ref=? AND type='consume'").all(ref))
      move(db, { itemId: m.item_id, type: 'adjust', qtyDelta: -m.qty_delta, valueDelta: -m.value_delta_toman, reason: 'ابطال فاکتور', ref: `void:${ref}`, userId: user.id });
    for (const p of db.prepare('SELECT customer_id, SUM(delta) d FROM points_log WHERE ref=? GROUP BY customer_id HAVING d > 0').all(ref)) {
      const have = db.prepare('SELECT points FROM customers WHERE id=?').get(p.customer_id).points, take = Math.min(have, p.d); // points already spent cannot go below zero
      db.prepare('UPDATE customers SET points = points - ? WHERE id=?').run(take, p.customer_id);
      db.prepare('INSERT INTO points_log(customer_id, delta, reason, ref, user_id) VALUES (?,?,?,?,?)').run(p.customer_id, -take, 'ابطال فاکتور', ref, user.id);
    }
    if (ein) db.prepare('DELETE FROM einvoices WHERE id=?').run(ein.id); // draft/failed: never sent, just drop it
    db.prepare("UPDATE invoices SET status='void', void_reason=?, voided_at=CURRENT_TIMESTAMP, void_shift_id=? WHERE id=?").run(reason, own?.id ?? orig?.id ?? null, inv.id);
  };
  // Shared guards for void/correct. Returns [inv, ein, reason] or sends the error and returns null.
  const loadForVoid = (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' }), null;
    const reason = str(req.body?.reason, 300);
    if (!reason) return res.status(400).json({ error: 'reason_required' }), null;
    const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(req.params.id);
    if (!inv) return res.status(404).json({ error: 'not_found' }), null;
    if (inv.status === 'void') return res.status(409).json({ error: 'already_void' }), null;
    const ein = inv.status === 'settled' && db.prepare('SELECT id, status FROM einvoices WHERE invoice_id=?').get(inv.id);
    if (ein && ['exported', 'sent_manual'].includes(ein.status)) return res.status(409).json({ error: 'einvoice_sent' }), null; // already reported to the tax system: cancel there first
    return [inv, ein, reason];
  };
  const acct = (res, fn) => { try { return fn(); } catch (e) { if (e instanceof ledger.AcctError) { res.status(e.status).json({ error: e.code }); return undefined; } throw e; } };

  // Void: open invoice = cancel the bill; settled invoice = refund (see refund()). One transaction: all or nothing.
  r.post('/invoices/:id/void', (req, res) => {
    const g = loadForVoid(req, res); if (!g) return;
    const [inv, ein, reason] = g;
    const done = acct(res, () => db.transaction(() => {
      if (inv.status === 'settled') refund(inv, reason, req.user, ein);
      else { db.prepare("UPDATE invoices SET status='void', void_reason=?, voided_at=CURRENT_TIMESTAMP WHERE id=?").run(reason, inv.id); recalcTable(db, inv.table_id); }
      return true;
    })());
    if (!done) return;
    audit(req.user, 'invoice.void', String(inv.id), { reason, was: inv.status });
    res.json(invoiceView(db, inv.id));
  });

  // Correct a settled invoice: refund it and reopen a copy on the same table with the fixed quantities (0 = remove line).
  // The copy is an open invoice: add items, change customer, then settle again with the right payment. Prices stay as originally charged.
  r.post('/invoices/:id/correct', (req, res) => {
    const g = loadForVoid(req, res); if (!g) return;
    const [inv, ein, reason] = g;
    if (inv.status !== 'settled') return res.status(409).json({ error: 'not_settled' }); // open invoices are edited in place
    if (openInvoice(db, inv.table_id)) return res.status(409).json({ error: 'table_busy' });
    const items = db.prepare("SELECT * FROM invoice_items WHERE invoice_id=? AND status!='cancelled' ORDER BY id").all(inv.id);
    const want = new Map(items.map((i) => [i.id, i.qty]));
    const lines = req.body?.lines;
    if (lines !== undefined) {
      if (!Array.isArray(lines) || lines.length > 100) return res.status(400).json({ error: 'invalid_lines' });
      for (const l of lines) {
        if (!want.has(l?.id) || !Number.isInteger(l?.qty) || l.qty < 0 || l.qty > 999) return res.status(400).json({ error: 'invalid_lines' });
        want.set(l.id, l.qty);
      }
    }
    const keep = items.filter((i) => want.get(i.id) > 0);
    if (!keep.length) return res.status(400).json({ error: 'empty_invoice' }); // nothing left: that is a void, not a correction
    const newId = acct(res, () => db.transaction(() => {
      const id = db.prepare("INSERT INTO invoices(table_id, status, customer_id) VALUES (?, 'open', ?)").run(inv.table_id, inv.customer_id).lastInsertRowid;
      const ins = db.prepare("INSERT INTO invoice_items(invoice_id, menu_item_id, name, station, qty, unit_price_toman, note, source, round_no, status, delivered_at) VALUES (?,?,?,?,?,?,?,'staff',1,'delivered',CURRENT_TIMESTAMP)");
      keep.forEach((i) => ins.run(id, i.menu_item_id, i.name, i.station, want.get(i.id), i.unit_price_toman, i.note));
      refund(inv, `اصلاح؛ فاکتور جدید ${id}: ${reason}`, req.user, ein);
      recalcTable(db, inv.table_id);
      return id;
    })());
    if (!newId) return;
    audit(req.user, 'invoice.correct', String(inv.id), { reason, new_invoice: newId });
    res.status(201).json({ voided: invoiceView(db, inv.id), invoice: invoiceView(db, newId) });
  });

  r.post('/shifts/open', (req, res) => {
    const cash = parseToman(req.body?.opening_cash ?? 0);
    if (cash === null) return res.status(400).json({ error: 'invalid_amount' });
    if (shiftOf(req.user)) return res.status(409).json({ error: 'shift_already_open' });
    const id = db.prepare('INSERT INTO shifts(user_id, opening_cash_toman) VALUES (?,?)').run(req.user.id, cash).lastInsertRowid;
    audit(req.user, 'shift.open', String(id));
    res.status(201).json({ id, opening_cash_toman: String(cash) });
  });
  r.get('/shifts/current', (req, res) => {
    const s = shiftOf(req.user);
    s ? res.json({ id: s.id, opened_at: s.opened_at, opening_cash_toman: String(s.opening_cash_toman) }) : res.status(404).json({ error: 'no_open_shift' });
  });
  r.post('/shifts/close', (req, res) => {
    const s = shiftOf(req.user);
    if (!s) return res.status(409).json({ error: 'no_open_shift' });
    const counted = parseToman(req.body?.counted_cash);
    if (counted === null) return res.status(400).json({ error: 'invalid_amount' });
    // refunds of invoices voided during this shift leave this drawer (settled+voided in the same shift nets to zero)
    const sum = (m) => db.prepare('SELECT COALESCE(SUM(amount_toman),0) s FROM payments WHERE shift_id=? AND method=?').get(s.id, m).s
      - db.prepare('SELECT COALESCE(SUM(p.amount_toman),0) s FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE i.void_shift_id=? AND p.method=?').get(s.id, m).s;
    const cash = sum('cash'), card = sum('card'), online = sum('online');
    const expected = s.opening_cash_toman + cash, diff = counted - expected;
    db.prepare("UPDATE shifts SET closed_at=CURRENT_TIMESTAMP, counted_cash_toman=?, cash_sales_toman=?, card_sales_toman=?, difference_toman=? WHERE id=?").run(counted, cash, card, diff, s.id);
    audit(req.user, 'shift.close', String(s.id), { diff });
    res.json({ id: s.id, opening_cash_toman: String(s.opening_cash_toman), cash_sales_toman: String(cash), card_sales_toman: String(card), online_sales_toman: String(online),
      expected_cash_toman: String(expected), counted_cash_toman: String(counted), difference_toman: String(diff) });
  });
  return r;
}
module.exports = { posRouter };
