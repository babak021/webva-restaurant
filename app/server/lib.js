// Shared order/invoice/table-cycle logic. All money = integer toman.
const { STATIONS } = require('./util');
const { isEffective } = require('./modules');
const RES = require('./reservations');
const { portions } = require('./stock');

const getSetting = (db, k, d = null) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value ?? d;
// Client-supplied row id -> positive integer, or 0 (matches no row). Objects/booleans must never reach SQLite bind (500).
const idOf = (v) => (Number.isSafeInteger(v) && v > 0 ? v : typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : 0);
const setSetting = (db, k, v) => db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));

// Card discount: floor(total * pct / 100). Only while CRM module is effectively on.
function discountFor(db, inv, total) {
  if (!inv.customer_id || !isEffective(db, 'crm')) return 0;
  const pct = db.prepare('SELECT c.discount_percent p FROM customers u JOIN customer_cards c ON c.id=u.card_id WHERE u.id=? AND c.active=1 AND (u.card_expires_at IS NULL OR u.card_expires_at > ?)').get(inv.customer_id, new Date().toISOString())?.p ?? 0;
  return Math.floor((total * pct) / 100);
}

const openInvoice = (db, tableId) => db.prepare("SELECT * FROM invoices WHERE table_id=? AND status='open'").get(tableId);

// Table status is derived from its open invoice; reserved is kept only while no invoice exists.
function recalcTable(db, tableId) {
  const inv = openInvoice(db, tableId);
  const t = db.prepare('SELECT status FROM tables WHERE id=?').get(tableId);
  if (!t) return;
  if (!inv) RES.completeArrived(db, tableId); // invoice settled/voided: the arrived reservation is done
  let status;
  if (!inv) status = t.status === 'reserved' ? 'reserved' : 'free';
  else {
    const live = db.prepare("SELECT status FROM invoice_items WHERE invoice_id=? AND status!='cancelled'").all(inv.id);
    status = live.length && live.every((i) => i.status === 'delivered') ? 'awaiting_settle' : 'occupied';
  }
  // free after settle/void must also clear a stale reservation timestamp
  db.prepare('UPDATE tables SET status=?, reserved_at=CASE WHEN ?=\'reserved\' THEN reserved_at ELSE NULL END WHERE id=?').run(status, status, tableId);
}

