const V = {}; // view renderers: V[name](container)

V.dashboard = async (box) => {
  const d = await api('GET', '/dashboard');
  const lic = d.alerts.license;
  const SYNC_TXT = { synced: 'همگام', pending: 'در انتظار', failed: 'ناموفق', not_configured: 'تنظیم‌نشده', offline: 'آفلاین', ok: 'متصل' };
  const chip = (v, good) => h('span', { class: 'st-chip ' + (good ? 'ok' : 'warn') }, SYNC_TXT[v] || v);
  const ch = (label, c) => h('div', { class: 'syncrow' }, h('b', {}, label), chip(c.sync_status, c.sync_status === 'synced'),
    h('span', { class: 'muted' }, 'نسخه ' + (c.active_version != null ? fa(c.active_version) : '—')),
    h('span', { class: 'muted' }, c.last_sync_at ? 'آخرین: ' + fd(c.last_sync_at, true) : 'بدون انتشار'),
    c.pending ? h('span', { class: 'muted' }, 'در صف: ' + fa(c.pending)) : null,
    c.sync_status === 'failed' && c.last_error ? h('span', { class: 'muted ltr' }, c.last_error) : null);
  box.replaceChildren(
    lic.warn ? h('div', { class: 'banner warn' }, lic.message) : null,
    d.alerts.unsettled.count ? h('div', { class: 'banner bad', onclick: () => show('pos') }, `${fa(d.alerts.unsettled.count)} فاکتور تسویه‌نشده: `, d.alerts.unsettled.invoices.map((i) => place(i)).join('، ')) : h('div', { class: 'banner ok' }, 'فاکتور تسویه‌نشده‌ای وجود ندارد'),
    h('div', { class: 'cards dcards' }, d.cards.map((c) => h('button', { class: 'card dcard tone-' + c.key, onclick: () => show(c.key) },
      h('span', { class: 'dimg' }, h('img', { src: `/img/${ICONS[c.key] ? c.key : 'dashboard'}.svg`, alt: '', loading: 'lazy' }), c.count != null ? h('span', { class: 'badge' }, fa(c.count)) : null),
      h('span', { class: 'dtext' }, h('span', { class: 'cicon' }, icon(ICONS[c.key] || ICONS.dashboard)), h('span', { class: 'ctext' }, h('b', {}, c.title), h('small', {}, c.count != null ? 'تعداد فعال' : 'ورود به بخش')))))),
    d.menu ? h('section', { class: 'dpanel' },
      h('h4', {}, 'منوی مشتری'),
      h('div', { class: 'syncrow' }, h('b', {}, 'تم فعال:'), h('span', {}, d.menu.theme_name), d.menu.theme_version ? h('span', { class: 'muted' }, 'نسخه ' + fa(d.menu.theme_version)) : null,
        h('span', { class: 'muted' }, 'حالت: ' + (d.menu.display_mode === 'display_order' ? 'نمایش + ثبت سفارش' : 'فقط نمایش') + ' (نسخه تنظیم ' + fa(d.menu.display_mode_version) + ')'),
        h('span', { class: 'muted' }, fa(d.menu.tables) + ' میز • ' + fa(d.menu.items) + ' کالای فعال')),
      d.sync ? ch('کانال محلی', d.sync.local) : null, d.sync ? ch('کانال آنلاین', d.sync.online) : null,
      h('div', { class: 'row-actions' }, btn('وضعیت و تنظیمات انتشار', () => show('menu'), 'mini'))) : null);
};

// ---------- POS ----------
const PAY = { cash: ['نقدی', 'cash'], card: ['کارتخوان', 'card'], online: ['درگاه آنلاین', 'online'] };
const age = (t) => { const m = Math.max(0, Math.round((Date.now() - new Date(t.replace(' ', 'T') + 'Z')) / 60000)); return m < 1 ? 'هم‌اکنون' : fa(m) + ' دقیقه پیش'; };
function beep() { try { const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(), g = c.createGain(); o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.value = .08; o.start(); o.stop(c.currentTime + .25); } catch {} }

