const express = require('express');
const MGMT = ['admin', 'manager'];
const sync = require('../sync');

function syncRouter(db, audit, opts = {}) {
  const r = express.Router();
  const mgmt = (req, res, next) => (MGMT.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));

  r.get('/status', mgmt, (req, res) => res.json(sync.statusOf(db)));

  r.get('/settings', mgmt, (req, res) => {
    const { url, token } = sync.onlineConfig(db);
    // The token never travels back to the panel; only whether one is stored.
    res.json({ online_publish_url: url, has_token: !!token, public_base: db.prepare("SELECT value FROM settings WHERE key='public_base'").get()?.value || '' });
  });

  r.put('/settings', mgmt, (req, res) => {
    const out = sync.saveOnlineConfig(db, { url: req.body?.online_publish_url, token: req.body?.online_token });
    if (!out.ok) return res.status(400).json({ error: out.error });
    if (req.body?.public_base !== undefined) {
      const base = String(req.body.public_base || '').trim();
      if (base && !/^https?:\/\/[^\s]+$/i.test(base)) return res.status(400).json({ error: 'invalid_url' });
      db.prepare("INSERT INTO settings(key,value) VALUES ('public_base',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(base);
    }
    audit(req.user, 'sync.settings', null, { url_set: req.body?.online_publish_url !== undefined, token_set: !!req.body?.online_token });
    res.json({ ok: true });
  });

  // Publish now: rebuild the local snapshot if the menu changed, then drain the online outbox.
  r.post('/now', mgmt, async (req, res) => {
    const out = await sync.tick(db, opts);
    audit(req.user, 'sync.now', null, { local_version: out.local.active_version, online_pending: out.online.pending });
    res.json(out);
  });

  r.post('/retry', mgmt, async (req, res) => {
    const queued = sync.retryFailed(db);
    const out = await sync.tick(db, opts);
    audit(req.user, 'sync.retry', null, { queued });
    res.json({ queued, ...out });
  });

  // Last published snapshots per channel (metadata only, no payload dump).
  r.get('/snapshots', mgmt, (req, res) => res.json(db.prepare('SELECT id, channel, version, hash, status, created_at FROM menu_snapshots ORDER BY id DESC LIMIT 30').all()));

  // Published version history + rollback. Local rollback is refused when the live menu already changed.
  r.get('/versions', mgmt, (req, res) => {
    const ch = ['local', 'online'].includes(req.query.channel) ? req.query.channel : null;
    res.json(sync.listVersions(db, ch));
  });

  r.post('/versions/:id/activate', mgmt, async (req, res) => {
    const out = sync.activateSnapshot(db, Number(req.params.id));
    if (!out.ok) return res.status(out.code).json({ error: out.error, details: out.details });
    let publish = null;
    if (out.channel === 'online') publish = await sync.publishOnline(db, opts);
    audit(req.user, 'sync.version.activate', String(req.params.id), { channel: out.channel, version: out.version });
    res.json({ ok: true, channel: out.channel, version: out.version, publish, status: sync.statusOf(db) });
  });

  return r;
}
module.exports = { syncRouter };
