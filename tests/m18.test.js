const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const { createApp } = require('../app/server/index.js');
async function boot() {
  const app = createApp({ dbPath: ':memory:', uploadDir: os.tmpdir() + '/rest-up18-' + process.pid, printSend: async () => {} });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const login = async (u, p) => (await call('POST', '/api/login', { username: u, password: p })).json?.token;
  const admin = await login('admin', 'admin123');
  return { server, call, admin, cashier: await login('cashier', 'cashier123') };
}
async function seed(c) {
  await c.call('POST', '/api/menu/seed-defaults', null, c.admin);
  const tree = (await c.call('GET', '/api/menu/tree', null, c.admin)).json;
  const it = (await c.call('POST', '/api/menu/items', { name: 'سوپ', category_id: tree.find((x) => x.name === 'پیش غذا').id, station: 'kitchen', price_toman: '50000' }, c.admin)).json;
  const z = (await c.call('POST', '/api/tables/zones', { name: 'تراس', color: '#00aa88' }, c.admin)).json;
  const t = (await c.call('POST', '/api/tables', { name: 'میز ۳', seats: 4, zone_id: z.id }, c.admin)).json;
  return { it, t, z };
}

test('theme registry: 5 families x 3 variations, publish drives the public menu', async () => {
  const c = await boot();
  const reg = (await c.call('GET', '/api/themes', null, c.admin)).json;
  assert.strictEqual(reg.presets.length, 15);
  assert.deepStrictEqual(reg.families.map((f) => f.key), ['modern', 'traditional', 'minimal', 'luxury', 'dark']);
  for (const f of reg.families) assert.strictEqual(reg.presets.filter((p) => p.family === f.key).length, 3);
  assert.ok(reg.presets.every((p) => /^#[0-9a-f]{6}$/i.test(p.config.primary)));

  const { t } = await seed(c);
  const made = await c.call('POST', '/api/themes', { preset_id: 'luxury-1' }, c.admin);
  assert.strictEqual(made.status, 201); assert.strictEqual(made.json.status, 'draft');
  const id = made.json.id;
  // a draft must NOT reach customers
  let pub = (await c.call('GET', '/api/public/menu/' + t.code)).json;
  assert.notStrictEqual(pub.theme.primary, '#c9a227');
  assert.strictEqual((await c.call('POST', `/api/themes/${id}/publish`, null, c.cashier)).status, 403);
  assert.strictEqual((await c.call('POST', `/api/themes/${id}/publish`, null, c.admin)).status, 200);
  pub = (await c.call('GET', '/api/public/menu/' + t.code)).json;
  assert.strictEqual(pub.theme.primary, '#c9a227'); assert.strictEqual(pub.theme.mode, 'dark'); assert.strictEqual(pub.theme.hero_style, 'cover');

  // envelope export + import round-trip keeps the same validated config
  const exp = (await c.call('GET', `/api/themes/${id}/export`, null, c.admin)).json;
  assert.strictEqual(exp.format, 'webva-theme'); assert.strictEqual(exp.schema_version, 1);
  const imp = await c.call('POST', '/api/themes/import', { data: exp, filename: 'x.webva-theme.json', source: 'file' }, c.admin);
  assert.strictEqual(imp.status, 201); assert.deepStrictEqual(imp.json.report.errors, []);
  assert.strictEqual(imp.json.theme.config.primary, pub.theme.primary);
  c.server.close();
});

test('display mode is authoritative in the backend, not the page', async () => {
  const c = await boot(); const { it, t } = await seed(c);
  assert.strictEqual((await c.call('GET', '/api/themes/display-mode', null, c.admin)).json.mode, 'display_order');
  assert.strictEqual((await c.call('PUT', '/api/themes/display-mode', { mode: 'nope' }, c.admin)).status, 400);
  assert.strictEqual((await c.call('PUT', '/api/themes/display-mode', { mode: 'display' }, c.cashier)).status, 403);
  const set = (await c.call('PUT', '/api/themes/display-mode', { mode: 'display' }, c.admin)).json;
  assert.strictEqual(set.mode, 'display'); assert.strictEqual(set.version, 1);
  const pub = (await c.call('GET', '/api/public/menu/' + t.code)).json;
  assert.strictEqual(pub.display_mode, 'display'); assert.strictEqual(pub.can_order, false);
  // a hand-crafted request is refused too
  const rejected = await c.call('POST', '/api/public/order/' + t.code, { items: [{ item_id: it.id, qty: 1 }] });
  assert.strictEqual(rejected.status, 403); assert.strictEqual(rejected.json.error, 'display_only');
  // back on, versioning keeps counting
  assert.strictEqual((await c.call('PUT', '/api/themes/display-mode', { mode: 'display_order' }, c.admin)).json.version, 2);
  assert.strictEqual((await c.call('POST', '/api/public/order/' + t.code, { items: [{ item_id: it.id, qty: 1 }] })).status, 201);
  c.server.close();
});

test('order rounds: initial order, add-to-previous, idempotent retry, no duplicate bill', async () => {
  const c = await boot(); const { it, t } = await seed(c);
  const first = await c.call('POST', '/api/public/order/' + t.code, { items: [{ item_id: it.id, qty: 1 }], submit_key: 'round-one-key-1' });
  assert.strictEqual(first.status, 201); assert.strictEqual(first.json.round_no, 1);
  const inv = first.json.invoice_number;
  // same key again (phone retry / double tap) -> same order, no duplicate items, no new round
  const retry = await c.call('POST', '/api/public/order/' + t.code, { items: [{ item_id: it.id, qty: 1 }], submit_key: 'round-one-key-1' });
  assert.strictEqual(retry.status, 200); assert.strictEqual(retry.json.duplicate, true);
  assert.strictEqual(retry.json.invoice_number, inv); assert.strictEqual(retry.json.round_no, 1);
  // scan again while the bill is open: page offers "add to previous order"
  let pub = (await c.call('GET', '/api/public/menu/' + t.code)).json;
  assert.strictEqual(pub.has_open_bill, true); assert.strictEqual(pub.open_bill.number, inv);
  const second = await c.call('POST', '/api/public/order/' + t.code, { items: [{ item_id: it.id, qty: 2 }], submit_key: 'round-two-key-2' });
  assert.strictEqual(second.json.round_no, 2); assert.strictEqual(second.json.invoice_number, inv, 'same active bill');
  // another table cannot claim the first table's key
  const t2 = (await c.call('POST', '/api/tables', { name: 'میز ۴', seats: 2 }, c.admin)).json;
  const stolen = await c.call('POST', '/api/public/order/' + t2.code, { items: [{ item_id: it.id, qty: 1 }], submit_key: 'round-one-key-1' });
  assert.strictEqual(stolen.status, 409);

  const board = (await c.call('GET', '/api/pos/board', null, c.cashier)).json;
  assert.strictEqual(board.preparing.length + board.unsettled.length, 1, 'one active bill per table');
  assert.strictEqual(board.preparing[0].id, inv);
  const full = (await c.call('GET', '/api/pos/invoices/' + inv, null, c.cashier)).json;
  assert.deepStrictEqual([...new Set(full.items.map((i) => i.round_no))], [1, 2]);
  assert.strictEqual(full.items.filter((i) => i.round_no === 1).length, 1);
  c.server.close();
});

test('template importer: validates, converts, reports; never lets code or unknown keys through', async () => {
  const c = await boot();
  const good = { format: 'webva-theme', schema_version: 1, theme: { name: 'واردشده' },
    layout: { template: 'grid', columns: 2, evil: 'x' }, colors: { primary: '#123456', accent: '#abcdef', bg: '', card: '', text: '', mode: 'light' },
    typography: { font: 'lg', currency: 'تومان' }, components: { show_images: true, show_desc: false }, spacing: { radius: 'lg' },
    assets: { cover: 'https://evil.example/x.png' }, animation: { transitions: 'subtle', spin: true }, junk: { a: 1 } };
  const r = await c.call('POST', '/api/themes/import', { data: good, source: 'paste' }, c.admin);
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.json.theme.config.primary, '#123456'); assert.strictEqual(r.json.theme.config.show_desc, false);
  assert.ok(r.json.report.warnings.length > 0); assert.ok(r.json.report.unsupported.includes('layout.evil'));
  assert.strictEqual(r.json.theme.config.cover, '', 'external asset URL rejected');
  // layer order: only known sections, always a full permutation
  const ord = (await c.call('POST', '/api/themes/import', { data: { format: 'webva-theme', layout: { section_order: 'items,junk,hero' }, colors: { primary: '#112233' } } }, c.admin)).json;
  assert.strictEqual(ord.theme.config.section_order, 'items,hero,search,nav,footer');
  assert.strictEqual(ord.theme.config.shadow, 'soft');
  assert.strictEqual(r.json.theme.status, 'draft', 'imported theme needs approval before publish');

  for (const bad of [
    '{not json',
    { format: 'webva-theme', layout: { template: '<script>alert(1)</script>' } },
    { format: 'webva-theme', colors: { primary: 'javascript:alert(1)' }, text: { title: 'javascript:alert(1)' } },
    { format: 'webva-theme', schema_version: 99 },
  ]) {
    const b = await c.call('POST', '/api/themes/import', { data: bad, source: 'file' }, c.admin);
    assert.strictEqual(b.status, 422, JSON.stringify(bad).slice(0, 60));
    assert.ok(b.json.report.errors.length > 0);
  }
  assert.strictEqual((await c.call('POST', '/api/themes/import', { data: good }, c.cashier)).status, 403);
  const log = (await c.call('GET', '/api/themes/imports/log', null, c.admin)).json;
  assert.ok(log.length >= 6); assert.strictEqual(log.filter((x) => x.ok).length, 2, 'two accepted imports, four rejected');

  // no invented integration: platforms endpoint reports verified capability only
  const plat = (await c.call('GET', '/api/themes/platforms', null, c.admin)).json;
  assert.strictEqual(plat[0].key, 'menelier'); assert.strictEqual(plat[0].integration, 'link_only'); assert.strictEqual(plat[0].theme_export, false);
  c.server.close();
});

test('basic editor save stays the active theme and versions the change', async () => {
  const c = await boot(); const { t } = await seed(c);
  const made = (await c.call('POST', '/api/themes', { preset_id: 'dark-1' }, c.admin)).json;
  await c.call('POST', `/api/themes/${made.id}/publish`, null, c.admin);
  const saved = (await c.call('PUT', '/api/menu/theme', { ...made.config, primary: '#ff0000' }, c.admin)).json;
  assert.strictEqual(saved.primary, '#ff0000');
  const pub = (await c.call('GET', '/api/public/menu/' + t.code)).json;
  assert.strictEqual(pub.theme.primary, '#ff0000');
  const row = (await c.call('GET', `/api/themes/${made.id}`, null, c.admin)).json;
  assert.ok(row.versions.length >= 2); assert.strictEqual(row.theme.status, 'published');
  const back = (await c.call('POST', `/api/themes/${made.id}/restore/1`, null, c.admin)).json;
  assert.strictEqual(back.config.primary, made.config.primary);
  c.server.close();
});
