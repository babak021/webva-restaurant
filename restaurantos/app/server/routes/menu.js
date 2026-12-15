const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseToman, STATIONS, str } = require('../util');
const { isEffective } = require('../modules');
const { portions } = require('../stock');
const { idOf } = require('../lib');

const MAGIC = [
  ['png', 'image/png', (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  ['jpg', 'image/jpeg', (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['webp', 'image/webp', (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'],
];
// Starter structure for a new restaurant (main category -> sub groups, default production station).
const DEFAULT_MENU = [
  { name: 'غذا', station: 'kitchen', subs: ['ایرانی', 'فرنگی'] }, { name: 'پیش غذا', station: 'kitchen', subs: [] },
  { name: 'دسر', station: 'kitchen', subs: [] }, { name: 'جگرسرا', station: 'jigar', subs: [] },
  { name: 'نوشیدنی', station: 'bar', subs: ['گرم', 'سرد'] }, { name: 'قلیان‌سرا', station: 'hookah', subs: [] }, // drinks come after all food groups
];
function seedDefaultMenu(db) {
  if (db.prepare('SELECT 1 FROM menu_categories LIMIT 1').get()) return false;
  const ins = db.prepare('INSERT INTO menu_categories(name, parent_id, sort, default_station) VALUES (?,?,?,?)');
  db.transaction(() => DEFAULT_MENU.forEach((m, i) => { const id = ins.run(m.name, null, i + 1, m.station).lastInsertRowid; m.subs.forEach((s, k) => ins.run(s, id, k + 1, m.station)); }))();
  return true;
}

// Staff view: full detail + live stock intelligence. Public view: only what a customer may see (no station, no cost, no stock numbers).
function buildTree(db, publicView) {
  const cats = db.prepare(`SELECT * FROM menu_categories WHERE deleted=0 ${publicView ? 'AND active=1' : ''} ORDER BY sort, id`).all();
  const items = db.prepare(`SELECT * FROM menu_items WHERE deleted=0 ${publicView ? 'AND active=1' : ''} ORDER BY sort, id`).all();
  const inv = isEffective(db, 'inventory');
  const cost = inv ? db.prepare('SELECT r.menu_item_id id, SUM(r.qty * CASE WHEN s.qty > 0 THEN s.value_toman * 1.0 / s.qty ELSE 0 END) c, COUNT(*) n FROM recipes r JOIN inventory_items s ON s.id=r.item_id GROUP BY r.menu_item_id').all() : [];
  const costOf = new Map(cost.map((x) => [x.id, x]));
  const low = inv ? new Set(db.prepare('SELECT DISTINCT r.menu_item_id id FROM recipes r JOIN inventory_items s ON s.id=r.item_id WHERE s.active=1 AND s.qty <= s.min_qty').all().map((x) => x.id)) : new Set();
  const itemOut = (i) => {
    if (publicView) {
      const p = inv ? portions(db, i.id) : null;
      return { id: i.id, name: i.name, description: i.description, price_toman: String(i.price_toman), image: i.image, popular: !!i.popular, prep_min: i.prep_min, sold_out: p === 0 };
    }
    const p = inv ? portions(db, i.id) : null, c = costOf.get(i.id);
    return { ...i, price_toman: String(i.price_toman), active: !!i.active, popular: !!i.popular, available_portions: p, sold_out: p === 0, low_stock: low.has(i.id), ingredient_count: c?.n ?? 0,
      cost_toman: c ? String(Math.round(c.c)) : null, margin_toman: c ? String(i.price_toman - Math.round(c.c)) : null };
  };
  const node = (c) => ({
    id: c.id, name: c.name, ...(publicView ? {} : { sort: c.sort, active: !!c.active, parent_id: c.parent_id, default_station: c.default_station }),
    children: cats.filter((x) => x.parent_id === c.id).map(node), items: items.filter((i) => i.category_id === c.id).map(itemOut),
  });
  return cats.filter((c) => c.parent_id === null || !cats.some((x) => x.id === c.parent_id)).map(node);
}

// Station a new item defaults to: nearest ancestor category with a default_station.
function stationFromCategory(db, catId) {
  for (let id = catId, n = 0; id && n < 8; n++) { const c = db.prepare('SELECT parent_id, default_station FROM menu_categories WHERE id=?').get(id); if (!c) return null; if (c.default_station) return c.default_station; id = c.parent_id; }
  return null;
}

// Customer-menu look lives in the central theme engine (../themes.js): same whitelist for presets, editors and imports.
const { cleanTheme, getTheme } = require('../themes');

function menuRouter(db, uploadDir, audit) {
  const r = express.Router();
  // Only the super admin and the manager may change the menu; everyone else with menu access is read-only.
  const editor = (req, res, next) => (['admin', 'manager'].includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));
  const cat = (id) => db.prepare('SELECT * FROM menu_categories WHERE id=? AND deleted=0').get(id);
  const item = (id) => db.prepare('SELECT * FROM menu_items WHERE id=? AND deleted=0').get(id);
  const one = (id) => buildTreeItem(id);
  const buildTreeItem = (id) => { const walk = (ns) => { for (const n of ns) { const f = n.items.find((x) => x.id === Number(id)); if (f) return f; const d = walk(n.children); if (d) return d; } return null; }; return walk(buildTree(db, false)); };
  const intOrNull = (v, lo, hi) => (v === null || v === undefined || v === '' ? null : Number.isInteger(v) && v >= lo && v <= hi ? v : false);

  r.get('/tree', (req, res) => res.json(buildTree(db, false)));
  r.post('/seed-defaults', editor, (req, res) => { const ok = seedDefaultMenu(db); if (ok) audit(req.user, 'menu.seed'); res.status(ok ? 201 : 409).json(ok ? { ok: true } : { error: 'menu_not_empty' }); });

  r.get('/items/:id', (req, res) => {
    const it = one(req.params.id); if (!it) return res.status(404).json({ error: 'not_found' });
    const lines = isEffective(db, 'inventory') ? db.prepare(`SELECT r.item_id, r.qty, COALESCE(r.station, ?) station, s.name, s.unit, s.qty stock, s.min_qty FROM recipes r JOIN inventory_items s ON s.id=r.item_id WHERE r.menu_item_id=? ORDER BY r.rowid`).all(it.station, it.id) : [];
    res.json({ ...it, recipe: lines });
  });
  // Recipe = raw materials one portion consumes, each tagged with the production section that uses it. Drives costing, stock and the station tickets.
  r.put('/items/:id/recipe', editor, (req, res) => {
    const it = item(req.params.id); if (!it) return res.status(404).json({ error: 'not_found' });
    if (!isEffective(db, 'inventory')) return res.status(403).json({ error: 'module_disabled' });
    const lines = req.body?.lines; if (!Array.isArray(lines) || lines.length > 50) return res.status(400).json({ error: 'invalid' });
    const seen = new Set();
    for (const l of lines) {
      const st = l?.station ?? it.station;
      if (!Number.isSafeInteger(l?.qty) || l.qty < 1 || !db.prepare('SELECT 1 FROM inventory_items WHERE id=? AND active=1').get(l.item_id) || seen.has(l.item_id) || !seen.add(l.item_id) || !STATIONS.includes(st)) return res.status(400).json({ error: 'invalid_line' });
    }
    db.transaction(() => { db.prepare('DELETE FROM recipes WHERE menu_item_id=?').run(it.id); lines.forEach((l) => db.prepare('INSERT INTO recipes(menu_item_id, item_id, qty, station) VALUES (?,?,?,?)').run(it.id, l.item_id, l.qty, l.station ?? it.station)); })();
    audit(req.user, 'menu.item.recipe', String(it.id)); res.json({ ok: true, item: one(it.id) });
  });
  r.get('/low-stock', (req, res) => {
    if (!isEffective(db, 'inventory')) return res.json([]);
    res.json(db.prepare(`SELECT s.id, s.name, s.unit, s.qty, s.min_qty, (SELECT group_concat(m.name, '، ') FROM recipes r JOIN menu_items m ON m.id=r.menu_item_id WHERE r.item_id=s.id AND m.deleted=0) used_in FROM inventory_items s WHERE s.active=1 AND s.qty <= s.min_qty ORDER BY s.qty - s.min_qty`).all());
  });

  r.post('/categories', editor, (req, res) => {
    const name = str(req.body?.name, 60), parent = req.body?.parent_id == null ? null : idOf(req.body.parent_id), ds = req.body?.default_station ?? null;
    if (!name || (parent !== null && !cat(parent)) || (ds !== null && !STATIONS.includes(ds))) return res.status(400).json({ error: 'invalid' });
    if (parent !== null && cat(parent).parent_id !== null) return res.status(400).json({ error: 'max_depth' }); // main -> sub only
    const dup = db.prepare('SELECT 1 FROM menu_categories WHERE name=? AND deleted=0 AND parent_id IS ?').get(name, parent);
    if (dup) return res.status(409).json({ error: 'exists' });
    const id = db.prepare('INSERT INTO menu_categories(name, parent_id, sort, default_station) VALUES (?,?,?,?)').run(name, parent, Number.isInteger(req.body.sort) ? req.body.sort : (db.prepare('SELECT COALESCE(MAX(sort),0)+1 n FROM menu_categories').get().n), ds).lastInsertRowid;
    audit(req.user, 'menu.category.create', String(id)); res.status(201).json(cat(id));
  });
  r.put('/categories/:id', editor, (req, res) => {
    const c = cat(req.params.id); if (!c) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {}, name = b.name === undefined ? c.name : str(b.name, 60), parent = b.parent_id === undefined ? c.parent_id : b.parent_id === null ? null : idOf(b.parent_id);
    const ds = b.default_station === undefined ? c.default_station : b.default_station;
    if (!name || (parent !== null && (!cat(parent) || Number(parent) === c.id)) || (ds !== null && !STATIONS.includes(ds))) return res.status(400).json({ error: 'invalid' });
    // same main -> sub rule as create: no sub under a sub, no main with subs moved under another (a cycle hides both from the tree)
    if (parent !== null && parent !== c.parent_id && (cat(parent).parent_id !== null || db.prepare('SELECT 1 FROM menu_categories WHERE parent_id=? AND deleted=0').get(c.id))) return res.status(400).json({ error: 'max_depth' });
    db.prepare('UPDATE menu_categories SET name=?, parent_id=?, sort=?, active=?, default_station=? WHERE id=?').run(name, parent, Number.isInteger(b.sort) ? b.sort : c.sort, b.active === undefined ? c.active : b.active ? 1 : 0, ds, c.id);
    audit(req.user, 'menu.category.update', String(c.id)); res.json(cat(c.id));
  });
  r.delete('/categories/:id', editor, (req, res) => {
    const c = cat(req.params.id); if (!c) return res.status(404).json({ error: 'not_found' });
    if (db.prepare('SELECT 1 FROM menu_categories WHERE parent_id=? AND deleted=0').get(c.id) || db.prepare('SELECT 1 FROM menu_items WHERE category_id=? AND deleted=0').get(c.id)) return res.status(409).json({ error: 'category_not_empty' });
    db.prepare("UPDATE menu_categories SET deleted=1, name=name||'#'||id WHERE id=?").run(c.id); audit(req.user, 'menu.category.delete', String(c.id)); res.json({ ok: true });
  });

  const readItem = (b, cur) => {
    const name = b.name === undefined ? cur.name : str(b.name, 100), price = b.price_toman === undefined ? cur.price_toman : parseToman(b.price_toman);
    const catId = b.category_id === undefined ? cur.category_id : idOf(b.category_id);
    const station = b.station === undefined || b.station === null || b.station === '' ? (cur.station ?? stationFromCategory(db, catId)) : b.station;
    const prep = b.prep_min === undefined ? cur.prep_min ?? null : intOrNull(b.prep_min, 1, 240);
    if (!name || price === null || !cat(catId) || !STATIONS.includes(station) || prep === false) return null;
    return { name, price, catId, station, prep, desc: b.description === undefined ? cur.description ?? null : str(b.description, 1000), popular: b.popular === undefined ? (cur.popular ? 1 : 0) : b.popular ? 1 : 0,
      sort: Number.isInteger(b.sort) ? b.sort : cur.sort ?? 0, active: b.active === undefined ? (cur.active ?? 1) : b.active ? 1 : 0 };
  };
  r.post('/items', editor, (req, res) => {
    const f = readItem(req.body || {}, {}); if (!f) return res.status(400).json({ error: 'invalid' });
    if (db.prepare('SELECT 1 FROM menu_items WHERE name=? AND category_id=? AND deleted=0').get(f.name, f.catId)) return res.status(409).json({ error: 'exists' });
    const id = db.prepare('INSERT INTO menu_items(name, description, category_id, station, price_toman, sort, prep_min, popular, active) VALUES (?,?,?,?,?,?,?,?,?)').run(f.name, f.desc, f.catId, f.station, f.price, f.sort, f.prep, f.popular, f.active).lastInsertRowid;
    audit(req.user, 'menu.item.create', String(id)); res.status(201).json(one(id));
  });
  r.put('/items/:id', editor, (req, res) => {
    const it = item(req.params.id); if (!it) return res.status(404).json({ error: 'not_found' });
    const f = readItem(req.body || {}, it); if (!f) return res.status(400).json({ error: 'invalid' });
    db.prepare('UPDATE menu_items SET name=?, description=?, category_id=?, station=?, price_toman=?, sort=?, prep_min=?, popular=?, active=? WHERE id=?').run(f.name, f.desc, f.catId, f.station, f.price, f.sort, f.prep, f.popular, f.active, it.id);
    if (f.price !== it.price_toman) audit(req.user, 'menu.item.price', String(it.id), { from: it.price_toman, to: f.price });
    audit(req.user, 'menu.item.update', String(it.id)); res.json(one(it.id));
  });
  // Delete: never used on an invoice -> removed for good; otherwise archived (history/accounting keep pointing at it) and hidden everywhere.
  r.delete('/items/:id', editor, (req, res) => {
    const it = item(req.params.id); if (!it) return res.status(404).json({ error: 'not_found' });
    const used = db.prepare('SELECT 1 FROM invoice_items WHERE menu_item_id=?').get(it.id);
    db.transaction(() => { db.prepare('DELETE FROM recipes WHERE menu_item_id=?').run(it.id); if (used) db.prepare('UPDATE menu_items SET deleted=1, active=0 WHERE id=?').run(it.id); else db.prepare('DELETE FROM menu_items WHERE id=?').run(it.id); })();
    audit(req.user, 'menu.item.delete', String(it.id), { archived: !!used }); res.json({ ok: true, archived: !!used });
  });

  r.get('/theme', (req, res) => res.json(getTheme(db)));
  r.put('/theme', editor, (req, res) => {
    const t = require('../themes').saveActiveConfig(db, req.body || {});
    audit(req.user, 'menu.theme', null); res.json(t);
  });
  // Bulk update of EXISTING items only: price + availability (active). Never creates/deletes items or categories. dry=true previews.
  const norm = (s) => String(s ?? '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\u200b]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  r.post('/bulk-update', editor, (req, res) => {
    const rows = req.body?.rows; if (!Array.isArray(rows) || !rows.length || rows.length > 1000) return res.status(400).json({ error: 'invalid' });
    const items = db.prepare('SELECT id, name, price_toman, active FROM menu_items WHERE deleted=0').all(), byName = new Map();
    items.forEach((i) => { const k = norm(i.name); byName.set(k, [...(byName.get(k) || []), i]); });
    const out = [], todo = [];
    for (const [n, row] of rows.entries()) {
      const name = str(row?.name, 100), hit = name && byName.get(norm(name));
      if (!name) { out.push({ row: n + 1, status: 'invalid', name: '' }); continue; }
      if (!hit) { out.push({ row: n + 1, status: 'not_found', name }); continue; }
      if (hit.length > 1) { out.push({ row: n + 1, status: 'ambiguous', name }); continue; }
      const it = hit[0], blank = (v) => v === undefined || v === null || v === '';
      const price = blank(row.price) ? it.price_toman : parseToman(row.price);
      const act = blank(row.active) ? !!it.active : ['1', 'true', 'yes', 'بله', 'فعال'].includes(String(row.active).trim().toLowerCase()) ? true : ['0', 'false', 'no', 'خیر', 'غیرفعال'].includes(String(row.active).trim().toLowerCase()) ? false : null;
      if (price === null || act === null) { out.push({ row: n + 1, status: 'invalid', name }); continue; }
      const changed = price !== it.price_toman || act !== !!it.active;
      out.push({ row: n + 1, status: changed ? 'updated' : 'unchanged', name, item_id: it.id, price_from: String(it.price_toman), price_to: String(price), active_from: !!it.active, active_to: act });
      if (changed) todo.push({ id: it.id, price, act: act ? 1 : 0 });
    }
    if (req.body?.dry !== true) {
      db.transaction(() => todo.forEach((t) => db.prepare('UPDATE menu_items SET price_toman=?, active=? WHERE id=?').run(t.price, t.act, t.id)))();
      if (todo.length) audit(req.user, 'menu.bulk_update', null, { updated: todo.length });
    }
    res.json({ dry: req.body?.dry === true, summary: out.reduce((a, x) => ({ ...a, [x.status]: (a[x.status] || 0) + 1 }), {}), rows: out });
  });
  r.post('/theme/cover', editor, express.raw({ type: MAGIC.map((m) => m[1]), limit: '3mb' }), (req, res) => {
    const b = req.body, kind = Buffer.isBuffer(b) && MAGIC.find((m) => m[1] === req.headers['content-type'] && m[2](b));
    if (!kind) return res.status(415).json({ error: 'unsupported_image' });
    fs.mkdirSync(uploadDir, { recursive: true });
    const file = `cover-${crypto.randomBytes(10).toString('hex')}.${kind[0]}`; fs.writeFileSync(path.join(uploadDir, file), b);
    const cur = getTheme(db); if (cur.cover) fs.unlink(path.join(uploadDir, path.basename(cur.cover)), () => {});
    const t = require('../themes').saveActiveConfig(db, { ...cur, cover: '/uploads/' + file, hero_style: 'cover' }, 'تصویر هدر');
    audit(req.user, 'menu.theme.cover', null); res.json(t);
  });
  r.post('/items/:id/image', editor, express.raw({ type: MAGIC.map((m) => m[1]), limit: '2mb' }), (req, res) => {
    const it = item(req.params.id); if (!it) return res.status(404).json({ error: 'not_found' });
    const b = req.body, kind = Buffer.isBuffer(b) && MAGIC.find((m) => m[1] === req.headers['content-type'] && m[2](b));
    if (!kind) return res.status(415).json({ error: 'unsupported_image' }); // type AND magic bytes must agree
    fs.mkdirSync(uploadDir, { recursive: true });
    const file = `${crypto.randomBytes(12).toString('hex')}.${kind[0]}`; fs.writeFileSync(path.join(uploadDir, file), b);
    if (it.image) fs.unlink(path.join(uploadDir, path.basename(it.image)), () => {});
    db.prepare('UPDATE menu_items SET image=? WHERE id=?').run('/uploads/' + file, it.id); res.json(one(it.id));
  });
  r.delete('/items/:id/image', editor, (req, res) => {
    const it = item(req.params.id); if (!it) return res.status(404).json({ error: 'not_found' });
    if (it.image) fs.unlink(path.join(uploadDir, path.basename(it.image)), () => {});
    db.prepare('UPDATE menu_items SET image=NULL WHERE id=?').run(it.id); res.json(one(it.id));
  });
  return r;
}
module.exports = { menuRouter, getTheme, cleanTheme, buildTree, seedDefaultMenu, stationFromCategory };
