// ---------- Menu management: top category bar with dropdown sub-groups; shows only the chosen group ----------
const ICON_D = { edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z', trash: 'M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6', flask: 'M9 3h6M10 3v6L4.5 19a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9V3', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', eyeoff: 'M17.9 17.9A10 10 0 0 1 12 19C6 19 2 12 2 12a18 18 0 0 1 5.1-5.9M9.9 5.2A9 9 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-2.2 3.2M1 1l22 22', star: 'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z', plus: 'M12 5v14M5 12h14', img: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M9 9.5h.01', clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2' };
const ibtn = (d, label, fn, cls = '') => h('button', { type: 'button', class: 'ibtn ' + cls, title: label, 'aria-label': label, onclick: guard(fn) }, icon(d));
const STICON = { kitchen: '🍳', bar: '🥤', jigar: '🔥', hookah: '💨' };

V.menu = async (box, o = {}) => {
  const tree = await api('GET', '/menu/tree');
  const mods = await api('GET', '/modules'), invOn = !!mods.find((m) => m.key === 'inventory' && m.effective);
  const editor = ['admin', 'manager'].includes(state.role), reload = (n = {}) => V.menu(box, { ...o, ...n });
  const invItems = invOn && editor ? await api('GET', '/inventory/items') : [], low = invOn ? await api('GET', '/menu/low-stock') : []; // inventory API is management-only; cashiers only browse the menu
  const mainId = o.main && tree.find((n) => n.id === o.main) ? o.main : tree[0]?.id, main = tree.find((n) => n.id === mainId);
  const subId = o.sub && main?.children.find((c) => c.id === o.sub) ? o.sub : null; // null = whole main category (all its groups)
  const allItems = (n) => [...n.items, ...n.children.flatMap(allItems)];
  const flatCats = []; tree.forEach((n) => { flatCats.push([n, n.name]); n.children.forEach((c) => flatCats.push([c, `${n.name} ‹ ${c.name}`])); });
  const q = (o.q || '').trim();

  // ----- top category bar (main categories; dropdown reveals the sub-groups) -----
  // One row of main groups. The active group carries its selected sub-group as a pill, so the bar
  // always answers "where am I" without reading the heading. Dropdowns open on click (hover still works)
  // and are flipped when they would run past the viewport edge.
  const closeDrops = () => document.querySelectorAll('.catmain.open').forEach((x) => x.classList.remove('open'));
  const bar = h('nav', { class: 'catbar', 'aria-label': 'دسته‌بندی منو' }, tree.map((n) => {
    const on = n.id === mainId, count = allItems(n).length;
    const curSub = subId ? n.children.find((c) => c.id === subId) : null;
    const dd = n.children.length ? h('div', { class: 'dd', role: 'menu' }, h('button', { type: 'button', role: 'menuitem', class: !subId && on ? 'on' : '', onclick: () => { closeDrops(); reload({ main: n.id, sub: null, q: '' }); } }, 'همه ' + n.name, h('span', { class: 'cnt' }, fa(count))),
      n.children.map((c) => h('button', { type: 'button', role: 'menuitem', class: subId === c.id ? 'on' : '', onclick: () => { closeDrops(); reload({ main: n.id, sub: c.id, q: '' }); } }, c.name, h('span', { class: 'cnt' }, fa(allItems(c).length))))) : null;
    const li = h('div', { class: 'catmain' + (on ? ' on' : '') + (n.children.length ? ' has-sub' : '') },
      h('button', { type: 'button', class: 'catbtn', 'aria-haspopup': n.children.length ? 'true' : undefined, 'aria-expanded': 'false',
        onclick: (e) => {
          if (!n.children.length) { reload({ main: n.id, sub: null, q: '' }); return; }
          const open = li.classList.contains('open');
          closeDrops();
          if (!open) { li.classList.add('open'); li.querySelector('.catbtn').setAttribute('aria-expanded', 'true'); place(li); }
          else reload({ main: n.id, sub: null, q: '' });
        } }, n.name, curSub ? h('span', { class: 'subpill' }, curSub.name) : null, h('span', { class: 'cnt', 'data-n': count }, fa(count)), n.children.length ? icon('M6 9l6 6 6-6') : null),
      dd);
    if (n.children.length) li.addEventListener('mouseenter', () => place(li));
    return li;
  }),
    editor ? h('div', { class: 'catbar-actions' },
      h('button', { type: 'button', class: 'catadd', title: 'مدیریت دسته‌بندی‌ها', 'aria-label': 'مدیریت دسته‌بندی‌ها', onclick: catDialog }, icon(ICON_D.plus), h('span', { class: 'catadd-lbl' }, 'دسته‌ها')),
      h('button', { type: 'button', class: 'catadd', title: 'استودیوی طراحی منو (پایه / پیشرفته / آنلاین)', 'aria-label': 'طراحی منوی مشتری', onclick: themeStudio }, icon(ICON_D.star), h('span', { class: 'catadd-lbl' }, 'طراحی منوی مشتری'))) : null);

  // Keep a dropdown inside the viewport: align it to the inline edge that has room.
  function place(li) {
    const dd = li.querySelector('.dd'); if (!dd) return;
    dd.style.transform = '';
    const r = dd.getBoundingClientRect(), pad = 10;
    if (r.left < pad) dd.style.transform = `translateX(${Math.round(pad - r.left)}px)`;
    else if (r.right > innerWidth - pad) dd.style.transform = `translateX(-${Math.round(r.right - innerWidth + pad)}px)`;
    dd.style.maxHeight = Math.max(180, innerHeight - r.top - 20) + 'px'; dd.style.overflowY = 'auto';
  }

  // ----- bulk load: prices / availability from CSV text and photos by file name. Only EXISTING items change; nothing is created or deleted. -----
  function bulkDialog() {
    const NAME = { updated: 'به‌روزرسانی می‌شود', unchanged: 'بدون تغییر', not_found: 'کالا پیدا نشد', ambiguous: 'نام تکراری (چند کالا)', invalid: 'داده نامعتبر' };
    const area = h('textarea', { rows: 8, dir: 'rtl', placeholder: 'هر سطر: نام کالا ، قیمت ، فعال(۱/۰)\nکباب کوبیده , 285000 , 1\nچای , 32000', 'aria-label': 'داده‌ها' });
    const out = h('div', { class: 'bulkout' }), imgOut = h('p', { class: 'muted' });
    const parse = (txt) => txt.split(/\r?\n/).map((l) => l.split(/[\t,،;]/).map((c) => c.trim())).filter((c) => c[0]).map((c) => ({ name: c[0], price: c[1] ? digits(c[1]) : '', active: c[2] || '' })).filter((r, i) => !(i === 0 && r.price && !/^\d+$/.test(r.price)));
    const run = async (dry) => { const rows = parse(area.value); if (!rows.length) return toast('داده‌ای وارد نشده است', true);
      const r = await api('POST', '/menu/bulk-update', { rows, dry });
      out.replaceChildren(h('p', { class: 'bulksum' }, Object.entries(r.summary).map(([k, n]) => `${NAME[k]}: ${fa(n)}`).join(' • ')),
        table([['سطر', (x) => fa(x.row)], ['کالا', (x) => x.name], ['وضعیت', (x) => h('span', { class: 'st-chip ' + x.status }, NAME[x.status])], ['قیمت', (x) => x.price_to ? (x.price_from === x.price_to ? money(x.price_to) : `${fa(x.price_from)} ← ${money(x.price_to)}`) : '—']], r.rows));
      if (!dry) { toast(`${fa(r.summary.updated || 0)} کالا به‌روزرسانی شد`); reload(); } };
    const fileIn = h('input', { type: 'file', accept: '.csv,.txt,text/csv,text/plain', hidden: true, onchange: guard(async (e) => { const f = e.target.files[0]; if (f) { if (f.size > 1024 * 1024) return toast('حجم فایل زیاد است', true); area.value = await f.text(); await run(true); } }) });
    const imgIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true, onchange: guard(async (e) => {
      const all = allItems({ items: [], children: tree }), norm = (s) => s.replace(/\.[^.]+$/, '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim(), ok = [], miss = [];
      for (const f of [...e.target.files]) { const hit = all.filter((i) => norm(i.name) === norm(f.name)); if (hit.length !== 1 || f.size > 2 * 1024 * 1024) { miss.push(f.name); continue; } await api('POST', `/menu/items/${hit[0].id}/image`, undefined, { type: f.type, data: f }); ok.push(f.name); }
      imgOut.textContent = `عکس ثبت‌شده: ${fa(ok.length)} • ردشده (نام نامطابق/تکراری یا بیش از ۲ مگابایت): ${fa(miss.length)}${miss.length ? ' — ' + miss.slice(0, 5).join('، ') : ''}`; if (ok.length) reload(); }) });
    modal('بارگذاری منو (قیمت، موجودی و عکس)', h('div', { class: 'stack' },
      h('p', { class: 'muted full' }, 'فقط کالاهای موجود در منو به‌روز می‌شوند؛ کالا یا دسته جدید ساخته یا حذف نمی‌شود. ستون سوم (۱ = فعال، ۰ = ناموجود) اختیاری است. تغییرات همان لحظه در منوی مشتری و صندوق دیده می‌شود.'),
      h('label', { class: 'full' }, 'قیمت‌ها و وضعیت کالاها (CSV / متن)', area),
      h('div', { class: 'row-actions full' }, btn('انتخاب فایل CSV', async () => fileIn.click(), 'mini'), fileIn, btn('پیش‌نمایش تغییرات', () => run(true)), btn('اعمال تغییرات', () => run(false), 'primary')),
      out,
      h('div', { class: 'full bulkimg' }, h('h4', {}, 'عکس کالاها'), h('p', { class: 'muted' }, 'نام هر فایل را برابر نام کالا بگذارید (مثلاً «کباب کوبیده.jpg»)؛ بیشینه ۲ مگابایت.'), btn('انتخاب چند عکس', async () => imgIn.click(), 'mini'), imgIn, imgOut)));
  }

  // ----- customer-menu designer (no-code studio): presets, sectioned controls, cover upload, live preview -----
  const PRESETS = {
    'کافه مدرن': { template: 'cards', mode: 'light', primary: '#8b5e3c', accent: '#c0392b', radius: 'lg', card_style: 'flat', img_shape: 'round', nav_style: 'underline', hero_style: 'minimal', bg_style: 'solid', price_style: 'pill' },
    'رستوران سنتی': { template: 'list', mode: 'dark', primary: '#b8860b', accent: '#f4c95d', radius: 'sm', card_style: 'outlined', nav_style: 'boxed', hero_style: 'gradient', bg_style: 'dots', align: 'center' },
    'لوکس تیره': { template: 'magazine', mode: 'dark', primary: '#c9a227', accent: '#e8d48b', radius: 'none', card_style: 'glass', img_shape: 'wide', nav_style: 'underline', hero_style: 'solid', bg_style: 'gradient', density: 'spacious' },
    'فست‌فود شاد': { template: 'grid', mode: 'light', primary: '#e8590c', accent: '#2f9e44', radius: 'lg', card_style: 'elevated', nav_style: 'pills', hero_style: 'solid', price_style: 'pill', density: 'compact' },
    'مینیمال روشن': { template: 'list', mode: 'light', primary: '#2b2d42', accent: '#2b2d42', radius: 'sm', card_style: 'outlined', nav_style: 'underline', hero_style: 'minimal', show_images: false, density: 'compact' },
  };
  async function designer() {
    const t = await api('GET', '/menu/theme');
    let tab = 'layout';
    const save = async () => { Object.assign(t, await api('PUT', '/menu/theme', t)); toast('طراحی منوی مشتری ذخیره شد'); };
    const prev = h('div', { class: 'tprev' });
    const R = { none: '0px', sm: '8px', md: '16px', lg: '26px' };
    const draw = () => {
      prev.style.cssText = `--p:${t.primary};--a:${t.accent};--r:${R[t.radius] || '16px'};${t.bg ? `--pbg:${t.bg};` : ''}${t.card ? `--pcard:${t.card};` : ''}${t.text ? `--ptx:${t.text};` : ''}`;
      prev.className = ['tprev', t.mode, 'tpl-' + t.template, 'fs-' + t.font, 'cs-' + t.card_style, 'img-' + t.img_shape, 'ps-' + t.price_style, 'nav-' + t.nav_style, 'den-' + t.density, 'hero-' + t.hero_style, 'bgs-' + t.bg_style, 'al-' + t.align].join(' ');
      const dish = (n, pr) => h('div', { class: 'pdish' }, t.show_images ? h('i', { class: 'pimg' }) : null, h('div', {}, h('b', {}, n), t.show_desc ? h('small', {}, 'توضیح کوتاه محصول') : null, t.show_prep ? h('small', {}, '⏱ ۱۵ دقیقه') : null, h('em', {}, pr + (t.currency ? ' ' + t.currency : ''))), t.show_badges && n === 'جوجه کباب' ? h('span', { class: 'pbadge' }, 'ویژه') : null);
      prev.replaceChildren(h('div', { class: 'phero', style: t.hero_style === 'cover' && t.cover ? `background-image:linear-gradient(#0009,#000b),url('${t.cover}');background-size:cover` : '' }, h('b', {}, t.title || 'نام رستوران'), h('small', {}, t.tagline || 'شعار یا خوش‌آمدگویی')),
        t.show_search ? h('div', { class: 'psearch' }, 'جستجو در منو…') : null,
        h('div', { class: 'pchips' }, h('span', { class: 'on' }, 'غذا'), h('span', {}, 'پیش غذا'), h('span', {}, 'نوشیدنی')),
        h('div', { class: 'pgrid cols-' + (['grid'].includes(t.template) ? 2 : ['list', 'magazine'].includes(t.template) ? 1 : t.columns) }, dish('کباب کوبیده', '۲۸۰٬۰۰۰'), dish('جوجه کباب', '۳۲۰٬۰۰۰'), dish('زرشک‌پلو', '۲۴۰٬۰۰۰'), dish('سوپ جو', '۹۵٬۰۰۰')),
        t.footer_note ? h('small', { class: 'pfoot' }, t.footer_note) : null);
    };
    const set = (k, v) => { t[k] = v; draw(); };
    const sel = (k, label, opts) => h('label', {}, label, h('select', { onchange: (e) => set(k, k === 'columns' ? Number(e.target.value) : e.target.value) }, Object.entries(opts).map(([v, l]) => h('option', { value: v, selected: String(t[k]) === v || undefined }, l))));
    const col = (k, label, opt) => h('label', {}, label, h('span', { class: 'colrow' }, h('input', { type: 'color', value: t[k] || '#888888', oninput: (e) => set(k, e.target.value) }), opt ? btn('پیش‌فرض', async () => { set(k, ''); body(); }, 'mini') : null));
    const txt = (k, label, max) => h('label', {}, label, h('input', { value: t[k], maxlength: max, oninput: (e) => set(k, e.target.value) }));
    const chk = (k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: t[k] || undefined, onchange: (e) => set(k, e.target.checked) }), label);
    const SECTIONS = { layout: ['چیدمان', () => [sel('template', 'قالب نمایش کالاها', { cards: 'کارت افقی', list: 'لیست فشرده', grid: 'شبکه با عکس بزرگ', magazine: 'مجله‌ای (عکس تمام‌عرض)' }), sel('columns', 'ستون‌ها (قالب کارت)', { 1: 'یک ستون', 2: 'دو ستون' }), sel('density', 'فاصله و تراکم', { compact: 'فشرده', normal: 'معمولی', spacious: 'باز' }), sel('align', 'تراز متن', { right: 'راست‌چین', center: 'وسط‌چین' }), sel('nav_style', 'شکل دسته‌بندی‌ها', { pills: 'قرصی', underline: 'خط زیرین', boxed: 'جعبه‌ای' })]],
      color: ['رنگ و پس‌زمینه', () => [sel('mode', 'حالت پایه', { dark: 'تیره', light: 'روشن' }), col('primary', 'رنگ اصلی'), col('accent', 'رنگ قیمت و تأکید'), col('bg', 'رنگ پس‌زمینه', 1), col('card', 'رنگ کارت‌ها', 1), col('text', 'رنگ نوشته‌ها', 1), sel('bg_style', 'سبک پس‌زمینه', { solid: 'ساده', gradient: 'گرادیان', dots: 'نقطه‌ای' })]],
      card: ['کارت و عکس', () => [sel('card_style', 'سبک کارت', { elevated: 'سایه‌دار', outlined: 'قاب‌دار', flat: 'تخت', glass: 'شیشه‌ای' }), sel('radius', 'گردی گوشه‌ها', { none: 'بدون', sm: 'کم', md: 'متوسط', lg: 'زیاد' }), sel('img_shape', 'شکل عکس', { square: 'مربع', round: 'گرد', wide: 'عریض' }), sel('price_style', 'نمایش قیمت', { text: 'متن ساده', pill: 'نشان رنگی' }), sel('font', 'اندازه نوشته', { sm: 'کوچک', md: 'متوسط', lg: 'بزرگ' }), chk('show_images', 'نمایش عکس محصولات'), chk('show_desc', 'نمایش توضیحات'), chk('show_prep', 'نمایش زمان آماده‌سازی'), chk('show_badges', 'نمایش نشان «ویژه»')]],
      head: ['سربرگ و متن‌ها', () => [sel('hero_style', 'سبک سربرگ', { gradient: 'گرادیان', solid: 'تک‌رنگ', cover: 'عکس کاور', minimal: 'مینیمال' }), h('div', { class: 'row-actions' }, btn('بارگذاری عکس کاور', async () => { const f = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', onchange: guard(async (e) => { const x = e.target.files[0]; if (!x) return; if (x.size > 3 * 1024 * 1024) return toast('حجم عکس بیش از ۳ مگابایت است', true); Object.assign(t, await api('POST', '/menu/theme/cover', undefined, { type: x.type, data: x })); toast('کاور بارگذاری شد'); body(); draw(); }) }); f.click(); }, 'mini'), t.cover ? btn('حذف کاور', async () => { set('cover', ''); set('hero_style', 'gradient'); body(); }, 'mini danger') : null),
        txt('title', 'عنوان بالای منو (خالی = نام رستوران)', 60), txt('tagline', 'شعار / خوش‌آمدگویی', 100), txt('footer_note', 'یادداشت پایین منو (مثلاً ساعت کار)', 120), txt('currency', 'واحد پول کنار قیمت (خالی = بدون)', 10), chk('show_search', 'نوار جستجو'), chk('show_quick', 'دکمه‌های گارسون / صورتحساب')]] };
    const form = h('div', { class: 'dform' }), tabsEl = h('div', { class: 'tabs dtabs' });
    const body = () => { tabsEl.replaceChildren(Object.entries(SECTIONS).map(([k, [l]]) => h('button', { type: 'button', class: k === tab ? 'on' : '', onclick: () => { tab = k; body(); } }, l)));
      form.replaceChildren(SECTIONS[tab][1]()); };
    body(); draw();
    modal('استودیوی طراحی منوی مشتری', h('div', { class: 'designer' }, h('div', { class: 'dleft' },
      h('section', { class: 'dtpl' }, h('h4', {}, 'قالب‌ها'), h('div', { class: 'dpresets' }, Object.entries(PRESETS).map(([n, p]) => btn(n, async (e) => { Object.assign(t, p); body(); draw(); e.target.parentNode.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === e.target)); }, 'mini'))),
        h('div', { class: 'dbulk' }, h('small', { class: 'muted' }, 'قیمت، وضعیت و عکس کالاهای منوی فعلی را از فایل به‌روز کنید؛ کالای جدید ساخته یا حذف نمی‌شود و تغییرات فوراً در منوی مشتری دیده می‌شود.'), btn('بارگذاری منو (قیمت و عکس)', async () => bulkDialog(), 'mini primary'))),
      tabsEl, form,
      h('div', { class: 'row-actions' }, btn('ذخیره طراحی', save, 'primary'), btn('بازگشت به پیش‌فرض', async () => { if (!confirm('طراحی فعلی پاک و به حالت پیش‌فرض برگردد؟')) return; Object.assign(t, await api('PUT', '/menu/theme', {})); toast('پیش‌فرض شد'); body(); draw(); }))),
      h('div', { class: 'dprev' }, h('small', { class: 'muted' }, 'پیش‌نمایش زنده (ذخیره نشده)'), prev)));
  }

  V._basicDesigner = designer; // the Theme Studio opens the basic editor from its methods tab
  // ----- dialogs -----
  function catDialog() {
    const body = h('div', { class: 'stack' });
    const stOptions = (sel) => [h('option', { value: '' }, 'بخش پیش‌فرض: —'), ...Object.entries(STATION).map(([k, l]) => h('option', { value: k, selected: sel === k || undefined }, l))];
    const mainRow = (n, draw) => h('form', { class: 'zrow', onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target); await api('PUT', '/menu/categories/' + n.id, { name: d.name, default_station: d.st || null }); toast('ذخیره شد'); }) },
      h('input', { name: 'name', value: n.name, maxlength: 60 }), h('select', { name: 'st', 'aria-label': 'بخش تولید پیش‌فرض' }, stOptions(n.default_station)), h('button', { class: 'mini' }, 'ذخیره'),
      ibtn(ICON_D.trash, 'حذف دسته', async () => { if (confirm('این دسته حذف شود؟')) { await api('DELETE', '/menu/categories/' + n.id); draw(); } }, 'danger'));
    const subRow = (c, draw) => h('form', { class: 'zrow', onsubmit: guard(async (e) => { e.preventDefault(); await api('PUT', '/menu/categories/' + c.id, { name: formData(e.target).name }); toast('ذخیره شد'); }) },
      h('input', { name: 'name', value: c.name, maxlength: 60 }), h('button', { class: 'mini' }, 'ذخیره'), ibtn(ICON_D.trash, 'حذف زیرگروه', async () => { await api('DELETE', '/menu/categories/' + c.id); draw(); }, 'danger'));
    const addSub = (n, draw) => h('form', { class: 'zrow', onsubmit: guard(async (e) => { e.preventDefault(); await api('POST', '/menu/categories', { name: formData(e.target).name, parent_id: n.id }); draw(); }) },
      h('input', { name: 'name', placeholder: `زیرگروه جدید برای «${n.name}»`, required: true, maxlength: 60 }), h('button', { class: 'mini primary' }, '+ افزودن'));
    const addMain = (draw) => h('form', { class: 'zrow addmain', onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target); await api('POST', '/menu/categories', { name: d.name, default_station: d.st || null }); draw(); }) },
      h('input', { name: 'name', placeholder: 'دسته اصلی جدید', required: true, maxlength: 60 }), h('select', { name: 'st' }, stOptions(null)), h('button', { class: 'primary mini' }, '+ دسته اصلی'));
    const draw = async () => { const t = await api('GET', '/menu/tree');
      body.replaceChildren(t.map((n) => h('div', { class: 'catrow' }, mainRow(n, draw), h('div', { class: 'subrows' }, n.children.map((c) => subRow(c, draw)), addSub(n, draw)))), addMain(draw)); };
    draw();
    modal('دسته‌بندی منو', body, h('p', { class: 'muted' }, 'بخش تولید پیش‌فرض هر دسته، محل ارسال سفارشِ کالاهای جدید را تعیین می‌کند. دسته‌ای که کالا یا زیرگروه دارد حذف نمی‌شود.'));
    const ov = document.querySelector('.overlay:last-of-type'); new MutationObserver((m, ob) => { if (!document.body.contains(ov)) { ob.disconnect(); reload(); } }).observe(document.body, { childList: true });
  }

  async function itemDialog(it, presetCat) {
    const full = it ? await api('GET', '/menu/items/' + it.id) : null;
    let imageFile = null, removeImg = false, recipe = (full?.recipe || []).map((l) => ({ ...l }));
    const prev = h('img', { class: 'imgprev', alt: '', hidden: !it?.image || undefined, src: it?.image || '' }), ph = h('div', { class: 'imgph', }, icon(ICON_D.img), h('small', {}, it?.image ? 'عکس ثبت شده (فقط در منوی مشتری نمایش داده می‌شود)' : 'عکس محصول (فقط در منوی مشتری نمایش داده می‌شود)'));
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 2 * 1024 * 1024) { toast('حجم عکس بیش از ۲ مگابایت است', true); e.target.value = ''; return; } imageFile = f; removeImg = false; ph.querySelector('small').textContent = 'عکس انتخاب شد: ' + f.name; ph.hidden = false; } });
    const catSel = h('select', { name: 'cat', required: true, onchange: () => { const c = flatCats.find(([n]) => n.id === Number(catSel.value))?.[0]; const par = tree.find((t) => t.children.some((x) => x.id === c?.id)); const st = c?.default_station || par?.default_station; if (st && !it) stSel.value = st; } },
      flatCats.map(([n, label]) => h('option', { value: n.id, selected: (it ? it.category_id === n.id : n.id === (presetCat ?? subId ?? mainId)) || undefined }, label)));
    const stSel = h('select', { name: 'station' }, Object.entries(STATION).map(([k, l]) => h('option', { value: k, selected: (it?.station || 'kitchen') === k || undefined }, `${STICON[k]} ${l}`)));
    if (!it) catSel.dispatchEvent(new Event('change'));
    const rcBox = h('div', { class: 'recipe' }), costLine = h('small', { class: 'muted' });
    const price = moneyField('price', 'قیمت (تومان)', it ? String(it.price_toman) : '');
    const drawRecipe = () => {
      if (!invOn) { rcBox.replaceChildren(h('p', { class: 'muted' }, 'ماژول انبار غیرفعال است؛ مواد اولیه و موجودی هوشمند در دسترس نیست.')); return; }
      const used = new Set(recipe.map((l) => l.item_id)), free = invItems.filter((x) => !used.has(x.id));
      rcBox.replaceChildren(
        recipe.length ? h('div', { class: 'rlines' }, recipe.map((l, i) => h('div', { class: 'rline st-' + (l.station || stSel.value) },
          h('b', {}, l.name), h('input', { value: String(l.qty), inputmode: 'numeric', 'aria-label': 'مقدار', dir: 'ltr', oninput: (e) => { l.qty = Number(digits(e.target.value)) || 0; } }), h('span', { class: 'u' }, l.unit),
          h('select', { 'aria-label': 'بخش تولید این ماده', onchange: (e) => { l.station = e.target.value; drawRecipe(); } }, Object.entries(STATION).map(([k, lb]) => h('option', { value: k, selected: (l.station || stSel.value) === k || undefined }, lb))),
          ibtn(ICON_D.trash, 'حذف ماده', async () => { recipe.splice(i, 1); drawRecipe(); }, 'danger')))) : h('p', { class: 'muted' }, 'هنوز ماده اولیه‌ای ثبت نشده؛ بدون آن، موجودی و بهای تمام‌شده محاسبه نمی‌شود.'),
        free.length ? h('div', { class: 'radd' }, h('select', { id: 'rcPick' }, free.map((x) => h('option', { value: x.id }, `${x.name} (${x.unit})`))), btn('+ افزودن ماده', async () => { const x = free.find((f) => f.id === Number($('#rcPick').value)); if (x) { recipe.push({ item_id: x.id, name: x.name, unit: x.unit, qty: 1, station: stSel.value }); drawRecipe(); } }, 'mini')) : h('small', { class: 'muted' }, invItems.length ? 'همه مواد انبار اضافه شده‌اند.' : 'ابتدا مواد را در بخش «انبار» تعریف کنید.'));
      const cost = recipe.reduce((s, l) => s + l.qty * Number(invItems.find((x) => x.id === l.item_id)?.avg_cost_toman || 0), 0), pr = Number(digits($('[name=price]', rcBox.closest('form') || document)?.value || 0));
      costLine.textContent = recipe.length ? `بهای مواد هر پرس ≈ ${money(Math.round(cost))}${pr ? ` • سود ناخالص ≈ ${money(pr - Math.round(cost))}` : ''}` : '';
    };
    stSel.addEventListener('change', drawRecipe);
    const form = h('form', { class: 'itemform', onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target);
      const payload = { name: d.name, category_id: Number(d.cat), station: d.station, price_toman: digits(d.price), description: d.desc || null, prep_min: d.prep ? Number(digits(d.prep)) : null, popular: !!d.popular, active: !!d.active };
      if (!payload.price_toman) return toast('قیمت را وارد کنید', true);
      const saved = it ? await api('PUT', '/menu/items/' + it.id, payload) : await api('POST', '/menu/items', payload);
      if (invOn && recipe.every((l) => l.qty > 0)) await api('PUT', `/menu/items/${saved.id}/recipe`, { lines: recipe.map((l) => ({ item_id: l.item_id, qty: l.qty, station: l.station || d.station })) });
      else if (invOn) return toast('مقدار مواد باید بیشتر از صفر باشد', true);
      if (imageFile) await api('POST', `/menu/items/${saved.id}/image`, undefined, { type: imageFile.type, data: imageFile }); else if (removeImg && it?.image) await api('DELETE', `/menu/items/${saved.id}/image`);
      close(); toast(it ? 'تغییرات ذخیره شد' : 'کالا افزوده شد'); const par = tree.find((t) => t.id === Number(d.cat) || t.children.some((c) => c.id === Number(d.cat))); reload({ main: par?.id ?? mainId, sub: par && par.id !== Number(d.cat) ? Number(d.cat) : null }); }) },
      h('div', { class: 'if-grid' },
        h('div', { class: 'imgbox' }, h('div', { class: 'imgwrap', onclick: () => file.click(), role: 'button', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter') file.click(); } }, prev, ph), file,
          h('div', { class: 'row-actions' }, btn('انتخاب عکس', async () => file.click(), 'mini'), it?.image ? btn('حذف عکس', async () => { removeImg = true; imageFile = null; ph.querySelector('small').textContent = 'عکس حذف می‌شود'; }, 'mini danger') : null), h('small', { class: 'muted' }, 'PNG / JPG / WebP تا ۲ مگابایت')),
        h('div', { class: 'stack' },
          h('div', { class: 'if-sec full' }, 'اطلاعات کالا'),
          h('label', { class: 'full' }, 'نام کالا', h('input', { name: 'name', value: it?.name || '', required: true, maxlength: 100, placeholder: 'مثلاً کباب کوبیده' })),
          h('label', {}, 'دسته‌بندی / گروه', catSel), h('label', {}, 'بخش تولید (ارسال سفارش به)', stSel),
          price, numField('prep', 'زمان آماده‌سازی (دقیقه)', { value: it?.prep_min ? String(it.prep_min) : '', placeholder: 'مثلاً ۱۵' }),
          h('div', { class: 'if-sec full' }, 'توضیحات و نمایش'),
          h('label', { class: 'full' }, 'توضیحات (نمایش به مشتری)', h('textarea', { name: 'desc', rows: 3, maxlength: 1000, placeholder: 'مواد اصلی، طعم، نکته‌های سرو…' }, it?.description || '')),
          h('div', { class: 'full chks' }, h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'popular', checked: it?.popular || undefined }), 'پیشنهاد ویژه / پرفروش'), h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'active', checked: (it ? it.active : true) || undefined }), 'فعال (قابل سفارش)')))),
      h('section', { class: 'recipebox' }, h('h4', {}, icon(ICON_D.flask), 'مواد اولیه مصرفی هر پرس و بخش تولیدِ هر ماده'), h('p', { class: 'muted' }, 'هر ماده در بخش مربوطه آماده می‌شود. با ثبت سفارش، بخش‌ها (و چاپگر هر بخش) مطلع می‌شوند و موجودی انبار خودکار کم می‌شود.'), rcBox, costLine),
      h('div', { class: 'row-actions end' }, h('button', { class: 'primary' }, it ? 'ذخیره تغییرات' : 'افزودن کالا')));
    const close = modal(it ? 'ویرایش: ' + it.name : 'کالای جدید', form); drawRecipe();
    form.addEventListener('input', () => { if (invOn) drawRecipe.cost?.(); });
  }

  setTimeout(() => {
    const off = (e) => { if (!e.target.closest('.catmain')) closeDrops(); };
    document.addEventListener('click', off);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrops(); });
    const ov = box.closest('.view');
    if (ov) new MutationObserver((m, ob) => { if (!document.body.contains(box)) { document.removeEventListener('click', off); ob.disconnect(); } }).observe(document.body, { childList: true });
  }, 0);

  // ----- item cards -----
  const shown = (subId ? [main.children.find((c) => c.id === subId)] : main ? [main] : []).flatMap((n) => n ? allItems(n) : []);
  const list = q ? allItems({ items: [], children: tree }).filter((i) => i.name.includes(q) || (i.description || '').includes(q)) : shown;
  const parentName = new Map(); tree.forEach((n) => { n.items.forEach((i) => parentName.set(i.id, n.name)); n.children.forEach((c) => c.items.forEach((i) => parentName.set(i.id, `${n.name} ‹ ${c.name}`))); });
  const card = (i) => h('article', { class: 'mcard' + (i.active ? '' : ' off') + (i.sold_out ? ' soldout' : ''), style: `--sc:${STCOLOR[i.station] || '#6c5ce7'}` },
    h('div', { class: 'mthumb' }, i.image ? h('img', { src: i.image, alt: '', loading: 'lazy' }) : stIcon(i.station)),
    h('div', { class: 'mflags' }, i.image ? null : h('span', { class: 'flag off' }, icon(ICON_D.img), 'بدون عکس'), i.popular ? h('span', { class: 'flag star' }, icon(ICON_D.star), 'ویژه') : null, !i.active ? h('span', { class: 'flag off' }, 'غیرفعال') : i.sold_out ? h('span', { class: 'flag out' }, 'اتمام موجودی') : i.low_stock ? h('span', { class: 'flag low' }, 'موجودی کم') : null),
    h('div', { class: 'mbody' }, h('h4', {}, i.name), h('small', { class: 'muted' }, parentName.get(i.id) || ''),
      h('div', { class: 'mprice' }, moneyN(i.price_toman)),
      h('div', { class: 'mtags' }, stTag(i.station), i.prep_min ? h('span', { class: 'tg' }, icon(ICON_D.clock), fa(i.prep_min) + ' دقیقه') : null, i.ingredient_count ? h('span', { class: 'tg' }, icon(ICON_D.flask), fa(i.ingredient_count) + ' ماده') : null,
        i.available_portions != null ? h('span', { class: 'tg ' + (i.sold_out ? 'bad' : i.low_stock ? 'warn' : 'ok') }, fa(i.available_portions) + ' پرس موجود') : null,
        i.margin_toman != null ? h('span', { class: 'tg ' + (Number(i.margin_toman) < 0 ? 'bad' : '') }, 'سود ≈ ' + fa(i.margin_toman)) : null)),
    editor ? h('div', { class: 'mact' }, ibtn(ICON_D.edit, 'ویرایش', () => itemDialog(i)), ibtn(i.active ? ICON_D.eyeoff : ICON_D.eye, i.active ? 'غیرفعال کردن (ناموجود)' : 'فعال کردن', async () => { await api('PUT', '/menu/items/' + i.id, { active: !i.active }); reload(); }),
      ibtn(ICON_D.star, i.popular ? 'حذف از ویژه‌ها' : 'پیشنهاد ویژه', async () => { await api('PUT', '/menu/items/' + i.id, { popular: !i.popular }); reload(); }, i.popular ? 'on' : ''),
      ibtn(ICON_D.trash, 'حذف', async () => { if (confirm(`«${i.name}» حذف شود؟`)) { const r = await api('DELETE', '/menu/items/' + i.id); toast(r.archived ? 'کالا بایگانی شد (سابقه فروش حفظ می‌شود)' : 'کالا حذف شد'); reload(); } }, 'danger')) : null);

  const title = q ? `نتایج «${q}»` : subId ? `${main.name} ‹ ${main.children.find((c) => c.id === subId).name}` : main?.name || '';
  box.replaceChildren(
    low.length && editor ? h('div', { class: 'banner warn lowbanner' }, h('b', {}, 'هشدار موجودی: '), low.slice(0, 5).map((x) => `${x.name} (${fa(x.qty)} ${x.unit})`).join('، '), low.length > 5 ? ` و ${fa(low.length - 5)} مورد دیگر` : '', ' — کالاهای وابسته ممکن است به‌زودی ناموجود شوند.') : null,
    bar,
    h('div', { class: 'menuhead' }, h('div', {}, h('h3', {}, title), h('small', { class: 'muted' }, `${fa(list.length)} کالا`)),
      h('div', { class: 'menutools' }, h('label', { class: 'searchbox mini' }, icon('M21 21l-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z'), h('input', { type: 'search', placeholder: 'جستجو در کل منو…', value: q, 'aria-label': 'جستجو در منو', onkeydown: (e) => { if (e.key === 'Enter') reload({ q: e.target.value }); }, onsearch: (e) => { if (!e.target.value && q) reload({ q: '' }); } })),
        editor ? h('button', { class: 'primary addbtn', type: 'button', onclick: () => itemDialog(null) }, icon(ICON_D.plus), 'کالای جدید') : null)),
    !tree.length ? h('div', { class: 'empty-state' }, h('p', {}, 'منو خالی است.'), editor ? btn('ساخت ساختار پیشنهادی (غذا، نوشیدنی، پیش غذا، دسر، جگرسرا، قلیان‌سرا)', async () => { await api('POST', '/menu/seed-defaults'); reload(); }, 'primary') : null)
      : list.length ? h('div', { class: 'mgrid' }, list.map(card)) : h('div', { class: 'empty-state' }, h('p', {}, q ? 'موردی پیدا نشد.' : 'هنوز کالایی در این گروه ثبت نشده است.'), editor && !q ? btn('+ افزودن اولین کالا', async () => itemDialog(null), 'primary') : null));
};
