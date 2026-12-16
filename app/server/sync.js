// Local/Online menu publishing. Two independent channels, one immutable snapshot per version.
// Nothing here invents a hosting provider: the online channel posts signed JSON to the HTTPS endpoint
// the administrator configures, and reports Offline/Not-configured honestly until one exists.
const crypto = require('node:crypto');
const T = require('./themes');
const { buildTree } = require('./routes/menu');

const stable = (v) => Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',')}}`
    : JSON.stringify(v ?? null);
const hashOf = (o) => crypto.createHash('sha256').update(stable(o)).digest('hex');

const setting = (db, k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value ?? null;
const setSetting = (db, k, v) => db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v ?? '');

// Everything a customer page needs, and nothing else (no cost, no station, no stock).
function livePayload(db) {
  const co = db.prepare('SELECT restaurant_name, logo_data FROM company_profile WHERE id=1').get();
  return { schema: 1, restaurant: { name: co?.restaurant_name || '', logo: co?.logo_data || null },
    display_mode: T.getDisplayMode(db), theme: T.getTheme(db), categories: buildTree(db, true) };
}

function touch(db, channel, patch) {
  const cur = db.prepare('SELECT * FROM sync_channel_state WHERE channel=?').get(channel) || { channel, connection: 'unknown', sync_status: 'pending', active_version: null, last_sync_at: null, last_error: null };
  const next = { ...cur, ...patch };
  db.prepare(`INSERT INTO sync_channel_state(channel, connection, sync_status, active_version, last_sync_at, last_error, updated_at)
    VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(channel) DO UPDATE SET connection=excluded.connection, sync_status=excluded.sync_status,
    active_version=excluded.active_version, last_sync_at=excluded.last_sync_at, last_error=excluded.last_error, updated_at=CURRENT_TIMESTAMP`)
    .run(channel, next.connection, next.sync_status, next.active_version, next.last_sync_at, next.last_error);
}

// A snapshot only becomes active if it is a complete, renderable menu. A half-written or empty build
// must never replace the last good version customers are already using.
function validatePayload(p) {
  const errors = [];
  if (!p || typeof p !== 'object') return ['not_an_object'];
  // An empty menu is a legitimate published state (owner deleted everything); a structurally broken one is not.
  if (!Array.isArray(p.categories) || p.categories.some((c) => !Array.isArray(c.items))) errors.push('invalid_categories');
  if (!p.theme || typeof p.theme !== 'object' || typeof p.theme.primary !== 'string') errors.push('invalid_theme');
  if (!T.MODES.includes(p.display_mode)) errors.push('invalid_display_mode');
  return errors;
}

// Local channel: the published menu the LAN serves. A new immutable version is written only when the
// live menu really differs (change detection by content hash), so ordinary product edits appear at once
// without anyone opening the theme studio, and older versions are never overwritten.
function ensureLocal(db) {
  const payload = livePayload(db), hash = hashOf(payload);
  const active = db.prepare("SELECT * FROM menu_snapshots WHERE channel='local' AND status='active'").get();
  const invalid = validatePayload(payload);
  if (invalid.length) {
    touch(db, 'local', { connection: 'ok', sync_status: 'failed', last_error: 'invalid_snapshot:' + invalid.join(','), active_version: active?.version ?? null });
    if (active) return { version: active.version, hash: active.hash, payload: JSON.parse(active.payload), changed: false, invalid };
    return { version: 0, hash, payload, changed: false, invalid };
  }
  if (active && active.hash === hash) {
    touch(db, 'local', { connection: 'ok', sync_status: 'synced', active_version: active.version, last_sync_at: active.created_at });
    return { version: active.version, hash, payload: JSON.parse(active.payload), changed: false };
  }
  const version = (db.prepare('SELECT COALESCE(MAX(version),0) v FROM menu_snapshots WHERE channel=?').get('local').v) + 1;
  db.transaction(() => {
    db.prepare("UPDATE menu_snapshots SET status='superseded' WHERE channel='local' AND status='active'").run();
    db.prepare("INSERT INTO menu_snapshots(channel, version, hash, payload, status) VALUES ('local',?,?,?,'active')").run(version, hash, JSON.stringify(payload));
    // The online channel gets its own event; it is published independently and can lag without blocking local.
    db.prepare("INSERT INTO sync_events(channel, kind, payload) VALUES ('online', 'snapshot', ?)").run(JSON.stringify({ version, hash, payload }));
    touch(db, 'local', { connection: 'ok', sync_status: 'synced', active_version: version, last_sync_at: new Date().toISOString(), last_error: null });
  })();
  return { version, hash, payload, changed: true };
}

const onlineConfig = (db) => ({ url: setting(db, 'online_publish_url') || '', token: setting(db, 'online_token') || '' });

// Online channel: drain the outbox in order, signed with HMAC-SHA256 over the exact body.
async function publishOnline(db, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const { url, token } = onlineConfig(db);
  if (!url || !token) {
    touch(db, 'online', { connection: 'offline', sync_status: 'not_configured', last_error: 'online endpoint not configured' });
    return { ok: false, error: 'not_configured', pending: db.prepare("SELECT COUNT(*) n FROM sync_events WHERE channel='online' AND status!='synced'").get().n };
  }
  const pending = db.prepare("SELECT * FROM sync_events WHERE channel='online' AND status!='synced' ORDER BY id LIMIT 20").all();
  let lastError = null;
  for (const ev of pending) {
    const body = ev.payload, sig = crypto.createHmac('sha256', token).update(body).digest('hex');
    try {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
      const r = await fetchImpl(url, { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', 'x-webva-signature': sig, 'x-webva-event': String(ev.id) }, body });
      clearTimeout(t);
      if (!r.ok) throw Object.assign(new Error('http_' + r.status), { status: r.status });
      db.prepare("UPDATE sync_events SET status='synced', synced_at=CURRENT_TIMESTAMP, attempts=attempts+1, error=NULL WHERE id=?").run(ev.id);
      const snap = JSON.parse(body);
      if (snap.version) {
        // Keep a version history for the online channel too, so an admin can see (and re-publish) what was sent.
        db.transaction(() => {
          db.prepare("UPDATE menu_snapshots SET status='superseded' WHERE channel='online' AND status='active'").run();
          db.prepare("DELETE FROM menu_snapshots WHERE channel='online' AND version=?").run(snap.version);
          db.prepare("INSERT INTO menu_snapshots(channel, version, hash, payload, status) VALUES ('online',?,?,?,'active')").run(snap.version, snap.hash || hashOf(snap.payload), JSON.stringify(snap.payload));
        })();
        touch(db, 'online', { connection: 'ok', sync_status: 'synced', active_version: snap.version, last_sync_at: new Date().toISOString(), last_error: null });
      }
    } catch (e) {
      lastError = e.name === 'AbortError' ? 'timeout' : e.message;
      db.prepare("UPDATE sync_events SET status='failed', attempts=attempts+1, error=? WHERE id=?").run(lastError, ev.id);
      touch(db, 'online', { connection: 'failing', sync_status: 'failed', last_error: lastError });
      break; // keep order; the next tick retries from here
    }
  }
  const left = db.prepare("SELECT COUNT(*) n FROM sync_events WHERE channel='online' AND status!='synced'").get().n;
  if (left === 0) touch(db, 'online', { connection: 'ok', sync_status: 'synced' });
  else if (!lastError) touch(db, 'online', { connection: 'ok', sync_status: 'pending' });
  return { ok: left === 0, pending: left, error: lastError };
}

function statusOf(db) {
  const one = (channel) => {
    const st = db.prepare('SELECT * FROM sync_channel_state WHERE channel=?').get(channel) || {};
    const active = db.prepare('SELECT version, hash, created_at FROM menu_snapshots WHERE channel=? AND status=? ORDER BY version DESC LIMIT 1').get(channel, 'active');
    const pend = db.prepare("SELECT COUNT(*) n FROM sync_events WHERE channel=? AND status='pending'").get(channel).n;
    const fail = db.prepare("SELECT COUNT(*) n FROM sync_events WHERE channel=? AND status='failed'").get(channel).n;
    return { channel, connection: st.connection || 'unknown', sync_status: st.sync_status || 'pending', active_version: st.active_version ?? active?.version ?? null,
      snapshot_hash: active?.hash ?? null, last_sync_at: st.last_sync_at || active?.created_at || null, pending: pend, failed: fail, last_error: st.last_error || null };
  };
  const cfg = onlineConfig(db), configured = !!(cfg.url && cfg.token);
  const online = one('online');
  // Never report a healthy online channel that has nowhere to publish to.
  if (!configured) { online.sync_status = 'not_configured'; online.connection = 'offline'; }
  return { local: one('local'), online: { ...online, configured, endpoint: cfg.url, online_base: setting(db, 'public_base') || '' } };
}

async function tick(db, opts) {
  const local = ensureLocal(db);
  const online = await publishOnline(db, opts);
  return { local: { ...statusOf(db).local, changed: local.changed }, online: { ...statusOf(db).online, publish: online } };
}

function saveOnlineConfig(db, { url, token }) {
  if (url !== undefined) { const u = String(url || '').trim(); if (u && !/^https:\/\//i.test(u) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(u)) return { ok: false, error: 'https_required' }; setSetting(db, 'online_publish_url', u); }
  if (token !== undefined) setSetting(db, 'online_token', String(token || '').trim().slice(0, 200));
  return { ok: true };
}

// Retry = give failed events another chance without touching the menu itself.
function retryFailed(db) {
  db.prepare("UPDATE sync_events SET status='pending', error=NULL WHERE channel='online' AND status='failed'").run();
  return db.prepare("SELECT COUNT(*) n FROM sync_events WHERE channel='online' AND status='pending'").get().n;
}

// Published versions are immutable, so a rollback only re-points a channel at an older payload.
function listVersions(db, channel) {
  const rows = channel
    ? db.prepare('SELECT id, channel, version, hash, status, created_at FROM menu_snapshots WHERE channel=? ORDER BY version DESC LIMIT 100').all(channel)
    : db.prepare('SELECT id, channel, version, hash, status, created_at FROM menu_snapshots ORDER BY channel, version DESC LIMIT 200').all();
  return rows;
}

// Activating an old version is refused for the local channel once the live menu has moved on: serving
// yesterday's prices is worse than refusing. The online channel re-publishes the stored payload as-is.
function activateSnapshot(db, id) {
  const snap = db.prepare('SELECT * FROM menu_snapshots WHERE id=?').get(id);
  if (!snap) return { ok: false, code: 404, error: 'not_found' };
  // Online rows hold the menu payload; tolerate rows written as {version, hash, payload} envelopes.
  const raw = JSON.parse(snap.payload), payload = raw && raw.payload && raw.version ? raw.payload : raw;
  const bad = validatePayload(payload);
  if (bad.length) return { ok: false, code: 409, error: 'invalid_snapshot', details: bad };
  if (snap.channel === 'local' && hashOf(livePayload(db)) !== snap.hash) return { ok: false, code: 409, error: 'live_changed' };
  db.transaction(() => {
    db.prepare("UPDATE menu_snapshots SET status='superseded' WHERE channel=? AND status='active'").run(snap.channel);
    db.prepare("UPDATE menu_snapshots SET status='active' WHERE id=?").run(id);
    if (snap.channel === 'online') {
      db.prepare("INSERT INTO sync_events(channel, kind, payload) VALUES ('online','snapshot',?)").run(JSON.stringify({ version: snap.version, hash: snap.hash, payload }));
      touch(db, 'online', { connection: 'ok', sync_status: 'pending', active_version: snap.version, last_error: null });
    } else {
      touch(db, 'local', { connection: 'ok', sync_status: 'synced', active_version: snap.version, last_sync_at: new Date().toISOString(), last_error: null });
    }
  })();
  return { ok: true, channel: snap.channel, version: snap.version };
}

module.exports = { ensureLocal, livePayload, validatePayload, listVersions, activateSnapshot, publishOnline, statusOf, tick, saveOnlineConfig, retryFailed, onlineConfig, hashOf };
