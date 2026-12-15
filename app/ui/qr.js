// Customer-facing menu page. Receives ONLY the public menu (name, description, price, photo, badges); never station, cost, stock or totals.
// One continuous scroll: every category is a section, the sticky tab bar follows the scroll (scroll-spy), search flattens to results.
const code = location.pathname.split('/').pop();
const $ = (id) => document.getElementById(id);
const fmt = (s) => Number(s).toLocaleString('fa-IR');
const state = { cats: [], canOrder: false, q: '', theme: {}, askedPrev: false, active: null };
let sendKey = null; // one key per submission: a phone retry never doubles the order
const cart = new Map(); // item_id -> qty
const byId = new Map(); // item_id -> item
const NS = 'http://www.w3.org/2000/svg';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v == null || v === false) continue; if (k.startsWith('aria-') || k.startsWith('data-') || k === 'role') e.setAttribute(k, v); else e[k] = v; }
  e.append(...kids.flat().filter((k) => k != null && k !== false)); return e;
}
const svg = (d) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); return s; };
const norm = (s) => String(s || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\u064b-\u065f]/g, ' ').toLowerCase();
const count = () => [...cart.values()].reduce((a, b) => a + b, 0); // item COUNT only: the customer never sees a sum
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2800); }

// ---- dialogs: focus goes in, comes back out; Escape closes the top one ----
let lastFocus = null;
function openDlg(id) { lastFocus = document.activeElement; $(id).hidden = false; document.body.classList.add('lock'); const box = $(id).querySelector('.sheet-box,.done-box') || $(id); box.tabIndex = -1; box.focus({ preventScroll: true }); }
function closeDlg(id) { $(id).hidden = true; if (['sheet', 'cart', 'prev', 'done'].every((d) => $(d).hidden)) document.body.classList.remove('lock'); lastFocus?.focus?.({ preventScroll: true }); }
document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; for (const d of ['prev', 'cart', 'sheet']) if (!$(d).hidden) return closeDlg(d); });

// ---- cart controls (updated in place: no re-render, no scroll jump, no image flicker) ----
function ctlFor(i) {
  const w = el('span', { className: 'ctl', 'data-ctl': i.id });
  if (!state.canOrder) return w;
  if (i.sold_out) { w.append(el('span', { className: 'soldtxt', textContent: 'ناموجود' })); return w; }
  const n = cart.get(i.id) || 0, on = (d) => (e) => { e.stopPropagation(); step(i.id, d); };
  if (n) w.append(el('div', { className: 'stepper' }, el('button', { type: 'button', textContent: '+', onclick: on(1), 'aria-label': 'افزودن ' + i.name }), el('b', { textContent: fmt(n), 'aria-live': 'polite' }), el('button', { type: 'button', textContent: '−', onclick: on(-1), 'aria-label': 'کاهش ' + i.name })));
  else w.append(el('button', { type: 'button', className: 'add', textContent: '+', onclick: on(1), 'aria-label': 'افزودن ' + i.name }));
  return w;
}
function step(id, d) {
  const it = byId.get(id); if (!it || it.sold_out) return;
  const n = Math.min(20, Math.max(0, (cart.get(id) || 0) + d)); n ? cart.set(id, n) : cart.delete(id);
  if (d > 0) navigator.vibrate?.(8);
  document.querySelectorAll(`[data-ctl="${id}"]`).forEach((w) => { const had = w.contains(document.activeElement), nw = ctlFor(it); w.replaceWith(nw); if (had) nw.querySelector('button')?.focus({ preventScroll: true }); });
  updBar(true); if (!$('cart').hidden) drawCart();
}
function updBar(bump) {
  $('bar').hidden = !state.canOrder || !count(); $('cnt').textContent = fmt(count());
  if (bump && !reduced) { $('cnt').classList.remove('bump'); void $('cnt').offsetWidth; $('cnt').classList.add('bump'); }
}

