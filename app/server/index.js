const express = require('express');
const MGMT = ['admin', 'manager']; // management tier: owner + manager
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { openDb, verifyPassword, hashPassword } = require('./db');
const mods = require('./modules');
const { menuRouter, getTheme, buildTree, seedDefaultMenu } = require('./routes/menu');
const { themesRouter } = require('./routes/themes');
const themes = require('./themes');
const sync = require('./sync');
const { syncRouter } = require('./routes/sync');
const { tablesRouter } = require('./routes/tables');
const { reservationsRouter, publicBookingRouter } = require('./routes/reservations');
const { ordersRouter } = require('./routes/orders');
const { posRouter } = require('./routes/pos');
const { inventoryRouter } = require('./routes/inventory');
const { accountingRouter } = require('./routes/accounting');
const { crmRouter } = require('./routes/crm');
const { createLicense } = require('./license');
const { dashboardRouter } = require('./routes/dashboard');
const { backupRouter } = require('./routes/backup');
const { reportsRouter } = require('./routes/reports');
const { addOrder } = require('./lib');
const { createPrinting } = require('./printing');
const { STATIONS, str, lanBase, lanIp, lanIps, setPinnedIp } = require('./util');
const qrcode = require('qrcode-generator');

function isValidImage(dataUrl) {
  if (!dataUrl) return true;
  if (typeof dataUrl !== 'string') return false;
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/);
  if (!match) return false;
  let buf;
  try { buf = Buffer.from(match[2], 'base64'); } catch { return false; }
  if (buf.length < 8 || buf.length > 6_000_000) return false;
  const mime = match[1];
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'image/jpeg' || mime === 'image/jpg') return buf[0] === 0xff && buf[1] === 0xd8;
  if (mime === 'image/webp') return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  if (mime === 'image/gif') return buf.subarray(0, 3).toString('ascii') === 'GIF';
  return false;
}


