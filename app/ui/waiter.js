// Waiter app (phone/tablet). Safe DOM builder only. Talks to the same API as the desktop panel with a waiter-scoped session.
const $ = (s) => document.querySelector(s);
function h(tag, props, ...kids) { const e = document.createElement(tag); for (const [k, v] of Object.entries(props || {})) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v); } e.append(...kids.flat(Infinity).filter((x) => x != null && x !== false)); return e; }
const FAD = '۰۱۲۳۴۵۶۷۸۹', fa = (n) => String(n).replace(/\d/g, (d) => FAD[d]), money = (n) => Number(n).toLocaleString('fa-IR') + ' تومان';
const S = { token: localStorage.getItem('wtoken'), tab: 'tables', tables: [], tree: [], zones: [], ready: [], calls: [], tableId: null, cart: new Map(), main: null, sub: null, q: '', rev: -1 };
const toast = (m, bad) => { const t = h('div', { class: bad ? 'bad' : '' }, m); $('#wToast').append(t); setTimeout(() => t.remove(), 3000); };
const ERR = { forbidden: 'دسترسی ندارید', invalid_transition: 'تغییر وضعیت مجاز نیست', sold_out: 'ناموجود است', table_not_found: 'میز پیدا نشد', invalid_qty: 'تعداد نامعتبر', module_disabled: 'این بخش غیرفعال است' };
async function api(method, url, body) {
  const r = await fetch('/api' + url, { method, headers: { authorization: 'Bearer ' + S.token, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (r.status === 401) { localStorage.removeItem('wtoken'); S.token = null; location.replace('/waiter'); return new Promise(() => {}); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(ERR[j.error] || 'خطا: ' + (j.error || r.status)); return j;
}
const run = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };
const itemsOf = (n) => [...n.items, ...n.children.flatMap(itemsOf)];

async function pair() {
  const t = new URLSearchParams(location.search).get('pair');
  if (!t) return false;
  $('#wPair').hidden = false; $('#wPairMsg').textContent = 'در حال اتصال…';
  const r = await fetch('/api/public/waiter/pair/' + encodeURIComponent(t), { method: 'POST' });
  if (!r.ok) { $('#wPairMsg').textContent = 'کد اتصال نامعتبر یا منقضی است. در برنامه رومیزی کد جدید بسازید.'; return null; }
  const j = await r.json(); localStorage.setItem('wtoken', j.token); S.token = j.token; history.replaceState(null, '', '/waiter'); return true;
}
async function loadAll() {
  [S.tables, S.tree, S.ready, S.calls] = await Promise.all([api('GET', '/tables'), api('GET', '/menu/tree'), api('GET', '/orders/waiter'), api('GET', '/tables/calls/pending').catch(() => [])]);
  S.zones = [...new Map(S.tables.map((t) => [t.zone_id, { id: t.zone_id, name: t.zone_name || 'بدون فضا', color: t.zone_color }])).values()];
  if (!S.main || !S.tree.some((n) => n.id === S.main)) { S.main = S.tree[0]?.id ?? null; S.sub = null; }
  const n = S.ready.length + S.calls.length; $('#wReadyN').hidden = !n; $('#wReadyN').textContent = fa(n);
}
const place = (t) => (t.zone_name ? `${t.name} — ${t.zone_name}` : t.name);

function viewTables() {
  return S.zones.map((z) => h('section', { class: 'wzone', style: `--zc:${z.color || '#6c5ce7'}` }, h('b', {}, z.name),
    h('div', { class: 'wgrid' }, S.tables.filter((t) => t.zone_id === z.id).map((t) => h('button', { type: 'button', class: `wtbl ts-${t.status}` + (t.id === S.tableId ? ' sel' : ''),
      onclick: () => { S.tableId = t.id; S.tab = 'order'; draw(); } }, h('b', {}, fa(t.name)), h('small', {}, fa(t.seats) + ' نفر'), h('em', { class: 'st-' + t.status }, { free: 'آزاد', reserved: 'رزرو', occupied: 'دارای سفارش', awaiting_settle: 'منتظر تسویه' }[t.status] || ''))))));
}
function viewOrder() {
  const t = S.tables.find((x) => x.id === S.tableId), m = S.tree.find((n) => n.id === S.main);
  const q = S.q.trim(), all = S.tree.flatMap(itemsOf), byId = new Map(all.map((i) => [i.id, i]));
  const list = (q ? all.filter((i) => i.name.includes(q)) : S.sub ? itemsOf(m.children.find((c) => c.id === S.sub) || m) : m ? itemsOf(m) : []).filter((i) => i.active);
  const count = [...S.cart.values()].reduce((a, b) => a + b, 0), total = [...S.cart].reduce((a, [id, n]) => a + n * Number(byId.get(id)?.price_toman || 0), 0);
  const set = (id, d) => { const n = Math.min(99, Math.max(0, (S.cart.get(id) || 0) + d)); n ? S.cart.set(id, n) : S.cart.delete(id); draw(); };
  const search = h('input', { class: 'wsearch', type: 'search', placeholder: 'جستجوی کالا…', value: S.q, 'aria-label': 'جستجو' });
  search.addEventListener('input', () => { S.q = search.value; clearTimeout(search._t); search._t = setTimeout(() => { draw(); const i = $('.wsearch'); i.focus(); i.setSelectionRange(S.q.length, S.q.length); }, 250); });
  return [
    h('p', { class: 'wtarget' }, t ? `میز: ${fa(place(t))}` : 'ابتدا از بخش «میزها» یک میز انتخاب کنید'),
    search,
    h('div', { class: 'wcats' }, S.tree.map((n) => h('button', { type: 'button', class: n.id === S.main && !q ? 'on' : '', onclick: () => { S.main = n.id; S.sub = null; S.q = ''; draw(); } }, n.name))),
    m && !q && m.children.length ? h('div', { class: 'wcats sub' }, h('button', { type: 'button', class: !S.sub ? 'on' : '', onclick: () => { S.sub = null; draw(); } }, 'همه'), m.children.map((c) => h('button', { type: 'button', class: S.sub === c.id ? 'on' : '', onclick: () => { S.sub = c.id; draw(); } }, c.name))) : null,
    h('div', { class: 'witems' }, list.length ? list.map((i) => h('div', { class: 'witem' + (S.cart.get(i.id) ? ' has' : '') },
      h('div', { class: 'th' }, i.image ? h('img', { src: i.image, alt: '', loading: 'lazy' }) : i.name.charAt(0)), h('div', {}, h('b', {}, i.name), h('small', {}, money(i.price_toman))),
      i.sold_out ? h('span', { class: 'wmuted' }, 'ناموجود') : h('span', { class: 'wstep' }, h('button', { type: 'button', 'aria-label': 'کم', onclick: () => set(i.id, -1), disabled: !S.cart.get(i.id) || undefined }, '−'), h('b', {}, fa(S.cart.get(i.id) || 0)), h('button', { type: 'button', 'aria-label': 'زیاد', onclick: () => set(i.id, 1) }, '+')))) : h('p', { class: 'wmuted' }, 'کالایی در این گروه نیست')),
    h('div', { class: 'wsum' }, h('span', {}, `${fa(count)} قلم — ${money(total)}`),
      h('button', { type: 'button', class: 'primary', disabled: !t || !count || undefined, onclick: run(async (e) => { e.target.disabled = true; try { await api('POST', '/orders', { table_id: t.id, items: [...S.cart].map(([item_id, qty]) => ({ item_id, qty })) }); S.cart.clear(); toast('سفارش ثبت شد'); await refresh(true); } finally { e.target.disabled = false; } }) }, 'ثبت سفارش'))];
}
function viewReady() {
  const by = new Map(); S.ready.forEach((r) => { if (!by.has(r.invoice_number)) by.set(r.invoice_number, { r, items: [] }); by.get(r.invoice_number).items.push(r); });
  return [
    S.calls.map((c) => h('div', { class: 'wcard call' }, h('header', {}, h('b', {}, c.table_name), h('span', {}, c.kind === 'bill' ? 'درخواست صورتحساب' : 'درخواست گارسون')),
      h('button', { type: 'button', onclick: run(async () => { await api('POST', `/tables/calls/${c.id}/handle`); await refresh(true); }) }, 'انجام شد'))),
    by.size ? [...by].map(([n, g]) => h('div', { class: 'wcard' }, h('header', {}, h('b', {}, `فاکتور ${fa(n)} — ${g.r.zone_name ? g.r.table_name + ' ' + g.r.zone_name : g.r.table_name}`), h('span', { class: 'wtag' }, 'آماده تحویل')),
      h('ul', {}, g.items.map((i) => h('li', {}, h('span', {}, `${fa(i.qty)}× ${i.name}`), h('button', { type: 'button', onclick: run(async () => { await api('PUT', `/orders/items/${i.id}/status`, { status: 'delivered' }); toast('تحویل شد'); await refresh(true); }) }, 'تحویل شد')))),
      g.items.length > 1 ? h('button', { type: 'button', class: 'primary', onclick: run(async () => { for (const i of g.items) await api('PUT', `/orders/items/${i.id}/status`, { status: 'delivered' }); toast('همه تحویل شد'); await refresh(true); }) }, 'تحویل همه') : null)) : h('p', { class: 'wmuted' }, 'سفارش آماده‌ای برای تحویل نیست.')];
}
function draw() {
  document.querySelectorAll('.wnav button').forEach((b) => b.classList.toggle('on', b.dataset.t === S.tab));
  $('#wTitle').textContent = { tables: 'میزها', order: 'ثبت سفارش', ready: 'تحویل سفارش‌ها' }[S.tab];
  const y = scrollY; $('#wBody').replaceChildren(...[S.tab === 'tables' ? viewTables() : S.tab === 'order' ? viewOrder() : viewReady()].flat(Infinity).filter(Boolean)); scrollTo(0, y);
}
let busy = false;
async function refresh(force) {
  if (busy) return; busy = true;
  try { const { rev } = await api('GET', '/rev'); $('#wConn').classList.add('on');
    if (force || rev !== S.rev) { const before = S.ready.length + S.calls.length; await loadAll(); S.rev = rev; if (S.ready.length + S.calls.length > before && S.tab !== 'ready' && before >= 0 && navigator.vibrate) navigator.vibrate([120, 60, 120]); if (!(S.tab === 'order' && document.activeElement?.classList.contains('wsearch'))) draw(); }
  } catch { $('#wConn').classList.remove('on'); } finally { busy = false; }
}
document.querySelectorAll('.wnav button').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.t; draw(); }));
(async () => {
  const p = await pair(); if (p === null) return;
  if (!S.token) { $('#wPair').hidden = false; return; }
  $('#wPair').hidden = true; $('#wMain').hidden = false;
  try { await loadAll(); } catch { return; }
  draw(); await refresh(true); setInterval(refresh, 2500);
})();