// ---- one dish: with a photo it is a card, without one it is a printed-menu line (name ····· price) ----
const priceEl = (i) => el('div', { className: 'price' }, fmt(i.price_toman), state.theme.currency ? el('small', { textContent: state.theme.currency }) : null);
const prepEl = (i) => (i.prep_min && state.theme.show_prep !== false ? el('div', { className: 'meta' }, el('span', { className: 'chip' }, svg('M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z'), fmt(i.prep_min) + ' دقیقه')) : null);
function dish(i) {
  const th = state.theme, pic = i.image && th.show_images !== false, star = i.popular && th.show_badges !== false && !state.rail;
  const desc = i.description && th.show_desc !== false ? el('p', { className: 'desc', textContent: i.description }) : null;
  const open = (e) => { if (!e.target.closest('button')) openSheet(i); };
  const key = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); openSheet(i); } };
  const base = { className: 'dish rv ' + (pic ? 'pic' : 'txt') + (i.sold_out ? ' sold' : ''), onclick: open, onkeydown: key, tabIndex: 0, role: 'button', 'aria-label': i.name, 'data-id': i.id };
  if (pic) return el('article', base,
    el('div', { className: 'pic' }, el('img', { src: i.image, alt: '', loading: 'lazy', decoding: 'async' }), star ? el('span', { className: 'badge', textContent: 'پیشنهاد ویژه' }) : null),
    el('div', { className: 'info' }, el('div', {}, el('h3', { textContent: i.name }), desc, prepEl(i)), el('div', { className: 'row2' }, priceEl(i), ctlFor(i))));
  return el('article', base,
    el('div', { className: 'head' }, el('h3', {}, star ? el('span', { className: 'star', title: 'پیشنهاد ویژه', textContent: '★ ' }) : null, i.name), el('i', { className: 'lead', 'aria-hidden': 'true' }), priceEl(i), ctlFor(i)), desc, prepEl(i));
}
function openSheet(i) {
  const th = state.theme, pic = i.image && th.show_images !== false;
  $('sheetBody').replaceChildren(pic ? el('img', { src: i.image, alt: i.name }) : '', el('h2', { textContent: i.name }), i.description ? el('p', { textContent: i.description }) : '', prepEl(i) || '',
    el('div', { className: 'row2 big' }, priceEl(i), ctlFor(i)));
  openDlg('sheet');
}