function createApp({ dbPath = ':memory:', uploadDir = path.join(__dirname, '../../data/uploads'), smsFetch = globalThis.fetch, stateDir, backupDir = path.join(__dirname, '../../data/backups'),
  licensePublicKey, machineId, clock = Date.now, enforcePasswordChange = false, enforceSetup = false, printSend = null, rasterize = null, httpsPort = null, host = {}, syncFetch = globalThis.fetch, syncTick = dbPath !== ':memory:', licenseApi, licenseFetch = globalThis.fetch, licenseTick = dbPath !== ':memory:' } = {}) {
  const db = openDb(dbPath);
  // A LAN IP pinned from settings wins over auto-detect; it must still exist on this machine.
  setPinnedIp(db.prepare("SELECT value FROM settings WHERE key='net_ip'").get()?.value || null);
  const printing = createPrinting(db, { send: printSend, rasterize });
  const app = express();
  app.locals.db = db;
  app.locals.httpsPort = httpsPort;
  app.disable('x-powered-by');
  // Offline-only CSP: nothing may load from or talk to another origin. Images allow data: for the logo.
  app.use((req, res, next) => {
    res.set({ 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    next();
  });
  // Change counter: every successful write bumps it; screens poll the tiny /api/rev and re-read only when it moved (instant sync, cheap).
  let rev = 0;
  app.use('/api', (req, res, next) => { if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) res.on('finish', () => { if (res.statusCode < 400) rev++; }); next(); });
  app.use(express.json({ limit: '2mb' }));
  app.use(express.static(path.join(__dirname, '../ui')));

  // Two publishing channels are kept in step with the live menu: the local snapshot refreshes on demand,
  // the online one drains its own outbox. A silent timer keeps both current without any manual republish.
  if (syncTick) { const t = setInterval(() => { try { sync.ensureLocal(db); } catch { /* retried next tick */ } sync.publishOnline(db, { fetchImpl: syncFetch }).catch(() => {}); }, 60e3); t.unref(); }
  const audit = (user, action, target, detail) =>
    db.prepare('INSERT INTO audit_log(user_id, action, target, detail) VALUES (?,?,?,?)').run(user?.id ?? null, action, target ?? null, detail ? JSON.stringify(detail) : null);

  const licOpts = { db, clock, requireOnline: licenseTick };
  if (stateDir !== undefined) licOpts.stateDir = stateDir;
  if (licensePublicKey !== undefined) licOpts.publicKey = licensePublicKey;
  if (machineId !== undefined) licOpts.machineId = machineId;
  if (licenseApi) licOpts.apiUrl = licenseApi;
  licOpts.fetchImpl = licenseFetch;
  const license = createLicense(licOpts);
  // Panel heartbeat: 20s after start, then every 6h. Only fetches notices/updates/renewal; offline never blocks anything.
  if (licenseTick) { const run = () => license.check().catch(() => {}); setTimeout(run, 20e3).unref(); setInterval(run, 6 * 3600e3).unref(); }

  // Freeze: after trial/license end every state-changing request is refused, except login, activation and backup. Reads stay open.
  const FREEZE_OK = new Set(['/api/login', '/api/license/activate', '/api/license/check', '/api/update/install', '/api/net/firewall', '/api/backup', '/api/backup/dir', '/api/backup/restore']);
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || FREEZE_OK.has(req.path) || !license.isFrozen()) return next();
    res.status(403).json({ error: 'license_required', activation_url: 'https://webva.ir' });
  });
  app.get('/api/public/license', (req, res) => { const s = license.status(); res.json({ state: s.state, days_left: s.days_left, frozen: s.frozen, warn: s.warn, message: s.message, activation_url: s.activation_url }); });
  const isFirstSetup = () => !!(enforceSetup && !db.prepare("SELECT 1 FROM settings WHERE key='setup_complete'").get());
  app.get('/api/setup/status', (req, res) => res.json({ required: isFirstSetup() }));
  app.get('/api/company/public', (req, res) => {
    const row = db.prepare("SELECT restaurant_name, logo_data FROM company_profile WHERE id=1").get();
    res.json(row || { restaurant_name: 'سامانه مدیریتی رستوران', logo_data: null });
  });
  app.post('/api/setup', (req, res) => {
    if (!isFirstSetup()) return res.status(409).json({ error: 'already_setup', message: 'سامانه قبلاً راه‌اندازی شده است. لطفاً وارد شوید.' });
    const { username, password, restaurant_name, phone, address = '', logo = null } = req.body || {};
    const name = String(username || '').trim();
    const restaurant = String(restaurant_name || '').trim();
    const pass = typeof password === 'string' ? password : '';
    const normPhone = String(phone || '')
      .replace(/[\u06F0-\u06F9]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 1728))
      .replace(/[\u0660-\u0669]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 1584))
      .trim();
    const addr = String(address || '').trim();

    if (!name || name.length < 3 || name.length > 50) {
      return res.status(400).json({ error: 'invalid', message: 'نام کاربری باید حداقل ۳ کاراکتر باشد' });
    }
    if (pass.length < 8 || pass.length > 128) {
      return res.status(400).json({ error: 'invalid', message: 'رمز عبور باید حداقل ۸ کاراکتر باشد' });
    }
    if (!restaurant || restaurant.length > 120) {
      return res.status(400).json({ error: 'invalid', message: 'لطفاً نام رستوران را وارد کنید' });
    }
    if (!normPhone || normPhone.length < 4 || normPhone.length > 30) {
      return res.status(400).json({ error: 'invalid', message: 'شماره تماس وارد شده معتبر نیست' });
    }
    if (addr.length > 1000) {
      return res.status(400).json({ error: 'invalid', message: 'آدرس بیش از حد طولانی است' });
    }
    if (logo !== null && !isValidImage(logo)) {
      return res.status(400).json({ error: 'invalid', message: 'فرمت تصویر لوگو نامعتبر است (PNG, JPEG, WebP)' });
    }

    try {
      db.transaction(() => {
        // Seed accounts may already be referenced (sessions, shifts, audit); never DELETE, retire them instead.
        db.prepare("DELETE FROM sessions").run();
        db.prepare("UPDATE users SET active=0, username='_retired_'||id, password_hash='!' ").run();
        db.prepare("INSERT INTO users(username, password_hash, role, must_change_password) VALUES (?,?,'admin',0)").run(name, hashPassword(pass));
        db.prepare("INSERT OR REPLACE INTO company_profile(id, restaurant_name, phone, address, logo_data) VALUES (1,?,?,?,?)").run(restaurant, normPhone, addr, logo);
        db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES ('setup_complete','1')").run();
        seedDefaultMenu(db); // starter structure: main categories + sub groups, each with its production section
      })();
      const owner = db.prepare('SELECT * FROM users WHERE username=?').get(name);
      audit(owner, 'first_setup.complete', 'company_profile');
      res.status(201).json({ ok: true, message: 'اطلاعات با موفقیت ثبت شد' });
    } catch (e) {
      if (/UNIQUE/.test(e.message)) return res.status(409).json({ error: 'username_exists', message: 'این نام کاربری قبلاً استفاده شده است' });
      throw e;
    }
  });


  app.use('/uploads', express.static(uploadDir, { index: false, dotfiles: 'deny' }));

  // Public QR menu: no auth. Item prices yes, order total never.
  app.get('/api/public/menu/:code', (req, res) => {
    if (!mods.isEffective(db, 'qr_menu')) return res.status(403).json({ error: 'module_disabled' });
    const t = db.prepare('SELECT t.id, t.name, t.seats, z.name zone_name FROM tables t LEFT JOIN zones z ON z.id=t.zone_id WHERE t.code=? AND t.active=1').get(String(req.params.code));
    if (!t) return res.status(404).json({ error: 'not_found' });
    const mode = themes.getDisplayMode(db);
    const bill = db.prepare("SELECT id, opened_at FROM invoices WHERE table_id=? AND status='open'").get(t.id);
    // Served from the local published snapshot (last valid version), refreshed here whenever the menu changed.
    const snap = sync.ensureLocal(db);
    res.json({ restaurant: snap.payload.restaurant, table: { name: t.name, zone: t.zone_name, seats: t.seats },
      display_mode: mode, menu_version: snap.version, has_open_bill: !!bill, open_bill: bill ? { number: bill.id, opened_at: bill.opened_at } : null,
      can_order: mode === 'display_order' && mods.isEffective(db, 'qr_order') && !license.isFrozen(),
      categories: snap.payload.categories, theme: snap.payload.theme });
  });
  // Public QR order: prices from DB, response carries no money fields.
  app.post('/api/public/order/:code', (req, res) => {
    // Display mode is enforced here too, not only in the page: a hand-crafted request gets the same refusal.
    if (themes.getDisplayMode(db) !== 'display_order' || !mods.isEffective(db, 'qr_order')) return res.status(403).json({ error: 'display_only' });
    const t = db.prepare('SELECT id FROM tables WHERE code=? AND active=1').get(String(req.params.code));
    if (!t) return res.status(404).json({ error: 'not_found' });
    const items = Array.isArray(req.body?.items) ? req.body.items.map((i) => ({ item_id: i?.item_id, qty: i?.qty, note: i?.note })) : null;
    const out = addOrder(db, { tableId: t.id, items, source: 'qr', maxQty: 20, submitKey: req.body?.submit_key });
    if (out.code >= 400) return res.status(out.code).json({ error: out.error });
    if (!out.duplicate) printing.dispatch(out.invoice_id, out.item_ids, 'qr');
    res.status(out.duplicate ? 200 : 201).json({ ok: true, invoice_number: out.invoice_number, round_no: out.round_no, duplicate: !!out.duplicate });
  });
  app.use('/api/public/booking', publicBookingRouter(db, clock, mods));
  // Customer asks for waiter / bill from the table's QR page. Throttled per table so it cannot be spammed.
  app.post('/api/public/call/:code', (req, res) => {
    if (!mods.isEffective(db, 'qr_menu')) return res.status(403).json({ error: 'module_disabled' });
    const t = db.prepare('SELECT id FROM tables WHERE code=? AND active=1').get(String(req.params.code));
    const kind = req.body?.kind;
    if (!t || !['waiter', 'bill'].includes(kind)) return res.status(404).json({ error: 'not_found' });
    if (db.prepare("SELECT 1 FROM table_calls WHERE table_id=? AND kind=? AND handled_at IS NULL").get(t.id, kind)) return res.json({ ok: true, already: true });
    db.prepare('INSERT INTO table_calls(table_id, kind) VALUES (?,?)').run(t.id, kind); res.status(201).json({ ok: true });
  });
  app.get('/waiter', (req, res) => res.sendFile(path.join(__dirname, '../ui/waiter.html')));
  app.get('/m/:code', (req, res) => res.sendFile(path.join(__dirname, '../ui/qr.html')));
  app.get('/scanner', (req, res) => res.sendFile(path.join(__dirname, '../ui/scanner.html')));
  app.get('/api/public/scan/info/:token', (req, res) => {
    const s = db.prepare("SELECT * FROM scan_sessions WHERE token=? AND at > datetime('now','-1 day')").get(String(req.params.token || ''));
    if (!s) return res.status(404).json({ error: 'invalid_session' });
    db.prepare('UPDATE scan_sessions SET seen_at=CURRENT_TIMESTAMP WHERE token=?').run(s.token);
    const cp = db.prepare('SELECT restaurant_name FROM company_profile WHERE id=1').get();
    res.json({ ok: true, restaurant_name: cp?.restaurant_name || 'سامانه انبارداری' });
  });
  app.post('/api/public/scan/:token', (req, res) => {
    const token = String(req.params.token || '');
    const barcode = String(req.body?.barcode || '').trim().slice(0, 100);
    if (!barcode) return res.status(400).json({ error: 'invalid_barcode' });
    const s = db.prepare("SELECT * FROM scan_sessions WHERE token=? AND at > datetime('now','-1 day')").get(token);
    if (!s) return res.status(404).json({ error: 'invalid_session' });
    db.prepare('UPDATE scan_sessions SET barcode=?, at=CURRENT_TIMESTAMP WHERE token=?').run(barcode, token);
    const it = db.prepare('SELECT id, name, unit FROM inventory_items WHERE active=1 AND (barcode=? OR id=?)').get(barcode, Number(barcode) || 0);
    res.json({ ok: true, barcode, item: it || null });
  });

  const fails = new Map(); // ponytail: in-memory per process; resets on restart, fine for single-node LAN app
  app.post('/api/login', (req, res) => {
    if (isFirstSetup()) return res.status(403).json({ error: 'setup_required' });
    const { username, password } = req.body || {};
    const key = String(username ?? '').slice(0, 60) + '|' + req.ip, now = clock(), f = fails.get(key);
    if (f && f.n >= 5 && now - f.t < 15 * 60e3) return res.status(429).json({ error: 'too_many_attempts' });
    const u = db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(String(username ?? ''));
    if (!u || typeof password !== 'string' || !verifyPassword(password, u.password_hash)) {
      fails.set(key, { n: (f && now - f.t < 15 * 60e3 ? f.n : 0) + 1, t: now });
      return res.status(401).json({ error: 'bad_credentials' });
    }
    fails.delete(key);
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions(token, user_id) VALUES (?,?)').run(token, u.id);
    audit(u, 'login');
    res.json({ token, role: u.role, must_change_password: !!u.must_change_password });
  });

  // Waiter app pairing: a one-time code (10 min) scanned from the desktop swaps for a scoped session of the user who issued it.
  app.post('/api/public/waiter/pair/:token', (req, res) => {
    const t = String(req.params.token || '');
    const p = db.prepare("SELECT w.user_id FROM waiter_pairs w JOIN users u ON u.id=w.user_id WHERE w.token=? AND w.used_at IS NULL AND w.created_at > datetime('now','-10 minutes') AND u.active=1").get(t);
    if (!p || db.prepare('UPDATE waiter_pairs SET used_at=CURRENT_TIMESTAMP WHERE token=? AND used_at IS NULL').run(t).changes !== 1) return res.status(404).json({ error: 'invalid_pair' });
    const token = crypto.randomBytes(32).toString('hex'), u = db.prepare('SELECT * FROM users WHERE id=?').get(p.user_id);
    db.prepare("INSERT INTO sessions(token, user_id, scope) VALUES (?,?, 'waiter')").run(token, u.id);
    audit(u, 'waiter.pair');
    res.json({ token, role: u.role, name: u.username });
  });

  // Everything below requires a session.
  app.use('/api', (req, res, next) => {
    const t = (req.headers.authorization || '').replace(/^Bearer /, '');
    const u = t && db.prepare('SELECT u.*, s.scope AS scope FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND u.active=1 AND s.created_at > datetime(\'now\',\'-12 hours\')').get(t);
    if (!u) return res.status(401).json({ error: 'unauthorized' });
    req.user = u;
    next();
  });
  // A waiter-scoped (phone) session reaches only what the floor app needs.
  const WAITER_OK = [['GET', /^\/(me|prefs|rev|tables|menu\/tree|modules|license\/status|tables\/calls\/pending|orders\/waiter)$/], ['POST', /^\/orders$/], ['PUT', /^\/orders\/items\/\d+\/status$/], ['POST', /^\/tables\/calls\/\d+\/handle$/]];
  app.use('/api', (req, res, next) => (req.user.scope !== 'waiter' || WAITER_OK.some(([m, re]) => m === req.method && re.test(req.path)) ? next() : res.status(403).json({ error: 'forbidden' })));
  app.get('/api/rev', (req, res) => res.json({ rev }));
  // Default credentials must be replaced before anything else works (only /me, /me/password, license status, logout-ish calls pass).
  const PW_OK = new Set(['/me', '/me/password', '/license/status', '/public/license']);
  app.use('/api', (req, res, next) => {
    if (!enforcePasswordChange || !req.user.must_change_password || PW_OK.has(req.path)) return next();
    res.status(403).json({ error: 'password_change_required' });
  });
  app.post('/api/me/password', (req, res) => {
    const { current, next: nw } = req.body || {};
    if (typeof current !== 'string' || typeof nw !== 'string' || nw.length < 8 || nw.length > 128 || nw === current || !verifyPassword(current, req.user.password_hash)) return res.status(400).json({ error: 'invalid' });
    const tok = (req.headers.authorization || '').replace(/^Bearer /, '');
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?').run(hashPassword(nw), req.user.id);
      db.prepare('DELETE FROM sessions WHERE user_id=? AND token!=?').run(req.user.id, tok); // other sessions die
    })();
    audit(req.user, 'user.password.change');
    res.json({ ok: true });
  });
  app.use('/api', mods.gate(db));
  app.post('/api/waiter/pair', (req, res) => {
    if (!['admin', 'manager', 'cashier'].includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    if (!mods.isEffective(db, 'orders')) return res.status(403).json({ error: 'module_disabled' });
    db.prepare("DELETE FROM waiter_pairs WHERE created_at < datetime('now','-1 day')").run();
    const token = crypto.randomBytes(16).toString('hex'), url = `${lanBase(req)}/waiter?pair=${token}`;
    db.prepare('INSERT INTO waiter_pairs(token, user_id) VALUES (?,?)').run(token, req.user.id);
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    audit(req.user, 'waiter.pair.issue');
    res.json({ url, expires_min: 10, svg: q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }) });
  });

  app.get('/api/company/profile', (req, res) => { if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' }); const p = db.prepare('SELECT restaurant_name, phone, address, logo_data FROM company_profile WHERE id=1').get(); res.json(p || {}); });
  app.get('/api/me', (req, res) => res.json({ id: req.user.id, username: req.user.username, role: req.user.role, station: req.user.station, must_change_password: !!req.user.must_change_password }));
  app.get('/api/modules', (req, res) => res.json(mods.list(db)));
  app.put('/api/modules/:key', (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    const m = mods.byKey[req.params.key];
    if (!m) return res.status(404).json({ error: 'unknown_module' });
    if (m.core) return res.status(400).json({ error: 'core_module' });
    const enabled = req.body?.enabled === true;
    db.prepare('UPDATE module_flags SET enabled=? WHERE key=?').run(enabled ? 1 : 0, m.key);
    audit(req.user, enabled ? 'module.enable' : 'module.disable', m.key);
    res.json(mods.list(db));
  });
  // Display preferences (calendar / date format / digits): readable by every role, changed by management only. Whitelisted.
  const PREF_OPT = { calendar: ['persian', 'gregory', 'islamic'], date_format: ['numeric', 'short', 'long', 'full'], digits: ['fa', 'latn'], hour12: ['0', '1'] };
  const PREF_DEF = { calendar: 'persian', date_format: 'short', digits: 'fa', hour12: '0' };
  const getPrefs = () => { try { const j = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='prefs'").get()?.value || '{}'); return Object.fromEntries(Object.entries(PREF_DEF).map(([k, d]) => [k, PREF_OPT[k].includes(j[k]) ? j[k] : d])); } catch { return { ...PREF_DEF }; } };
  app.get('/api/prefs', (req, res) => res.json(getPrefs()));
  app.put('/api/prefs', (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    const cur = getPrefs(), b = req.body || {}, next = {};
    for (const k of Object.keys(PREF_DEF)) next[k] = PREF_OPT[k].includes(String(b[k])) ? String(b[k]) : cur[k];
    db.prepare("INSERT INTO settings(key,value) VALUES ('prefs',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(next));
    audit(req.user, 'prefs.update', null); res.json(next);
  });
  // LAN address phones must reach: the machine running the app, not 127.0.0.1 and not a VPN/VM adapter.
  const netOut = (req) => ({ ip: lanIp(), ips: lanIps(), port: req.socket.localPort, https_port: req.app.locals.httpsPort || null });
  app.get('/api/net', (req, res) => { if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' }); res.json(netOut(req)); });
  app.put('/api/net/ip', (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    const ip = String(req.body?.ip ?? '').trim();
    if (ip && !lanIps().some((a) => a.ip === ip)) return res.status(400).json({ error: 'unknown_ip' });
    db.prepare("INSERT INTO settings(key,value) VALUES ('net_ip',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(ip);
    setPinnedIp(ip); audit(req.user, 'net.ip', ip || 'auto');
    res.json(netOut(req));
  });
  // Self-test: does this machine accept TCP on its LAN address? (Windows Firewall is NOT visible from a local connect, so the UI always offers the repair too.)
  const probe = (host, port) => new Promise((ok) => { const c = require('node:net').connect({ host, port, timeout: 1500 }, () => { c.destroy(); ok(true); }); c.on('error', () => ok(false)); c.on('timeout', () => { c.destroy(); ok(false); }); });
  app.get('/api/net/check', async (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    const ip = lanIp(), hp = req.app.locals.httpsPort || null;
    res.json({ ip, http: await probe(ip, req.socket.localPort), https: hp ? await probe(ip, hp) : null, can_fix_firewall: !!host.openFirewall });
  });
  // One UAC prompt adds an inbound allow rule for the app's ports on every network profile (private AND public Wi-Fi).
  app.post('/api/net/firewall', async (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    if (!host.openFirewall) return res.status(409).json({ error: 'not_desktop' });
    try { await host.openFirewall([req.socket.localPort, req.app.locals.httpsPort].filter(Boolean)); audit(req.user, 'net.firewall'); res.json({ ok: true }); }
    catch { res.status(500).json({ error: 'firewall_failed' }); }
  });
  app.get('/api/audit', (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    res.json(db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').all());
  });
  // ---- users: owner(admin) manages everyone; manager may only create/manage cashier + accountant; nobody creates another admin ----
  const MANAGED = ['cashier', 'accountant'];
  const canManage = (actor, target) => actor.role === 'admin' ? target.role !== 'admin' : (actor.role === 'manager' && MANAGED.includes(target.role));
  const userOut = (u) => ({ id: u.id, username: u.username, role: u.role, station: u.station, active: !!u.active });
  app.get('/api/users', (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    res.json(db.prepare("SELECT id, username, role, station, active FROM users WHERE username NOT LIKE '\\_retired\\_%' ESCAPE '\\' ORDER BY id").all().map(userOut));
  });
  app.post('/api/users', (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    const { username, password, role, station } = req.body || {};
    const name = str(username, 40);
    const allowed = req.user.role === 'admin' ? ['cashier', 'accountant', 'manager', 'station'] : MANAGED;
    if (['admin', 'manager', 'station'].includes(role) && !allowed.includes(role)) return res.status(403).json({ error: 'forbidden' });
    if (!name || typeof password !== 'string' || password.length < 8 || password.length > 128 || !allowed.includes(role) || (role === 'station' ? !STATIONS.includes(station) : station != null)) return res.status(400).json({ error: 'invalid' });
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(name)) return res.status(409).json({ error: 'exists' });
    const id = db.prepare('INSERT INTO users(username, password_hash, role, station) VALUES (?,?,?,?)').run(name, hashPassword(password), role, station ?? null).lastInsertRowid;
    audit(req.user, 'user.create', String(id), { role });
    res.status(201).json({ id, username: name, role, station: station ?? null });
  });
  app.put('/api/users/:id', (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
    if (!u) return res.status(404).json({ error: 'not_found' });
    if (u.id === req.user.id || !canManage(req.user, u)) return res.status(403).json({ error: 'forbidden' });
    const b = req.body || {};
    db.transaction(() => {
      if (b.active !== undefined) { db.prepare('UPDATE users SET active=? WHERE id=?').run(b.active ? 1 : 0, u.id); if (!b.active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id); }
      if (b.password !== undefined) {
        if (typeof b.password !== 'string' || b.password.length < 8 || b.password.length > 128) throw Object.assign(new Error('invalid'), { status: 400 });
        db.prepare('UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?').run(hashPassword(b.password), u.id); db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      }
    })();
    audit(req.user, 'user.update', String(u.id), { active: b.active, password_reset: b.password !== undefined });
    res.json(userOut(db.prepare('SELECT * FROM users WHERE id=?').get(u.id)));
  });
  app.use('/api/orders', ordersRouter(db, audit, printing));
  app.use('/api/pos', posRouter(db, audit));
  app.use('/api/inventory', inventoryRouter(db, audit));
  app.use('/api/accounting', accountingRouter(db, audit));
  app.use('/api/crm', crmRouter(db, audit, smsFetch));
  app.use('/api/reports', reportsRouter(db));
  app.get('/api/license/status', (req, res) => res.json(license.status({ admin: MGMT.includes(req.user.role) })));
  app.post('/api/license/activate', async (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    try {
      const p = await license.activateOnline(req.body?.code);
      audit(req.user, 'license.activate', p.customer, { plan: p.plan ?? null, expires: p.expires });
      license.check().catch(() => {});
      res.json(license.status({ admin: true }));
    } catch (e) { if (e instanceof license.LicenseError) return res.status(e.status).json({ error: e.code, message: e.msg }); throw e; }
  });
  app.post('/api/license/notices/:id/ack', (req, res) => { if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' }); license.ackNotice(req.params.id); res.json(license.status({ admin: true })); });
  app.post('/api/license/check', async (req, res) => { if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' }); const ok = await license.check(); res.json({ ok, ...license.status({ admin: true }) }); });
  // One-click update: pre-update backup, then the desktop shell downloads (hash-checked), runs the installer silently and restarts.
  app.post('/api/update/install', async (req, res) => {
    if (!MGMT.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    const u = license.updateInfo(); if (!u) return res.status(404).json({ error: 'no_update' });
    if (!host.installUpdate) return res.status(409).json({ error: 'not_desktop' });
    try {
      fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date(clock()).toISOString().replace(/\D/g, '').slice(0, 14);
      await db.backup(path.join(backupDir, `backup-pre-update-${stamp}.db`));
      audit(req.user, 'update.install', u.version);
      res.json({ ok: true, version: u.version });
      host.installUpdate(u).catch((e) => console.error('update', e.message));
    } catch { res.status(500).json({ error: 'update_failed' }); }
  });
  // Header bell: only alerts for modules that are on AND allowed for this role. No money amounts.
  app.get('/api/notifications', (req, res) => {
    const ok = (k) => mods.isEffective(db, k) && mods.byKey[k].roles.includes(req.user.role);
    const out = [], add = (level, view, title, count) => count > 0 && out.push({ level, view, title, count });
    if (ok('pos')) add('bad', 'pos', 'فاکتور تسویه‌نشده', db.prepare("SELECT COUNT(*) n FROM invoices i WHERE i.status='open' AND NOT EXISTS (SELECT 1 FROM invoice_items ii WHERE ii.invoice_id=i.id AND ii.status IN ('new','preparing','ready'))  AND EXISTS (SELECT 1 FROM invoice_items ii WHERE ii.invoice_id=i.id AND ii.status='delivered')").get().n);
    if (ok('orders')) add('warn', 'orders', 'سفارش در حال آماده‌سازی', db.prepare("SELECT COUNT(DISTINCT ii.invoice_id) n FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE i.status='open' AND ii.status IN ('new','preparing','ready')").get().n);
    if (ok('tables')) add('bad', 'tables', 'درخواست گارسون / صورتحساب', db.prepare('SELECT COUNT(*) n FROM table_calls WHERE handled_at IS NULL').get().n);
    if (ok('inventory')) add('warn', 'inventory', 'کالای رو به اتمام در انبار', db.prepare('SELECT COUNT(*) n FROM inventory_items WHERE active=1 AND qty <= min_qty').get().n);
    if (ok('crm')) add('warn', 'crm', 'کارت عضویت رو به انقضا (۷ روز)', db.prepare('SELECT COUNT(*) n FROM customers WHERE active=1 AND card_id IS NOT NULL AND card_expires_at BETWEEN ? AND ?').get(new Date().toISOString(), new Date(Date.now() + 7 * 864e5).toISOString()).n);
    if (ok('accounting')) { const t = new Date().toISOString().slice(0, 10), soon = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
      add('bad', 'accounting', 'چک سررسید گذشته', db.prepare("SELECT COUNT(*) n FROM cheques WHERE status='in_progress' AND due_date < ?").get(t).n);
      add('warn', 'accounting', 'چک با سررسید تا ۷ روز آینده', db.prepare("SELECT COUNT(*) n FROM cheques WHERE status='in_progress' AND due_date BETWEEN ? AND ?").get(t, soon).n); }
    const ls = license.status({ admin: MGMT.includes(req.user.role) });
    if (MGMT.includes(req.user.role) && (ls.warn || ls.frozen)) out.push({ level: 'bad', view: 'settings', title: ls.message || 'هشدار لایسنس', count: 1 });
    res.json({ total: out.reduce((a, x) => a + x.count, 0), items: out });
  });
  app.use('/api/dashboard', dashboardRouter(db, license));
  app.use('/api/backup', backupRouter(db, backupDir, audit, clock, host));
  app.use('/api/menu', menuRouter(db, uploadDir, audit));
  app.use('/api/themes', themesRouter(db, audit));
  app.use('/api/sync', syncRouter(db, audit, { fetchImpl: syncFetch }));
  app.use('/api/tables', tablesRouter(db, audit, clock, uploadDir));
  app.use('/api/reservations', reservationsRouter(db, audit, clock));
  // Placeholder per module until its milestone lands; proves gating end to end.
  mods.MODULES.filter((m) => !['menu', 'tables', 'inventory', 'accounting', 'crm', 'reports'].includes(m.key)).forEach((m) => app.get(`/api/${m.key}/ping`, (req, res) => res.json({ ok: true, module: m.key })));
  app.use((err, req, res, next) => { if (!err.status || err.status >= 500) console.error(err); res.status(err.status || 500).json({ error: err.type || (err.status < 500 && err.message) || 'server_error' }); });
  return app;
}

if (require.main === module) {
  const dbFile = process.env.RESTAURANT_DB || path.join(__dirname, '../../data/restaurant.db');
  require('node:fs').mkdirSync(path.dirname(dbFile), { recursive: true });
  const port = Number(process.env.PORT || 8800);
  createApp({ dbPath: dbFile, enforcePasswordChange: true, enforceSetup: true }).listen(port, '0.0.0.0', () => console.log(`listening :${port}`));
}
module.exports = { createApp };