// Adds items to the table's open invoice (creating it if needed). Prices come from the DB, never the client.
// submitKey (QR channel only) makes a retried submission idempotent and keeps every round separately tracked.
function addOrder(db, { tableId: rawTable, items, source, maxQty = 99, submitKey = null }) {
  const tableId = idOf(rawTable);
  if (!Array.isArray(items) || !items.length || items.length > 50) return { code: 400, error: 'invalid_items' };
  const key = typeof submitKey === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(submitKey) ? submitKey : null;
  if (key) {
    const prev = db.prepare('SELECT * FROM order_submits WHERE submit_key=?').get(key);
    if (prev) {
      if (prev.table_id !== tableId) return { code: 409, error: 'submit_key_conflict' };
      return { code: 200, duplicate: true, invoice_id: prev.invoice_id, invoice_number: prev.invoice_id, round_no: prev.round_no, item_ids: JSON.parse(prev.item_ids) };
    }
  }
  const rows = [];
  for (const it of items) {
    const qty = it?.qty;
    if (!Number.isInteger(qty) || qty < 1 || qty > maxQty) return { code: 400, error: 'invalid_qty' };
    const m = db.prepare('SELECT * FROM menu_items WHERE id=? AND active=1 AND deleted=0').get(idOf(it?.item_id));
    if (!m) return { code: 400, error: 'invalid_item' };
    if (source === 'qr' && isEffective(db, 'inventory') && portions(db, m.id) === 0) return { code: 409, error: 'sold_out' }; // smart stock: customers cannot order what the kitchen cannot make
    rows.push({ m, qty, note: typeof it.note === 'string' ? it.note.slice(0, 200) : null });
  }
  const table = db.prepare('SELECT * FROM tables WHERE id=? AND active=1').get(tableId);
  if (!table) return { code: 404, error: 'table_not_found' };
  return db.transaction(() => {
    let inv = openInvoice(db, table.id);
    if (source === 'qr' && inv) {
      const pending = db.prepare("SELECT COUNT(*) c FROM invoice_items WHERE invoice_id=? AND source='qr' AND status='new'").get(inv.id).c;
      if (pending >= 40) return { code: 429, error: 'too_many_pending' }; // ponytail: per-invoice flood cap; add per-IP limit if abused
    }
    if (!inv) inv = { id: db.prepare("INSERT INTO invoices(table_id, status) VALUES (?, 'open')").run(table.id).lastInsertRowid };
    const round = (db.prepare('SELECT COALESCE(MAX(round_no),0) r FROM invoice_items WHERE invoice_id=?').get(inv.id).r) + 1;
    const ins = db.prepare('INSERT INTO invoice_items(invoice_id, menu_item_id, name, station, qty, unit_price_toman, note, source, round_no) VALUES (?,?,?,?,?,?,?,?,?)');
    const ids = rows.map((r) => ins.run(inv.id, r.m.id, r.m.name, r.m.station, r.qty, r.m.price_toman, r.note, source, round).lastInsertRowid);
    if (key) db.prepare('INSERT INTO order_submits(table_id, invoice_id, submit_key, round_no, item_ids) VALUES (?,?,?,?,?)').run(table.id, inv.id, key, round, JSON.stringify(ids));
    RES.autoArrive(db, table.id, Date.now()); // first order at a reserved table = the guest has arrived
    recalcTable(db, table.id);
    return { code: 201, invoice_id: inv.id, invoice_number: inv.id, round_no: round, item_ids: ids };
  })();
}

function invoiceView(db, id) {
  const inv = db.prepare('SELECT i.*, t.name table_name, z.name zone_name FROM invoices i JOIN tables t ON t.id=i.table_id LEFT JOIN zones z ON z.id=t.zone_id WHERE i.id=?').get(id);
  if (!inv) return null;
  const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id=? ORDER BY id').all(id)
    .map((i) => ({ ...i, unit_price_toman: String(i.unit_price_toman) }));
  const total = db.prepare("SELECT COALESCE(SUM(qty*unit_price_toman),0) s FROM invoice_items WHERE invoice_id=? AND status!='cancelled'").get(id).s;
  const payments = db.prepare('SELECT method, amount_toman FROM payments WHERE invoice_id=? ORDER BY id').all(id)
    .map((p) => ({ method: p.method, amount_toman: String(p.amount_toman) }));
  const discount = inv.status === 'settled' ? inv.discount_toman : inv.status === 'open' ? discountFor(db, inv, total) : 0;
  const payable = inv.status === 'settled' ? inv.payable_toman : total - discount;
  const cust = inv.customer_id ? db.prepare('SELECT name FROM customers WHERE id=?').get(inv.customer_id) : null;
  return { id: inv.id, number: inv.id, table_id: inv.table_id, table_name: inv.table_name, zone_name: inv.zone_name, status: inv.status, opened_at: inv.opened_at,
    settled_at: inv.settled_at, void_reason: inv.void_reason, customer_id: inv.customer_id, customer_name: cust?.name ?? null,
    items, total_toman: String(total), discount_toman: String(discount), payable_toman: String(payable), payments };
}

const invoiceTotal = (db, id) => db.prepare("SELECT COALESCE(SUM(qty*unit_price_toman),0) s FROM invoice_items WHERE invoice_id=? AND status!='cancelled'").get(id).s;

module.exports = { openInvoice, recalcTable, addOrder, invoiceView, invoiceTotal, discountFor, getSetting, setSetting, STATIONS, idOf };
