const express = require('express');
const MGMT = ['admin', 'manager']; // management tier: owner + manager
const { parseToman, str, normalizeMobile } = require('../util');
const { getSetting, setSetting } = require('../lib');
const { ADAPTERS, SMS_PROVIDERS } = require('../sms');
const posting = require('../posting');

function crmRouter(db, audit, smsFetch) {
  const r = express.Router();
  const admin = (req, res, next) => (MGMT.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }));
  // cashier + accountant may look at the customer club but never change it.
  r.use((req, res, next) => (['cashier', 'accountant'].includes(req.user.role) && !['GET', 'HEAD'].includes(req.method) ? res.status(403).json({ error: 'forbidden' }) : next()));
  const cust = (id) => db.prepare('SELECT * FROM customers WHERE id=?').get(id);
  const card = (id) => db.prepare('SELECT * FROM customer_cards WHERE id=? AND active=1').get(id);
  const outC = (c) => ({ id: c.id, name: c.name, mobile: c.mobile, card_id: c.card_id, card_expires_at: c.card_expires_at, card_valid: !!c.card_id && (!c.card_expires_at || c.card_expires_at > new Date().toISOString()), sms_consent: !!c.sms_consent, points: c.points, active: !!c.active });

  // ---- membership cards (management defines; customer buys one for a period) ----
  const HEX = /^#[0-9a-fA-F]{6}$/;
  const cardOut = (c) => ({ id: c.id, name: c.name, discount_percent: c.discount_percent, price_toman: String(c.price_toman), duration_days: c.duration_days, color: c.color, points_mult: c.points_mult,
    perks: (() => { try { return JSON.parse(c.perks); } catch { return []; } })(), description: c.description, active: !!c.active,
    members: db.prepare('SELECT COUNT(*) n FROM customers WHERE card_id=? AND active=1 AND (card_expires_at IS NULL OR card_expires_at > ?)').get(c.id, new Date().toISOString()).n });
  r.get('/cards', (req, res) => res.json(db.prepare('SELECT * FROM customer_cards ORDER BY id').all().map(cardOut)));
  const cardInput = (b, cur = {}) => {
    const name = b.name === undefined ? cur.name : str(b.name, 60);
    const pct = b.discount_percent === undefined ? cur.discount_percent : b.discount_percent;
    const price = b.price_toman === undefined ? cur.price_toman : parseToman(b.price_toman);
    const days = b.duration_days === undefined ? cur.duration_days : b.duration_days;
    const color = b.color === undefined ? cur.color : b.color;
    const mult = b.points_mult === undefined ? cur.points_mult : b.points_mult;
    const perks = b.perks === undefined ? JSON.parse(cur.perks || '[]') : b.perks;
    const desc = b.description === undefined ? cur.description : (typeof b.description === 'string' ? b.description.trim().slice(0, 200) : null);
    if (!name || !Number.isInteger(pct) || pct < 0 || pct > 100 || price === null || price === undefined || !HEX.test(color || '#6c5ce7')) return null;
    if (days != null && !(Number.isInteger(days) && days >= 1 && days <= 3650)) return null;
    if (!Number.isInteger(mult) || mult < 100 || mult > 1000) return null;
    if (!Array.isArray(perks) || perks.length > 12 || perks.some((x) => typeof x !== 'string' || !x.trim() || x.length > 80)) return null;
    return { name, pct, price, days: days ?? null, color: color || '#6c5ce7', mult, perks: JSON.stringify(perks.map((x) => x.trim())), desc: desc || null };
  };
  r.post('/cards', admin, (req, res) => {
    const v = cardInput({ price_toman: 0, points_mult: 100, ...(req.body || {}) });
    if (!v) return res.status(400).json({ error: 'invalid' });
    const id = db.prepare('INSERT INTO customer_cards(name, discount_percent, price_toman, duration_days, color, points_mult, perks, description) VALUES (?,?,?,?,?,?,?,?)').run(v.name, v.pct, v.price, v.days, v.color, v.mult, v.perks, v.desc).lastInsertRowid;
    audit(req.user, 'crm.card.create', String(id));
    res.status(201).json(cardOut(db.prepare('SELECT * FROM customer_cards WHERE id=?').get(id)));
  });
  r.put('/cards/:id', admin, (req, res) => {
    const c = db.prepare('SELECT * FROM customer_cards WHERE id=?').get(req.params.id);
    if (!c) return res.status(404).json({ error: 'not_found' });
    const v = cardInput(req.body || {}, c);
    if (!v) return res.status(400).json({ error: 'invalid' });
    db.prepare('UPDATE customer_cards SET name=?, discount_percent=?, price_toman=?, duration_days=?, color=?, points_mult=?, perks=?, description=?, active=? WHERE id=?')
      .run(v.name, v.pct, v.price, v.days, v.color, v.mult, v.perks, v.desc, req.body?.active === undefined ? c.active : req.body.active ? 1 : 0, c.id);
    audit(req.user, 'crm.card.update', String(c.id));
    res.json(cardOut(db.prepare('SELECT * FROM customer_cards WHERE id=?').get(c.id)));
  });
  // Sell / renew a membership: starts now, or stacks on the unexpired remainder. Posts revenue when accounting is on.
  r.post('/customers/:id/membership', (req, res) => {
    const c = cust(req.params.id), cd = card(Number(req.body?.card_id)), method = req.body?.method;
    if (!c || !cd) return res.status(404).json({ error: 'not_found' });
    if (!['cash', 'card', 'online'].includes(method)) return res.status(400).json({ error: 'invalid' });
    const now = new Date(), cur = c.card_id === cd.id && c.card_expires_at && c.card_expires_at > now.toISOString() ? new Date(c.card_expires_at) : now;
    const ends = cd.duration_days ? new Date(cur.getTime() + cd.duration_days * 864e5).toISOString() : null;
    db.transaction(() => {
      db.prepare('UPDATE customers SET card_id=?, card_started_at=?, card_expires_at=? WHERE id=?').run(cd.id, now.toISOString(), ends, c.id);
      db.prepare('INSERT INTO membership_sales(customer_id, card_id, price_toman, method, starts_at, ends_at, user_id) VALUES (?,?,?,?,?,?,?)').run(c.id, cd.id, cd.price_toman, method, cur.toISOString(), ends, req.user.id);
      if (cd.price_toman > 0) posting.membership(db, cd.id, c.id, method, cd.price_toman, req.user.id);
    })();
    audit(req.user, 'crm.membership.sell', String(c.id), { card_id: cd.id });
    res.status(201).json(view(cust(c.id)));
  });

  // ---- customers
  const view = (c) => {
    const cd = c.card_id ? db.prepare('SELECT name FROM customer_cards WHERE id=?').get(c.card_id) : null;
    return { ...outC(c), card_name: cd?.name ?? null,
      history: db.prepare("SELECT id number, settled_at, payable_toman FROM invoices WHERE customer_id=? AND status='settled' ORDER BY id DESC LIMIT 100").all(c.id).map((h) => ({ ...h, payable_toman: String(h.payable_toman) })),
      points_log: db.prepare('SELECT delta, reason, ref, at FROM points_log WHERE customer_id=? ORDER BY id DESC LIMIT 100').all(c.id) };
  };
  r.get('/customers', (req, res) => {
    const q = typeof req.query.q === 'string' ? `%${req.query.q.replace(/[%_]/g, '')}%` : '%';
    res.json(db.prepare('SELECT * FROM customers WHERE active=1 AND (name LIKE ? OR mobile LIKE ?) ORDER BY id DESC LIMIT 200').all(q, q).map(outC));
  });
  r.get('/customers/:id', (req, res) => { const c = cust(req.params.id); c ? res.json(view(c)) : res.status(404).json({ error: 'not_found' }); });
  r.post('/customers', (req, res) => {
    const b = req.body || {}, name = str(b.name, 80), mobile = normalizeMobile(b.mobile);
    if (!name || !mobile) return res.status(400).json({ error: 'invalid' });
    if (db.prepare('SELECT 1 FROM customers WHERE mobile=?').get(mobile)) return res.status(409).json({ error: 'mobile_exists' });
    const id = db.prepare('INSERT INTO customers(name, mobile, sms_consent) VALUES (?,?,?)').run(name, mobile, b.sms_consent === true ? 1 : 0).lastInsertRowid;
    audit(req.user, 'crm.customer.create', String(id));
    res.status(201).json(outC(cust(id)));
  });
  r.put('/customers/:id', (req, res) => {
    const c = cust(req.params.id);
    if (!c) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {};
    const name = b.name === undefined ? c.name : str(b.name, 80);
    const mobile = b.mobile === undefined ? c.mobile : normalizeMobile(b.mobile);
    const cardId = b.card_id === null ? null : c.card_id; // cards are only granted by selling a membership
    if (!name || !mobile) return res.status(400).json({ error: 'invalid' });
    if (mobile !== c.mobile && db.prepare('SELECT 1 FROM customers WHERE mobile=?').get(mobile)) return res.status(409).json({ error: 'mobile_exists' });
    db.prepare('UPDATE customers SET name=?, mobile=?, card_id=?, sms_consent=?, active=? WHERE id=?')
      .run(name, mobile, cardId, b.sms_consent === undefined ? c.sms_consent : b.sms_consent ? 1 : 0, b.active === undefined ? c.active : b.active ? 1 : 0, c.id);
    audit(req.user, 'crm.customer.update', String(c.id));
    res.json(view(cust(c.id)));
  });
  r.post('/customers/:id/points', admin, (req, res) => {
    const c = cust(req.params.id), delta = req.body?.delta, reason = str(req.body?.reason, 200);
    if (!c) return res.status(404).json({ error: 'not_found' });
    if (!Number.isSafeInteger(delta) || delta === 0 || !reason) return res.status(400).json({ error: 'invalid' });
    if (c.points + delta < 0) return res.status(409).json({ error: 'insufficient_points' });
    db.transaction(() => {
      db.prepare('UPDATE customers SET points = points + ? WHERE id=?').run(delta, c.id);
      db.prepare('INSERT INTO points_log(customer_id, delta, reason, user_id) VALUES (?,?,?,?)').run(c.id, delta, reason, req.user.id);
    })();
    audit(req.user, 'crm.points.adjust', String(c.id), { delta, reason });
    res.json(view(cust(c.id)));
  });

  r.get('/settings', (req, res) => res.json({ points_rate_toman: String(Number(getSetting(db, 'points_rate_toman', '10000'))) }));
  r.put('/settings', admin, (req, res) => {
    const rate = parseToman(req.body?.points_rate_toman);
    if (!rate) return res.status(400).json({ error: 'invalid' });
    setSetting(db, 'points_rate_toman', rate);
    audit(req.user, 'crm.settings', null, { points_rate_toman: rate });
    res.json({ points_rate_toman: String(rate) });
  });

  // ---- SMS panel. ponytail: api key stored plaintext in the local DB (never returned); encrypt with OS keystore (DPAPI) at packaging.
  const smsCfg = () => ({ provider: getSetting(db, 'sms.provider'), api_key: getSetting(db, 'sms.api_key'), line_number: getSetting(db, 'sms.line_number') });
  r.get('/sms/settings', admin, (req, res) => {
    const c = smsCfg();
    res.json({ provider: c.provider, line_number: c.line_number, api_key_set: !!c.api_key, api_key_hint: c.api_key ? '••••' + c.api_key.slice(-4) : null, providers: SMS_PROVIDERS });
  });
  r.put('/sms/settings', admin, (req, res) => {
    const { provider, api_key, line_number } = req.body || {};
    const cur = smsCfg();
    const key = api_key === undefined || api_key === '' ? cur.api_key : api_key;
    if (!SMS_PROVIDERS.includes(provider) || typeof key !== 'string' || key.length < 8 || key.length > 200 || !/^\d{3,15}$/.test(String(line_number ?? ''))) return res.status(400).json({ error: 'invalid' });
    setSetting(db, 'sms.provider', provider); setSetting(db, 'sms.api_key', key); setSetting(db, 'sms.line_number', String(line_number));
    audit(req.user, 'crm.sms.settings', null, { provider, line_number: String(line_number) }); // key deliberately not logged
    res.json({ ok: true });
  });
  r.get('/sms/log', admin, (req, res) => res.json(db.prepare('SELECT * FROM sms_log ORDER BY id DESC LIMIT 500').all()));
  r.post('/sms/send', admin, async (req, res) => {
    try {
      const text = str(req.body?.text, 500), a = req.body?.audience || {};
      if (!text) return res.status(400).json({ error: 'text_required' });
      let rows;
      if (a.all === true) rows = db.prepare('SELECT * FROM customers WHERE active=1').all();
      else if (Number.isInteger(a.card_id)) rows = db.prepare('SELECT * FROM customers WHERE active=1 AND card_id=?').all(a.card_id);
      else if (Array.isArray(a.customer_ids) && a.customer_ids.length <= 1000 && a.customer_ids.every(Number.isInteger))
        rows = a.customer_ids.map(cust).filter((c) => c && c.active);
      else return res.status(400).json({ error: 'invalid_audience' });
      const cfg = smsCfg();
      if (!cfg.api_key || !cfg.provider) return res.status(409).json({ error: 'sms_not_configured' });
      const ok = rows.filter((c) => c.sms_consent), skipped = rows.length - ok.length; // consent is mandatory: no consent, no message
      const log = db.prepare('INSERT INTO sms_log(customer_id, mobile, text, status, provider_ref, error, user_id) VALUES (?,?,?,?,?,?,?)');
      let sent = 0, failed = 0, hardFail = false;
      for (let i = 0; i < ok.length; i += 100) {
        const chunk = ok.slice(i, i + 100);
        let results;
        try {
          results = await ADAPTERS[cfg.provider]({ fetch: smsFetch, apiKey: cfg.api_key, line: cfg.line_number, mobiles: chunk.map((c) => c.mobile), text });
        } catch (e) {
          hardFail = true;
          chunk.forEach((c) => log.run(c.id, c.mobile, text, 'failed', null, String(e.message).slice(0, 200), req.user.id));
          failed += chunk.length;
          continue;
        }
        results.forEach((x, k) => {
          log.run(chunk[k].id, x.mobile, text, x.ok ? 'sent' : 'failed', x.ref ?? null, x.error ?? null, req.user.id);
          x.ok ? sent++ : failed++;
        });
      }
      audit(req.user, 'crm.sms.send', null, { sent, failed, skipped });
      if (hardFail && sent === 0) return res.status(502).json({ error: 'provider_failed', sent, failed, skipped_no_consent: skipped });
      res.json({ sent, failed, skipped_no_consent: skipped });
    } catch (e) { res.status(500).json({ error: 'server_error' }); }
  });
  return r;
}
module.exports = { crmRouter };