// Receipt for 80mm thermal printers: built with h() (no innerHTML), printed through the OS print dialog / default printer.
async function printReceipt(id) {
  const r = await api('GET', `/pos/invoices/${id}/receipt`), v = r.invoice;
  const line = (k, val, cls = '') => h('div', { class: 'rc-line ' + cls }, h('span', {}, k), h('span', {}, val));
  const sheet = h('div', { id: 'receipt', dir: 'rtl' },
    h('h2', {}, r.company.name || 'رستوران'), r.company.phone ? h('p', {}, 'تلفن: ' + r.company.phone) : null, r.company.address ? h('p', {}, r.company.address) : null,
    h('hr'), line('فاکتور', fa(v.number)), line('میز', place(v)), line('تاریخ', fd(new Date(), true)), v.customer_name ? line('مشتری', v.customer_name) : null, h('hr'),
    ...v.items.filter((i) => i.status !== 'cancelled').map((i) => line(`${i.name} × ${fa(i.qty)}`, fa(i.qty * i.unit_price_toman))), h('hr'),
    line('جمع', money(v.total_toman)), v.discount_toman !== '0' ? line('تخفیف', money(v.discount_toman)) : null, line('قابل پرداخت', money(v.payable_toman), 'rc-b'),
    ...v.payments.map((p) => line(PAY[p.method]?.[0] || p.method, money(p.amount_toman))), h('hr'), h('p', { class: 'rc-c' }, 'با تشکر از حضور شما'));
  document.querySelector('#receipt')?.remove(); document.body.append(sheet);
  const done = () => { sheet.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done); setTimeout(() => window.print(), 50);
}