// ---- sections ----
const flat = (n) => [...n.items, ...n.children.flatMap(flat)];
function sections() {
  if (state.q.trim()) {
    const q = norm(state.q.trim()), hits = state.cats.flatMap(flat).filter((i) => norm(i.name).includes(q) || norm(i.description).includes(q));
    return hits.length ? [{ id: 'res', name: 'نتایج جستجو', groups: [{ name: null, items: hits }] }] : [];
  }
  return state.cats.map((c) => ({ id: 'c' + c.id, name: c.name, groups: [{ name: null, items: c.items }, ...c.children.map((s) => ({ name: s.name, items: flat(s) }))].filter((g) => g.items.length) })).filter((s) => s.groups.length);
}
function railEl() {
  if (state.q.trim() || state.theme.show_badges === false) return null;
  const pop = [...byId.values()].filter((i) => i.popular && !i.sold_out); if (pop.length < 2) return null;
  const card = (i) => el('button', { type: 'button', className: 'rcard', onclick: () => openSheet(i) },
    el('span', { className: 'rpic' }, i.image && state.theme.show_images !== false ? el('img', { src: i.image, alt: '', loading: 'lazy' }) : el('span', { className: 'rmono', textContent: [...i.name][0] })), el('b', { textContent: i.name }), priceEl(i));
  return el('section', { className: 'rail-sec rv' }, el('h2', {}, 'پیشنهاد ویژه'), el('div', { className: 'rail' }, pop.map(card)));
}
function render() {
  const secs = sections(), items = $('items'), q = !!state.q.trim(), rail = railEl(); state.rail = !!rail;
  items.replaceChildren(rail, ...secs.map((s) => el('section', { className: 'sec', 'data-id': s.id },
    el('h2', {}, s.name, el('small', { textContent: fmt(s.groups.reduce((a, g) => a + g.items.length, 0)) + ' مورد' })),
    s.groups.map((g) => el('div', { className: 'grp' }, g.name ? el('h4', { textContent: g.name }) : null, el('div', { className: 'list' }, g.items.map(dish)))))));
  $('top').replaceChildren(...(q ? [] : secs.map((s) => el('button', { type: 'button', className: 'tab', textContent: s.name, 'data-sec': s.id, onclick: () => goto(s.id) }))));
  $('top').hidden = q || secs.length < 2; $('empty').hidden = !!secs.length; updBar();
  measure(); observe(); if (!q && secs[0]) setActive(state.active && secs.some((s) => s.id === state.active) ? state.active : secs[0].id);
}
function measure() { requestAnimationFrame(() => { const sr = document.querySelector('.searchrow'), h1 = sr.hidden ? 0 : sr.offsetHeight, h2 = $('top').hidden ? 0 : $('top').offsetHeight; const r = document.documentElement.style; r.setProperty('--srch-h', h1 + 'px'); r.setProperty('--sticky-h', h1 + h2 + 8 + 'px'); }); }
function goto(id) { const s = document.querySelector(`.sec[data-id="${id}"]`); if (s) s.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' }); }
function setActive(id) {
  state.active = id;
  document.querySelectorAll('#top .tab').forEach((t) => { const on = t.dataset.sec === id; t.classList.toggle('on', on); if (on) t.setAttribute('aria-current', 'true'); else t.removeAttribute('aria-current'); });
  const t = document.querySelector('#top .tab.on'); if (t && $('top').scrollWidth > $('top').clientWidth) { const n = $('top'), tr = t.getBoundingClientRect(), nr = n.getBoundingClientRect(); n.scrollTo({ left: n.scrollLeft + (tr.left + tr.width / 2 - (nr.left + nr.width / 2)), behavior: reduced ? 'auto' : 'smooth' }); }
}
let spy, rv;
function observe() {
  spy?.disconnect(); rv?.disconnect();
  if (!('IntersectionObserver' in window)) { document.querySelectorAll('.rv').forEach((x) => x.classList.add('in')); return; }
  const band = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sticky-h')) || 124;
  spy = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting && !state.q.trim()) setActive(e.target.dataset.id); }, { rootMargin: `-${band}px 0px -65% 0px` });
  document.querySelectorAll('.sec[data-id]').forEach((s) => spy.observe(s));
  rv = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); rv.unobserve(e.target); } }), { rootMargin: '0px 0px 8% 0px' });
  document.querySelectorAll('.rv').forEach((x) => rv.observe(x));
  clearTimeout(observe.t); observe.t = setTimeout(() => document.querySelectorAll('.rv:not(.in)').forEach((x) => x.classList.add('in')), 4000); // failsafe: content never stays hidden
}

