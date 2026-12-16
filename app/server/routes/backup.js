const express = require('express');
const MGMT = ['admin', 'manager'];
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { MIGRATIONS } = require('../db');

const NAME = /^backup-[\w-]+\.db$/;
// Backup / restore. The target folder is chosen by the user (native folder dialog supplied by the shell) and remembered in settings.
// Restore never touches the live DB in-process: the file is validated, staged, and swapped on the next start (shell relaunches).
function backupRouter(db, defaultDir, audit, clock, host = {}) {
  const r = express.Router();
  r.use((req, res, next) => (MGMT.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' })));
  const get = (k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value;
  const dir = () => get('backup_dir') || defaultDir;
  const list = () => (fs.existsSync(dir()) ? fs.readdirSync(dir()).filter((n) => NAME.test(n)).sort().reverse() : []);
  const local = (req) => /^(127\.|::1|::ffff:127\.)/.test(req.socket.remoteAddress || ''); // native dialogs only for the machine itself
  const validDir = (d) => typeof d === 'string' && path.isAbsolute(d) && d.length < 400 && !d.includes('\0');

  r.get('/', (req, res) => res.json({ dir: dir(), is_default: !get('backup_dir'), can_pick: !!host.pickDir && local(req), can_restore: !!host.stage,
    files: list().map((name) => ({ name, size: fs.statSync(path.join(dir(), name)).size, at: fs.statSync(path.join(dir(), name)).mtime.toISOString() })) }));
  r.post('/dir', async (req, res) => {
    let d = req.body?.dir;
    if (req.body?.pick) { if (!host.pickDir || !local(req)) return res.status(400).json({ error: 'cannot_pick' }); d = await host.pickDir(); if (!d) return res.json({ dir: dir(), cancelled: true }); }
    if (d === null || d === '') { db.prepare("DELETE FROM settings WHERE key='backup_dir'").run(); return res.json({ dir: dir() }); }
    if (!validDir(d)) return res.status(400).json({ error: 'invalid' });
    try { fs.mkdirSync(d, { recursive: true }); fs.accessSync(d, fs.constants.W_OK); } catch { return res.status(400).json({ error: 'dir_not_writable' }); }
    db.prepare("INSERT INTO settings(key,value) VALUES ('backup_dir',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(d);
    audit(req.user, 'backup.dir', null); res.json({ dir: d });
  });
  r.post('/', async (req, res) => {
    try {
      fs.mkdirSync(dir(), { recursive: true });
      const stamp = new Date(clock()).toISOString().replace(/\D/g, '');
      const name = `backup-${stamp.slice(0, 8)}-${stamp.slice(8)}.db`;
      const file = path.join(dir(), name);
      if (fs.existsSync(file)) return res.status(409).json({ error: 'exists' });
      await db.backup(file); // SQLite online backup API: consistent while sales continue
      const copy = new Database(file); copy.pragma('journal_mode = DELETE'); copy.close(); // single self-contained file
      audit(req.user, 'backup.create', name);
      res.status(201).json({ name, size: fs.statSync(file).size, dir: dir() });
    } catch { res.status(500).json({ error: 'backup_failed' }); }
  });
  // Validate a candidate file: real SQLite, has our core tables, not from a newer app version.
  function check(file) {
    let c; try {
      c = new Database(file, { readonly: true, fileMustExist: true });
      const has = (t) => !!c.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
      if (!['users', 'settings', 'invoices', 'tables'].every(has)) return 'not_a_backup';
      if (c.pragma('user_version', { simple: true }) > MIGRATIONS.length) return 'newer_version';
      if (c.pragma('integrity_check', { simple: true }) !== 'ok') return 'corrupt';
      return null;
    } catch { return 'not_a_backup'; } finally { try { c?.close(); } catch {} }
  }
  r.post('/restore', async (req, res) => {
    if (!host.stage) return res.status(501).json({ error: 'restore_unavailable' });
    let file;
    if (req.body?.pick) { if (!host.pickFile || !local(req)) return res.status(400).json({ error: 'cannot_pick' }); file = await host.pickFile(); if (!file) return res.json({ cancelled: true }); }
    else { if (!NAME.test(String(req.body?.name || ''))) return res.status(400).json({ error: 'invalid_name' }); file = path.join(dir(), req.body.name); }
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'not_found' });
    const bad = check(file); if (bad) return res.status(400).json({ error: bad });
    fs.copyFileSync(file, host.stage);
    audit(req.user, 'backup.restore.staged', path.basename(file));
    res.json({ ok: true, restarting: !!host.relaunch });
    if (host.relaunch) setTimeout(host.relaunch, 600);
  });
  r.get('/:name', (req, res) => {
    if (!NAME.test(req.params.name)) return res.status(400).json({ error: 'invalid_name' });
    if (!fs.existsSync(path.join(dir(), req.params.name))) return res.status(404).json({ error: 'not_found' });
    res.download(path.join(dir(), req.params.name), req.params.name, { dotfiles: 'allow' }); // name is regex-validated; install path may contain dot-dirs
  });
  return r;
}
module.exports = { backupRouter };
