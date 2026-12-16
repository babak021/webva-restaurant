// Trial + Ed25519 license bound to this machine, enforced together with the webva license server (cloud.webva.ir).
// Local: trial start lives in 3 places (DB + 2 HMAC-signed files outside the data dir); any tamper fails CLOSED. The clock only
// moves forward (rollback never gives time back) and is pushed forward by the server's signed time.
// Server: every launch (and every 6h) the install registers itself; the server keeps the trial per device (reinstall never resets it),
// can extend, suspend or move a license, and answers with a status signed by this app's key and bound to our random nonce,
// so it cannot be forged or replayed. Activation: purchased code + HWID -> signed token, one device per code.
// Offline: a license keeps working offline up to grace_days (set per app in the panel); a trial must reach the server within
// TRIAL_OFFLINE_DAYS of first run. Both rules are on wherever the heartbeat runs (requireOnline; off only for in-memory test apps). App holds only the PUBLIC key.
// shortcut: stops reinstall/clock/file-copy/forged-server tricks, not a patched binary. Upgrade path: code signing + asar integrity.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isDate } = require('./ledger');

const DAY = 864e5, TRIAL_DAYS = 30, TRIAL_OFFLINE_DAYS = 3, WARN_DAYS = 7, APP = 'RESTAURANT', ACTIVATION_URL = 'https://webva.ir';
const FILES = ['rt.dat', 'rt.cfg'], NET_FILE = 'rt.net';

function defaultMachineId() {
  let raw = '';
  try {
    if (process.platform === 'win32') raw = require('node:child_process').execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true });
    else raw = fs.readFileSync('/etc/machine-id', 'utf8');
  } catch { raw = os.hostname(); }
  return 'HW-' + crypto.createHash('sha256').update(raw.trim()).digest('hex').slice(0, 16).toUpperCase();
}
function defaultStateDir() {
  return process.platform === 'win32' ? path.join(process.env.ProgramData || 'C:\\ProgramData', 'RestaurantOS') : path.join(os.homedir(), '.local/share/restaurant-os');
}
function defaultPublicKey() {
  try { return fs.readFileSync(path.join(__dirname, 'license_public.pem'), 'utf8'); } catch { return null; }
}

class LicenseError extends Error { constructor(status, code, message) { super(code); this.status = status; this.code = code; this.msg = message; } }

const API_URL = process.env.WEBVA_LICENSE_API || 'https://cloud.webva.ir/api/v1';
const VER = (() => { try { return require('../../package.json').version; } catch { return '0.0.0'; } })();