// ---- cart sheet, order, calls ----
function drawCart() {
  const rows = [...cart].map(([id, n]) => ({ it: byId.get(id), n })).filter((r) => r.it);
  $('cartList').replaceChildren(...rows.map(({ it, n }) => el('div', { className: 'cl' }, el('b', { textContent: it.name }), el('div', { className: 'stepper' }, el('button', { type: 'button', textContent: '+', onclick: () => step(it.id, 1), 'aria-label': 'افزودن ' + it.name }), el('b', { textContent: fmt(n) }), el('button', { type: 'button', textContent: '−', onclick: () => step(it.id, -1), 'aria-label': 'کاهش ' + it.name })))));
  if (!rows.length) closeDlg('cart');
}
$('cartBtn').onclick = () => { drawCart(); openDlg('cart'); };
$('cartX').onclick = () => closeDlg('cart'); $('sheetX').onclick = () => closeDlg('sheet');
for (const id of ['sheet', 'cart']) $(id).addEventListener('click', (e) => { if (e.target.id === id) closeDlg(id); });
let qt; $('q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => { state.q = e.target.value; render(); window.scrollTo({ top: 0 }); }, 120); });
$('send').onclick = async () => {
  const b = $('send'); b.disabled = true;
  sendKey = sendKey || (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : String(Date.now()) + Math.random().toString(36).slice(2, 10));
  try {
    const r = await fetch('/api/public/order/' + encodeURIComponent(code), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [...cart].map(([item_id, qty]) => ({ item_id, qty, note: $('note').value.trim() || undefined })), submit_key: sendKey }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { b.disabled = false; if (j.error === 'sold_out') { toast('متأسفانه یکی از آیتم‌ها همین حالا تمام شد؛ لطفاً سبد را بازبینی کنید.'); await load(); drawCart(); return; } return toast('ثبت سفارش انجام نشد؛ لطفاً به گارسون اطلاع دهید.'); }
    cart.clear(); sendKey = null; $('note').value = ''; closeDlg('cart'); $('doneNo').textContent = fmt(j.invoice_number); openDlg('done'); render();
  } catch { toast('ارتباط برقرار نشد؛ دوباره تلاش کنید.'); }
  b.disabled = false;
};
$('more').onclick = () => closeDlg('done');
async function call(kind) {
  const r = await fetch('/api/public/call/' + encodeURIComponent(code), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind }) }).catch(() => null);
  const m = $('callMsg'); m.hidden = false; m.textContent = r?.ok ? (kind === 'bill' ? 'درخواست صورتحساب ارسال شد.' : 'گارسون به‌زودی نزد شما می‌آید.') : 'ارسال نشد؛ لطفاً با دست اشاره کنید.';
  clearTimeout(call.t); call.t = setTimeout(() => (m.hidden = true), 5000);
}
$('callW').onclick = () => call('waiter'); $('callB').onclick = () => call('bill');
const walk = (ns) => ns.forEach((n) => { n.items.forEach((i) => byId.set(i.id, i)); walk(n.children); });
function askPrev(j) {
  if (!j.has_open_bill || !state.canOrder || state.askedPrev) return;
  state.askedPrev = true; $('prevBill').textContent = fmt(j.open_bill?.number || 0); openDlg('prev');
}
$('prevYes').onclick = () => { closeDlg('prev'); toast('سفارش جدید به همان صورتحساب اضافه می‌شود'); };
$('prevNo').onclick = () => closeDlg('prev');

