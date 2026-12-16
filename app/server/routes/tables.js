const express = require('express');
const MGMT = ['admin', 'manager']; // management tier: owner + manager
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const qrcode = require('qrcode-generator');
const { str, normalizeMobile } = require('../util');
const { recalcTable, idOf } = require('../lib');
const R = require('../reservations');

const SHAPES = ['square', 'round', 'rect'];
const COLOR = /^#[0-9a-fA-F]{6}$/;
const lanIp = () => Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address;

const IMG = [['png', 'image/png', (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))], ['jpg', 'image/jpeg', (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['webp', 'image/webp', (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP']];
function tablesRouter(db, audit, clock = Date.now, uploadDir = path.join(__dirname, '../../../data/uploads')) {
  const r = express.Router();
  const get = (id) => db.prepare('SELECT * FROM tables WHERE id=?').get(id);
  const zoneName = db.prepare('SELECT name, color, kind, has_tables FROM zones WHERE id=?');

  // Effective state: orders drive occupied/awaiting_settle; otherwise a booked reservation inside its hold window shows as reserved.
  const decorate = (t, now) => {
    const inv = db.prepare("SELECT id, opened_at FROM invoices WHERE table_id=? AND status='open'").get(t.id);
    const st = inv ? db.prepare("SELECT SUM(status='delivered') d, SUM(status IN ('new','preparing','ready')) p FROM invoice_items WHERE invoice_id=?").get(inv.id) : null;
    const hold = inv ? null : R.holding(db, t.id, now);
    const next = inv ? null : db.prepare("SELECT id, customer_name, start_at, party_size FROM reservations WHERE table_id=? AND status='booked' AND start_ts > ? ORDER BY start_ts LIMIT 1").get(t.id, now);
    const z = t.zone_id ? zoneName.get(t.zone_id) : null;
    const calls = db.prepare("SELECT kind FROM table_calls WHERE table_id=? AND handled_at IS NULL").all(t.id).map((c) => c.kind);
    let status = t.status; if (!inv && hold && status === 'free') status = 'reserved';
    return { ...t, status, zone_name: z?.name ?? null, zone_color: z?.color ?? null, zone_kind: z?.kind ?? 'hall', zone_has_tables: z ? !!z.has_tables : true, unsettled: !!inv, invoice_number: inv?.id ?? null, new_order: !!(st && st.d > 0 && st.p > 0),
      seated_minutes: inv ? Math.max(0, Math.round((now - new Date(inv.opened_at.replace(' ', 'T') + 'Z').getTime()) / 60000)) : null,
      reservation: hold ? { id: hold.id, customer_name: hold.customer_name, start_at: hold.start_at, party_size: hold.party_size, mobile: hold.mobile } : null, next_reservation: next || null, calls };
  };
  const list = (where = '', ...p) => { const now = clock(); R.sweep(db, now); return db.prepare(`SELECT * FROM tables WHERE active=1 ${where} ORDER BY zone_id, id`).all(...p).map((t) => decorate(t, now)); };
  const admin = (req, res, next) => (MGMT.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));
  const manage = (req, res, next) => (['admin', 'manager'].includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));

  // ---- zones ----
  r.get('/zones', (req, res) => res.json(db.prepare('SELECT z.*, (SELECT COUNT(*) FROM tables t WHERE t.zone_id=z.id AND t.active=1) tables, (SELECT COALESCE(SUM(seats),0) FROM tables t WHERE t.zone_id=z.id AND t.active=1) seats FROM zones z WHERE z.active=1 ORDER BY z.sort, z.id').all()));
  r.post('/zones', admin, (req, res) => {
    const name = str(req.body?.name, 40), color = COLOR.test(req.body?.color || '') ? req.body.color : '#6c5ce7';
    const kind = req.body?.kind === 'gazebo' ? 'gazebo' : 'hall', hasTables = req.body?.has_tables === false ? 0 : 1;
    if (!name) return res.status(400).json({ error: 'invalid' });
    if (db.prepare('SELECT 1 FROM zones WHERE name=?').get(name)) return res.status(409).json({ error: 'exists' });
    const id = db.prepare('INSERT INTO zones(name, color, sort, kind, has_tables) VALUES (?,?,(SELECT COALESCE(MAX(sort),0)+1 FROM zones),?,?)').run(name, color, kind, hasTables).lastInsertRowid;
    audit(req.user, 'zone.create', String(id)); res.status(201).json(db.prepare('SELECT * FROM zones WHERE id=?').get(id));
  });
  r.put('/zones/:id', admin, (req, res) => {
    const z = db.prepare('SELECT * FROM zones WHERE id=?').get(req.params.id); if (!z) return res.status(404).json({ error: 'not_found' });
    const name = req.body?.name == null ? z.name : str(req.body.name, 40), color = req.body?.color == null ? z.color : req.body.color;
    if (!name || !COLOR.test(color)) return res.status(400).json({ error: 'invalid' });
    if (db.prepare('SELECT 1 FROM zones WHERE name=? AND id!=?').get(name, z.id)) return res.status(409).json({ error: 'exists' });
    const kind = ['hall', 'gazebo'].includes(req.body?.kind) ? req.body.kind : z.kind, hasTables = typeof req.body?.has_tables === 'boolean' ? (req.body.has_tables ? 1 : 0) : z.has_tables;
    db.prepare('UPDATE zones SET name=?, color=?, kind=?, has_tables=? WHERE id=?').run(name, color, kind, hasTables, z.id); res.json(db.prepare('SELECT * FROM zones WHERE id=?').get(z.id));
  });
  r.delete('/zones/:id', admin, (req, res) => {
    const z = db.prepare('SELECT * FROM zones WHERE id=?').get(req.params.id); if (!z) return res.status(404).json({ error: 'not_found' });
    if (db.prepare('SELECT 1 FROM tables WHERE zone_id=? AND active=1').get(z.id)) return res.status(409).json({ error: 'zone_not_empty' });
    db.prepare('UPDATE zones SET active=0, name=name||\'#\'||id WHERE id=?').run(z.id); res.json({ ok: true });
  });

  // Per-zone floor-plan image (the map of that location). Type AND magic bytes must agree.
  r.post('/zones/:id/map', admin, express.raw({ type: IMG.map((m) => m[1]), limit: '4mb' }), (req, res) => {
    const z = db.prepare('SELECT * FROM zones WHERE id=? AND active=1').get(req.params.id); if (!z) return res.status(404).json({ error: 'not_found' });
    const b = req.body, kind = Buffer.isBuffer(b) && IMG.find((m) => m[1] === req.headers['content-type'] && m[2](b));
    if (!kind) return res.status(415).json({ error: 'unsupported_image' });
    fs.mkdirSync(uploadDir, { recursive: true });
    const file = `map-${crypto.randomBytes(10).toString('hex')}.${kind[0]}`; fs.writeFileSync(path.join(uploadDir, file), b);
    if (z.map_image) fs.unlink(path.join(uploadDir, path.basename(z.map_image)), () => {});
    db.prepare('UPDATE zones SET map_image=? WHERE id=?').run('/uploads/' + file, z.id); audit(req.user, 'zone.map', String(z.id)); res.json({ map_image: '/uploads/' + file });
  });
  r.delete('/zones/:id/map', admin, (req, res) => {
    const z = db.prepare('SELECT * FROM zones WHERE id=?').get(req.params.id); if (!z) return res.status(404).json({ error: 'not_found' });
    if (z.map_image) fs.unlink(path.join(uploadDir, path.basename(z.map_image)), () => {});
    db.prepare('UPDATE zones SET map_image=NULL WHERE id=?').run(z.id); res.json({ ok: true });
  });

  // ---- tables ----
  r.get('/', (req, res) => {
    const st = req.query.status; const rows = list();
    res.json(st ? rows.filter((t) => t.status === st) : rows);
  });
  r.get('/summary', (req, res) => {
    const rows = list(), out = {};
    for (const t of rows) { const k = t.zone_name || '—'; const o = (out[k] ||= { zone_id: t.zone_id, color: t.zone_color, tables: 0, seats: 0, free: 0, reserved: 0, occupied: 0, awaiting_settle: 0, seated_guests: 0 }); o.tables++; o.seats += t.seats; o[t.status]++; if (t.status === 'occupied' || t.status === 'awaiting_settle') o.seated_guests += t.seats; }
    res.json(out);
  });
  const fields = (b, cur = {}) => {
    const name = b.name == null ? cur.name : str(b.name, 60), seats = b.seats == null ? cur.seats ?? 4 : Number(b.seats);
    const zone = b.zone_id === undefined ? cur.zone_id ?? null : b.zone_id === null ? null : idOf(b.zone_id), shape = b.shape ?? cur.shape ?? 'square';
    const sub = b.sub_tables == null ? cur.sub_tables ?? 0 : Number(b.sub_tables);
    if (!name || !Number.isInteger(seats) || seats < 1 || seats > 50 || !SHAPES.includes(shape) || !Number.isInteger(sub) || sub < 0 || sub > 50) return null;
    if (zone !== null && !db.prepare('SELECT 1 FROM zones WHERE id=? AND active=1').get(zone)) return null;
    return { name, seats, zone, shape, sub };
  };
  r.post('/', admin, (req, res) => {
    const f = fields(req.body || {}, { zone_id: db.prepare('SELECT id FROM zones WHERE active=1 ORDER BY sort LIMIT 1').get()?.id ?? null });
    if (!f) return res.status(400).json({ error: 'invalid' });
    // ponytail: random unguessable code in QR URL; rotate via POST /:id/rotate-qr
    const id = db.prepare('INSERT INTO tables(name, code, zone_id, seats, shape, sub_tables) VALUES (?,?,?,?,?,?)').run(f.name, crypto.randomBytes(6).toString('hex'), f.zone, f.seats, f.shape, f.sub).lastInsertRowid;
    audit(req.user, 'table.create', String(id)); res.status(201).json(decorate(get(id), clock()));
  });
  r.put('/layout', admin, (req, res) => {
    const items = req.body?.tables; if (!Array.isArray(items) || items.length > 500) return res.status(400).json({ error: 'invalid' });
    const upd = db.prepare('UPDATE tables SET pos_x=?, pos_y=? WHERE id=? AND active=1');
    db.transaction(() => items.forEach((t) => { const x = Number(t?.x), y = Number(t?.y); if (Number.isInteger(t?.id) && x >= 0 && x <= 100 && y >= 0 && y <= 100) upd.run(x, y, t.id); }))();
    res.json({ ok: true });
  });
  r.put('/:id', admin, (req, res) => {
    const t = get(req.params.id); if (!t || !t.active) return res.status(404).json({ error: 'not_found' });
    const f = fields(req.body || {}, t); if (!f) return res.status(400).json({ error: 'invalid' });
    const used = db.prepare("SELECT COUNT(*) n FROM reservations WHERE table_id=? AND status='booked' AND party_size>?").get(t.id, f.seats).n;
    if (used) return res.status(409).json({ error: 'seats_below_reservation' });
    db.prepare('UPDATE tables SET name=?, zone_id=?, seats=?, shape=?, sub_tables=? WHERE id=?').run(f.name, f.zone, f.seats, f.shape, f.sub, t.id);
    audit(req.user, 'table.update', String(t.id)); res.json(decorate(get(t.id), clock()));
  });
  r.delete('/:id', admin, (req, res) => {
    const t = get(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    if (db.prepare("SELECT 1 FROM invoices WHERE table_id=? AND status='open'").get(t.id)) return res.status(409).json({ error: 'table_in_use' });
    db.transaction(() => { db.prepare("UPDATE tables SET active=0 WHERE id=?").run(t.id); db.prepare("UPDATE reservations SET status='cancelled' WHERE table_id=? AND status='booked'").run(t.id); })();
    audit(req.user, 'table.delete', String(t.id)); res.json({ ok: true });
  });
  r.post('/:id/rotate-qr', admin, (req, res) => {
    const t = get(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    db.prepare('UPDATE tables SET code=? WHERE id=?').run(crypto.randomBytes(6).toString('hex'), t.id); audit(req.user, 'table.qr.rotate', String(t.id)); res.json(get(t.id));
  });
  // Two channel addresses for the SAME logical table: the LAN server (works with no internet) and the
  // public host (works outside the LAN). Both carry the table's own unguessable code.
  const publicBase = () => String(db.prepare("SELECT value FROM settings WHERE key='public_base'").get()?.value || '').replace(/\/+$/, '');
  const localBase = (req) => {
    const host = String(req.headers.host || ''), loop = /^(127\.|localhost|\[::1\])/.test(host);
    return loop ? `http://${lanIp() || host.split(':')[0]}:${req.socket.localPort}` : `http://${host}`;
  };
  const qrFor = (t, req) => {
    const local = `${localBase(req)}/m/${t.code}`, pub = publicBase() ? `${publicBase()}/m/${t.code}` : null;
    return { local, online: pub, url: req.query.channel === 'online' && pub ? pub : local };
  };
  // Printable sheet for every active table, one channel at a time. Returned as HTML (inline SVG QRs) so the
  // browser paginates it and the panel can open it from a blob URL without putting a token in a link.
  r.get('/qr-sheet', admin, (req, res) => {
    const channel = req.query.channel === 'online' ? 'online' : 'local';
    const rows = db.prepare('SELECT t.*, z.name AS zone_name, z.sort AS zone_sort FROM tables t LEFT JOIN zones z ON z.id=t.zone_id WHERE t.active=1 ORDER BY COALESCE(z.sort,999), t.id').all();
    const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const qrOf = (url) => {
      const q = qrcode(0, 'M'); q.addData(url); q.make();
      let d = '';
      for (let r = 0; r < q.getModuleCount(); r++) for (let c = 0; c < q.getModuleCount(); c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      const n = q.getModuleCount();
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" width="620" height="620"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
      return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
    };
    const pub = publicBase();
    const host = (u) => String(u).replace(/^https?:\/\//i, '');
    const cells = rows.map((t) => {
      const { url } = qrFor(t, { query: { channel }, headers: req.headers, socket: req.socket });
      return `<figure><img src="${qrOf(url)}" alt="${esc(t.name)}"><figcaption><b>${esc(t.name)}</b><span>${esc(t.zone_name || 'بدون بخش')}</span><code dir="ltr">${esc(host(url))}</code></figcaption></figure>`;
    }).join('');
    const html = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><title>QR میزها — ${channel === 'online' ? 'آنلاین' : 'محلی'}</title>
<style>
@page{size:A4;margin:12mm}
body{font-family:"Vazirmatn","Segoe UI",Tahoma,sans-serif;margin:0;color:#111;background:#fff}
header{padding:0 0 8px;border-bottom:2px solid #111;margin-bottom:12px}
h1{font-size:16pt;margin:0 0 4px}p{margin:0;font-size:9pt;color:#555}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8mm}
figure{margin:0;border:1px solid #ccc;border-radius:6px;padding:4mm;text-align:center;break-inside:avoid;page-break-inside:avoid}
figure img{width:100%;max-width:46mm;height:auto;display:block;margin:0 auto 2mm}
figcaption{display:flex;flex-direction:column;gap:1mm;font-size:9pt}
figcaption b{font-size:11pt}figcaption span{color:#666;font-size:8pt}
figcaption code{font-size:7.5pt;color:#333;word-break:break-all}
</style>
<header><h1>QR میزها — کانال ${channel === 'online' ? 'آنلاین' : 'محلی'}</h1>
<p>${channel === 'online' ? (pub ? 'آدرس عمومی: ' + esc(host(pub)) : 'آدرس عمومی تنظیم نشده است') : 'آدرس شبکه محلی رستوران'} — ${rows.length} میز فعال</p></header>
<div class="grid">${cells || '<p>میز فعالی ثبت نشده است.</p>'}</div></html>`;
    res.type('text/html').send(html);
  });

  r.get('/:id/qr.svg', (req, res) => {
    const t = get(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    const { url } = qrFor(t, req);
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    res.type('image/svg+xml').set('X-QR-URL', encodeURI(url)).send(q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }));
  });
  r.get('/:id/qr-url', (req, res) => {
    const t = get(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    res.json(qrFor(t, req));
  });
  // Move a running invoice (guests changed table). Target must be free of open invoice.
  r.post('/:id/move', manage_or_cashier, (req, res) => {
    const from = get(req.params.id), to = get(idOf(req.body?.to_table_id));
    if (!from || !to || !to.active || from.id === to.id) return res.status(400).json({ error: 'invalid' });
    const inv = db.prepare("SELECT id FROM invoices WHERE table_id=? AND status='open'").get(from.id);
    if (!inv) return res.status(409).json({ error: 'no_open_invoice' });
    if (db.prepare("SELECT 1 FROM invoices WHERE table_id=? AND status='open'").get(to.id)) return res.status(409).json({ error: 'table_in_use' });
    if (R.holding(db, to.id, clock())) return res.status(409).json({ error: 'table_reserved' });
    db.transaction(() => { db.prepare('UPDATE invoices SET table_id=? WHERE id=?').run(to.id, inv.id); recalcTable(db, from.id); recalcTable(db, to.id); })();
    audit(req.user, 'table.move', String(inv.id), { from: from.id, to: to.id }); res.json({ ok: true, invoice_number: inv.id });
  });
  function manage_or_cashier(req, res, next) { return ['admin', 'manager', 'cashier'].includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }); }

  // Only free/reserved are manual. occupied/awaiting_settle are driven by orders/settlement.
  r.put('/:id/status', (req, res) => {
    const t = get(req.params.id);
    if (!t) return res.status(404).json({ error: 'not_found' });
    const { status, reserved_at } = req.body || {};
    if (!['free', 'reserved'].includes(status)) return res.status(400).json({ error: 'invalid_status' });
    if (t.status === 'occupied' || t.status === 'awaiting_settle') return res.status(409).json({ error: 'table_in_use' });
    if (status === 'reserved' && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(reserved_at || '')) return res.status(400).json({ error: 'reserved_at_required' });
    db.prepare('UPDATE tables SET status=?, reserved_at=? WHERE id=?').run(status, status === 'reserved' ? reserved_at : null, t.id);
    if (status === 'free') db.prepare("UPDATE reservations SET status='cancelled' WHERE table_id=? AND status='booked' AND start_ts - ? <= ? AND start_ts + ? >= ?").run(t.id, R.config(db).lead_min * R.MIN, clock(), R.config(db).grace_min * R.MIN, clock());
    audit(req.user, 'table.status', String(t.id), { status });
    res.json(decorate(get(t.id), clock()));
  });

  // ---- waiter / bill calls (raised by the customer's QR page, cleared by staff) ----
  r.get('/calls/pending', (req, res) => res.json(db.prepare("SELECT c.id, c.kind, c.created_at, CASE WHEN z.name IS NULL THEN t.name ELSE t.name || ' — ' || z.name END table_name, t.id table_id FROM table_calls c JOIN tables t ON t.id=c.table_id LEFT JOIN zones z ON z.id=t.zone_id WHERE c.handled_at IS NULL ORDER BY c.id").all()));
  r.post('/calls/:id/handle', (req, res) => {
    const n = db.prepare("UPDATE table_calls SET handled_at=CURRENT_TIMESTAMP, handled_by=? WHERE id=? AND handled_at IS NULL").run(req.user.id, req.params.id).changes;
    res.status(n ? 200 : 404).json(n ? { ok: true } : { error: 'not_found' });
  });
  return r;
}
module.exports = { tablesRouter, SHAPES };