// Full-page order entry: 1) pick the table (grouped by zone, live status)  2) pick items by main category > sub group  3) cart + submit.
function orderPage({ tables, tree, onDone }) {
  const cart = new Map(); let tableId = null, main = tree[0]?.id ?? null, sub = null, q = '';
  const itemsOf = (n) => [...n.items, ...n.children.flatMap(itemsOf)];
  const byId = new Map(); tree.forEach((n) => itemsOf(n).forEach((i) => byId.set(i.id, i)));
  const zones = [...new Map(tables.map((t) => [t.zone_id, { id: t.zone_id, name: t.zone_name || 'بدون فضا', color: t.zone_color }])).values()];
  const root = h('div', { class: 'opage', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'ثبت سفارش جدید' });
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { root.remove(); document.removeEventListener('keydown', esc); };
  document.addEventListener('keydown', esc);
  const count = () => [...cart.values()].reduce((a, b) => a + b, 0), sum = () => [...cart].reduce((a, [id, n]) => a + n * Number(byId.get(id).price_toman), 0);
  const set = (id, d) => { const n = Math.min(99, Math.max(0, (cart.get(id) || 0) + d)); n ? cart.set(id, n) : cart.delete(id); draw(); };
  const draw = () => {
    const keep = [root.querySelector('.opage-main')?.scrollTop || 0, root.querySelector('.opage-cart')?.scrollTop || 0]; // every pick rebuilds the page: restore scroll so it never jumps to the top
    const t = tables.find((x) => x.id === tableId), m = tree.find((n) => n.id === main);
    const list = q.trim() ? tree.flatMap(itemsOf).filter((i) => i.active && i.name.includes(q.trim())) : (sub ? itemsOf(m.children.find((c) => c.id === sub)) : m ? itemsOf(m) : []).filter((i) => i.active);
    const left = h('div', { class: 'opage-main' },
      h('section', { class: 'ostep' }, h('h3', {}, h('span', { class: 'stepno' }, '۱'), 'انتخاب میز'),
        zones.map((z) => h('div', { class: 'ozone', style: `--zc:${z.color || '#6c5ce7'}` }, h('b', {}, z.name),
          h('div', { class: 'otables' }, tables.filter((x) => x.zone_id === z.id).map((x) => h('button', { type: 'button', class: `otbl ts-${x.status}` + (x.id === tableId ? ' sel' : ''), onclick: () => { tableId = x.id; draw(); } }, h('b', {}, x.name), h('small', {}, `${fa(x.seats)} نفر`), x.status !== 'free' ? h('em', {}, TSTATUS_POS[x.status] || '') : null)))))),
      h('section', { class: 'ostep' + (tableId ? '' : ' locked') }, h('h3', {}, h('span', { class: 'stepno' }, '۲'), 'انتخاب کالا'),
        h('label', { class: 'osearch' }, h('input', { type: 'search', placeholder: 'جستجوی کالا…', value: q, 'aria-label': 'جستجو', oninput: (e) => { q = e.target.value; clearTimeout(draw.t); draw.t = setTimeout(() => { draw(); const i = $('.osearch input'); i?.focus(); i?.setSelectionRange(q.length, q.length); }, 250); } })),
        h('div', { class: 'ocats' }, tree.map((n) => h('button', { type: 'button', class: n.id === main && !q ? 'on' : '', onclick: () => { main = n.id; sub = null; q = ''; draw(); } }, n.name))),
        m && !q && m.children.length ? h('div', { class: 'ocats sub' }, h('button', { type: 'button', class: !sub ? 'on' : '', onclick: () => { sub = null; draw(); } }, 'همه'), m.children.map((c) => h('button', { type: 'button', class: sub === c.id ? 'on' : '', onclick: () => { sub = c.id; draw(); } }, c.name))) : null,
        list.length ? h('div', { class: 'oitems' }, list.map((i) => h('button', { type: 'button', class: 'oitem' + (i.sold_out ? ' soldout' : '') + (cart.has(i.id) ? ' in' : ''), disabled: i.sold_out || undefined, onclick: () => set(i.id, 1) },
          h('b', {}, i.name), h('small', {}, money(i.price_toman)), cart.has(i.id) ? h('span', { class: 'qbadge' }, fa(cart.get(i.id))) : null))) : h('p', { class: 'muted' }, 'کالایی در این گروه نیست')));
    const side = h('aside', { class: 'opage-cart' }, h('h3', {}, 'سبد سفارش'), h('p', { class: 'otarget' }, t ? `میز: ${t.name}${t.zone_name ? ' — ' + t.zone_name : ''}` : 'ابتدا میز را انتخاب کنید'),
      cart.size ? h('ul', { class: 'olines' }, [...cart].map(([id, n]) => { const i = byId.get(id); return h('li', {}, h('span', { class: 'nm' }, i.name), h('span', { class: 'stepper' }, h('button', { type: 'button', 'aria-label': 'افزودن', onclick: () => set(id, 1) }, '+'), h('b', {}, fa(n)), h('button', { type: 'button', 'aria-label': 'کاهش', onclick: () => set(id, -1) }, '−')), h('small', {}, moneyN(n * Number(i.price_toman)))); })) : h('p', { class: 'muted' }, 'کالایی انتخاب نشده'),
      h('div', { class: 'ototal' }, h('span', {}, `${fa(count())} قلم`), h('b', {}, moneyN(sum()))),
      h('button', { type: 'button', class: 'primary', disabled: !tableId || !cart.size || undefined, onclick: guard(async (e) => { e.target.disabled = true;
        try { await api('POST', '/orders', { table_id: tableId, items: [...cart].map(([item_id, qty]) => ({ item_id, qty })) }); close(); onDone(); } finally { e.target.disabled = false; } }) }, 'ثبت سفارش'));
    root.replaceChildren(h('header', { class: 'opage-head' }, btn('→ بازگشت به صندوق', async () => close(), 'ghost'), h('h2', {}, 'ثبت سفارش جدید')), h('div', { class: 'opage-body' }, left, side));
    root.querySelector('.opage-main').scrollTop = keep[0]; root.querySelector('.opage-cart').scrollTop = keep[1];
  };
  draw(); document.body.append(root); // body-level: an animated ancestor would otherwise trap position:fixed inside the content area
}
const TSTATUS_POS = { reserved: 'رزرو', occupied: 'دارای سفارش', awaiting_settle: 'منتظر تسویه' };

