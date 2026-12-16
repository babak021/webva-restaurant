// RestaurantOS end to end against the REAL license vault (cloud.webva.ir code, php -S): server-side trial, install registry, activation,
// one device per key, move to a new device revokes the old one, forged/replayed server answers are ignored. Skipped without php.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { createLicense } = require('../app/server/license.js');

const VAULT = path.join(__dirname, '../../webva/license-vault');
const hasPhp = fs.existsSync(VAULT) && spawnSync('php', ['-r', 'exit(function_exists("sodium_crypto_sign") && class_exists("PDO") ? 0 : 1);']).status === 0;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rst-cloud-'));
const DAY = 864e5;

async function vault() {
  const dir = tmp(); fs.mkdirSync(dir + '/etc/keys', { recursive: true });
  const env = { ...process.env, WVL_DB: dir + '/v.sqlite', WVL_ETC: dir + '/etc' };
  const cli = (...a) => { const r = spawnSync('php', [VAULT + '/cli.php', ...a], { env, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout.trim(); };
  cli('init');
  const pem = cli('new-app', 'RESTAURANT', 'رستوران', 'RST', '/^HW-[0-9A-F]{16}$/', '30', '0').split('\n').slice(1).join('\n') + '\n';
  const port = 19000 + Math.floor(Math.random() * 500);
  const srv = spawn('php', ['-S', `127.0.0.1:${port}`, VAULT + '/public.php'], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  const sql = (q) => spawnSync('php', ['-r', `$p=new PDO('sqlite:${dir}/v.sqlite');$s=$p->query(${JSON.stringify(q)});echo json_encode($s?$s->fetchAll(PDO::FETCH_ASSOC):[]);`], { encoding: 'utf8' }).stdout;
  return { cli, pem, url: `http://127.0.0.1:${port}`, sql: (q) => JSON.parse(sql(q) || '[]'), stop: () => srv.kill() };
}
function client(v, hwid, clock = { t: Date.now() }, extra = {}) {
  const db = new Database(':memory:'); db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)');
  const stateDir = extra.stateDir || tmp();
  return { lic: createLicense({ db, stateDir, publicKey: v.pem, machineId: () => hwid, apiUrl: v.url + '/api/v1', clock: () => clock.t, ...extra }), clock, stateDir };
}

test('cloud e2e: install registers, trial on server, activation, one device, move revokes old device', { skip: !hasPhp }, async () => {
  const v = await vault();
  try {
    const A = client(v, 'HW-AAAAAAAAAAAAAAAA');
    assert.strictEqual(A.lic.status().state, 'trial');
    assert.strictEqual(await A.lic.check(), true);
    assert.strictEqual(v.sql('SELECT COUNT(*) n FROM installs')[0].n, 1);
    assert.strictEqual(v.sql('SELECT COUNT(*) n FROM trials')[0].n, 1);
    assert.strictEqual(A.lic.status().days_left, 30);
    // reinstall on the same machine (new DB, new state dir): the server still has the trial start
    v.sql("UPDATE trials SET started_at=started_at-40*86400");
    const A2 = client(v, 'HW-AAAAAAAAAAAAAAAA');
    assert.strictEqual(A2.lic.status().state, 'trial'); // local view is fresh...
    await A2.lic.check();
    assert.strictEqual(A2.lic.status().state, 'trial_expired'); // ...until the server answers
    // activation
    const code = v.cli('issue', 'RESTAURANT', 'رستوران رز', 'never');
    const p = await A2.lic.activateOnline(code.toLowerCase());
    assert.strictEqual(p.customer, 'رستوران رز');
    assert.strictEqual(A2.lic.status().state, 'licensed');
    const B = client(v, 'HW-BBBBBBBBBBBBBBBB');
    await assert.rejects(B.lic.activateOnline(code), (e) => e.code === 'already_bound' && /دستگاه دیگری/.test(e.msg));
    // admin moves the license to B: B activates, A loses it on its next check
    v.cli('unbind', String(v.sql('SELECT id FROM licenses')[0].id));
    await B.lic.activateOnline(code);
    assert.strictEqual(B.lic.status().state, 'licensed');
    await A2.lic.check();
    assert.notStrictEqual(A2.lic.status().state, 'licensed');
    assert.strictEqual(A2.lic.status().frozen, true);
    // suspend reaches B
    v.cli('suspend', String(v.sql('SELECT id FROM licenses')[0].id));
    await B.lic.check();
    assert.strictEqual(B.lic.status().frozen, true);
  } finally { v.stop(); }
});

test('cloud e2e: trial must reach the server within 3 days; forged or replayed server answers are ignored', { skip: !hasPhp }, async () => {
  const v = await vault();
  try {
    const clock = { t: Date.now() };
    const off = client(v, 'HW-CCCCCCCCCCCCCCCC', clock, { apiUrl: 'http://127.0.0.1:1/api/v1' });
    assert.strictEqual(off.lic.status().frozen, false);
    clock.t += 4 * DAY;
    assert.strictEqual(await off.lic.check(), false);
    assert.strictEqual(off.lic.status().frozen, true);
    // a fake server signing with its own key cannot unfreeze it
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    let seen;
    const fake = async (u, o) => { seen = JSON.parse(o.body); const p = Buffer.from(JSON.stringify({ v: 1, kind: 'status', app: 'RESTAURANT', hwid: seen.hwid, nonce: seen.nonce, ts: clock.t, state: 'trial', trial_expires: '2099-01-01' })).toString('base64url');
      return { ok: true, status: 200, json: async () => ({ status: `${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString('base64url')}` }) }; };
    const forged = client(v, 'HW-CCCCCCCCCCCCCCCC', clock, { fetchImpl: fake, stateDir: off.stateDir });
    assert.strictEqual(await forged.lic.check(), false);
    assert.strictEqual(forged.lic.status().frozen, true);
    // a genuine answer recorded earlier and replayed later is rejected (nonce mismatch)
    let recorded;
    const rec = client(v, 'HW-DDDDDDDDDDDDDDDD', { t: Date.now() }, { fetchImpl: async (u, o) => { const r = await fetch(u, o); recorded = await r.clone().json(); return r; } });
    assert.strictEqual(await rec.lic.check(), true);
    const replay = client(v, 'HW-DDDDDDDDDDDDDDDD', { t: Date.now() }, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => recorded }) });
    assert.strictEqual(await replay.lic.check(), false);
    // tampering with the sealed server-state file counts as never contacted
    fs.writeFileSync(path.join(rec.stateDir, 'rt.net'), JSON.stringify({ last_ok: Date.now(), trial_end: '2099-01-01', state: 'trial', lid: null, mac: 'x'.repeat(64) }));
    const tampered = client(v, 'HW-DDDDDDDDDDDDDDDD', { t: Date.now() + 4 * DAY }, { stateDir: rec.stateDir, hostUrl: 'http://127.0.0.1:1' });
    assert.strictEqual(tampered.lic.status().frozen, true);
  } finally { v.stop(); }
});
