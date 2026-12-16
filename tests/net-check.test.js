// Phone-connect self-test: /api/net/check proves the listener answers on the LAN address; firewall repair is desktop-only.
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');

async function boot(host) {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-netchk-' + process.pid, printSend: async () => {}, host });
  const server = app.listen(0, '0.0.0.0'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, u, b, t) => { const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: b == null ? undefined : JSON.stringify(b) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  return { server, call, admin: await login('admin', 'admin123'), cashier: await login('cashier', 'cashier123') };
}

test('net check: listener reachable on LAN ip, management only; firewall repair needs the desktop shell', async () => {
  const c = await boot({});
  try {
    assert.strictEqual((await c.call('GET', '/api/net/check', null, c.cashier)).status, 403);
    const r = (await c.call('GET', '/api/net/check', null, c.admin)).json;
    const hasLan = os.networkInterfaces() && Object.values(os.networkInterfaces()).flat().some((a) => a && a.family === 'IPv4' && !a.internal);
    if (hasLan) assert.strictEqual(r.http, true, JSON.stringify(r));
    assert.strictEqual(r.can_fix_firewall, false);
    assert.strictEqual((await c.call('POST', '/api/net/firewall', null, c.admin)).status, 409);
    assert.strictEqual((await c.call('POST', '/api/net/firewall', null, c.cashier)).status, 403);
  } finally { c.server.close(); }
  const d = await boot({ openFirewall: async (ports) => { d.ports = ports; } });
  try {
    assert.strictEqual((await d.call('GET', '/api/net/check', null, d.admin)).json.can_fix_firewall, true);
    assert.strictEqual((await d.call('POST', '/api/net/firewall', null, d.admin)).status, 200);
    assert.strictEqual(d.ports.length, 1); // http only in tests: no https port
  } finally { d.server.close(); }
});
