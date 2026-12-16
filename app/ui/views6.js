// ---------- Theme Studio: three design methods (Basic / Advanced / Online Theme Builder), presets, import, display mode ----------
// The customer menu is always rendered by this app; the external platform is a design tool only.
const TS_FAMILY = { modern: 'مدرن', traditional: 'سنتی', minimal: 'مینیمال روشن', luxury: 'لاکچری', dark: 'تیره', custom: 'سفارشی' };
const TS_SECTIONS = [['hero', 'سربرگ و لوگو'], ['search', 'نوار جستجو'], ['nav', 'دسته‌بندی‌ها'], ['items', 'کارت کالاها'], ['footer', 'پابرگ']];
const TS_FIELDS = [
  ['template', 'قالب کالاها', { cards: 'کارت افقی', list: 'لیست فشرده', grid: 'شبکه', magazine: 'مجله‌ای' }],
  ['mode', 'حالت پایه', { dark: 'تیره', light: 'روشن' }],
  ['density', 'تراکم', { compact: 'فشرده', normal: 'معمولی', spacious: 'باز' }],
  ['radius', 'گردی گوشه‌ها', { none: 'بدون', sm: 'کم', md: 'متوسط', lg: 'زیاد' }],
  ['font', 'اندازه نوشته', { sm: 'کوچک', md: 'متوسط', lg: 'بزرگ' }],
  ['card_style', 'سبک کارت', { elevated: 'سایه‌دار', outlined: 'قاب‌دار', flat: 'تخت', glass: 'شیشه‌ای' }],
  ['img_shape', 'شکل عکس', { square: 'مربع', round: 'گرد', wide: 'عریض' }],
  ['nav_style', 'دسته‌بندی‌ها', { pills: 'قرصی', underline: 'خط زیرین', boxed: 'جعبه‌ای' }],
  ['hero_style', 'سربرگ', { gradient: 'گرادیان', solid: 'تک‌رنگ', cover: 'عکس کاور', minimal: 'مینیمال' }],
  ['bg_style', 'پس‌زمینه', { solid: 'ساده', gradient: 'گرادیان', dots: 'نقطه‌ای' }],
  ['shadow', 'سایه کارت‌ها', { none: 'بدون', soft: 'ملایم', strong: 'قوی' }],
  ['price_style', 'نمایش قیمت', { text: 'متن ساده', pill: 'نشان رنگی' }],
];
const tsDrawPrev = (t) => {
  const R = { none: '0px', sm: '8px', md: '16px', lg: '26px' };
  const prev = h('div', { class: 'tprev ' + [t.mode, 'tpl-' + t.template, 'fs-' + t.font, 'cs-' + t.card_style, 'img-' + t.img_shape, 'ps-' + t.price_style, 'nav-' + t.nav_style, 'den-' + t.density, 'hero-' + t.hero_style, 'bgs-' + t.bg_style, 'al-' + t.align].join(' ') });
  prev.style.cssText = `--p:${t.primary || '#6c5ce7'};--a:${t.accent || '#00e5a3'};--r:${R[t.radius] || '16px'};${t.bg ? `--pbg:${t.bg};` : ''}${t.card ? `--pcard:${t.card};` : ''}${t.text ? `--ptx:${t.text};` : ''}`;
  const dish = (n, pr) => h('div', { class: 'pdish' }, t.show_images ? h('i', { class: 'pimg' }) : null, h('div', {}, h('b', {}, n), t.show_desc ? h('small', {}, 'توضیح کوتاه محصول') : null, h('em', {}, pr + (t.currency ? ' ' + t.currency : ''))));
  prev.replaceChildren(
    h('div', { class: 'phero', style: t.hero_style === 'cover' && t.cover ? `background-image:linear-gradient(#0009,#000b),url('${t.cover}');background-size:cover` : '' }, h('b', {}, t.title || 'نام رستوران'), h('small', {}, t.tagline || 'شعار یا خوش‌آمدگویی')),
    t.show_search ? h('div', { class: 'psearch' }, 'جستجو در منو…') : null,
    h('div', { class: 'pchips' }, h('span', { class: 'on' }, 'غذا'), h('span', {}, 'پیش غذا'), h('span', {}, 'نوشیدنی')),
    h('div', { class: 'pgrid cols-' + (t.template === 'grid' ? 2 : ['list', 'magazine'].includes(t.template) ? 1 : t.columns) }, dish('کباب کوبیده', '۲۸۰٬۰۰۰'), dish('جوجه کباب', '۳۲۰٬۰۰۰'), dish('زرشک‌پلو', '۲۴۰٬۰۰۰'), dish('سوپ جو', '۹۵٬۰۰۰')),
    t.footer_note ? h('small', { class: 'pfoot' }, t.footer_note) : null);
  return prev;
};

