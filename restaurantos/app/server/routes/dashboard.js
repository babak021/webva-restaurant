const express = require('express');
const mods = require('../modules');
const T = require('../themes');
const sync = require('../sync');

// Sidebar order (dashboard excluded). Cards are navigation only; counters for the 3 live ones; no money anywhere.
const ORDER = ['pos', 'orders', 'tables', 'menu', 'inventory', 'accounting', 'reports', 'crm', 'settings'];

function dashboardRouter(db, license) {
  const r = express.Router();
  r.get('/', (req, res) => {
    const list = mods.list(db);
    const counts = {
      pos: db.prepare("SELECT COUNT(*) n FROM invoices WHERE status='open'").get().n,
      orders: db.prepare("SELECT COUNT(*) n FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE i.status='open' AND ii.status IN ('new','preparing','ready')").get().n,
      tables: db.prepare("SELECT COUNT(*) n FROM tables WHERE active=1 AND status!='free'").get().n,
    };
    const cards = ORDER.map((k) => list.find((m) => m.key === k))
      .filter((m) => m && m.effective && mods.byKey[m.key].roles.includes(req.user.role))
      .map((m) => ({ key: m.key, title: m.title, count: counts[m.key] ?? null }));
    const rows = mods.isEffective(db, 'pos') && mods.byKey.pos.roles.includes(req.user.role)
      ? db.prepare("SELECT i.id number, t.name table_name, z.name zone_name, i.opened_at FROM invoices i JOIN tables t ON t.id=i.table_id LEFT JOIN zones z ON z.id=t.zone_id WHERE i.status='open' ORDER BY i.id").all() : [];
    const ls = license.status();
    const st = sync.statusOf(db);
    const activeId = Number(db.prepare("SELECT value FROM settings WHERE key='active_theme_id'").get()?.value || 0) || null;
    const themeRow = activeId ? db.prepare('SELECT name, family, version FROM themes WHERE id=?').get(activeId) : null;
    res.json({ cards, alerts: { unsettled: { count: rows.length, invoices: rows }, license: { state: ls.state, warn: ls.warn, days_left: ls.days_left, message: ls.message } },
      // Menu publishing summary: what customers see right now, and how each channel is doing.
      menu: { theme_name: themeRow?.name ?? 'پیش‌فرض', theme_version: themeRow?.version ?? null, display_mode: T.getDisplayMode(db),
        display_mode_version: T.displayModeVersion(db), tables: db.prepare('SELECT COUNT(*) n FROM tables WHERE active=1').get().n,
        items: db.prepare('SELECT COUNT(*) n FROM menu_items WHERE deleted=0 AND active=1').get().n },
      sync: { local: st.local, online: st.online } });
  });
  return r;
}
module.exports = { dashboardRouter };