V.pos = async (box) => {
  const [shift, tables, tree] = await Promise.all([api('GET', '/pos/shifts/current').catch(() => null), api('GET', '/tables'), api('GET', '/menu/tree')]);
  const items = []; (function walk(ns) { ns.forEach((n) => { n.items.forEach((i) => i.active && items.push(i)); walk(n.children); }); })(tree);
  const reload = () => V.pos(box);
  const shiftBox = shift
    ? h('div', { class: 'pos-shift' }, h('span', { class: 'dot ok' }), h('b', {}, 'شیفت باز'), h('small', {}, 'از ' + fd(shift.opened_at, true)),
      h('form', { class: 'inline', onsubmit: guard(async (e) => { e.preventDefault(); const z = await api('POST', '/pos/shifts/close', { counted_cash: digits(formData(e.target).counted) });
        box.replaceChildren(h('h3', {}, 'گزارش Z'), h('ul', { class: 'kv' }, [['نقدی', z.cash_sales_toman], ['کارتخوان', z.card_sales_toman], ['درگاه آنلاین', z.online_sales_toman], ['نقد مورد انتظار', z.expected_cash_toman], ['شمارش', z.counted_cash_toman], ['مغایرت', z.difference_toman]].map(([k, v]) => h('li', {}, h('span', {}, k), h('b', {}, moneyN(v))))), btn('بازگشت', reload)); }) },
        numField('counted', 'نقد شمارش‌شده'), h('button', {}, 'بستن شیفت')))
    : h('form', { class: 'pos-shift', onsubmit: guard(async (e) => { e.preventDefault(); await api('POST', '/pos/shifts/open', { opening_cash: digits(formData(e.target).cash) || 0 }); reload(); }) }, h('span', { class: 'dot off' }), h('b', {}, 'شیفت بسته است'), numField('cash', 'تنخواه اولیه'), h('button', { class: 'primary' }, 'باز کردن شیفت'));
  const colUnsettled = h('div', { class: 'pcol' }), colPrep = h('div', { class: 'pcol' }), detail = h('div', { class: 'pdetail' }, h('p', { class: 'muted' }, 'یک فاکتور را برای مشاهده و تسویه انتخاب کنید.'));
  let selected = null, lastUnsettled = null;
  const head = (cls, title, n, sum) => h('div', { class: 'phead ' + cls }, h('b', {}, title), h('span', { class: 'pill' }, fa(n)), sum != null ? h('small', {}, moneyN(sum)) : null);
  const inv = (x, cls) => h('button', { type: 'button', class: `inv ${cls}` + (selected === x.id ? ' sel' : ''), onclick: () => openInv(x.id) },
    h('div', { class: 'inv-top' }, h('b', {}, x.table_name), h('small', {}, x.zone_name || ''), h('small', {}, '#' + fa(x.number))),
    h('div', { class: 'inv-sum' }, moneyN(x.payable_toman)), x.stations && x.stations.length ? h('div', { class: 'chips' }, x.stations.map(stTag)) : null,
    h('div', { class: 'inv-meta' }, h('span', {}, age(x.opened_at)),
      cls === 'prep' ? h('span', { class: 'chips' }, x.counts.new ? h('i', { class: 'c-new' }, 'جدید ' + fa(x.counts.new)) : null, x.counts.preparing ? h('i', { class: 'c-prep' }, 'در حال پخت ' + fa(x.counts.preparing)) : null, x.counts.ready ? h('i', { class: 'c-ready' }, 'آماده ' + fa(x.counts.ready)) : null) : h('span', { class: 'alarm' }, 'در انتظار تسویه')));
  const refresh = guard(async () => {
    const b = await api('GET', '/pos/board');
    if (lastUnsettled !== null && b.unsettled.length > lastUnsettled) { beep(); toast('فاکتور جدید برای تسویه آماده شد'); }
    lastUnsettled = b.unsettled.length;
    const total = b.unsettled.reduce((s, x) => s + Number(x.payable_toman), 0);
    colUnsettled.replaceChildren(head('red', 'تسویه‌نشده', b.unsettled.length, total), b.unsettled.length ? b.unsettled.map((x) => inv(x, 'unsettled')) : h('p', { class: 'muted' }, 'فاکتور تسویه‌نشده‌ای نیست'));
    colPrep.replaceChildren(head('amber', 'در حال آماده‌سازی', b.preparing.length), b.preparing.length ? b.preparing.map((x) => inv(x, 'prep')) : h('p', { class: 'muted' }, 'سفارشی در حال آماده‌سازی نیست'));
  });
  const openInv = guard(async (id) => {
    selected = id; refresh();
    const v = await api('GET', '/pos/invoices/' + id), pay = Number(v.payable_toman);
    const inputs = {}, left = h('b', { class: 'left' });
    const upd = () => { const s = Object.values(inputs).reduce((t, i) => t + (Number(digits(i.value)) || 0), 0); const d = pay - s; left.textContent = d === 0 ? 'تسویه کامل ✓' : d > 0 ? 'مانده: ' + money(d) : 'اضافه: ' + money(-d); left.className = 'left ' + (d === 0 ? 'ok' : 'bad'); };
    const row = (k, [label, cls]) => { inputs[k] = h('input', { name: k, type: 'text', inputmode: 'numeric', autocomplete: 'off', value: k === 'cash' ? String(pay) : '', oninput: upd });
      return h('div', { class: 'pm pm-' + cls }, h('span', { class: 'pm-l' }, label), inputs[k], h('button', { type: 'button', class: 'mini', onclick: () => { Object.values(inputs).forEach((i) => (i.value = '')); inputs[k].value = String(pay); upd(); } }, 'کل مبلغ')); };
    const ready = v.items.every((i) => ['delivered', 'cancelled'].includes(i.status));
    detail.replaceChildren(
      h('div', { class: 'dhead' }, h('h3', {}, `فاکتور ${fa(v.number)} — ${place(v)}`), h('span', { class: 'badge-st ' + (ready ? 'red' : 'amber') }, ready ? 'تسویه‌نشده' : 'در حال آماده‌سازی')),
      table([['آیتم', (i) => i.name], ['دور', (i) => (i.round_no ? fa(i.round_no) : '—')], ['تعداد', (i) => fa(i.qty)], ['وضعیت', (i) => h('span', { class: 'st st-' + i.status }, ISTATUS[i.status])], ['مبلغ', (i) => moneyN(i.qty * i.unit_price_toman)],
        ...(MGMT_UI() ? [['', (i) => (i.status === 'cancelled' ? null : btn('حذف', async () => { if (!confirm(`«${i.name}» از فاکتور حذف شود؟`)) return; await api('PUT', `/orders/items/${i.id}/status`, { status: 'cancelled' }); toast('آیتم حذف شد'); openInv(id); }, 'mini danger'))]] : [])], v.items),
      h('div', { class: 'dsum' }, h('span', {}, 'جمع: ', moneyN(v.total_toman)), v.discount_toman !== '0' ? h('span', {}, 'تخفیف: ', moneyN(v.discount_toman)) : null, h('b', {}, 'قابل پرداخت: ', moneyN(v.payable_toman))),
      h('form', { class: 'row', onsubmit: guard(async (e) => { e.preventDefault(); const q = digits(formData(e.target).mobile);
          const c = (await api('GET', '/pos/customers?q=' + encodeURIComponent(q)))[0]; if (!c) return toast('مشتری پیدا نشد', true);
          await api('PUT', `/pos/invoices/${id}/customer`, { customer_id: c.id }); openInv(id); }) }, field('mobile', 'مشتری (موبایل)', { inputmode: 'numeric' }), h('button', {}, v.customer_name ? 'تغییر: ' + v.customer_name : 'ثبت مشتری')),
      h('form', { class: 'paybox', onsubmit: guard(async (e) => { e.preventDefault();
          const p = Object.entries(inputs).filter(([, i]) => Number(digits(i.value)) > 0).map(([method, i]) => ({ method, amount: digits(i.value) }));
          await api('POST', `/pos/invoices/${id}/settle`, { payments: p }); toast('تسویه شد'); selected = null;
          detail.replaceChildren(h('p', { class: 'ok-msg' }, 'فاکتور تسویه شد.'), btn('چاپ فاکتور', () => printReceipt(id), 'primary')); refresh(); drawToday(); setTimeout(() => { if (selected === null && detail.querySelector('.ok-msg')) detail.replaceChildren(h('p', { class: 'muted' }, 'یک فاکتور را برای مشاهده و تسویه انتخاب کنید.')); }, 30000); }) },
        h('h4', {}, 'روش تسویه حساب'), Object.entries(PAY).map(([k, m]) => row(k, m)), h('div', { class: 'pay-left' }, left), h('button', { class: 'primary', disabled: !ready || undefined, title: ready ? '' : 'هنوز همه آیتم‌ها تحویل نشده‌اند' }, 'تسویه نهایی'), ready ? null : h('small', { class: 'muted' }, 'تسویه پس از تحویل همه آیتم‌ها ممکن است.')),
      h('div', { class: 'row-actions' }, btn('چاپ فاکتور (حرارتی)', () => printReceipt(id)), MGMT_UI() ? btn('ابطال فاکتور', async () => { if (await voidInv(id)) { detail.replaceChildren(); refresh(); } }, 'danger') : null));
    upd();
  });
  const todayBox = h('div', { class: 'todaybox' });
  // Correct a settled invoice: pick the right quantities (0 = remove), give a reason; the server refunds it and reopens a fixed copy to settle again.
  const correctInv = guard(async (id) => {
    const v = await api('GET', '/pos/invoices/' + id);
    if (v.status !== 'settled') return toast('فقط فاکتور تسویه‌شده اصلاح می‌شود؛ فاکتور باز را مستقیم ویرایش کنید', true);
    const live = v.items.filter((i) => i.status !== 'cancelled'), qty = {};
    const reason = h('input', { type: 'text', maxlength: 300, placeholder: 'مثلاً: آیتم اشتباه ثبت شده بود' });
    let close;
    const send = guard(async (e) => {
      e.preventDefault();
      if (!reason.value.trim()) return toast('دلیل اصلاح را بنویسید', true);
      const lines = live.map((i) => ({ id: i.id, qty: Number(digits(qty[i.id].value)) || 0 }));
      const r = await api('POST', `/pos/invoices/${id}/correct`, { reason: reason.value.trim(), lines });
      close(); toast(`فاکتور ${fa(id)} برگشت خورد؛ فاکتور اصلاحی ${fa(r.invoice.number)} باز شد. آیتم اضافه کنید و دوباره تسویه کنید.`);
      drawToday(); openInv(r.invoice.id);
    });
    close = modal(`اصلاح فاکتور ${fa(v.number)} — ${place(v)}`,
      h('p', { class: 'muted' }, 'این فاکتور برگشت می‌خورد (مبلغ به مشتری، مواد به انبار) و یک فاکتور باز با تعداد درست روی همین میز ساخته می‌شود. آیتم جدید را بعد از آن با «ثبت سفارش» اضافه کنید.'),
      h('form', { onsubmit: send },
        table([['آیتم', (i) => i.name], ['تعداد قبلی', (i) => fa(i.qty)], ['تعداد درست (۰ = حذف)', (i) => (qty[i.id] = h('input', { type: 'text', inputmode: 'numeric', value: String(i.qty), size: 4 }))], ['قیمت واحد', (i) => moneyN(i.unit_price_toman)]], live),
        h('label', {}, 'دلیل اصلاح', reason),
        h('div', { class: 'row-actions' }, h('button', { class: 'primary' }, 'ثبت اصلاح'))));
  });
  const drawToday = async () => { const today = await api('GET', '/pos/invoices?status=settled&today=1'); todayBox.replaceChildren(table([['فاکتور', (i) => fa(i.number)], ['میز / مکان', (i) => place(i)], ['مبلغ', (i) => moneyN(i.payable_toman)], ['نحوه تسویه', (i) => h('span', { class: 'chips' }, i.payments.map((p) => h('i', { class: 'pm-chip pm-' + p.method }, `${PAY[p.method]?.[0] || p.method}: ${fa(p.amount_toman)}`)))], ['', (i) => h('span', { class: 'row-actions' }, btn('چاپ', () => printReceipt(i.id)), MGMT_UI() ? [btn('اصلاح', () => correctInv(i.id), 'mini'), btn('ابطال', async () => { if (await voidInv(i.id, true)) drawToday(); }, 'mini danger')] : null)]], today, 'امروز فاکتوری تسویه نشده')); };
  await drawToday();
  box.replaceChildren(shiftBox,
    h('div', { class: 'row-actions' }, btn('+ ثبت سفارش جدید', () => orderPage({ tables, tree, onDone: () => { toast('سفارش ثبت شد'); refresh(); } }), 'primary'),
      MGMT_UI() ? [btn('اصلاح فاکتور با شماره…', () => { const n = digits(prompt('شماره فاکتور تسویه‌شده:') || ''); if (n) correctInv(n); }),
        btn('ابطال فاکتور با شماره…', async () => { const n = digits(prompt('شماره فاکتور تسویه‌شده:') || ''); if (n && await voidInv(n, true)) { refresh(); drawToday(); } }, 'danger')] : null),
    h('div', { class: 'pos-grid' }, h('section', {}, colUnsettled), h('section', {}, colPrep), h('section', { class: 'pdetail-wrap' }, detail)),
    h('h3', {}, 'تسویه‌شده‌های امروز'),
    todayBox);
  await refresh(); V._live = () => { if (currentView === 'pos' && document.body.contains(colUnsettled)) { refresh(); drawToday(); if (selected && !detail.contains(document.activeElement)) openInv(selected); } };
  clearInterval(V._posTimer); V._posTimer = setInterval(() => { if (currentView !== 'pos' || !document.body.contains(colUnsettled)) return clearInterval(V._posTimer); refresh(); }, 8000);
};

