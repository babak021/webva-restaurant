// ---------- CRM: customers, membership cards (designer + sale), SMS ----------
const PERK_IDEAS = ['یک نوشیدنی گرم رایگان در هر مراجعه', 'دسر رایگان در ماه تولد', 'اولویت رزرو میز', 'پذیرایی ویژه در مناسبت‌ها', 'ارسال پیامک پیشنهاد اختصاصی', 'ورود زودهنگام به رویدادها', 'امتیاز دوبرابر آخر هفته'];
const expLabel = (iso) => { if (!iso) return 'بدون انقضا'; const d = Math.ceil((new Date(iso) - Date.now()) / 864e5); return d < 0 ? 'منقضی شده' : `${fa(d)} روز مانده`; };
function memberCard(c, extra) {
  const perks = (c.perks || []).filter(Boolean);
  return h('article', { class: 'mcardx' + (c.active === false ? ' off' : ''), style: `--cc:${c.color || '#6c5ce7'}` },
    h('div', { class: 'mc-top' }, h('b', { class: 'mc-name' }, c.name || 'نام کارت'), h('span', { class: 'mc-pct' }, fa(c.discount_percent || 0) + '٪', h('small', {}, 'تخفیف'))),
    h('p', { class: 'mc-desc' }, c.description || ''),
    h('ul', { class: 'mc-perks' }, (Number(c.points_mult) > 100 ? [`امتیاز ${fa(Number(c.points_mult) / 100)} برابر`] : []).concat(perks).map((x) => h('li', {}, x))),
    h('div', { class: 'mc-foot' }, h('span', {}, c.duration_days ? `${fa(c.duration_days)} روزه` : 'دائمی'), h('b', {}, Number(c.price_toman) ? moneyN(c.price_toman) : 'رایگان')),
    extra || null);
}

