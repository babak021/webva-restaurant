// LAN thermal printing: one ESC/POS network printer (TCP 9100) per prep station. Orders (staff or QR) auto-print a station ticket
// carrying the invoice number; the cashier copy is the invoice itself on the POS board. Printing never blocks or fails an order.
const net = require('node:net');
const os = require('node:os');

const STATION_TITLE = { kitchen: 'آشپزخانه', bar: 'بار', jigar: 'جگرسرا', hookah: 'قلیان‌سرا' };
const SRC_TITLE = { qr: 'سفارش QR مشتری', staff: 'سفارش صندوق/گارسون' };
// SSRF guard: tickets only go to loopback or private LAN addresses.
function validTarget(ip, port) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip));
  if (!m) return false;
  const o = m.slice(1).map(Number);
  if (o.some((x) => x > 255) || !Number.isInteger(port) || port < 1 || port > 65535) return false;
  return o[0] === 10 || o[0] === 127 || (o[0] === 192 && o[1] === 168) || (o[0] === 172 && o[1] >= 16 && o[1] <= 31);
}

// Plain-text ESC/POS (ASCII only). Used when no rasterizer is available; Persian needs the Electron rasterizer (bitmap) to render correctly.
function textTicket(t) {
  const L = (s) => Buffer.from(s + '\n', 'latin1');
  const asc = (s) => String(s).replace(/[^\x20-\x7e]/g, '?');
  return Buffer.concat([Buffer.from([0x1b, 0x40, 0x1b, 0x61, 1, 0x1d, 0x21, 0x11]), L(asc(t.station).toUpperCase()), Buffer.from([0x1d, 0x21, 0]), L('INVOICE #' + t.invoice_number), L('TABLE: ' + asc(t.table_id)),
    Buffer.from([0x1b, 0x61, 0]), L('-'.repeat(32)), ...t.items.map((i) => L(`${i.qty} x item#${i.menu_item_id}`)), L('-'.repeat(32)), Buffer.from([0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00])]);
}

// 1-bit raster (GS v 0) from a BGRA bitmap; transparent/light pixels = paper. Chunked so cheap printers don't overflow their buffer.
function bitmapToEscpos(bgra, w, h) {
  const wb = Math.ceil(w / 8), out = [Buffer.from([0x1b, 0x40])];
  for (let y0 = 0; y0 < h; y0 += 128) {
    const rows = Math.min(128, h - y0), data = Buffer.alloc(wb * rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < w; x++) {
      const i = ((y0 + y) * w + x) * 4, a = bgra[i + 3];
      if (a > 127 && (bgra[i] * 0.114 + bgra[i + 1] * 0.587 + bgra[i + 2] * 0.299) < 140) data[y * wb + (x >> 3)] |= 0x80 >> (x & 7);
    }
    out.push(Buffer.from([0x1d, 0x76, 0x30, 0, wb & 255, wb >> 8, rows & 255, rows >> 8]), data);
  }
  out.push(Buffer.from([0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00]));
  return Buffer.concat(out);
}
const fa = (n) => Number(n).toLocaleString('fa-IR', { useGrouping: false });
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Station ticket page (Persian, RTL). Monochrome-safe: the station name is an inverted bar so sections are unmistakable on paper.
function ticketHtml(t, width, fontsCss) {
  const rows = t.items.map((i) => `<div class="r"><b>${fa(i.qty)} ×</b><span>${esc(i.name)}</span></div>${i.note ? `<div class="n">⚑ ${esc(i.note)}</div>` : ''}`).join('');
  return `<!doctype html><html dir="rtl"><head><meta charset="utf-8">${fontsCss ? `<link rel="stylesheet" href="${esc(fontsCss)}">` : ''}<style>
*{box-sizing:border-box}body{margin:0;width:${width}px;padding:8px;background:#fff;color:#000;font:22px/1.5 Vazirmatn,Tahoma,sans-serif}
.st{background:#000;color:#fff;text-align:center;font-size:40px;font-weight:900;padding:6px}.inv{text-align:center;font-size:46px;font-weight:900;margin:8px 0 0}
.tb{text-align:center;font-size:30px;font-weight:800}.m{text-align:center;font-size:18px}hr{border:0;border-top:3px dashed #000;margin:8px 0}
.r{display:flex;gap:10px;font-size:28px;font-weight:800}.n{font-size:22px;margin-inline-start:30px}</style></head><body>
<div class="st">${esc(t.station_title || t.station)}</div><div class="inv">فاکتور ${fa(t.invoice_number)}</div><div class="tb">${esc(t.table_name)}</div>
<div class="m">${esc(t.source)}</div><div class="m">${esc(new Date(t.at).toLocaleString('fa-IR').replace('،', ' —'))}</div><hr>${rows}<hr></body></html>`;
}

