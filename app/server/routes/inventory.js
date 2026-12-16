const express = require('express');
const { move, take, unitCost } = require('../stock');
const { parseToman, str, scanBase } = require('../util');
const crypto = require('node:crypto');
const qrcode = require('qrcode-generator');
const posting = require('../posting');

const posInt = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);
const nonNeg = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function inventoryRouter(db, audit) {
  const r = express.Router();
  const writer = (req, res, next) => (['admin', 'manager', 'accountant'].includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));
  const out = (i) => ({ id: i.id, name: i.name, unit: i.unit, min_qty: i.min_qty, qty: i.qty, value_toman: String(i.value_toman), avg_cost_toman: String(unitCost(i)), active: !!i.active, barcode: i.barcode || null, low: i.qty <= i.min_qty });
  const item = (id) => db.prepare('SELECT * FROM inventory_items WHERE id=? AND active=1').get(Number(id)); // Number(): objects/booleans must 400, not crash the bind

  r.get('/ping', (req, res) => res.json({ ok: true, module: 'inventory' }));
  r.get('/items', (req, res) => res.json(db.prepare('SELECT * FROM inventory_items WHERE active=1 ORDER BY id').all().map(out)));
  r.post('/items', writer, (req, res) => {
    const name = str(req.body?.name, 100), unit = str(req.body?.unit, 10), min = nonNeg(req.body?.min_qty ?? 0);
    const barcode = str(req.body?.barcode, 80) || null;
    // opening stock entered by the admin when defining the item (optional; 0 = none). Unit cost optional: value = qty * unit cost.
    const blank = (v) => v === undefined || v === null || v === '';
    const qty0 = blank(req.body?.qty) ? 0 : parseToman(req.body.qty), unitCost0 = blank(req.body?.unit_cost_toman) ? 0 : parseToman(req.body.unit_cost_toman);
    if (!name || !unit || min === null || qty0 === null || unitCost0 === null || !Number.isSafeInteger(qty0 * unitCost0)) return res.status(400).json({ error: 'invalid' });
    const id = db.transaction(() => {
      const nid = db.prepare('INSERT INTO inventory_items(name, unit, min_qty, barcode) VALUES (?,?,?,?)').run(name, unit, min, barcode).lastInsertRowid;
      if (qty0 > 0) {
        move(db, { itemId: nid, type: 'adjust', qtyDelta: qty0, valueDelta: qty0 * unitCost0, reason: 'موجودی اولیه', ref: `opening:${nid}`, userId: req.user.id });
        posting.opening(db, nid, qty0 * unitCost0, req.user.id);
      }
      return nid;
    })();
    audit(req.user, 'inventory.item.create', String(id), qty0 > 0 ? { opening_qty: qty0 } : undefined);
    res.status(201).json(out(item(id)));
  });
  r.put('/items/:id', writer, (req, res) => {
    const it = item(req.params.id);
    if (!it) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {};
    const name = b.name === undefined ? it.name : str(b.name, 100);
    const unit = b.unit === undefined ? it.unit : str(b.unit, 10);
    const min = b.min_qty === undefined ? it.min_qty : nonNeg(Number(b.min_qty));
    const barcode = b.barcode === undefined ? it.barcode : (str(b.barcode, 80) || null);
    if (!name || !unit || min === null) return res.status(400).json({ error: 'invalid' });
    db.prepare('UPDATE inventory_items SET name=?, unit=?, min_qty=?, barcode=? WHERE id=?').run(name, unit, min, barcode, it.id);
    audit(req.user, 'inventory.item.update', String(it.id));
    res.json(out(item(it.id)));
  });
  r.get('/items/by-barcode/:code', (req, res) => {
    const code = String(req.params.code || '').trim();
    const it = db.prepare('SELECT * FROM inventory_items WHERE active=1 AND (barcode=? OR id=?)').get(code, Number(code) || 0);
    it ? res.json(out(it)) : res.status(404).json({ error: 'not_found' });
  });
  r.post('/scanner/session', writer, (req, res) => {
    const token = crypto.randomBytes(8).toString('hex');
    db.prepare('INSERT INTO scan_sessions(token) VALUES (?)').run(token);
    const base = scanBase(req);
    res.json({ token, scan_url: `${base}/scanner?session=${token}` });
  });
  
  r.get('/scanner/qr.svg', writer, (req, res) => {
    const token = String(req.query.token || '');
    const base = scanBase(req);
    const url = `${base}/scanner?session=${token}`;
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    res.type('image/svg+xml').send(q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }));
  });
  r.get('/scanner/poll/:token', writer, (req, res) => {
    const token = String(req.params.token || '');
    const s = db.prepare('SELECT barcode, seen_at FROM scan_sessions WHERE token=?').get(token);
    if (!s) return res.status(404).json({ error: 'invalid_session' });
    if (s.barcode) {
      const code = s.barcode;
      db.prepare("UPDATE scan_sessions SET barcode=NULL WHERE token=?").run(token);
      const it = db.prepare('SELECT * FROM inventory_items WHERE active=1 AND (barcode=? OR id=?)').get(code, Number(code) || 0);
      return res.json({ barcode: code, connected: true, item: it ? out(it) : null });
    }
    res.json({ barcode: null, connected: !!s.seen_at });
  });

  r.get('/suppliers', (req, res) => res.json(db.prepare('SELECT * FROM suppliers WHERE active=1 ORDER BY id').all()));
  r.post('/suppliers', writer, (req, res) => {
    const name = str(req.body?.name, 100);
    if (!name) return res.status(400).json({ error: 'invalid' });
    const id = db.prepare('INSERT INTO suppliers(name, phone) VALUES (?,?)').run(name, str(req.body?.phone, 20)).lastInsertRowid;
    res.status(201).json(db.prepare('SELECT * FROM suppliers WHERE id=?').get(id));
  });

  r.get('/purchases', (req, res) => {
    const rows = db.prepare(`SELECT p.id, p.payment, p.total_toman, p.at, s.name supplier_name,
      (SELECT group_concat(i.name || ' (' || pl.qty || ' ' || i.unit || ')', '، ') FROM purchase_lines pl JOIN inventory_items i ON i.id=pl.item_id WHERE pl.purchase_id=p.id) items_desc
      FROM purchases p JOIN suppliers s ON s.id=p.supplier_id ORDER BY p.id DESC LIMIT 50`).all();
    res.json(rows.map(x => ({ ...x, total_toman: String(x.total_toman) })));
  });
  r.post('/purchases', writer, (req, res) => {
    const b = req.body || {};
    if (!db.prepare('SELECT 1 FROM suppliers WHERE id=? AND active=1').get(Number(b.supplier_id)) || !['cash', 'credit'].includes(b.payment)
      || !Array.isArray(b.lines) || !b.lines.length || b.lines.length > 100) return res.status(400).json({ error: 'invalid' });
    const lines = [];
    for (const l of b.lines) {
      const qty = posInt(l?.qty), cost = parseToman(l?.total_cost_toman);
      if (!qty || cost === null || !item(l.item_id) || (l.expires_at != null && !DATE.test(l.expires_at))) return res.status(400).json({ error: 'invalid_line' });
      lines.push({ item_id: Number(l.item_id), qty, cost, expires_at: l.expires_at ?? null });
    }
    const total = lines.reduce((s, l) => s + l.cost, 0);
    const id = db.transaction(() => {
      const pid = db.prepare('INSERT INTO purchases(supplier_id, payment, total_toman, user_id) VALUES (?,?,?,?)').run(b.supplier_id, b.payment, total, req.user.id).lastInsertRowid;
      for (const l of lines) {
        db.prepare('INSERT INTO purchase_lines(purchase_id, item_id, qty, total_cost_toman, expires_at) VALUES (?,?,?,?,?)').run(pid, l.item_id, l.qty, l.cost, l.expires_at);
        move(db, { itemId: l.item_id, type: 'purchase', qtyDelta: l.qty, valueDelta: l.cost, ref: `purchase:${pid}`, userId: req.user.id });
      }
      posting.purchase(db, pid, b.supplier_id, b.payment, total, req.user.id);
      return pid;
    })();
    audit(req.user, 'inventory.purchase', String(id), { total });
    res.status(201).json({ id, total_toman: String(total) });
  });

  r.post('/waste', writer, (req, res) => {
    const qty = posInt(req.body?.qty), reason = str(req.body?.reason, 300), it = item(req.body?.item_id);
    if (!qty || !reason || !it) return res.status(400).json({ error: 'invalid' });
    if (qty > it.qty) return res.status(409).json({ error: 'exceeds_stock' });
    db.transaction(() => {
      const value = take(db, it.id, qty, { type: 'waste', reason, userId: req.user.id });
      posting.waste(db, it.id, value, reason, req.user.id);
    })();
    audit(req.user, 'inventory.waste', String(it.id), { qty, reason });
    res.status(201).json(out(item(it.id)));
  });

  r.get('/moves', (req, res) => {
    const id = Number(req.query.item_id);
    res.json(db.prepare(`SELECT * FROM stock_moves ${id ? 'WHERE item_id=?' : ''} ORDER BY id DESC LIMIT 500`).all(...(id ? [id] : [])));
  });

  r.get('/alerts', (req, res) => {
    const soon = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    // ponytail: expiry is per purchase line, not per remaining batch (no FEFO). Add batch tracking if exact expiry matters.
    res.json({
      low: db.prepare('SELECT * FROM inventory_items WHERE active=1 AND min_qty > 0 AND qty <= min_qty').all().map(out),
      expiring: db.prepare(`SELECT DISTINCT i.* FROM inventory_items i JOIN purchase_lines p ON p.item_id=i.id
        WHERE i.active=1 AND i.qty > 0 AND p.expires_at IS NOT NULL AND p.expires_at <= ?`).all(soon).map(out),
    });
  });

  r.get('/recipes/:menuItemId', (req, res) =>
    res.json(db.prepare('SELECT item_id, qty FROM recipes WHERE menu_item_id=?').all(req.params.menuItemId)));
  r.put('/recipes/:menuItemId', writer, (req, res) => {
    const mid = Number(req.params.menuItemId), lines = req.body?.lines;
    if (!db.prepare('SELECT 1 FROM menu_items WHERE id=?').get(mid) || !Array.isArray(lines) || lines.length > 50) return res.status(400).json({ error: 'invalid' });
    const seen = new Set();
    for (const l of lines) if (!posInt(l?.qty) || !item(l.item_id) || seen.has(Number(l.item_id)) || !seen.add(Number(l.item_id))) return res.status(400).json({ error: 'invalid_line' }); // 1 and '1' are the same item
    db.transaction(() => {
      db.prepare('DELETE FROM recipes WHERE menu_item_id=?').run(mid);
      lines.forEach((l) => db.prepare('INSERT INTO recipes(menu_item_id, item_id, qty) VALUES (?,?,?)').run(mid, Number(l.item_id), l.qty));
    })();
    audit(req.user, 'inventory.recipe', String(mid));
    res.json({ menu_item_id: mid, lines });
  });

  r.get('/cogs/:invoiceId', (req, res) => {
    const s = db.prepare("SELECT COALESCE(-SUM(value_delta_toman),0) s FROM stock_moves WHERE type='consume' AND ref=?").get(`invoice:${req.params.invoiceId}`).s;
    res.json({ invoice_number: Number(req.params.invoiceId), cogs_toman: String(s) });
  });

  // Stocktake: snapshot -> count -> close applies (counted - snapshot) as a delta so sales during counting are not erased.
  const takeView = (id) => {
    const st = db.prepare('SELECT * FROM stocktakes WHERE id=?').get(id);
    if (!st) return null;
    const lines = db.prepare('SELECT l.*, i.name FROM stocktake_lines l JOIN inventory_items i ON i.id=l.item_id WHERE stocktake_id=? ORDER BY l.item_id').all(id)
      .map((l) => { const d = l.counted_qty === null ? null : l.counted_qty - l.system_qty; return { item_id: l.item_id, name: l.name, system_qty: l.system_qty, counted_qty: l.counted_qty, difference: d, diff_cost_toman: d === null ? null : String(d * l.unit_cost_toman) }; });
    return { id: st.id, status: st.status, opened_at: st.opened_at, closed_at: st.closed_at, lines };
  };
  r.post('/stocktakes', writer, (req, res) => {
    if (db.prepare("SELECT 1 FROM stocktakes WHERE status='open'").get()) return res.status(409).json({ error: 'already_open' });
    const id = db.transaction(() => {
      const sid = db.prepare('INSERT INTO stocktakes(user_id) VALUES (?)').run(req.user.id).lastInsertRowid;
      db.prepare('SELECT * FROM inventory_items WHERE active=1').all().forEach((i) =>
        db.prepare('INSERT INTO stocktake_lines(stocktake_id, item_id, system_qty, unit_cost_toman) VALUES (?,?,?,?)').run(sid, i.id, i.qty, unitCost(i)));
      return sid;
    })();
    res.status(201).json(takeView(id));
  });
  r.get('/stocktakes/:id', (req, res) => { const v = takeView(req.params.id); v ? res.json(v) : res.status(404).json({ error: 'not_found' }); });
  r.put('/stocktakes/:id/count', writer, (req, res) => {
    const st = db.prepare('SELECT * FROM stocktakes WHERE id=?').get(req.params.id);
    if (!st) return res.status(404).json({ error: 'not_found' });
    if (st.status !== 'open') return res.status(409).json({ error: 'closed' });
    const counted = nonNeg(req.body?.counted_qty);
    if (counted === null) return res.status(400).json({ error: 'invalid' });
    const n = db.prepare('UPDATE stocktake_lines SET counted_qty=? WHERE stocktake_id=? AND item_id=? RETURNING item_id').all(counted, st.id, Number(req.body?.item_id));
    n.length ? res.json(takeView(st.id)) : res.status(404).json({ error: 'line_not_found' });
  });
  r.post('/stocktakes/:id/close', writer, (req, res) => {
    const st = db.prepare('SELECT * FROM stocktakes WHERE id=?').get(req.params.id);
    if (!st) return res.status(404).json({ error: 'not_found' });
    if (st.status !== 'open') return res.status(409).json({ error: 'closed' });
    const lines = db.prepare('SELECT * FROM stocktake_lines WHERE stocktake_id=?').all(st.id);
    if (lines.some((l) => l.counted_qty === null)) return res.status(400).json({ error: 'missing_counts' });
    db.transaction(() => {
      let shortage = 0, surplus = 0;
      for (const l of lines) {
        const d = l.counted_qty - l.system_qty;
        if (d < 0) shortage += -d * l.unit_cost_toman; else surplus += d * l.unit_cost_toman;
        if (d) move(db, { itemId: l.item_id, type: 'audit', qtyDelta: d, valueDelta: d * l.unit_cost_toman, reason: 'انبارگردانی', ref: `stocktake:${st.id}`, userId: req.user.id });
      }
      db.prepare("UPDATE stocktakes SET status='closed', closed_at=CURRENT_TIMESTAMP WHERE id=?").run(st.id);
      posting.stocktake(db, st.id, shortage, surplus, req.user.id);
    })();
    audit(req.user, 'inventory.stocktake.close', String(st.id));
    res.json(takeView(st.id));
  });
  return r;
}
module.exports = { inventoryRouter };