V.crm = async (box, tab = 'customers', arg = null) => {
  const reload = (t = tab, a = null) => V.crm(box, t, a);
  const mgmt = ['admin', 'manager'].includes(state.role);
  const tabs = h('div', { class: 'tabs' }, [['customers', 'مشتریان'], ['cards', 'کارت‌های عضویت'], ...(mgmt ? [['sms', 'پنل پیامک']] : [])].map(([k, l]) => h('button', { class: k === tab || (tab === 'newcustomer' && k === 'customers') ? 'on' : '', onclick: () => reload(k) }, l)));
  const cards = await api('GET', '/crm/cards'); let body;

  if (tab === 'newcustomer') {   // dedicated page for adding a customer
    box.replaceChildren(h('div', { class: 'pagehead' }, btn('← بازگشت به مشتریان', () => reload('customers'), 'mini'), h('h3', {}, 'افزودن مشتری جدید')),
      h('form', { class: 'inv-purchase-form', onsubmit: guard(async (e) => { e.preventDefault(); const f = formData(e.target);
          const c = await api('POST', '/crm/customers', { name: f.name, mobile: f.mobile, sms_consent: f.consent === 'on' }); toast('مشتری ثبت شد'); reload('customers', c.id); }) },
        h('div', { class: 'form-grid' }, field('name', 'نام و نام خانوادگی', { required: true, maxlength: 80 }), field('mobile', 'شماره موبایل', { required: true, inputmode: 'numeric', placeholder: '۰۹…', dir: 'ltr' })),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'consent' }), 'رضایت دریافت پیامک تبلیغاتی دارد'),
        h('p', { class: 'muted' }, 'کارت عضویت پس از ثبت مشتری و از صفحه او (دکمه «فروش کارت عضویت») فعال می‌شود.'),
        h('div', { class: 'row-actions' }, h('button', { class: 'primary' }, 'ثبت مشتری'))));
    return;
  }

  if (tab === 'customers') {
    const list = await api('GET', '/crm/customers'); const detail = h('div', { class: 'cust-detail' });
    const open = guard(async (id) => {
      const v = await api('GET', '/crm/customers/' + id), cd = cards.find((k) => k.id === v.card_id);
      const sell = () => { const f = h('form', { class: 'stack', onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target);
          await api('POST', `/crm/customers/${v.id}/membership`, { card_id: Number(d.card), method: d.method }); close(); toast('کارت عضویت فعال شد'); reload('customers', v.id); }) },
          h('label', {}, 'کارت عضویت', h('select', { name: 'card' }, cards.filter((k) => k.active).map((k) => h('option', { value: k.id }, `${k.name} — ${Number(k.price_toman) ? money(k.price_toman) : 'رایگان'} — ${k.duration_days ? fa(k.duration_days) + ' روز' : 'دائمی'}`)))),
          h('label', {}, 'روش دریافت وجه', h('select', { name: 'method' }, h('option', { value: 'cash' }, 'نقدی'), h('option', { value: 'card' }, 'کارتخوان'), h('option', { value: 'online' }, 'درگاه آنلاین'))),
          h('p', { class: 'muted' }, 'اگر همین کارت هنوز معتبر باشد، مدت جدید به انتهای مدت فعلی اضافه می‌شود.'), h('button', { class: 'primary' }, 'ثبت خرید کارت'));
        const close = modal('فروش / تمدید کارت عضویت', f); };
      detail.replaceChildren(h('div', { class: 'cust-head' }, h('div', {}, h('h3', {}, v.name), h('small', { class: 'muted ltr' }, v.mobile + ' — امتیاز: ' + fa(v.points))),
        mgmt || state.role === 'cashier' ? btn(v.card_id ? 'تمدید / تغییر کارت' : 'فروش کارت عضویت', sell, 'primary') : null),
        cd ? h('div', { class: 'cust-card' }, memberCard(cd), h('p', { class: 'exp ' + (v.card_valid ? 'ok' : 'bad') }, v.card_valid ? expLabel(v.card_expires_at) : 'کارت منقضی شده')) : h('p', { class: 'muted' }, 'کارت عضویت فعالی ندارد.'),
        h('h4', {}, 'سابقه خرید'), table([['فاکتور', (i) => fa(i.number)], ['تاریخ', (i) => fd(i.settled_at, true)], ['مبلغ', (i) => moneyN(i.payable_toman)]], v.history, 'خریدی ثبت نشده'));
    });
    body = [h('div', { class: 'inv-top-bar' }, h('label', { class: 'searchbox mini' }, icon('M21 21l-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z'), h('input', { type: 'search', placeholder: 'جستجوی نام یا موبایل…', oninput: (e) => { const q = e.target.value.trim(); box.querySelectorAll('.custtbl tbody tr').forEach((r) => (r.hidden = !!q && !r.textContent.includes(q))); } })),
      btn('+ افزودن مشتری', () => reload('newcustomer'), 'primary')),
      h('div', { class: 'custtbl' }, table([['نام', (x) => x.name], ['موبایل', (x) => h('span', { class: 'ltr' }, x.mobile)], ['کارت', (x) => { const k = cards.find((c) => c.id === x.card_id); return k ? h('span', { class: 'pill', style: `background:${k.color};color:#fff` }, k.name + (x.card_valid ? '' : ' (منقضی)')) : '—'; }], ['امتیاز', (x) => fa(x.points)], ['', (x) => btn('مشاهده', () => open(x.id), 'mini')]], list, 'مشتری ثبت نشده')), detail];
    if (arg) setTimeout(() => open(arg), 0);
  } else if (tab === 'cards') {
    const editor = (k) => {
      const t = { name: k?.name || '', description: k?.description || '', discount_percent: k?.discount_percent ?? 5, price_toman: k?.price_toman || '0', duration_days: k?.duration_days ?? 30, color: k?.color || '#6c5ce7', points_mult: k?.points_mult || 100, perks: [...(k?.perks || [])] };
      const prev = h('div', { class: 'cardprev' }), perkBox = h('div', { class: 'perkbox' });
      const draw = () => prev.replaceChildren(memberCard({ ...t, active: true }));
      const drawPerks = () => { perkBox.replaceChildren(t.perks.map((p, i) => h('div', { class: 'zrow' }, h('input', { value: p, maxlength: 80, oninput: (e) => { t.perks[i] = e.target.value; draw(); } }), btn('✕', async () => { t.perks.splice(i, 1); drawPerks(); draw(); }, 'mini danger'))),
        h('div', { class: 'zrow' }, btn('+ افزودن ویژگی', async () => { if (t.perks.length < 12) { t.perks.push(''); drawPerks(); } }, 'mini'), h('select', { onchange: (e) => { if (e.target.value && t.perks.length < 12) { t.perks.push(e.target.value); drawPerks(); draw(); } e.target.value = ''; } }, h('option', { value: '' }, 'پیشنهاد آماده…'), PERK_IDEAS.map((x) => h('option', { value: x }, x))))); };
      const inp = (key, label, props = {}) => h('label', {}, label, h('input', { value: String(t[key]), ...props, oninput: (e) => { t[key] = e.target.value; draw(); } }));
      const f = h('form', { class: 'designer' }, h('div', { class: 'dform' },
        inp('name', 'نام کارت (مثلاً طلایی)', { maxlength: 60, required: true }), h('label', {}, 'رنگ کارت', h('input', { type: 'color', value: t.color, oninput: (e) => { t.color = e.target.value; draw(); } })),
        inp('discount_percent', 'درصد تخفیف', { inputmode: 'numeric' }), inp('price_toman', 'قیمت خرید (تومان، ۰ = رایگان)', { inputmode: 'numeric' }),
        inp('duration_days', 'مدت اعتبار (روز؛ خالی = دائمی)', { inputmode: 'numeric' }),
        h('label', {}, 'ضریب امتیاز', h('select', { onchange: (e) => { t.points_mult = Number(e.target.value); draw(); } }, [[100, 'عادی ×۱'], [150, '×۱٫۵'], [200, '×۲'], [300, '×۳']].map(([v, l]) => h('option', { value: v, selected: t.points_mult === v || undefined }, l)))),
        inp('description', 'توضیح کوتاه', { maxlength: 200 }),
        h('div', { class: 'perkwrap' }, h('b', {}, 'ویژگی‌ها و مزایای کارت'), perkBox),
        h('div', { class: 'row-actions' }, h('button', { class: 'primary' }, k ? 'ذخیره تغییرات' : 'ساخت کارت'))), h('div', { class: 'dprev' }, h('small', { class: 'muted' }, 'پیش‌نمایش کارت'), prev));
      f.addEventListener('submit', guard(async (e) => { e.preventDefault();
        const body = { name: t.name, description: t.description, color: t.color, discount_percent: Number(digits(String(t.discount_percent))), price_toman: digits(String(t.price_toman)) || '0',
          duration_days: String(t.duration_days).trim() === '' ? null : Number(digits(String(t.duration_days))), points_mult: t.points_mult, perks: t.perks.map((x) => x.trim()).filter(Boolean) };
        k ? await api('PUT', '/crm/cards/' + k.id, body) : await api('POST', '/crm/cards', body); close(); toast('ذخیره شد'); reload('cards'); }));
      drawPerks(); draw(); const close = modal(k ? 'ویرایش کارت ' + k.name : 'طراحی کارت عضویت جدید', f);
    };
    body = [mgmt ? h('div', { class: 'inv-top-bar' }, h('p', { class: 'muted' }, 'کارت‌هایی که اینجا تعریف می‌کنید، مشتری با خرید آن عضو باشگاه می‌شود و مزایایش تا پایان مدت اعتبار فعال است.'), btn('+ طراحی کارت جدید', () => editor(null), 'primary')) : null,
      cards.length ? h('div', { class: 'mcgrid' }, cards.map((k) => memberCard(k, h('div', { class: 'mc-act' }, h('small', {}, fa(k.members) + ' عضو فعال'),
        mgmt ? h('span', { class: 'row-actions' }, btn('ویرایش', () => editor(k), 'mini'), btn(k.active ? 'غیرفعال' : 'فعال', async () => { await api('PUT', '/crm/cards/' + k.id, { active: !k.active }); reload('cards'); }, 'mini ' + (k.active ? 'tg-on' : 'tg-off'))) : null)))) : h('p', { class: 'muted' }, 'هنوز کارتی تعریف نشده است.')];
  } else if (tab === 'sms') {
    const [cfg, log] = await Promise.all([api('GET', '/crm/sms/settings'), api('GET', '/crm/sms/log')]);
    body = [h('h4', {}, 'اتصال به سامانه پیامک'), h('form', { class: 'row', onsubmit: guard(async (e) => { e.preventDefault(); const f = formData(e.target); await api('PUT', '/crm/sms/settings', { provider: f.provider, api_key: f.key, line_number: digits(f.line) }); toast('ذخیره شد'); reload('sms'); }) },
        h('label', {}, 'سرویس', h('select', { name: 'provider' }, cfg.providers.map((p) => h('option', { value: p }, p === 'smsir' ? 'sms.ir' : p)))), field('key', 'کلید API ' + (cfg.api_key_set ? `(فعلی: ${cfg.api_key_hint})` : ''), { type: 'password', autocomplete: 'off' }), numField('line', 'شماره خط', { value: cfg.line_number || '' }), h('button', {}, 'ذخیره')),
      h('h4', {}, 'ارسال پیام'), h('form', { class: 'stack', onsubmit: guard(async (e) => { e.preventDefault(); const f = formData(e.target); const r = await api('POST', '/crm/sms/send', { text: f.text, audience: f.card ? { card_id: Number(f.card) } : { all: true } });
          toast(`ارسال: ${fa(r.sent)} • ناموفق: ${fa(r.failed)} • بدون رضایت: ${fa(r.skipped_no_consent)}`); reload('sms'); }) },
        h('label', {}, 'گیرندگان', h('select', { name: 'card' }, h('option', { value: '' }, 'همه مشتریان دارای رضایت'), cards.map((x) => h('option', { value: x.id }, 'اعضای کارت ' + x.name)))), h('label', {}, 'متن', h('textarea', { name: 'text', rows: 3, required: true, maxlength: 500 })), h('button', { class: 'primary' }, 'ارسال')),
      h('h4', {}, 'سابقه'), table([['زمان', (x) => fd(x.at, true)], ['موبایل', (x) => x.mobile], ['وضعیت', (x) => (x.status === 'sent' ? 'ارسال شد' : 'ناموفق ' + (x.error || ''))]], log.slice(0, 100))];
  }
  box.replaceChildren(tabs, body);
};