async function themeStudio() {
  const openBasic = () => (V._basicDesigner ? V._basicDesigner() : toast('ویرایشگر پایه در دسترس نیست', true));
  const [reg, plats] = await Promise.all([api('GET', '/themes'), api('GET', '/themes/platforms')]);
  const t = await api('GET', '/menu/theme');
  let tab = 'methods', undo = [], redo = [];
  const snap = () => { undo.push(JSON.stringify(t)); if (undo.length > 40) undo.shift(); redo = []; };
  const save = guard(async () => { Object.assign(t, await api('PUT', '/menu/theme', t)); toast('طراحی ذخیره و در منوی مشتری اعمال شد'); });
  const prevBox = h('div', { class: 'dprev' }, h('small', { class: 'muted' }, 'پیش‌نمایش زنده (تا ذخیره نشده، روی منوی واقعی اثری ندارد)'));
  const paint = () => prevBox.replaceChildren(h('small', { class: 'muted' }, 'پیش‌نمایش زنده (تا ذخیره نشده، روی منوی واقعی اثری ندارد)'), tsDrawPrev(t));
  const set = (k, v, record) => { if (record !== false) snap(); t[k] = v; paint(); draw(); };

  // ---------- methods tab ----------
  const methods = () => h('div', { class: 'stack' },
    h('p', { class: 'muted full' }, 'سه روش مستقل برای طراحی منوی مشتری. هر سه روش از یک موتور تم و یک پیش‌نمایش استفاده می‌کنند و خروجی هر کدام داخل همین برنامه ذخیره و رندر می‌شود.'),
    h('div', { class: 'ts-methods' },
      h('article', { class: 'ts-card' }, h('b', {}, 'ویرایشگر پایه'), h('p', { class: 'muted' }, 'چیدمان آماده، رنگ، فونت، لوگو و تصویر سربرگ — سریع و بدون پیچیدگی.'), btn('باز کردن ویرایشگر پایه', async () => { close(); openBasic(); }, 'primary')),
      h('article', { class: 'ts-card' }, h('b', {}, 'ویرایشگر پیشرفته'), h('p', { class: 'muted' }, 'مدیریت لایه‌ها، اجزا، تایپوگرافی، فاصله‌ها، جلوه‌ها، پیش‌نمایش زنده و نسخه‌ها.'), btn('باز کردن ویرایشگر پیشرفته', async () => { tab = 'advanced'; draw(); })),
      h('article', { class: 'ts-card' }, h('b', {}, 'Online Theme Builder'), h('p', { class: 'muted' }, 'طراحی در پلتفرم تخصصی بیرونی و ورود قالب سازگار به موتور تم داخلی.'), btn('ورود به بخش آنلاین', async () => { tab = 'online'; draw(); }))),
    h('div', { class: 'banner ok full' }, h('b', {}, 'استقلال از سرویس بیرونی: '), 'منوی منتشرشده فقط با موتور رندر داخلی اجرا می‌شود؛ قطعی سرویس بیرونی هیچ اثری روی منوی مشتری ندارد.'),
    h('div', { class: 'full' }, displayModeBox()));

  // ---------- advanced tab ----------
  const order = () => String(t.section_order || 'hero,search,nav,items,footer').split(',').filter(Boolean);
  const advanced = () => {
    const layers = order(), move = (i, d) => { const a = order(); const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set('section_order', a.join(',')); };
    const sel = (k, label, opts) => h('label', {}, label, h('select', { onchange: (e) => set(k, e.target.value) }, Object.entries(opts).map(([v, l]) => h('option', { value: v, selected: t[k] === v || undefined }, l))));
    const chk = (k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!t[k], onchange: (e) => set(k, e.target.checked) }), label);
    return h('div', { class: 'stack' },
      h('section', { class: 'full' }, h('h4', {}, 'مدیریت لایه‌ها'), h('p', { class: 'muted' }, 'ترتیب بخش‌های منوی مشتری. لایه‌های داده‌محور (کالاها، دسته‌ها) حذف یا جدا نمی‌شوند؛ فقط جای نمایششان جابه‌جا می‌شود.'),
        h('div', { class: 'ts-layers' }, layers.map((k, i) => h('div', { class: 'ts-layer' }, h('b', {}, TS_SECTIONS.find((s) => s[0] === k)?.[1] || k), h('div', { class: 'row-actions' },
          h('button', { class: 'mini', type: 'button', disabled: i === 0 || undefined, onclick: guard(async () => move(i, -1)) }, '↑'), h('button', { class: 'mini', type: 'button', disabled: i === layers.length - 1 || undefined, onclick: guard(async () => move(i, 1)) }, '↓')))))),
      h('section', { class: 'full' }, h('h4', {}, 'تایپوگرافی، فاصله و جلوه‌ها'), h('div', { class: 'dform' },
        h('div', { class: 'row-actions full' }, btn('واگرد', async () => { const s = undo.pop(); if (!s) return toast('موردی برای واگرد نیست', true); redo.push(JSON.stringify(t)); Object.assign(t, JSON.parse(s)); paint(); draw(); }, 'mini'),
          btn('ازنو', async () => { const s = redo.pop(); if (!s) return toast('موردی برای ازنو نیست', true); undo.push(JSON.stringify(t)); Object.assign(t, JSON.parse(s)); paint(); draw(); }, 'mini'),
          btn('بازگشت به پیش‌فرض', async () => { if (confirm('تنظیمات طراحی به پیش‌فرض برگردد؟')) { snap(); Object.assign(t, await api('PUT', '/menu/theme', {})); paint(); draw(); } }, 'mini danger')),
        TS_FIELDS.map(([k, l, o]) => sel(k, l, o)),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: t.show_badges !== false, onchange: (e) => set('show_badges', e.target.checked) }), 'نشان «ویژه»'),
        chk('show_prep', 'زمان آماده‌سازی'), chk('show_quick', 'دکمه‌های گارسون/صورتحساب'),
        h('label', {}, 'ترتیب لایه‌ها', h('input', { value: t.section_order || 'hero,search,nav,items,footer', readonly: true, dir: 'ltr' })))),
      h('section', { class: 'full' }, h('h4', {}, 'نسخه‌ها و انتشار'), h('p', { class: 'muted' }, 'هر ذخیره، یک نسخه جدید می‌سازد. می‌توانید نسخه قبلی را بازگردانید یا از تم فعلی کپی بگیرید.'),
        h('div', { class: 'row-actions full' }, btn('ذخیره طراحی', save, 'primary'),
          btn('کپی از تم فعلی', async () => { if (!reg.active_id) return toast('ابتدا یک تم را منتشر کنید', true); const d = await api('POST', `/themes/${reg.active_id}/duplicate`); toast('کپی ساخته شد: ' + d.name); tab = 'presets'; draw(); }, 'mini'),
          btn('تاریخچه نسخه‌ها', async () => versionDialog(reg.active_id), 'mini'))));
  };

  // ---------- presets + internal themes ----------
  const themeRow = (x) => [
    x.name,
    TS_FAMILY[x.family] || x.family,
    h('span', { class: 'st-chip ' + (x.status === 'published' ? 'ok' : '') }, x.status === 'published' ? 'منتشرشده' : x.status === 'archived' ? 'بایگانی' : 'پیش‌نویس'),
    fa(x.version),
    x.source === 'import' ? 'واردشده' : 'داخلی',
    h('div', { class: 'row-actions' },
      btn('پیش‌نمایش', () => previewTheme(x), 'mini'),
      x.status === 'published' ? null : btn('انتشار', async () => { if (!confirm(`تم «${x.name}» روی منوی مشتری منتشر شود؟`)) return; await api('POST', `/themes/${x.id}/publish`); toast('منتشر شد'); reloadStudio(); }, 'mini primary'),
      btn('ویرایش', async () => { const d = await api('GET', '/themes/' + x.id); Object.assign(t, d.theme.config); t.__id = x.id; tab = 'advanced'; draw(); paint(); toast('تنظیمات تم بارگذاری شد؛ با «ذخیره طراحی» روی تم فعال ذخیره می‌شود'); }, 'mini'),
      btn('خروجی فایل', () => download(`/themes/${x.id}/export`, `theme-${x.id}.webva-theme.json`), 'mini')),
  ];
  const presets = () => {
    const groups = reg.families.map((f) => h('section', { class: 'ts-family' }, h('h4', {}, f.title),
      h('div', { class: 'ts-presets' }, reg.presets.filter((p) => p.family === f.key).map((p) => h('article', { class: 'ts-preset' },
        h('div', { class: 'ts-swatch', style: `--c1:${p.config.primary};--c2:${p.config.accent};--c3:${p.config.bg || (p.config.mode === 'light' ? '#ffffff' : '#12121a')}` }),
        h('b', {}, p.name),
        btn('ساخت تم از این قالب', async () => { const made = await api('POST', '/themes', { preset_id: p.id }); toast('تم ساخته شد: ' + made.name); await reloadStudio(); }, 'mini primary'))))));
    const mine = reg.themes; // every saved theme; the 15 built-in presets stay in the gallery above
    const cols = [['نام', (x) => x[0]], ['خانواده', (x) => x[1]], ['وضعیت', (x) => x[2]], ['نسخه', (x) => x[3]], ['منبع', (x) => x[4]], ['', (x) => x[5]]];
    return h('div', { class: 'stack' },
      h('p', { class: 'muted full' }, 'پانزده تم آماده در پنج خانواده. ساخت تم یک پیش‌نویس مستقل می‌سازد؛ انتشار آن را جایگزین تم فعال منو می‌کند.'),
      groups,
      h('section', { class: 'full' }, h('h4', {}, 'تم‌های ساخته‌شده'),
        mine.length ? table(cols, mine.map(themeRow)) : h('p', { class: 'muted' }, 'هنوز تمی ساخته نشده است.')));
  };

  // ---------- online theme builder ----------
  const online = () => {
    const p = plats[0];
    const report = h('div', { class: 'full' });
    const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: guard(async (e) => {
      const f = e.target.files[0]; if (!f) return; if (f.size > 256 * 1024) return toast('فایل بزرگ‌تر از ۲۵۶ کیلوبایت است', true);
      await doImport(await f.text(), f.name);
    }) });
    const area = h('textarea', { rows: 6, dir: 'ltr', placeholder: '{ "format": "webva-theme", "schema_version": 1, ... }', 'aria-label': 'محتوای فایل تم' });
    const doImport = async (data, filename) => {
      report.replaceChildren(h('p', { class: 'muted' }, 'در حال بررسی…'));
      try {
        const r = await api('POST', '/themes/import', { data, filename, source: filename ? 'file' : 'paste' });
        report.replaceChildren(h('div', { class: 'banner ok' }, `تم «${r.theme.name}» ساخته شد (پیش‌نویس).`),
          r.report.warnings.length ? h('div', {}, h('b', {}, 'هشدارها/موارد نادیده‌گرفته‌شده:'), h('ul', {}, r.report.warnings.map((w) => h('li', {}, w)))) : null,
          r.report.unsupported.length ? h('div', {}, h('b', {}, 'پشتیبانی نمی‌شود:'), h('ul', {}, r.report.unsupported.map((w) => h('li', {}, w)))) : null,
          h('div', { class: 'row-actions' }, btn('پیش‌نمایش', async () => previewTheme(r.theme), 'mini'), btn('انتشار روی منو', async () => { if (!confirm('این تم روی منوی مشتری منتشر شود؟')) return; await api('POST', `/themes/${r.theme.id}/publish`); toast('منتشر شد'); reloadStudio(); }, 'mini primary')));
      } catch (e) {
        const rep = e.data?.report || {};
        report.replaceChildren(h('div', { class: 'banner bad' }, 'فایل پذیرفته نشد؛ هیچ چیزی روی منو اعمال نشد.'),
          rep.errors?.length ? h('ul', {}, rep.errors.map((x) => h('li', {}, x))) : null);
      }
    };
    return h('div', { class: 'stack' },
      h('div', { class: 'banner warn full' }, h('b', {}, 'وضعیت بررسی‌شده: '), 'Menelier در تاریخ ۲۰۲۶-۱۱-۱۶ بررسی شد. طبق مستندات عمومی خودش، نسخه Pro «دسترسی محدود API و وبهوک امضاشده» دارد، اما «اشیای بوم گرافیکی همیشه داخل Atelier می‌مانند» — یعنی لایه طراحی قابل صدور نیست. مستندات عمومی API منتشر نشده و هیچ endpoint یا قالب داده‌ای قابل تأیید نبود؛ بنابراین هیچ اتصال API شبیه‌سازی نشده است.'),
      h('section', { class: 'full' }, h('h4', {}, p.name), h('p', { class: 'muted' }, 'پلتفرم طراحی بیرونی؛ منبع داده رستوران و رندر منوی مشتری نیست.'),
        h('div', { class: 'row-actions' }, btn('باز کردن ' + p.name + ' در مرورگر', async () => window.open(p.url, '_blank', 'noopener'), 'primary'),
          btn('باز کردن Atelier', async () => window.open(p.studio_url, '_blank', 'noopener'), 'mini')),
        h('ul', { class: 'ts-notes' }, p.notes.map((n) => h('li', {}, n))),
        h('p', { class: 'muted' }, 'پیش‌نیازهای اتصال آینده: ' + p.requirements.join(' • '))),
      h('section', { class: 'full' }, h('h4', {}, 'ورود قالب (Template Importer)'),
        h('p', { class: 'muted' }, 'فایل قالب استاندارد WEBVA با پسوند ‎.webva-theme.json‎ (یا هر داده ساخت‌یافته سازگار). همه ورودی‌ها اعتبارسنجی و به فرمت داخلی تبدیل می‌شوند؛ اسکریپت، HTML و منبع خارجی اجرا یا ذخیره نمی‌شود.'),
        area,
        h('div', { class: 'row-actions' }, btn('انتخاب فایل قالب', async () => fileIn.click(), 'mini primary'), fileIn, btn('بررسی و ورود', async () => { if (!area.value.trim()) return toast('ابتدا محتوای قالب را بچسبانید', true); await doImport(area.value, 'paste.json'); })),
        report),
      h('section', { class: 'full' }, h('h4', {}, 'قالب نمونه'), h('p', { class: 'muted' }, 'ساختار استاندارد ورودی: layout / colors / typography / components / spacing / assets / text / animation. کلیدهای ناشناخته نادیده گرفته و گزارش می‌شوند.'),
        btn('دریافت قالب نمونه', async () => { const blob = new Blob([JSON.stringify(sampleEnvelope(), null, 2)], { type: 'application/json' }); const a = h('a', { href: URL.createObjectURL(blob), download: 'sample.webva-theme.json' }); document.body.append(a); a.click(); a.remove(); }, 'mini')));
  };

  // ---------- display mode ----------
  const displayModeBox = () => {
    const cur = reg.display_mode, out = h('p', { class: 'muted' });
    const radio = (v, label, desc) => h('label', { class: 'chk full' }, h('input', { type: 'radio', name: 'dm', value: v, checked: cur === v || undefined, onchange: guard(async () => {
      if (!confirm(`حالت نمایش به «${label}» تغییر کند؟ این تغییر روی هر دو نسخه محلی و آنلاین اعمال می‌شود.`)) { draw(); return; }
      const r = await api('PUT', '/themes/display-mode', { mode: v }); reg.display_mode = r.mode; out.textContent = `ذخیره شد (نسخه تنظیمات: ${fa(r.version)})`; toast('حالت نمایش ذخیره شد');
    }) }), h('span', {}, h('b', {}, label), h('small', { class: 'muted' }, desc)));
    return h('section', { class: 'full' }, h('h4', {}, 'تنظیمات حالت نمایش منو'),
      radio('display', 'فقط نمایش', 'سفارش‌گیری کاملاً بسته است؛ سرور هم هر درخواست سفارش را رد می‌کند.'),
      radio('display_order', 'نمایش + ثبت سفارش', 'مشتری می‌تواند سفارش بدهد و به صورتحساب باز همان میز اضافه کند.'),
      h('p', { class: 'muted' }, 'تغییر حالت فقط با نقش مدیر/سوپرادمین، با ثبت در گزارش رویدادها و شماره نسخه تنظیمات.'), out);
  };

  // ---------- publishing channels: local + online, independent statuses ----------
  const SYNC_CLS = { ok: 'ok', synced: 'ok', pending: 'warn', failed: 'bad', offline: 'bad', failing: 'bad', not_configured: 'warn', unknown: '' };
  const SYNC_TXT = { ok: 'متصل', synced: 'همگام', pending: 'در انتظار', failed: 'ناموفق', offline: 'آفلاین', failing: 'خطا در ارسال', not_configured: 'تنظیم‌نشده', unknown: 'نامشخص' };
  const syncTab = () => {
    const out = h('div', { class: 'stack' }, h('p', { class: 'muted full' }, 'در حال خواندن وضعیت…'));
    const chip = (v) => h('span', { class: 'st-chip ' + (SYNC_CLS[v] || '') }, SYNC_TXT[v] || v);
    const card = (title, c) => h('article', { class: 'ts-card' },
      h('b', {}, title),
      h('div', { class: 'ts-notes' },
        h('div', {}, 'اتصال: ', chip(c.connection || 'unknown')),
        h('div', {}, 'همگام‌سازی: ', chip(c.sync_status || 'pending')),
        h('div', {}, 'نسخه فعال: ', c.active_version ? fa(c.active_version) : '—'),
        h('div', {}, 'آخرین همگام‌سازی: ', c.last_sync_at ? fd(c.last_sync_at, true) : '—'),
        h('div', {}, 'در انتظار: ', fa(c.pending || 0), ' • ناموفق: ', fa(c.failed || 0)),
        c.sync_status === 'not_configured' ? h('div', { class: 'muted' }, 'آدرس انتشار آنلاین تنظیم نشده است؛ منوهای منتشرشده دست‌نخورده باقی می‌مانند.') : null,
        c.sync_status === 'failed' && c.last_error ? h('div', { class: 'muted ltr' }, c.last_error) : null));
    // Printable sheet: fetched with the session token, opened as a blob so no token ends up in a URL.
    const openSheet = async (channel) => {
      const r = await fetch(`/api/tables/qr-sheet?channel=${channel}`, { headers: { authorization: 'Bearer ' + sessionStorage.getItem('token') } });
      if (!r.ok) return toast('ساخت برگه QR ناموفق بود', true);
      const url = URL.createObjectURL(await r.blob());
      window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    const verSection = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'در حال خواندن نسخه‌ها…'));
    const loadVersions = async () => {
      const vs = await api('GET', '/sync/versions');
      const block = (ch, title) => {
        const rows = vs.filter((v) => v.channel === ch).slice(0, 8);
        return h('div', { class: 'full' },
          h('b', {}, title),
          rows.length ? rows.map((v) => h('div', { class: 'syncrow' },
            h('span', {}, 'نسخه ' + fa(v.version)),
            h('span', { class: 'st-chip ' + (v.status === 'active' ? 'ok' : '') }, v.status === 'active' ? 'فعال' : 'بایگانی'),
            h('span', { class: 'muted' }, fd(v.created_at, true)),
            v.status === 'active' ? null : btn('فعال‌سازی', async () => {
              if (!confirm(`نسخه ${v.version} دوباره روی کانال ${ch === 'local' ? 'محلی' : 'آنلاین'} فعال شود؟`)) return;
              try { const r = await api('POST', `/sync/versions/${v.id}/activate`); toast('نسخه ' + fa(r.version) + ' فعال شد'); }
              catch (e) { toast(e.message === 'live_changed' ? 'منوی زنده تغییر کرده؛ این نسخه قدیمی سرو نمی‌شود' : 'فعال‌سازی ناموفق بود', true); }
              draw();
            }, 'mini'))) : h('p', { class: 'muted' }, 'نسخه‌ای ثبت نشده است.'));
      };
      verSection.replaceChildren(block('local', 'کانال محلی'), block('online', 'کانال آنلاین'));
    };
    const draw = async () => {
      const [st, cfg] = await Promise.all([api('GET', '/sync/status'), api('GET', '/sync/settings')]);
      const form = h('form', { class: 'dform full', onsubmit: guard(async (e) => {
        e.preventDefault(); const d = formData(e.target);
        await api('PUT', '/sync/settings', { online_publish_url: d.url, public_base: d.base, ...(d.token ? { online_token: d.token } : {}) });
        toast('تنظیمات انتشار ذخیره شد'); draw();
      }) },
        h('label', { class: 'full' }, 'آدرس دریافت‌کننده آنلاین (HTTPS)', h('input', { name: 'url', dir: 'ltr', value: cfg.online_publish_url, placeholder: 'https://menu.example.com/api/menu/publish' })),
        h('label', { class: 'full' }, 'کلید امضا (یک‌بار وارد کنید)', h('input', { name: 'token', dir: 'ltr', type: 'password', placeholder: cfg.has_token ? 'ذخیره شده — برای تغییر وارد کنید' : 'توکن امن' })),
        h('label', { class: 'full' }, 'آدرس عمومی منو (برای QR آنلاین)', h('input', { name: 'base', dir: 'ltr', value: cfg.public_base, placeholder: 'https://menu.example.com' })),
        h('div', { class: 'row-actions full' }, h('button', { class: 'primary' }, 'ذخیره تنظیمات')));
      out.replaceChildren(
        h('p', { class: 'muted full' }, 'منو در دو کانال مستقل منتشر می‌شود. هر تغییر کالا یا قیمت، نسخه تازه می‌سازد؛ قطعی یکی، دیگری را متوقف نمی‌کند.'),
        h('div', { class: 'ts-methods' }, card('کانال محلی (شبکه رستوران)', st.local), card('کانال آنلاین (اینترنت)', st.online)),
        h('div', { class: 'row-actions full' }, btn('انتشار اکنون', async () => { const r = await api('POST', '/sync/now'); toast(`نسخه محلی: ${fa(r.local.active_version || 0)} • آنلاین: ${r.online.sync_status === 'synced' ? 'همگام' : 'در انتظار/خطا'}`); draw(); }, 'primary'),
          btn('تلاش دوباره برای موارد ناموفق', async () => { const r = await api('POST', '/sync/retry'); toast(`در صف: ${fa(r.queued || 0)} • باقی‌مانده: ${fa(r.online.pending || 0)}`); draw(); }, 'mini')),
        h('section', { class: 'full' }, h('h4', {}, 'نسخه‌های منتشرشده'), verSection),
        h('section', { class: 'full' }, h('h4', {}, 'برگه چاپ QR همه میزها'),
          h('div', { class: 'row-actions' },
            btn('QR محلی (A4)', () => openSheet('local'), 'mini'),
            btn('QR آنلاین (A4)', () => openSheet('online'), 'mini'),
            h('span', { class: 'muted' }, 'یک برگه A4 با QR همه میزهای فعال؛ از پنجره بازشده چاپ کنید.'))),
        h('section', { class: 'full' }, h('h4', {}, 'تنظیمات انتشار آنلاین'), form),
        st.online.configured ? null : h('div', { class: 'banner warn full' }, 'کانال آنلاین تنظیم نشده است؛ منو فقط در شبکه محلی منتشر می‌شود. آدرس HTTPS و کلید امضا را وارد کنید.'),
        h('p', { class: 'muted full' }, 'ارسال آنلاین با امضای HMAC-SHA256 روی بدنه دقیق درخواست انجام می‌شود. نسخه محلی همیشه از آخرین اسنپ‌شات معتبر سرو می‌شود و با قطعی اینترنت دست‌نخورده می‌ماند.'));
      loadVersions();
    };
    draw();
    return out;
  };

  // ---------- shells ----------
  const versionDialog = async (id) => {
    if (!id) return toast('ابتدا یک تم را منتشر کنید', true);
    const d = await api('GET', '/themes/' + id);
    modal('تاریخچه نسخه‌های ' + d.theme.name, table([['نسخه', (v) => fa(v.version)], ['یادداشت', (v) => v.note || '—'], ['زمان', (v) => fd(v.created_at, true)],
      ['', (v) => btn('بازیابی', async () => { if (!confirm('این نسخه جایگزین تم فعلی شود؟')) return; await api('POST', `/themes/${id}/restore/${v.version}`); toast('نسخه بازیابی شد'); reloadStudio(); }, 'mini')]], d.versions));
  };
  const previewTheme = async (x) => {
    const d = await api('GET', '/themes/' + x.id);
    modal('پیش‌نمایش: ' + d.theme.name, h('div', { class: 'dprev' }, tsDrawPrev(d.theme.config)),
      h('div', { class: 'row-actions' }, btn('انتشار روی منو', async () => { if (!confirm('این تم روی منوی مشتری منتشر شود؟')) return; await api('POST', `/themes/${x.id}/publish`); toast('منتشر شد'); reloadStudio(); }, 'primary')));
  };
  const reloadStudio = async () => { const fresh = await api('GET', '/themes'); Object.assign(reg, fresh); draw(); };

  const tabs = h('div', { class: 'tabs dtabs' });
  const body = h('div', { class: 'dleft' });
  const TABS = { methods: 'روش‌های طراحی', advanced: 'ویرایشگر پیشرفته', presets: 'قالب‌ها و تم‌ها', online: 'Online Theme Builder', display: 'حالت نمایش', sync: 'انتشار و همگام‌سازی' };
  const draw = () => {
    tabs.replaceChildren(Object.entries(TABS).map(([k, l]) => h('button', { type: 'button', class: k === tab ? 'on' : '', onclick: () => { tab = k; draw(); } }, l)));
    const content = { methods, advanced, presets, online, display: () => h('div', { class: 'stack' }, displayModeBox()), sync: syncTab }[tab];
    body.replaceChildren(content());
  };
  const close = modal('استودیوی طراحی منوی مشتری', h('div', { class: 'designer' }, h('div', { class: 'dleft' }, tabs, body), prevBox));
  paint(); draw();
  return { close, setTab: (k) => { tab = k; draw(); } };
}

// The importer's documented input shape, offered as a downloadable sample.
function sampleEnvelope() {
  return { format: 'webva-theme', schema_version: 1, theme: { name: 'قالب نمونه', family: 'custom' },
    layout: { template: 'cards', columns: 2, card_style: 'elevated', img_shape: 'wide', nav_style: 'pills', hero_style: 'gradient', density: 'normal', align: 'right', section_order: 'hero,search,nav,items,footer', shadow: 'soft' },
    colors: { mode: 'dark', primary: '#6c5ce7', accent: '#00e5a3', bg: '', card: '', text: '', bg_style: 'solid' },
    typography: { font: 'md', price_style: 'text', currency: 'تومان' },
    components: { show_images: true, show_desc: true, show_prep: true, show_badges: true, show_search: true, show_quick: true },
    spacing: { radius: 'md' }, assets: { cover: '' }, text: { title: '', tagline: '', footer_note: '' },
    animation: { transitions: 'subtle', reduced_motion: true } };
}
V.themeStudio = themeStudio;