// ---------- Orders (per-station board, color-coded) ----------
V.orders = async (box, st = 'kitchen') => {
  const [rows, sum, jobs, done] = await Promise.all([api('GET', '/orders/station/' + st), api('GET', '/orders/summary'), api('GET', '/orders/print/jobs').catch(() => []), api('GET', `/orders/station/${st}/delivered`).catch(() => [])]);
  const NEXT = { new: ['preparing', 'تایید و شروع آماده‌سازی'], preparing: ['ready', 'آماده شد'], ready: ['delivered', 'تحویل شد'] };
  const byInv = new Map(); rows.forEach((r) => { if (!byInv.has(r.invoice_number)) byInv.set(r.invoice_number, { table: place(r), items: [] }); byInv.get(r.invoice_number).items.push(r); });
  // card phase: any unconfirmed item -> red (alarm + shake until confirmed); else any in preparation -> yellow; else all ready -> green
  const phase = (g) => (g.items.some((i) => i.status === 'new') ? 'new' : g.items.some((i) => i.status === 'preparing') ? 'preparing' : 'ready');
  const PH = { new: 'سفارش جدید — منتظر تایید', preparing: 'در حال آماده‌سازی', ready: 'آماده تحویل' };
  const last = (n) => jobs.find((j) => j.invoice_id === n && j.station === st);
  const PJ = { sent: ['چاپ شد', 'ok'], failed: ['خطای چاپ', 'bad'], skipped: ['چاپگر تنظیم نشده', 'muted'], queued: ['در صف چاپ', 'muted'] };
  const step = async (i, to) => { await api('PUT', `/orders/items/${i.id}/status`, { status: to }); V.orders(box, st); };
  const newCount = [...byInv.values()].filter((g) => phase(g) === 'new').length;
  if (newCount > (V._lastNew?.[st] || 0)) beep(); (V._lastNew ||= {})[st] = newCount;
  const total = (k) => (sum[st]?.[k] || 0);
  box.replaceChildren(
    h('div', { class: 'tabs st-tabs' }, Object.entries(STATION).filter(([k]) => sum[k]).map(([k, v]) => h('button', { class: `sttab st-${k}` + (k === st ? ' on' : ''), onclick: () => V.orders(box, k) }, v,
      h('span', { class: 'cnt', ...(((sum[k].new || 0) + (sum[k].preparing || 0) + (sum[k].ready || 0)) ? {} : { 'data-z': '1' }) }, fa((sum[k].new || 0) + (sum[k].preparing || 0) + (sum[k].ready || 0)))))),
    h('div', { class: `st-banner st-${st}` }, h('b', {}, 'بخش ' + STATION[st]), h('small', {}, `${fa(total('new'))} جدید • ${fa(total('preparing'))} در حال آماده‌سازی • ${fa(total('ready'))} آماده تحویل`)),
    h('div', { class: 'ophases' }, ['new', 'preparing', 'ready'].map((p) => h('span', { class: 'ophase ph-' + p }, h('i'), PH[p]))),
    byInv.size ? h('div', { class: 'ocards' }, [...byInv].map(([n, g]) => { const pj = last(n), ph = phase(g);
      return h('article', { class: `ocard st-${st} ph-${ph}`, role: ph === 'new' ? 'alert' : undefined },
        h('header', {}, h('span', { class: 'oicon' }, stIcon(st)), h('b', {}, 'فاکتور ' + fa(n)), h('span', {}, g.table), h('span', { class: 'phtag' }, PH[ph])),
        h('ul', {}, g.items.map((i) => h('li', { class: 'oi oi-' + i.status }, h('span', { class: 'q' }, fa(i.qty) + '×'), h('span', { class: 'nm' }, i.name, i.round_no ? h('small', { class: 'muted' }, ' دور ' + fa(i.round_no)) : null, i.note ? h('small', {}, '⚑ ' + i.note) : null), h('span', { class: 'sts' }, ISTATUS[i.status]),
          btn(NEXT[i.status][1], () => step(i, NEXT[i.status][0]), 'mini')))),
        h('footer', {}, pj ? h('small', { class: 'pj ' + PJ[pj.status][1] }, '🖨 ' + PJ[pj.status][0]) : h('span'),
          pj?.status === 'failed' ? btn('چاپ مجدد', async () => { await api('POST', `/orders/print/jobs/${pj.id}/retry`); V.orders(box, st); }, 'mini') : null,
          ph === 'new' && g.items.length > 1 ? btn('تایید همه', async () => { for (const i of g.items.filter((x) => x.status === 'new')) await api('PUT', `/orders/items/${i.id}/status`, { status: 'preparing' }); V.orders(box, st); }, 'mini ack') : null,
          ph === 'ready' && g.items.length > 1 ? btn('تحویل همه', async () => { for (const i of g.items.filter((x) => x.status === 'ready')) await api('PUT', `/orders/items/${i.id}/status`, { status: 'delivered' }); V.orders(box, st); }, 'mini') : null));
    })) : h('p', { class: 'muted' }, 'سفارشی در این بخش نیست'),
    h('section', { class: 'dlog' }, h('h4', {}, 'تحویل‌شده‌ها (۲۴ ساعت اخیر)'),
      done.length ? h('ol', {}, done.map((d) => h('li', {}, h('b', {}, `فاکتور ${fa(d.invoice_number)}`), ` — ${place(d)}: ${fa(d.qty)}× ${d.name} `, h('span', { class: 'ok-msg' }, 'تحویل داده شد'), h('small', { class: 'muted' }, ' ' + ft(d.delivered_at))))) : h('p', { class: 'muted' }, 'هنوز موردی تحویل داده نشده است.')));
  V._live = () => { if (currentView === 'orders') V.orders(box, st); };
  clearInterval(V._ordTimer); V._ordTimer = setInterval(() => { if (currentView !== 'orders' || !document.body.contains(box.querySelector('.st-banner'))) return clearInterval(V._ordTimer); V.orders(box, st); }, 8000);
};