// ---------- Settings ----------
const onoff = (on, fn, labels = ['فعال', 'غیرفعال']) => h('button', { type: 'button', class: 'onoff ' + (on ? 'on' : 'off'), role: 'switch', 'aria-checked': String(!!on), onclick: guard(fn) }, h('i'), on ? labels[0] : labels[1]);
const ROLE_FA = { admin: 'مدیر ارشد (مالک)', manager: 'مدیر', cashier: 'صندوقدار', accountant: 'حسابدار', station: 'ایستگاه تولید' };
const ROLE_NOTE = { manager: 'دسترسی کامل؛ فقط صندوقدار و حسابدار می‌تواند تعریف کند (مدیر دیگری تعریف نمی‌شود)', cashier: 'صندوق، منو، میزها، سفارشات و باشگاه مشتریان (فقط مشاهده)', accountant: 'حسابداری، گزارش مالی، انبار و باشگاه مشتریان (فقط مشاهده)' };

V.settings = async (box) => {
  const [mods, lic, bk] = await Promise.all([api('GET', '/modules'), api('GET', '/license/status'), api('GET', '/backup')]);
  const STATE = { trial: 'دوره آزمایشی', trial_expired: 'دوره آزمایشی تمام شده', licensed: 'لایسنس فعال', license_expired: 'لایسنس منقضی' };
  const reload = () => V.settings(box), owner = state.role === 'admin';
  const GROUPS = [['منو و سفارش', ['menu', 'qr_menu', 'qr_order', 'tables', 'reservations', 'orders']], ['فروش', ['pos']], ['مالی', ['accounting', 'reports']], ['عملیات', ['inventory']], ['مشتریان', ['crm']], ['سیستم', ['dashboard', 'settings']]];

  // Settings use a draft: switches / selects only mark changes; the sticky "ذخیره" bar applies everything app-wide at once.
  const draft = { mods: Object.fromEntries(mods.filter((m) => !m.core).map((m) => [m.key, m.enabled])), prefs: { ...PREFS } };
  const dirty = () => mods.some((m) => !m.core && draft.mods[m.key] !== m.enabled) || Object.keys(draft.prefs).some((k) => draft.prefs[k] !== PREFS[k]);
  const saveBar = h('div', { class: 'savebar', hidden: true, role: 'region', 'aria-label': 'ذخیره تنظیمات' }, h('span', { class: 'savemsg' }, 'تغییرات ذخیره‌نشده دارید'),
    btn('انصراف', async () => reload(), 'ghost'), btn('ذخیره و اعمال در کل برنامه', async () => {
      for (const m of mods) if (!m.core && draft.mods[m.key] !== m.enabled) await api('PUT', '/modules/' + m.key, { enabled: draft.mods[m.key] });
      if (Object.keys(draft.prefs).some((k) => draft.prefs[k] !== PREFS[k])) Object.assign(PREFS, await api('PUT', '/prefs', draft.prefs));
      await loadShell(); toast('تنظیمات ذخیره و در کل برنامه اعمال شد'); reload(); }, 'primary'));
  const mark = () => { saveBar.hidden = !dirty(); };
  const modSwitch = (m) => { const b = h('button', { type: 'button', class: 'onoff ' + (draft.mods[m.key] ? 'on' : 'off'), role: 'switch', 'aria-checked': String(!!draft.mods[m.key]) }, h('i'), draft.mods[m.key] ? 'فعال' : 'غیرفعال');
    b.addEventListener('click', () => { draft.mods[m.key] = !draft.mods[m.key]; b.className = 'onoff ' + (draft.mods[m.key] ? 'on' : 'off'); b.setAttribute('aria-checked', String(draft.mods[m.key])); b.lastChild.textContent = draft.mods[m.key] ? 'فعال' : 'غیرفعال'; mark(); }); return b; };
  const modSec = [h('h3', {}, 'ماژول‌ها و فعال/غیرفعال‌سازی قابلیت‌ها'), GROUPS.map(([g, keys]) => h('div', {}, h('h4', {}, g), h('div', { class: 'modgrid' }, keys.map((k) => mods.find((m) => m.key === k)).filter(Boolean).map((m) => h('div', { class: 'mod' + (m.effective ? '' : ' off') },
    h('div', {}, m.title, h('small', {}, m.core ? 'هسته — غیرقابل خاموش‌کردن' : m.enabled && !m.effective ? 'غیرفعال به‌دلیل وابستگی' : '')),
    m.core ? h('span', { class: 'onoff on locked' }, h('i'), 'فعال') : modSwitch(m))))))];

  // phone-as-scanner pairing
  const phoneSec = [h('h3', {}, 'اتصال گوشی (دوربین گوشی به‌عنوان اسکنر)'),
    h('div', { class: 'setcard' }, h('p', { class: 'muted' }, 'گوشی را به پنل وصل کنید تا دوربینش مثل اسکنر بارکد کار کند؛ برای تعریف کالا و ورود کالا در انبار. گوشی و این سیستم باید روی یک Wi-Fi باشند.'),
      btn('📱 اتصال گوشی', () => phoneScanner((code, item) => toast(item ? `کالا: ${item.name}` : `بارکد دریافت شد: ${code}`), { keepOpen: true }), 'primary'))];

  // LAN address of THIS machine: the QR must carry it (never 127.0.0.1, never a VPN/VM adapter). Auto-detected, overridable.
  const netBox = h('div', { class: 'setcard' });
  const drawNet = async () => {
    const n = await api('GET', '/net');
    const sel = h('select', { 'aria-label': 'آدرس IP این دستگاه' }, n.ips.length
      ? n.ips.map((a) => h('option', { value: a.ip, selected: a.ip === n.ip || undefined }, `${a.ip} — ${a.name}${a.virtual ? ' (مجازی)' : ''}`))
      : h('option', { value: '' }, 'آدرس شبکه‌ای پیدا نشد'));
    sel.addEventListener('change', async () => { await api('PUT', '/net/ip', { ip: sel.value }); toast('آدرس ذخیره شد؛ QR اتصال را دوباره بسازید'); drawNet(); });
    netBox.replaceChildren(
      h('p', {}, 'گوشی از این آدرس به برنامه وصل می‌شود: ', h('code', { class: 'ltr' }, `${n.ip}:${n.port}`), n.https_port ? h('small', { class: 'muted ltr' }, ` — HTTPS: ${n.ip}:${n.https_port}`) : null),
      h('label', {}, 'کارت شبکه / IP این دستگاه', sel),
      h('div', { class: 'row-actions' }, btn('بررسی اتصال', async () => { const c = await api('GET', '/net/check'); toast(c.http ? `برنامه روی ${c.ip} در دسترس است` + (c.https === false ? ' (HTTPS فعال نیست)' : '') : 'برنامه روی این آدرس پاسخ نمی‌دهد؛ IP دیگری را انتخاب کنید', !c.http); }, 'mini'),
        btn('رفع مشکل اتصال گوشی (فایروال)', async () => { await api('POST', '/net/firewall'); toast('اجازه دسترسی در فایروال ویندوز ثبت شد'); }, 'primary')),
      h('p', { class: 'muted' }, 'اگر گوشی با اسکن وصل نمی‌شود: ۱) گوشی و این کامپیوتر روی یک Wi-Fi باشند (نه داده موبایل). ۲) دکمه «رفع مشکل اتصال گوشی» را بزنید و در پنجره ویندوز «Yes» را انتخاب کنید. ۳) در Wi-Fi مهمان یا مودم‌هایی که «AP Isolation» دارند دستگاه‌ها همدیگر را نمی‌بینند؛ آن گزینه را در مودم خاموش کنید.'),
      h('p', { class: 'muted' }, 'اگر چند آدرس دیده می‌شود، همان را انتخاب کنید که گوشی روی Wi-Fi رستوران به آن دسترسی دارد (معمولاً 192.168.x.x). آداپتورهای مجازی VPN/VMware/VirtualBox/Docker از گوشی قابل دسترسی نیستند.'));
  };
  setTimeout(drawNet, 0);
  const netSec = [h('h3', {}, 'آدرس شبکه (اتصال موبایل)'), netBox];

  // waiter app: QR the waiter scans with the phone/tablet camera; the phone then works as a floor terminal (orders, delivery) in sync with this panel
  const wBox = h('div', { class: 'wpair' });
  const waiterSec = [h('h3', {}, 'اپ مدیریت سالن (موبایل / تبلت)'), h('div', { class: 'setcard' },
    h('p', { class: 'muted' }, 'گوشی یا تبلت گارسون باید به همین Wi-Fi وصل باشد. QR آدرس IP همین دستگاه (بخش «آدرس شبکه» بالا) را در خود دارد؛ آن را با دوربین گوشی اسکن کنید؛ اپ سالن باز می‌شود، ثبت سفارش و «تحویل شد» کاملاً هماهنگ با این برنامه کار می‌کند. کد فقط ۱۰ دقیقه و یک‌بار معتبر است.'),
    btn('ساخت QR اتصال گوشی', async () => { const r = await api('POST', '/waiter/pair'); const img = h('img', { class: 'qrimg', alt: 'QR اتصال اپ سالن', src: URL.createObjectURL(new Blob([r.svg], { type: 'image/svg+xml' })) });
      wBox.replaceChildren(img, h('small', { class: 'muted ltr' }, r.url), h('small', { class: 'muted' }, `معتبر تا ${fa(r.expires_min)} دقیقه`)); }, 'primary'), wBox)];

  // printers: add / edit / delete, many per station
  const prBox = h('div', { id: 'printersBox' });
  const renderPrinters = async () => {
    const pr = await api('GET', '/orders/print/printers'); let found = [];
    const form = (p) => { const f = h('form', { class: 'stack', onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target);
        const body = { name: d.name, station: d.station, ip: d.ip.trim(), port: Number(digits(d.port)) || 9100, width_dots: Number(d.w), enabled: !!d.en };
        p ? await api('PUT', '/orders/print/printers/' + p.id, body) : await api('POST', '/orders/print/printers', body); close(); toast('ذخیره شد'); draw(); }) },
        field('name', 'نام چاپگر (مثلاً چاپگر آشپزخانه ۱)', { value: p?.name || '', required: true, maxlength: 40 }),
        h('label', {}, 'بخش تولید', h('select', { name: 'station' }, pr.stations.map((s) => h('option', { value: s.station, selected: p?.station === s.station || undefined }, s.title)))),
        h('label', {}, 'IP چاپگر', h('input', { name: 'ip', value: p?.ip || '', list: 'foundIps', placeholder: '192.168.1.50', dir: 'ltr', required: true })),
        numField('port', 'پورت', { value: String(p?.port || 9100), dir: 'ltr' }),
        h('label', {}, 'عرض کاغذ', h('select', { name: 'w' }, h('option', { value: 576, selected: (p?.width_dots || 576) === 576 || undefined }, '۸۰ میلی‌متر'), h('option', { value: 384, selected: p?.width_dots === 384 || undefined }, '۵۸ میلی‌متر'))),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'en', checked: (p ? p.enabled : true) || undefined }), 'فعال'), h('button', { class: 'primary' }, p ? 'ذخیره' : 'افزودن چاپگر'));
      const close = modal(p ? 'ویرایش چاپگر' : 'افزودن چاپگر', f); };
    const draw = async () => { const cur = await api('GET', '/orders/print/printers');
      prBox.replaceChildren(h('p', { class: 'muted' }, 'IP این سیستم: ' + (cur.local_ips.join('، ') || '—') + ' — برای هر بخش یک یا چند چاپگر حرارتی شبکه‌ای (پورت ۹۱۰۰) تعریف کنید؛ سفارش هر بخش روی همه چاپگرهای فعال همان بخش چاپ می‌شود.'),
        h('div', { class: 'row-actions' }, btn('+ افزودن چاپگر', () => form(null), 'primary'), btn('جستجوی چاپگرها در شبکه', async () => { const r = await api('POST', '/orders/print/scan'); found = r.found; toast(found.length ? `${fa(found.length)} چاپگر پیدا شد` : 'چاپگری پیدا نشد', !found.length); draw(); })),
        found.length ? h('span', { class: 'chips' }, found.map((ip) => h('i', { class: 'c-new' }, ip, ' ', h('a', { href: '#', onclick: guard(async (e) => { e.preventDefault(); await api('POST', '/orders/print/identify', { ip }); toast('برگه شناسایی چاپ شد'); }) }, 'چاپ شناسایی')))) : null,
        cur.printers.length ? h('div', { class: 'pgrid' }, cur.printers.map((p) => h('div', { class: `pcard st-${p.station}` }, h('header', {}, stTag(p.station), h('b', {}, p.name)), h('small', { class: 'ltr' }, `${p.ip}:${p.port} — ${p.width_dots === 576 ? '۸۰' : '۵۸'}mm`),
          h('div', { class: 'row-actions' }, onoff(p.enabled, async () => { await api('PUT', '/orders/print/printers/' + p.id, { enabled: !p.enabled }); draw(); }), btn('ویرایش', () => form(p), 'mini'), btn('چاپ تست', async () => { await api('POST', '/orders/print/test/' + p.id); toast('برگه تست ارسال شد'); }, 'mini'),
            btn('حذف', async () => { if (confirm('این چاپگر حذف شود؟')) { await api('DELETE', '/orders/print/printers/' + p.id); draw(); } }, 'mini danger'))))) : h('p', { class: 'muted' }, 'چاپگری تعریف نشده است.'),
        h('datalist', { id: 'foundIps' }, found.map((ip) => h('option', { value: ip })))); };
    draw();
  };
  setTimeout(renderPrinters, 0);

  // users (before license and backup)
  const userBox = h('div', { id: 'usersBox' });
  const renderUsers = async () => {
    const users = await api('GET', '/users'); const roles = owner ? ['cashier', 'accountant', 'manager'] : ['cashier', 'accountant'];
    const reset = (u) => { const f = h('form', { class: 'stack', onsubmit: guard(async (e) => { e.preventDefault(); await api('PUT', '/users/' + u.id, { password: formData(e.target).p }); close(); toast('رمز تغییر کرد؛ کاربر باید با رمز جدید وارد و آن را عوض کند'); }) }, field('p', 'رمز جدید (حداقل ۸ کاراکتر)', { type: 'password', required: true, minlength: 8 }), h('button', { class: 'primary' }, 'ثبت رمز')); const close = modal('تغییر رمز ' + u.username, f); };
    const can = (u) => u.role !== 'admin' && u.id !== state.me?.id && (owner || ['cashier', 'accountant'].includes(u.role));
    userBox.replaceChildren(h('form', { class: 'userform', onsubmit: guard(async (e) => { e.preventDefault(); const f = formData(e.target); await api('POST', '/users', { username: f.u, password: f.p, role: f.r }); toast('کاربر ساخته شد'); renderUsers(); }) },
        field('u', 'نام کاربری', { required: true, maxlength: 40, autocomplete: 'off' }), field('p', 'رمز عبور', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password', placeholder: 'حداقل ۸ کاراکتر' }),
        h('label', {}, 'نقش', h('select', { name: 'r' }, roles.map((v) => h('option', { value: v }, ROLE_FA[v])))), h('button', { class: 'primary' }, 'افزودن کاربر')),
      h('div', { class: 'rolenotes' }, Object.entries(ROLE_NOTE).filter(([r]) => roles.includes(r)).map(([r, t]) => h('p', {}, h('b', {}, ROLE_FA[r] + ': '), t))),
      table([['کاربر', (u) => u.username], ['نقش', (u) => ROLE_FA[u.role] + (u.station ? ' — ' + STATION[u.station] : '')], ['وضعیت', (u) => (can(u) ? onoff(u.active, async () => { await api('PUT', '/users/' + u.id, { active: !u.active }); renderUsers(); }) : h('span', { class: 'onoff ' + (u.active ? 'on' : 'off') + ' locked' }, h('i'), u.active ? 'فعال' : 'غیرفعال'))],
        ['', (u) => (can(u) ? btn('تغییر رمز', async () => reset(u), 'mini') : '')]], users));
  };
  setTimeout(renderUsers, 0);

  const bkSec = [h('h3', {}, 'پشتیبان‌گیری و بازیابی'), h('div', { class: 'setcard' },
    h('p', {}, 'مسیر ذخیره: ', h('code', { class: 'ltr' }, bk.dir), bk.is_default ? h('small', { class: 'muted' }, ' (پیش‌فرض)') : null),
    h('div', { class: 'row-actions' },
      bk.can_pick ? btn('انتخاب مسیر ذخیره…', async () => { const r = await api('POST', '/backup/dir', { pick: true }); if (!r.cancelled) toast('مسیر ذخیره تغییر کرد'); reload(); }) : h('form', { class: 'zrow', onsubmit: guard(async (e) => { e.preventDefault(); await api('POST', '/backup/dir', { dir: formData(e.target).dir }); toast('مسیر ذخیره تغییر کرد'); reload(); }) }, h('input', { name: 'dir', placeholder: 'D:\\Backups', dir: 'ltr', required: true }), h('button', { class: 'mini' }, 'ثبت مسیر')),
      bk.is_default ? null : btn('بازگشت به مسیر پیش‌فرض', async () => { await api('POST', '/backup/dir', { dir: null }); reload(); }, 'mini'),
      btn('ساخت نسخه پشتیبان', async () => { await api('POST', '/backup', {}); toast('نسخه پشتیبان در مسیر انتخابی ساخته شد'); reload(); }, 'primary'),
      bk.can_restore && bk.can_pick ? btn('بازیابی از فایل…', async () => { if (!confirm('بازیابی، همه داده‌های فعلی را با فایل انتخابی جایگزین می‌کند (از داده فعلی خودکار یک نسخه کنار گذاشته می‌شود) و برنامه دوباره اجرا می‌شود. ادامه؟')) return; const r = await api('POST', '/backup/restore', { pick: true }); if (!r.cancelled) toast('بازیابی انجام می‌شود؛ برنامه دوباره اجرا می‌شود…'); }, 'danger') : null)),
    table([['فایل', (b) => b.name], ['حجم', (b) => fa(Math.round(b.size / 1024)) + ' KB'], ['زمان', (b) => fd(b.at, true)],
      ['', (b) => h('span', { class: 'row-actions' }, btn('دانلود', () => download('/backup/' + b.name, b.name), 'mini'), bk.can_restore ? btn('بازیابی', async () => { if (!confirm('همه داده‌های فعلی با این نسخه جایگزین و برنامه دوباره اجرا می‌شود. ادامه؟')) return; await api('POST', '/backup/restore', { name: b.name }); toast('بازیابی انجام می‌شود؛ برنامه دوباره اجرا می‌شود…'); }, 'mini danger') : null)]], bk.files, 'نسخه‌ای نیست')];

  // date / calendar display preferences (management only; every user sees the result)
  const PO = { calendar: [['persian', 'شمسی (جلالی)'], ['gregory', 'میلادی'], ['islamic', 'قمری (هجری)']], date_format: [['numeric', 'عددی (۱۴۰۵/۰۸/۲۴)'], ['short', 'کوتاه (۲۴ آبان ۱۴۰۵)'], ['long', 'کامل (۲۴ آبان ۱۴۰۵)'], ['full', 'با نام روز هفته']], digits: [['fa', 'ارقام فارسی ۱۲۳'], ['latn', 'ارقام لاتین 123']], hour12: [['0', '۲۴ ساعته'], ['1', '۱۲ ساعته (ق.ظ / ب.ظ)']] };
  const PL = { calendar: 'نوع تقویم', date_format: 'مدل نمایش تاریخ', digits: 'نوع ارقام', hour12: 'قالب ساعت' };
  const sample = h('b', { class: 'datesample' }), canPref = ['admin', 'manager'].includes(state.role);
  const drawSample = () => { const keep = { ...PREFS }; Object.assign(PREFS, draft.prefs); sample.textContent = fd(new Date(), true); Object.assign(PREFS, keep); };
  const optBtns = (k, opts) => h('div', { class: 'opts4', role: 'radiogroup', 'aria-label': PL[k] }, opts.map(([v, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(PREFS[k] === v), class: PREFS[k] === v ? 'on' : '', disabled: !canPref || undefined,
    onclick: (e) => { draft.prefs[k] = v; e.currentTarget.parentNode.querySelectorAll('button').forEach((x) => { x.classList.toggle('on', x === e.currentTarget); x.setAttribute('aria-checked', String(x === e.currentTarget)); }); drawSample(); mark(); } }, l)));
  const prefSec = [h('h3', {}, 'نمایش تاریخ و ساعت'), h('div', { class: 'setcard prefs' }, Object.entries(PO).map(([k, opts]) => h('div', { class: 'prefrow' }, h('b', {}, PL[k]), optBtns(k, opts))), h('p', {}, 'نمونه (پس از ذخیره): ', sample))];
  drawSample();
  box.replaceChildren(modSec, prefSec, saveBar, netSec, waiterSec, phoneSec, h('h3', {}, 'چاپگرهای حرارتی بخش‌ها (شبکه داخلی)'), prBox,
    h('h3', {}, 'کاربران و دسترسی‌ها'), userBox,
    h('h3', {}, 'لایسنس و فعال‌سازی'),
    h('div', { class: 'banner ' + (lic.frozen ? 'bad' : lic.warn ? 'warn' : 'ok') }, STATE[lic.state] + (lic.days_left != null ? ` — ${fa(lic.days_left)} روز مانده` : ''), lic.message ? ' — ' + lic.message : ''),
    h('p', {}, 'شناسه دستگاه: ', h('code', {}, lic.hwid), ' — خرید لایسنس: ', h('a', { href: lic.activation_url, target: '_blank', rel: 'noopener' }, 'webva.ir')),
    lic.state === 'licensed' ? h('p', { class: 'muted' }, `مشتری: ${lic.customer} — طرح: ${lic.plan || 'standard'}${lic.expires ? ' — تا ' + lic.expires : ' — بدون انقضا'}`)
      : h('form', { class: 'stack', onsubmit: guard(async (e) => { e.preventDefault(); await api('POST', '/license/activate', { code: formData(e.target).code.trim() }); toast('لایسنس فعال شد'); reload(); }) },
        h('label', {}, 'کد لایسنس', h('input', { name: 'code', required: true, dir: 'ltr', placeholder: 'WVA-XXXX-XXXX-XXXX-XXXX', autocomplete: 'off' })),
        h('p', { class: 'muted' }, 'فعال‌سازی فقط یک بار به اینترنت نیاز دارد و لایسنس به همین دستگاه قفل می‌شود؛ بعد از آن برنامه کاملاً آفلاین کار می‌کند.'), h('button', { class: 'primary' }, 'فعال‌سازی')),
    ...(lic.notices || []).map((n) => h('div', { class: 'banner ' + n.level }, n.text, ' ', btn('متوجه شدم', async () => { await api('POST', `/license/notices/${n.id}/ack`); reload(); }, 'mini'))),
    h('h3', {}, 'به‌روزرسانی برنامه'),
    h('p', {}, `نسخه فعلی: ${lic.version}`, ' ', btn('بررسی به‌روزرسانی', async () => { await api('POST', '/license/check'); reload(); }, 'mini')),
    lic.update ? h('div', { class: 'banner warn' }, `نسخه ${lic.update.version} آماده است. ${lic.update.notes || ''} `,
      btn('دانلود و نصب خودکار', async () => { if (!confirm('قبل از به‌روزرسانی از اطلاعات پشتیبان گرفته می‌شود، برنامه بسته و دوباره باز می‌شود. ادامه می‌دهید؟')) return; await api('POST', '/update/install'); toast('در حال دانلود و نصب… برنامه به‌زودی دوباره باز می‌شود'); }, 'primary')) : null,
    bkSec,
    h('h3', {}, 'سابقه فعالیت‌ها'), btn('نمایش', async (e) => { const a = await api('GET', '/audit'); e.target.replaceWith(table([['زمان', (x) => fd(x.at, true)], ['عملیات', (x) => x.action], ['هدف', (x) => x.target || '']], a.slice(0, 50))); }));
};
