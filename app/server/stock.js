// Inventory core: qty + total value per item (weighted-average cost). Every change writes a stock_moves row.
const unitCost = (it) => (it.qty > 0 ? Math.round(it.value_toman / it.qty) : 0);

function move(db, { itemId, type, qtyDelta, valueDelta, reason = null, ref = null, userId = null }) {
  db.prepare('INSERT INTO stock_moves(item_id, type, qty_delta, value_delta_toman, reason, ref, user_id) VALUES (?,?,?,?,?,?,?)')
    .run(itemId, type, qtyDelta, valueDelta, reason, ref, userId);
  db.prepare('UPDATE inventory_items SET qty = qty + ?, value_toman = MAX(0, value_toman + ?) WHERE id=?').run(qtyDelta, valueDelta, itemId);
}

// Removes qty at current avg cost. Never blocks: stock may go negative (a sale already happened); value floors at 0.
function take(db, itemId, qty, meta) {
  const it = db.prepare('SELECT * FROM inventory_items WHERE id=?').get(itemId);
  const costed = Math.min(qty, Math.max(it.qty, 0));
  const value = it.qty > 0 ? Math.round((it.value_toman * costed) / it.qty) : 0;
  move(db, { itemId, qtyDelta: -qty, valueDelta: -value, ...meta });
  return value;
}

// Per-line cost snapshot at current weighted-average cost (before consumption). May differ from ledger COGS by rounding of a few toman.
function snapshotCosts(db, invoiceId) {
  const rows = db.prepare(`SELECT ii.id, SUM(r.qty * ii.qty * CASE WHEN s.qty > 0 THEN s.value_toman * 1.0 / s.qty ELSE 0 END) c
    FROM invoice_items ii JOIN recipes r ON r.menu_item_id=ii.menu_item_id JOIN inventory_items s ON s.id=r.item_id
    WHERE ii.invoice_id=? AND ii.status!='cancelled' GROUP BY ii.id`).all(invoiceId);
  rows.forEach((x) => db.prepare('UPDATE invoice_items SET cost_toman=? WHERE id=?').run(Math.round(x.c), x.id));
}

function consumeForInvoice(db, invoiceId) {
  const lines = db.prepare(`SELECT r.item_id, SUM(r.qty * ii.qty) q FROM invoice_items ii JOIN recipes r ON r.menu_item_id=ii.menu_item_id
    WHERE ii.invoice_id=? AND ii.status!='cancelled' GROUP BY r.item_id`).all(invoiceId);
  let cogs = 0;
  for (const l of lines) cogs += take(db, l.item_id, l.q, { type: 'consume', ref: `invoice:${invoiceId}` });
  return cogs;
}
// How many portions of a menu item the current stock can still make (null = no recipe / inventory not tracking it).
function portions(db, menuItemId) {
  const lines = db.prepare('SELECT r.qty need, s.qty have FROM recipes r JOIN inventory_items s ON s.id=r.item_id WHERE r.menu_item_id=? AND s.active=1').all(menuItemId);
  if (!lines.length) return null;
  return Math.max(0, Math.min(...lines.map((l) => Math.floor(Math.max(0, l.have) / l.need))));
}
module.exports = { portions, move, take, unitCost, consumeForInvoice, snapshotCosts };