function createLicense({ db, stateDir = defaultStateDir(), publicKey = defaultPublicKey(), machineId = defaultMachineId, clock = Date.now, apiUrl = API_URL, fetchImpl = globalThis.fetch, appVersion = VER, requireOnline = true }) {
  const hwid = machineId();
  const key = crypto.createHash('sha256').update('restaurant-os-state-v1|' + hwid).digest();
  const hmac = (s) => crypto.createHmac('sha256', key).update(s).digest('hex');
  const mac = (fr, ls) => hmac(`${fr}|${ls}`);
  const macOk = (m, want) => typeof m === 'string' && m.length === 64 && crypto.timingSafeEqual(Buffer.from(m), Buffer.from(want));
  const getS = (k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value ?? null;
  const setS = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
  const readFile = (n) => { try { return fs.readFileSync(path.join(stateDir, n), 'utf8'); } catch { return null; } };
  const writeFile = (n, txt) => { try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(path.join(stateDir, n), txt); } catch { /* read-only dir: DB copy still holds it */ } };

  // each source: null (absent) | 'bad' (present but invalid) | {first_run, last_seen}
  const parse = (txt) => {
    if (txt == null) return null;
    try {
      const j = JSON.parse(txt);
      return Number.isFinite(j.first_run) && Number.isFinite(j.last_seen) && macOk(j.mac, mac(j.first_run, j.last_seen)) ? { first_run: j.first_run, last_seen: j.last_seen } : 'bad';
    } catch { return 'bad'; }
  };
  const persist = (s) => { const txt = JSON.stringify({ ...s, mac: mac(s.first_run, s.last_seen) }); setS('license.state', txt); FILES.forEach((n) => writeFile(n, txt)); };
  const srcs = [parse(getS('license.state')), ...FILES.map((n) => parse(readFile(n)))];
  const good = srcs.filter((x) => x && x !== 'bad');
  const nowRaw = clock();
  let st;
  if (srcs.includes('bad')) st = { first_run: 0, last_seen: Math.max(nowRaw, ...good.map((g) => g.last_seen)) }; // tamper -> expired, never extra time
  else if (good.length) st = { first_run: Math.min(...good.map((g) => g.first_run)), last_seen: Math.max(nowRaw, ...good.map((g) => g.last_seen)) };
  else st = { first_run: nowRaw, last_seen: nowRaw };
  persist(st);

  // Monotonic clock: moving the system clock back never un-expires anything.
  const now = () => {
    const t = Math.max(clock(), st.last_seen);
    if (t - st.last_seen >= 60000) { st.last_seen = t; persist(st); }
    return t;
  };

  // Last verified server answer, sealed like the trial clock (tampered = never contacted).
  const netMac = (n) => hmac(`net|${n.last_ok}|${n.trial_end}|${n.state}|${n.lid}`);
  const parseNet = (txt) => { try { const j = JSON.parse(txt); return Number.isFinite(j.last_ok) && macOk(j.mac, netMac(j)) ? j : null; } catch { return null; } };
  let net = [parseNet(getS('license.net')), parseNet(readFile(NET_FILE))].filter(Boolean).sort((a, b) => b.last_ok - a.last_ok)[0] || null;
  const saveNet = (n) => { net = n; const txt = JSON.stringify({ ...n, mac: netMac(n) }); setS('license.net', txt); writeFile(NET_FILE, txt); };
  let installId = getS('license.install_id');
  if (!/^[0-9a-f]{32}$/.test(installId || '')) { installId = crypto.randomBytes(16).toString('hex'); setS('license.install_id', installId); }

  const verifySigned = (token) => {
    if (typeof token !== 'string' || token.length > 4000) throw new LicenseError(400, 'invalid_license');
    const parts = token.trim().split('.');
    if (parts.length !== 2) throw new LicenseError(400, 'invalid_license');
    try {
      if (!crypto.verify(null, Buffer.from(parts[0]), publicKey, Buffer.from(parts[1], 'base64url'))) throw new Error('sig');
      return JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    } catch { throw new LicenseError(400, 'invalid_license'); }
  };
  const verify = (token) => {
    const payload = verifySigned(token);
    if (payload?.v !== 1 || payload.kind !== undefined || (payload.app !== undefined && payload.app !== APP) || payload.hwid !== hwid
      || typeof payload.customer !== 'string' || payload.customer.length > 100 || !(payload.expires === null || isDate(payload.expires))) throw new LicenseError(400, 'invalid_license');
    return payload;
  };

  let current = null;
  const tokenFile = path.join(stateDir, 'lic.json');
  if (publicKey) for (const t of [getS('license.token'), (() => { try { return JSON.parse(fs.readFileSync(tokenFile, 'utf8')).token; } catch { return null; } })()]) {
    try { if (t) { current = verify(t); break; } } catch { /* ignore invalid stored token */ }
  }
  function storeToken(token, p) {
    setS('license.token', token.trim());
    try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(tokenFile, JSON.stringify({ token: token.trim() })); } catch { /* DB copy remains */ }
    current = p;
  }
  const dropToken = () => { setS('license.token', ''); try { fs.rmSync(tokenFile, { force: true }); } catch { /* best effort */ } current = null; };
  function activate(token) {
    if (!publicKey) throw new LicenseError(409, 'license_not_configured');
    const p = verify(token);
    if (p.expires !== null && Date.parse(p.expires + 'T00:00:00Z') <= now()) throw new LicenseError(400, 'license_expired');
    storeToken(token, p);
    saveNet({ last_ok: now(), trial_end: net?.trial_end ?? null, state: 'licensed', lid: p.lid ?? null });
    return p;
  }

  const post = async (ep, body) => {
    const u = new URL(apiUrl + ep);
    if (u.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error('insecure_url');
    const r = await fetchImpl(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  const ident = () => ({ hwid, install_id: installId, ts: clock(), nonce: crypto.randomBytes(16).toString('hex'), machine: os.hostname().slice(0, 80), os: `${os.platform()} ${os.release()}`.slice(0, 80), app_version: appVersion });
  async function activateOnline(code) {
    if (!publicKey) throw new LicenseError(409, 'license_not_configured');
    if (typeof code !== 'string' || !/^[A-Za-z0-9-]{8,40}$/.test(code.trim())) throw new LicenseError(400, 'invalid_code');
    let r;
    try { r = await post('/activate', { key: code.trim().toUpperCase(), ...ident() }); }
    catch { throw new LicenseError(503, 'license_server_unreachable', 'اتصال به سرور لایسنس برقرار نشد. اینترنت را بررسی کنید.'); }
    if (r.status !== 200 || !r.json.token) throw new LicenseError(r.status >= 400 && r.status < 600 ? r.status : 400, r.json.error || 'activation_failed', r.json.message);
    const p = activate(r.json.token);
    await check().catch(() => false);
    return p;
  }
  const json = (k) => { try { return JSON.parse(getS(k) || 'null'); } catch { return null; } };
  const verNum = (v) => String(v).split('.').map(Number);
  const newer = (a, b) => { const x = verNum(a), y = verNum(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  // Heartbeat: registers this install, syncs trial/license state, delivers notices + signed update info. Failure is silent.
  async function check() {
    if (!publicKey) return false;
    const id = ident();
    let r;
    try { r = await post('/check', { app: APP, first_run: st.first_run || clock(), lid: current?.lid || '', expires: current?.expires || '', ack: json('license.ack') || [], ...id }); } catch { return false; }
    if (r.status !== 200 || typeof r.json.status !== 'string') return false;
    let s;
    try { s = verifySigned(r.json.status); } catch { return false; }
    if (s?.v !== 1 || s.kind !== 'status' || s.app !== APP || s.hwid !== hwid || s.nonce !== id.nonce || !Number.isFinite(s.ts) || Math.abs(s.ts - clock()) > 15 * 60e3
      || !(s.trial_expires === null || isDate(s.trial_expires))) return false;
    if (s.ts > st.last_seen) { st.last_seen = s.ts; persist(st); } // server time only ever pushes our clock forward
    setS('license.ack', '[]');
    if (typeof r.json.token === 'string') { try { storeToken(r.json.token, verify(r.json.token)); } catch { /* bad token ignored */ } }
    if (['revoked', 'suspended', 'license_expired'].includes(s.state) && current && (!s.lid || s.lid === current.lid)) dropToken();
    saveNet({ last_ok: now(), trial_end: s.trial_expires, state: s.state, lid: s.lid ?? null });
    setS('license.notices', JSON.stringify((Array.isArray(r.json.notices) ? r.json.notices : []).slice(0, 5).map((n) => ({ id: Number(n.id), level: n.level === 'bad' ? 'bad' : 'warn', text: String(n.text || '').slice(0, 400) }))));
    const u = r.json.update; let info = null;
    try {
      if (u && /^\d+\.\d+\.\d+$/.test(u.version) && /^https:\/\//.test(u.url) && /^[0-9a-f]{64}$/.test(u.sha256) && newer(u.version, appVersion)
        && crypto.verify(null, Buffer.from(`${u.version}|${u.url}|${u.sha256}`), publicKey, Buffer.from(String(u.sig), 'base64url')))
        info = { version: u.version, url: u.url, sha256: u.sha256, size: Number(u.size) || 0, notes: String(u.notes || '').slice(0, 1000), mandatory: !!u.mandatory };
    } catch { info = null; }
    setS('update.info', JSON.stringify(info));
    setS('license.last_check', new Date().toISOString());
    return true;
  }
  function ackNotice(id) {
    const left = (json('license.notices') || []).filter((n) => n.id !== Number(id));
    setS('license.notices', JSON.stringify(left)); setS('license.ack', JSON.stringify([...(json('license.ack') || []), Number(id)].slice(-50)));
  }
  const updateInfo = () => { const u = json('update.info'); return u && newer(u.version, appVersion) ? u : null; };

  const MSG = {
    revoked: 'لایسنس این دستگاه به دستگاه دیگری منتقل شده است. برای ادامه با پشتیبانی webva.ir تماس بگیرید.',
    suspended: 'لایسنس این برنامه غیرفعال شده است. با پشتیبانی webva.ir تماس بگیرید.',
    offline: 'برای ادامه کار، برنامه باید یک بار به اینترنت وصل شود تا اعتبار آن بررسی شود.',
  };
  function status({ admin = false } = {}) {
    const t = now();
    const lastOk = net?.last_ok ?? 0;
    let s;
    if (current) {
      const left = current.expires === null ? null : Math.ceil((Date.parse(current.expires + 'T00:00:00Z') - t) / DAY);
      const grace = Number.isFinite(current.grace_days) ? current.grace_days : 0;
      if (left !== null && left <= 0) s = { state: 'license_expired', days_left: 0, frozen: true, warn: true, message: 'اعتبار لایسنس به پایان رسیده است. برای ادامه، لایسنس جدید را از webva.ir تهیه و فعال کنید.' };
      else if (requireOnline && grace > 0 && t - lastOk > grace * DAY) s = { state: 'licensed', days_left: left, frozen: true, warn: true, message: MSG.offline };
      else s = { state: 'licensed', days_left: left, frozen: false, warn: left !== null && left <= WARN_DAYS, message: left !== null && left <= WARN_DAYS ? `${left} روز تا پایان اعتبار لایسنس باقی مانده است.` : '' };
      s.customer = current.customer; s.plan = current.plan ?? null; s.expires = current.expires;
    } else {
      // Server trial end wins once known (only the panel can extend it); until then the local 30 days, capped by the offline rule.
      const end = net?.trial_end ? Date.parse(net.trial_end + 'T00:00:00Z') : st.first_run + TRIAL_DAYS * DAY;
      const left = Math.ceil((end - t) / DAY);
      if (net && (net.state === 'revoked' || net.state === 'suspended')) s = { state: 'license_expired', days_left: 0, frozen: true, warn: true, message: MSG[net.state] };
      else if (left <= 0) s = { state: 'trial_expired', days_left: 0, frozen: true, warn: true, message: 'دوره آزمایشی به پایان رسیده است. برای ادامه کار، لایسنس را از webva.ir خریداری و فعال کنید.' };
      else if (requireOnline && !net && t - st.first_run > TRIAL_OFFLINE_DAYS * DAY) s = { state: 'trial', days_left: left, frozen: true, warn: true, message: MSG.offline };
      else s = { state: 'trial', days_left: left, frozen: false, warn: left <= WARN_DAYS, message: left <= WARN_DAYS ? `${left} روز از دوره آزمایشی باقی مانده است. لایسنس را از webva.ir تهیه کنید.` : '' };
    }
    s.activation_url = ACTIVATION_URL; s.version = appVersion;
    s.last_check = lastOk ? new Date(lastOk).toISOString() : null;
    const nt = json('license.notices') || [];
    if (nt.length && !s.frozen) { s.warn = true; s.message = nt[0].text; }
    if (admin) { s.hwid = hwid; s.notices = nt; s.update = updateInfo(); }
    return s;
  }
  return { status, activate, activateOnline, check, ackNotice, updateInfo, isFrozen: () => status().frozen, LicenseError, hwid, installId, version: appVersion };
}
module.exports = { createLicense, LicenseError };