// ---- theme + data ----
const HX = /^#[0-9a-f]{6}$/i;
const lum = (h) => { const n = parseInt(h.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
async function load() {
  const r = await fetch('/api/public/menu/' + encodeURIComponent(code));
  if (!r.ok) throw new Error(String(r.status));
  const j = await r.json();
  const th = state.theme = j.theme || {};
  const R = { none: '0px', sm: '10px', md: '16px', lg: '26px' }, F = { sm: '14px', md: '15px', lg: '17px' };
  const bs = document.body.style, set = (k, v) => (v ? bs.setProperty(k, v) : bs.removeProperty(k));  // body, not :root: body.light would otherwise shadow the admin's colours
  set('--primary', HX.test(th.primary) && th.primary); set('--on-primary', HX.test(th.primary) && (lum(th.primary) > 0.35 ? '#1a1208' : '#ffffff'));
  set('--teal', HX.test(th.accent) && th.accent);
  set('--bg', HX.test(th.bg) && th.bg); set('--surface', HX.test(th.card) && th.card); set('--surface-elevated', HX.test(th.card) && `color-mix(in srgb, ${th.card} 90%, ${HX.test(th.text) ? th.text : 'var(--ink)'})`);
  set('--ink', HX.test(th.text) && th.text); set('--ink-muted', HX.test(th.text) && `color-mix(in srgb, ${th.text} 82%, transparent)`); set('--ink-sub', HX.test(th.text) && `color-mix(in srgb, ${th.text} 66%, transparent)`);
  set('--radius-md', R[th.radius] || '16px'); set('--radius-lg', th.radius === 'lg' ? '26px' : R[th.radius] || '22px'); bs.fontSize = F[th.font] || '15px';
  const light = th.mode === 'light'; document.querySelector('meta[name=theme-color]').content = HX.test(th.bg) ? th.bg : light ? '#f7f2e9' : '#100e0b';
  document.body.className = ''; document.body.classList.add('tpl-' + (th.template || 'cards'), light ? 'light' : 'dark', 'cols-' + (th.columns || 2), 'cs-' + (th.card_style || 'elevated'), 'img-' + (th.img_shape || 'square'), 'ps-' + (th.price_style || 'text'),
    'nav-' + (th.nav_style || 'pills'), 'den-' + (th.density || 'normal'), 'hero-' + (th.hero_style || 'gradient'), 'bgs-' + (th.bg_style || 'solid'), 'al-' + (th.align || 'right'), 'shadow-' + (['none', 'soft', 'strong'].includes(th.shadow) ? th.shadow : 'soft'));
  const hero = document.querySelector('.hero'); hero.style.backgroundImage = /^\/uploads\/[\w.-]+$/.test(th.cover || '') && th.hero_style === 'cover' ? `linear-gradient(#0007,#000c),url('${th.cover}')` : '';
  // Advanced editor layer order: only display order changes, never what data a section shows.
  const SECT_EL = { hero: ['.hero'], search: ['.searchrow'], nav: ['#top', '#sub'], items: ['#items', '#empty'], footer: ['.site-footer'] };
  String(th.section_order || 'hero,search,nav,items,footer').split(',').filter((k) => SECT_EL[k])
    .forEach((k, i) => SECT_EL[k].forEach((sel) => { const e = document.querySelector('#app > ' + sel); if (e) e.style.order = String(i + 1); }));
  document.querySelector('.searchrow').hidden = th.show_search === false; document.querySelector('.quick').hidden = th.show_quick === false;
  $('rname').textContent = th.title || j.restaurant?.name || 'منوی رستوران';
  document.querySelectorAll('.tagline,.fnote').forEach((x) => x.remove()); if (th.tagline) $('rname').after(el('p', { className: 'tagline', textContent: th.tagline }));
  if (th.footer_note) document.querySelector('.site-footer').prepend(el('small', { className: 'fnote', textContent: th.footer_note }));
  const fa = (v) => String(v || '').replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]); $('tname').textContent = fa(j.table.name); $('zname').textContent = fa(j.table.zone); document.title = (j.restaurant?.name || 'منو') + ' — ' + j.table.name;
  if (j.restaurant?.logo) { $('logo').src = j.restaurant.logo; $('logo').hidden = false; }
  state.cats = j.categories.filter((c) => c.items.length || c.children.some((s) => s.items.length)); state.canOrder = j.can_order;
  byId.clear(); walk(state.cats); render(); askPrev(j);
}
// Live prices/availability: re-read the public menu every 20s while the page is visible and nothing is open. Cart is kept; vanished items drop out.
setInterval(() => { if (document.hidden || ['sheet', 'cart', 'done', 'prev'].some((d) => !$(d).hidden) || state.q.trim() || document.activeElement === $('q')) return;
  load().then(() => { for (const id of [...cart.keys()]) if (!byId.has(id) || byId.get(id).sold_out) cart.delete(id); render(); }).catch(() => {}); }, 20000);
load().then(() => { $('app').hidden = false; measure(); render(); $('splash').classList.add('done'); setTimeout(() => ($('splash').hidden = true), 450); })
  .catch(() => { $('splash').hidden = true; $('fail').hidden = false; });
