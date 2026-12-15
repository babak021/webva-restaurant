const express = require('express');
const MGMT = ['admin', 'manager']; // management tier: owner + manager
const { addOrder, recalcTable } = require('../lib');
const { STATIONS } = require('../util');

const NEXT = { new: 'preparing', preparing: 'ready', ready: 'delivered' };

function ordersRouter(db, audit, printing) {
  const r = express.Router();
  const notStation = (req, res, next) => (req.user.role === 'station' ? res.status(403).json({ error: 'forbidden' }) : next());

  r.post('/', notStation, (req, res) => {
    const out = addOrder(db, { tableId: req.body?.table_id, items: req.body?.items, source: 'staff' });
    if (out.code >= 400) return res.status(out.code).json({ error: out.error });
    printing.dispatch(out.invoice_id, out.item_ids, 'staff');
    audit(req.user, 'order.create', String(out.invoice_id));
    res.status(201).json({ invoice_id: out.invoice_id, invoice_number: out.invoice_number, item_ids: out.item_ids });
  });

  // Waiter app: everything ready to be carried out, grouped by the client. No money fields.
  r.get('/waiter', notStation, (req, res) => res.json(db.prepare(`SELECT ii.id, ii.invoice_id invoice_number, t.id table_id, t.name table_name, z.name zone_name, ii.name, ii.qty, ii.station, ii.created_at
    FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id JOIN tables t ON t.id=i.table_id LEFT JOIN zones z ON z.id=t.zone_id
    WHERE i.status='open' AND ii.status='ready' ORDER BY ii.id`).all()));
  r.get('/summary', (req, res) => {
    const rows = db.prepare("SELECT ii.station, ii.status, COUNT(*) n FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE i.status='open' AND ii.status IN ('new','preparing','ready') GROUP BY ii.station, ii.status").all();
    const out = Object.fromEntries(STATIONS.map((s) => [s, { new: 0, preparing: 0, ready: 0 }]));
    rows.forEach((x) => { out[x.station][x.status] = x.n; });
    if (req.user.role === 'station') return res.json({ [req.user.station]: out[req.user.station] });
    res.json(out);
  });
  // Station screen: only own station, never any money field.
  r.get('/station/:station', (req, res) => {
    const s = req.params.station;
    if (!STATIONS.includes(s)) return res.status(400).json({ error: 'invalid_station' });
    if (req.user.role === 'station' && req.user.station !== s) return res.status(403).json({ error: 'forbidden' });
    const rows = db.prepare(`SELECT ii.id, ii.invoice_id AS invoice_number, t.name AS table_name, z.name AS zone_name, ii.name, ii.qty, ii.status, ii.note, ii.round_no, ii.created_at
      FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id JOIN tables t ON t.id=i.table_id LEFT JOIN zones z ON z.id=t.zone_id
      WHERE i.status='open' AND ii.station=? AND ii.status IN ('new','preparing','ready') ORDER BY ii.id`).all(s);
    res.json(rows);
  });

  // Recently delivered (last 24h) for this section: the board shows them as a log. No money fields.
  r.get('/station/:station/delivered', (req, res) => {
    const s = req.params.station;
    if (!STATIONS.includes(s)) return res.status(400).json({ error: 'invalid_station' });
    if (req.user.role === 'station' && req.user.station !== s) return res.status(403).json({ error: 'forbidden' });
    res.json(db.prepare(`SELECT ii.invoice_id invoice_number, t.name table_name, z.name zone_name, ii.name, ii.qty, ii.delivered_at
      FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id JOIN tables t ON t.id=i.table_id LEFT JOIN zones z ON z.id=t.zone_id
      WHERE ii.station=? AND ii.status='delivered' AND ii.delivered_at > datetime('now','-1 day') ORDER BY ii.delivered_at DESC, ii.id DESC LIMIT 80`).all(s));
  });

  // ---- Printer management (admin) and reprint ----
  const mgmt = (req, res, next) => (MGMT.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));
  const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 502).json({ error: e.status ? e.message : 'printer_unreachable' }); } };
  const devOut = (p) => ({ id: p.id, name: p.name, station: p.station, title: printing.STATION_TITLE[p.station], ip: p.ip, port: p.port, width_dots: p.width_dots, enabled: !!p.enabled });
  const devIn = (b) => { const name = String(b.name || '').trim().slice(0, 40), ip = String(b.ip || '').trim(), port = Number(b.port ?? 9100), w = Number(b.width_dots ?? 576);
    return name && STATIONS.includes(b.station) && Number.isInteger(port) && printing.validTarget(ip, port) && [384, 576].includes(w) ? { name, station: b.station, ip, port, w, en: b.enabled === false ? 0 : 1 } : null; };
  r.get('/print/printers', mgmt, (req, res) => res.json({ local_ips: printing.localIps(), stations: STATIONS.map((s) => ({ station: s, title: printing.STATION_TITLE[s] })), printers: printing.devices().map(devOut) }));
  r.post('/print/printers', mgmt, (req, res) => {
    const v = devIn(req.body || {}); if (!v) return res.status(400).json({ error: 'invalid' });
    const id = db.prepare('INSERT INTO printer_devices(name, station, ip, port, width_dots, enabled) VALUES (?,?,?,?,?,?)').run(v.name, v.station, v.ip, v.port, v.w, v.en).lastInsertRowid;
    audit(req.user, 'printer.add', String(id), { ip: v.ip, station: v.station }); res.status(201).json(devOut(db.prepare('SELECT * FROM printer_devices WHERE id=?').get(id)));
  });
  r.put('/print/printers/:id', mgmt, (req, res) => {
    const p = db.prepare('SELECT * FROM printer_devices WHERE id=?').get(req.params.id); if (!p) return res.status(404).json({ error: 'not_found' });
    const v = devIn({ ...p, enabled: !!p.enabled, ...(req.body || {}) }); if (!v) return res.status(400).json({ error: 'invalid' });
    db.prepare('UPDATE printer_devices SET name=?, station=?, ip=?, port=?, width_dots=?, enabled=? WHERE id=?').run(v.name, v.station, v.ip, v.port, v.w, v.en, p.id);
    audit(req.user, 'printer.set', String(p.id), { ip: v.ip }); res.json(devOut(db.prepare('SELECT * FROM printer_devices WHERE id=?').get(p.id)));
  });
  r.delete('/print/printers/:id', mgmt, (req, res) => {
    const n = db.prepare('DELETE FROM printer_devices WHERE id=?').run(req.params.id).changes; if (!n) return res.status(404).json({ error: 'not_found' });
    audit(req.user, 'printer.delete', String(req.params.id)); res.json({ ok: true });
  });
  r.post('/print/scan', mgmt, wrap(async (req, res) => res.json({ found: await printing.scan() })));
  r.post('/print/test/:id', mgmt, wrap(async (req, res) => { await printing.testPrint(Number(req.params.id)); res.json({ ok: true }); }));
  r.post('/print/identify', mgmt, wrap(async (req, res) => { await printing.identify(String(req.body?.ip || ''), Number(req.body?.port || 9100)); res.json({ ok: true }); }));
  r.get('/print/jobs', (req, res) => res.json(db.prepare("SELECT id, station, invoice_id, status, error, attempts, created_at FROM print_jobs ORDER BY id DESC LIMIT 50").all()
    .filter((j) => req.user.role !== 'station' || j.station === req.user.station)));
  r.post('/print/jobs/:id/retry', wrap(async (req, res) => {
    const j = db.prepare('SELECT station FROM print_jobs WHERE id=?').get(req.params.id);
    if (!j) return res.status(404).json({ error: 'not_found' });
    if (req.user.role === 'station' && req.user.station !== j.station) return res.status(403).json({ error: 'forbidden' });
    await printing.deliver(Number(req.params.id));
    res.json(db.prepare('SELECT id, status, error FROM print_jobs WHERE id=?').get(req.params.id));
  }));

  // Support work for this section: raw materials the section must prepare for items that belong to ANOTHER section (e.g. bar prepares mint syrup for a kitchen dish).
  r.get('/station/:station/support', (req, res) => {
    const s = req.params.station;
    if (!STATIONS.includes(s)) return res.status(400).json({ error: 'invalid_station' });
    if (req.user.role === 'station' && req.user.station !== s) return res.status(403).json({ error: 'forbidden' });
    res.json(db.prepare(`SELECT ii.invoice_id invoice_number, t.name table_name, z.name zone_name, ii.name item_name, ii.qty item_qty, si.name ingredient, r.qty * ii.qty need, si.unit, ii.station from_station
      FROM recipes r JOIN invoice_items ii ON ii.menu_item_id=r.menu_item_id JOIN invoices i ON i.id=ii.invoice_id JOIN tables t ON t.id=i.table_id LEFT JOIN zones z ON z.id=t.zone_id JOIN inventory_items si ON si.id=r.item_id
      WHERE i.status='open' AND ii.status IN ('new','preparing') AND r.station=? AND ii.station!=? ORDER BY ii.id`).all(s, s));
  });
  r.put('/items/:id/status', (req, res) => {
    const it = db.prepare('SELECT ii.*, i.table_id, i.status inv_status FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE ii.id=?').get(req.params.id);
    if (!it) return res.status(404).json({ error: 'not_found' });
    if (req.user.role === 'station' && req.user.station !== it.station) return res.status(403).json({ error: 'forbidden' });
    const to = req.body?.status;
    if (req.user.scope === 'waiter' && to !== 'delivered') return res.status(403).json({ error: 'forbidden' });
    // management may also remove an already delivered line from an open bill (wrong item rung up); kitchen flow unchanged
    const mgmtFix = to === 'cancelled' && it.status === 'delivered' && MGMT.includes(req.user.role);
    const ok = it.inv_status === 'open' && (NEXT[it.status] === to || (to === 'cancelled' && NEXT[it.status] && req.user.role !== 'station') || mgmtFix);
    if (!['preparing', 'ready', 'delivered', 'cancelled'].includes(to)) return res.status(400).json({ error: 'invalid_status' });
    if (!ok) return res.status(409).json({ error: 'invalid_transition' });
    db.transaction(() => { db.prepare("UPDATE invoice_items SET status=?, delivered_at=CASE WHEN ?='delivered' THEN CURRENT_TIMESTAMP ELSE delivered_at END WHERE id=?").run(to, to, it.id); recalcTable(db, it.table_id); })();
    if (to === 'cancelled') audit(req.user, 'order.item.cancel', String(it.id));
    res.json({ id: it.id, status: to });
  });
  return r;
}
module.exports = { ordersRouter };
