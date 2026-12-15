const express = require('express');
const MGMT = ['admin', 'manager'];
const T = require('../themes');

function themesRouter(db, audit) {
  const r = express.Router();
  const mgmt = (req, res, next) => (MGMT.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));
  // Static paths (/import, /platforms, /display-mode) must never be read as a theme id.
  const idNum = (req, res, next) => /^\d+$/.test(String(req.params.id || '')) ? next() : next('route');
  const row = (id) => db.prepare('SELECT * FROM themes WHERE id=?').get(id);
  const out = (t) => ({ id: t.id, name: t.name, family: t.family, variant: t.variant, status: t.status, version: t.version,
    builtin: !!t.builtin, source: t.source, updated_at: t.updated_at, config: JSON.parse(t.config) });

  const activeId = () => Number(db.prepare("SELECT value FROM settings WHERE key='active_theme_id'").get()?.value || 0) || null;

  r.get('/', (req, res) => res.json({
    presets: T.PRESETS, families: T.FAMILIES, themes: db.prepare('SELECT * FROM themes ORDER BY id').all().map(out),
    active_id: activeId(), display_mode: T.getDisplayMode(db), display_mode_version: T.displayModeVersion(db), schema_version: T.SCHEMA_VERSION,
  }));

  r.get('/display-mode', (req, res) => res.json({ mode: T.getDisplayMode(db), version: T.displayModeVersion(db) }));
  r.put('/display-mode', mgmt, (req, res) => {
    const mode = req.body?.mode;
    if (!T.MODES.includes(mode)) return res.status(400).json({ error: 'invalid_mode' });
    const out2 = T.setDisplayMode(db, mode);
    audit(req.user, 'menu.display_mode', null, out2);
    res.json(out2);
  });

  // Create a draft (from a built-in preset, an internal config, or empty).
  r.post('/', mgmt, (req, res) => {
    const b = req.body || {};
    const preset = b.preset_id ? T.PRESETS.find((p) => p.id === b.preset_id) : null;
    if (b.preset_id && !preset) return res.status(400).json({ error: 'unknown_preset' });
    const name = String(b.name || preset?.name || 'تم جدید').trim().slice(0, 60) || 'تم جدید';
    const family = String(b.family || preset?.family || 'custom').slice(0, 30);
    const config = T.cleanTheme(preset ? preset.config : b.config || {});
    const id = db.prepare("INSERT INTO themes(name, family, variant, config, status, version, builtin, source) VALUES (?,?,?,?, 'draft', 1, 0, ?)")
      .run(name, family, Number(preset?.variant) || 1, JSON.stringify(config), preset ? 'preset' : 'internal').lastInsertRowid;
    db.prepare('INSERT INTO theme_versions(theme_id, version, config, note, user_id) VALUES (?,1,?,?,?)').run(id, JSON.stringify(config), 'ایجاد', req.user.id);
    audit(req.user, 'theme.create', String(id), { preset: b.preset_id ?? null, family });
    res.status(201).json(out(row(id)));
  });

  r.put('/:id', idNum, mgmt, (req, res) => {
    const t = row(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {};
    const config = T.cleanTheme(b.config || {});
    const name = String(b.name ?? t.name).trim().slice(0, 60) || t.name;
    const version = t.version + 1;
    db.transaction(() => {
      db.prepare("UPDATE themes SET name=?, config=?, version=?, status=CASE WHEN status='archived' THEN 'draft' ELSE status END, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(name, JSON.stringify(config), version, t.id);
      db.prepare('INSERT INTO theme_versions(theme_id, version, config, note, user_id) VALUES (?,?,?,?,?)').run(t.id, version, JSON.stringify(config), 'ذخیره پیش‌نویس', req.user.id);
    })();
    audit(req.user, 'theme.update', String(t.id), { version });
    res.json(out(row(t.id)));
  });

  r.post('/:id/duplicate', idNum, mgmt, (req, res) => {
    const t = row(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    const name = String(req.body?.name || t.name + ' (کپی)').trim().slice(0, 60);
    const id = db.prepare("INSERT INTO themes(name, family, variant, config, status, version, builtin, source) VALUES (?,?,?,?, 'draft', 1, 0, 'internal')")
      .run(name, t.family, t.variant, t.config).lastInsertRowid;
    db.prepare('INSERT INTO theme_versions(theme_id, version, config, note, user_id) VALUES (?,1,?,?,?)').run(id, t.config, 'کپی از ' + t.id, req.user.id);
    audit(req.user, 'theme.duplicate', String(id), { from: t.id });
    res.status(201).json(out(row(id)));
  });

  // Publish = the imported/edited config becomes the menu theme, stored internally, versioned, audited.
  r.post('/:id/publish', idNum, mgmt, (req, res) => {
    const t = row(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    const config = JSON.parse(t.config), version = t.version + 1;
    db.transaction(() => {
      db.prepare("UPDATE themes SET status='archived' WHERE id!=? AND status='published'").run(t.id);
      db.prepare("UPDATE themes SET status='published', version=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(version, t.id);
      db.prepare("INSERT INTO settings(key,value) VALUES ('active_theme_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(t.id));
      db.prepare("INSERT INTO settings(key,value) VALUES ('menu_theme',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(t.config);
      db.prepare('INSERT INTO theme_versions(theme_id, version, config, note, user_id) VALUES (?,?,?,?,?)').run(t.id, version, t.config, 'انتشار', req.user.id);
    })();
    audit(req.user, 'theme.publish', String(t.id), { version });
    res.json({ ok: true, active_id: t.id, theme: out(row(t.id)) });
  });

  r.post('/:id/restore/:version', idNum, mgmt, (req, res) => {
    const t = row(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    const v = db.prepare('SELECT * FROM theme_versions WHERE theme_id=? AND version=?').get(t.id, Number(req.params.version));
    if (!v) return res.status(404).json({ error: 'version_not_found' });
    const version = t.version + 1;
    db.transaction(() => {
      db.prepare('UPDATE themes SET config=?, version=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(v.config, version, t.id);
      db.prepare('INSERT INTO theme_versions(theme_id, version, config, note, user_id) VALUES (?,?,?,?,?)').run(t.id, version, v.config, 'بازیابی نسخه ' + v.version, req.user.id);
    })();
    audit(req.user, 'theme.restore', String(t.id), { from_version: v.version });
    res.json(out(row(t.id)));
  });

  r.get('/:id/export', idNum, (req, res) => {
    const t = row(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    res.set('Content-Disposition', `attachment; filename="theme-${t.id}.webva-theme.json"`);
    res.json(T.toEnvelope(JSON.parse(t.config), { id: t.id, name: t.name, version: t.version, family: t.family, variant: t.variant }));
  });

  // Template Importer: validates untrusted theme data and produces an editable internal draft.
  // Accepts { data: <object|string>, filename?, source? } — never runs or stores the raw payload as code.
  r.post('/import', mgmt, (req, res) => {
    const b = req.body || {};
    if (b.data === undefined) return res.status(400).json({ error: 'invalid', report: { errors: ['missing_data'] } });
    const source = ['file', 'platform', 'paste'].includes(b.source) ? b.source : 'file';
    const report = T.fromEnvelope(b.data);
    const ok = report.errors.length === 0;
    let theme = null;
    db.transaction(() => {
      if (ok) {
        const name = String(b.name || report.name || 'تم واردشده').trim().slice(0, 60);
        const id = db.prepare("INSERT INTO themes(name, family, variant, config, status, version, builtin, source) VALUES (?,?,?,?, 'draft', 1, 0, 'import')")
          .run(name, report.family || 'custom', 1, JSON.stringify(report.config)).lastInsertRowid;
        db.prepare('INSERT INTO theme_versions(theme_id, version, config, note, user_id) VALUES (?,1,?,?,?)').run(id, JSON.stringify(report.config), 'ورود از ' + source, req.user.id);
        theme = out(row(id));
      }
      db.prepare('INSERT INTO theme_imports(source, filename, theme_id, ok, report, user_id) VALUES (?,?,?,?,?,?)')
        .run(source, String(b.filename || '').slice(0, 120), theme?.id ?? null, ok ? 1 : 0, JSON.stringify({ errors: report.errors, warnings: report.warnings, unsupported: report.unsupported }), req.user.id);
    })();
    audit(req.user, ok ? 'theme.import' : 'theme.import.reject', theme ? String(theme.id) : null, { source, errors: report.errors.length, warnings: report.warnings.length });
    if (!ok) return res.status(422).json({ ok: false, report: { errors: report.errors, warnings: report.warnings, unsupported: report.unsupported } });
    res.status(201).json({ ok: true, theme, report: { errors: [], warnings: report.warnings, unsupported: report.unsupported } });
  });

  r.get('/imports/log', (req, res) => res.json(db.prepare('SELECT id, source, filename, theme_id, ok, report, at FROM theme_imports ORDER BY id DESC LIMIT 20').all()
    .map((x) => ({ ...x, ok: !!x.ok, report: JSON.parse(x.report) }))));

  r.get('/platforms', (req, res) => res.json(T.PLATFORMS));

  // Numeric-id routes last so the static paths above are not swallowed by :id.
  r.get('/:id', idNum, (req, res) => {
    const t = row(req.params.id); if (!t) return res.status(404).json({ error: 'not_found' });
    res.json({ theme: out(t), envelope: T.toEnvelope(JSON.parse(t.config), { id: t.id, name: t.name, version: t.version, family: t.family, variant: t.variant }),
      versions: db.prepare('SELECT version, note, created_at FROM theme_versions WHERE theme_id=? ORDER BY version DESC').all(t.id) });
  });

  return r;
}
module.exports = { themesRouter };