function createPrinting(db, { rasterize = null, send = null, timeoutMs = 4000 } = {}) {
  const rawSend = send || ((ip, port, buf) => new Promise((resolve, reject) => {
    const s = net.connect({ host: ip, port, timeout: timeoutMs });
    s.once('connect', () => s.end(buf, resolve));
    s.once('timeout', () => { s.destroy(); reject(new Error('timeout')); });
    s.once('error', reject);
  }));
  const build = async (ticket, widthDots) => (rasterize ? rasterize(ticket, widthDots) : textTicket(ticket));
  const devices = () => db.prepare('SELECT * FROM printer_devices ORDER BY station, id').all();
  const printers = () => Object.fromEntries(db.prepare('SELECT * FROM printer_devices ORDER BY id').all().map((p) => [p.station, p]));

  async function deliver(jobId) {
    const j = db.prepare('SELECT * FROM print_jobs WHERE id=?').get(jobId);
    const devs = db.prepare('SELECT * FROM printer_devices WHERE station=? AND enabled=1 ORDER BY id').all(j.station);
    const upd = db.prepare('UPDATE print_jobs SET status=?, error=?, attempts=attempts+1 WHERE id=?');
    if (!devs.length) return upd.run('skipped', 'no_printer', jobId);
    const ticket = JSON.parse(j.ticket); let ok = 0, err = null;
    for (const p of devs) {
      if (!validTarget(p.ip, p.port)) { err = 'invalid_target'; continue; }
      try { await rawSend(p.ip, p.port, await build(ticket, p.width_dots)); ok++; } catch (e) { err = String(e.code || e.message).slice(0, 80); }
    }
    ok ? upd.run('sent', null, jobId) : upd.run('failed', err, jobId); // sent if at least one printer of the station got it
  }

  // Splits an order by station and prints one ticket per station that has a configured printer. Fire-and-forget.
  function dispatch(invoiceId, itemIds, source) {
    const rows = db.prepare(`SELECT ii.id, ii.menu_item_id, ii.name, ii.qty, ii.note, ii.station, CASE WHEN z.name IS NULL THEN t.name ELSE t.name || ' · ' || z.name END table_name, t.id table_id FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id JOIN tables t ON t.id=i.table_id LEFT JOIN zones z ON z.id=t.zone_id WHERE ii.id IN (${itemIds.map(() => '?').join(',')})`).all(...itemIds);
    const by = {};
    rows.forEach((r) => (by[r.station] ||= []).push(r));
    // Raw materials prepared by a different section than the dish's own: that section gets a support ticket too.
    const sup = db.prepare(`SELECT r.station, ii.name item_name, ii.qty item_qty, s.name ingredient, r.qty * ii.qty need, s.unit FROM recipes r JOIN invoice_items ii ON ii.menu_item_id=r.menu_item_id JOIN inventory_items s ON s.id=r.item_id
      WHERE ii.id IN (${itemIds.map(() => '?').join(',')}) AND r.station IS NOT NULL AND r.station!=ii.station`).all(...itemIds);
    sup.forEach((x) => { if (rows[0]) (by[x.station] ||= []).push({ menu_item_id: 0, name: `${x.ingredient} (${x.need} ${x.unit})`, qty: 1, note: `کمکی برای: ${x.item_name} ×${x.item_qty}`, table_name: rows[0].table_name, table_id: rows[0].table_id, support: true }); });
    const ids = Object.entries(by).map(([station, items]) => {
      const ticket = { station, station_title: STATION_TITLE[station], invoice_number: invoiceId, table_name: items[0].table_name, table_id: items[0].table_id, source: SRC_TITLE[source] || '', at: new Date().toISOString(),
        items: items.map((i) => ({ menu_item_id: i.menu_item_id, name: i.name, qty: i.qty, note: i.note })) };
      return db.prepare('INSERT INTO print_jobs(station, invoice_id, ticket, status) VALUES (?,?,?,?)').run(station, invoiceId, JSON.stringify(ticket), 'queued').lastInsertRowid;
    });
    setImmediate(() => ids.forEach((id) => deliver(id).catch(() => {})));
    return ids;
  }

  // Probes the local /24 subnet(s) (or the given hosts) for printers listening on the raw-print port.
  async function scan({ hosts, port = 9100, probeMs = 450 } = {}) {
    if (!hosts) {
      hosts = [];
      for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
        if (a.family !== 'IPv4' || a.internal) continue;
        const p = a.address.split('.'); for (let i = 1; i < 255; i++) hosts.push(`${p[0]}.${p[1]}.${p[2]}.${i}`);
      }
    }
    const probe = (ip) => new Promise((resolve) => { const s = net.connect({ host: ip, port, timeout: probeMs }); s.once('connect', () => { s.destroy(); resolve(ip); }); s.once('timeout', () => { s.destroy(); resolve(null); }); s.once('error', () => resolve(null)); });
    return (await Promise.all(hosts.filter((h) => validTarget(h, port)).map(probe))).filter(Boolean);
  }
  const localIps = () => Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);

  async function testPrint(id) {
    const p = db.prepare('SELECT * FROM printer_devices WHERE id=?').get(id), station = p?.station;
    if (!p?.ip || !validTarget(p.ip, p.port)) throw Object.assign(new Error('invalid_target'), { status: 400 });
    const t = { station, station_title: STATION_TITLE[station], invoice_number: 0, table_name: 'تست چاپ', table_id: 0, source: `چاپگر ${p.ip}`, at: new Date().toISOString(), items: [{ menu_item_id: 0, name: 'نمونه سفارش', qty: 1, note: null }] };
    await rawSend(p.ip, p.port, await build(t, p.width_dots));
  }
  async function identify(ip, port = 9100) {
    if (!validTarget(ip, port)) throw Object.assign(new Error('invalid_target'), { status: 400 });
    const t = { station: 'ID', station_title: 'شناسایی چاپگر', invoice_number: 0, table_name: ip, table_id: 0, source: 'این چاپگر را به یک بخش اختصاص دهید', at: new Date().toISOString(), items: [] };
    await rawSend(ip, port, await build(t, 576));
  }
  return { dispatch, deliver, scan, localIps, testPrint, identify, printers, devices, validTarget, STATION_TITLE };
}
module.exports = { createPrinting, validTarget, STATION_TITLE, bitmapToEscpos, ticketHtml };
