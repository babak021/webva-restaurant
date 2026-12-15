// Tiny UI toolkit: safe DOM builder (never innerHTML), api client, money/digit helpers.
// Containers receive nested arrays/null from view code; flatten so nothing renders as [object ...].
const _rc = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...k) { return _rc.apply(this, k.flat(Infinity).filter((x) => x != null && x !== false)); };
const $ = (s, r = document) => r.querySelector(s);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false));
  return e;
}
const state = { token: sessionStorage.getItem('token'), role: sessionStorage.getItem('role') };
async function api(method, url, body, raw) {
  const opt = { method, headers: { authorization: 'Bearer ' + state.token } };
  if (raw) { opt.headers['content-type'] = raw.type; opt.body = raw.data; } else if (body !== undefined) { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch('/api' + url, opt);
  if (r.status === 401) { sessionStorage.clear(); location.reload(); return new Promise(() => {}); }
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.blob();
  if (!r.ok) throw Object.assign(new Error(data.error || 'error'), { status: r.status, data });
  if (method !== 'GET') kickNotif(); // any change may clear an alert (e.g. a settled invoice): refresh the bell at once
  return data;
}
const ERR = { license_required: 'دوره آزمایشی/لایسنس تمام شده است؛ فقط مشاهده ممکن است.', forbidden: 'دسترسی ندارید', module_disabled: 'این ماژول غیرفعال است', amount_mismatch: 'مبلغ پرداخت با مبلغ قابل پرداخت برابر نیست',
  no_open_shift: 'ابتدا شیفت صندوق را باز کنید', invalid: 'اطلاعات وارد شده نامعتبر است', mobile_exists: 'این شماره قبلاً ثبت شده', unbalanced: 'سند متوازن نیست', period_closed: 'دوره مالی بسته است',
  sms_not_configured: 'پنل پیامک تنظیم نشده', exceeds_stock: 'بیشتر از موجودی است', invalid_transition: 'تغییر وضعیت مجاز نیست', duplicate_sayad: 'شناسه صیاد تکراری است', invalid_license: 'لایسنس نامعتبر است یا برای این دستگاه نیست',
  already_setup: 'راه‌اندازی اولیه قبلاً انجام شده است؛ لطفاً وارد شوید.', username_exists: 'این نام کاربری قبلاً ثبت شده است.',
  already_void: 'این فاکتور قبلاً ابطال شده است', reason_required: 'دلیل ابطال را بنویسید', einvoice_sent: 'صورتحساب این فاکتور به سامانه مودیان ارسال شده؛ ابتدا آن‌جا ابطال کنید',
  not_settled: 'فقط فاکتور تسویه‌شده اصلاح می‌شود', table_busy: 'این میز الان فاکتور باز دارد؛ اول آن را تسویه یا ابطال کنید', empty_invoice: 'همه آیتم‌ها صفر است؛ به‌جای اصلاح، فاکتور را ابطال کنید', invalid_lines: 'تعدادها نامعتبر است' };
const toast = (msg, bad) => { const t = h('div', { class: 'toast' + (bad ? ' bad' : '') }, msg); document.body.append(t); setTimeout(() => t.remove(), 3500); };
const MGMT_UI = () => ['admin', 'manager'].includes(state.role); // mirrors server MGMT
// Void an invoice; settled ones are a refund (sale reversed, stock returned, money out of the drawer). true = done.
const voidInv = async (id, settled) => {
  const reason = prompt(settled ? 'ابطال فاکتور تسویه‌شده: مبلغ به مشتری برگردانده می‌شود، سند فروش معکوس و موجودی انبار برگشت می‌خورد.\nدلیل ابطال:' : 'دلیل ابطال');
  if (!reason || !reason.trim()) return false;
  await api('POST', `/pos/invoices/${id}/void`, { reason: reason.trim() }); toast('فاکتور ابطال شد'); return true;
};
let _notifT = null;
const kickNotif = () => { clearTimeout(_notifT); _notifT = setTimeout(() => { if (typeof loadNotif === 'function') loadNotif(); }, 150); };
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.data?.message || ERR[e.message] || ERR[e.data?.error] || 'خطا: ' + e.message, true); } };
const PREFS = { calendar: 'persian', date_format: 'short', digits: 'fa', hour12: '0' };
const loadPrefs = async () => { try { Object.assign(PREFS, await api('GET', '/prefs')); } catch { /* defaults */ } };
const _CAL = { persian: 'persian', gregory: 'gregory', islamic: 'islamic-umalqura' };
const _DF = { numeric: { year: 'numeric', month: '2-digit', day: '2-digit' }, short: { year: 'numeric', month: 'short', day: 'numeric' }, long: { year: 'numeric', month: 'long', day: 'numeric' }, full: { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' } };
// Accepts SQLite UTC 'YYYY-MM-DD HH:MM:SS', local ISO 'YYYY-MM-DDTHH:MM', date-only 'YYYY-MM-DD' or Date.
function toDate(s) { if (s instanceof Date) return s; s = String(s); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s + 'T12:00:00'); if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) return new Date(s.replace(' ', 'T') + 'Z'); return new Date(s); }
const _loc = () => 'fa-IR-u-ca-' + (_CAL[PREFS.calendar] || 'persian') + (PREFS.digits === 'latn' ? '-nu-latn' : '');
function fd(s, time) { if (!s) return ''; const d = toDate(s); if (isNaN(d)) return String(s); const o = { ...(_DF[PREFS.date_format] || _DF.short) }; if (time) Object.assign(o, { hour: '2-digit', minute: '2-digit', hour12: PREFS.hour12 === '1' }); return new Intl.DateTimeFormat(_loc(), o).format(d); }
function ft(s) { const d = toDate(s); return isNaN(d) ? '' : new Intl.DateTimeFormat(_loc(), { hour: '2-digit', minute: '2-digit', hour12: PREFS.hour12 === '1' }).format(d); }
const fa = (n) => Number(n).toLocaleString(PREFS.digits === 'latn' ? 'en-US' : 'fa-IR');
const money = (s) => fa(s) + ' تومان';
// Displayed amount: grouped digits + the amount in words underneath (inputs show words only, see moneyField).
const moneyN = (s) => { const w = toWords(Number(s)); return h('span', { class: 'mny' }, h('b', { class: 'mv' }, money(s)), w ? h('small', { class: 'words' }, w + ' تومان') : null); };
// Where an order/invoice sits: «میز ۳ — سالن» (zone omitted when unknown).
const place = (x) => (x.zone_name ? `${x.table_name} — ${x.zone_name}` : x.table_name);
const FAD = '۰۱۲۳۴۵۶۷۸۹';
const digits = (s) => String(s ?? '').replace(/[۰-۹]/g, (c) => FAD.indexOf(c)).replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/[٬,،\s]/g, '');
const field = (name, label, props = {}) => {
  if (props.type === 'date' || props.type === 'datetime-local') return h('div', { class: 'fld' }, h('span', { class: 'flab' }, label, props.required ? h('i', { class: 'req', 'aria-hidden': 'true' }, ' *') : null), dateInput({ name, value: props.value || '', required: !!props.required, time: props.type === 'datetime-local', min: props.min || null }));
  const { class: cls, ...rest } = props;
  return h('label', cls ? { class: cls } : {}, label, h('input', { name, ...rest }));
};
const toPref = (v) => (PREFS.digits === 'fa' ? String(v).replace(/\d/g, (d) => FAD[d]) : String(v));
const numField = (name, label, props = {}) => field(name, label, { type: 'text', inputmode: 'numeric', autocomplete: 'off', dir: 'ltr', ...props, ...(props.value != null ? { value: toPref(props.value) } : {}) });
const formData = (f) => Object.fromEntries(new FormData(f));
function table(cols, rows, empty = 'موردی نیست', widths) {
  if (!rows.length) return h('p', { class: 'muted' }, empty);
  return h('table', widths ? { class: 'tfixed' } : {}, widths ? h('colgroup', {}, widths.map((w) => h('col', { style: 'width:' + w }))) : null, h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c[0])))), h('tbody', {}, rows.map((r) => h('tr', {}, cols.map((c) => h('td', {}, c[1](r)))))));
}
const btn = (label, fn, cls = '') => h('button', { class: cls, type: 'button', onclick: guard(fn) }, label);
// Searchable select that always opens DOWNWARD inside its own wrapper (native selects near the viewport
// edge pop upward or off-screen). Keyboard: ↑ ↓ Enter Esc; type to filter.
function dropdown({ options, value = '', placeholder = 'انتخاب کنید…', onPick, search = true, empty = 'موردی نیست' }) {
  const val = h('span', { class: 'ddsel-val' }, (options.find((o) => String(o.value) === String(value)) || {}).label || placeholder);
  const pop = h('div', { class: 'ddsel-pop', role: 'listbox', hidden: true });
  const wrap = h('div', { class: 'ddsel' });
  const btnEl = h('button', { type: 'button', class: 'ddsel-btn', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' },
    val, h('i', { class: 'ddsel-car' }));
  let idx = 0, shown = options;
  const paint = () => {
    [...pop.children].forEach((c) => { if (c !== q) c.remove(); });
    pop.append(...shown.length ? shown.map((o, i) => h('button', {
      type: 'button', role: 'option', class: 'ddsel-opt' + (String(o.value) === String(value) ? ' on' : '') + (i === idx ? ' hl' : ''),
      'aria-selected': String(o.value) === String(value) ? 'true' : 'false',
      onclick: () => { pick(o); },
    }, h('span', {}, o.label), o.meta ? h('small', { class: 'muted' }, o.meta) : null)) : [h('p', { class: 'muted' }, empty)]);
  };
  const pick = (o) => { value = o.value; val.textContent = o.label; close(); onPick?.(o.value, o); };
  const open = () => {
    pop.hidden = false; btnEl.setAttribute('aria-expanded', 'true'); wrap.classList.add('open');
    idx = Math.max(0, shown.findIndex((o) => String(o.value) === String(value)));
    paint();
    // always below; only the list scrolls
    const r = btnEl.getBoundingClientRect();
    pop.style.maxHeight = Math.max(180, Math.min(340, innerHeight - r.bottom - 20)) + 'px';
    (search ? pop.querySelector('input') : null)?.focus();
  };
  const close = () => { pop.hidden = true; btnEl.setAttribute('aria-expanded', 'false'); wrap.classList.remove('open'); };
  const toggle = () => (pop.hidden ? open() : close());
  btnEl.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  const q = search ? h('input', { type: 'search', class: 'ddsel-q', placeholder: 'جستجوی سرفصل…', 'aria-label': 'جستجو در فهرست',
    oninput: (e) => { const t = e.target.value.trim(); shown = t ? options.filter((o) => (o.label + ' ' + (o.meta || '')).includes(t)) : options; idx = 0; paint(); },
    onkeydown: (e) => {
      if (e.key === 'ArrowDown') { idx = Math.min(shown.length - 1, idx + 1); paint(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); paint(); e.preventDefault(); }
      else if (e.key === 'Enter' && shown[idx]) { pick(shown[idx]); e.preventDefault(); }
      else if (e.key === 'Escape') { close(); btnEl.focus(); }
    } }) : null;
  if (q) pop.append(q);
  wrap.append(btnEl, pop);
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  setTimeout(() => {
    const off = (e) => { if (!wrap.contains(e.target)) close(); };
    document.addEventListener('click', off);
    new MutationObserver((m, ob) => { if (!document.body.contains(wrap)) { document.removeEventListener('click', off); ob.disconnect(); } }).observe(document.body, { childList: true });
  }, 0);
  return wrap;
}
async function download(url, name) {
  const blob = await api('GET', url);
  const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
}
const STATION = { kitchen: 'آشپزخانه', bar: 'بار', jigar: 'جگرسرا', hookah: 'قلیان‌سرا' };
const ISTATUS = { new: 'جدید', preparing: 'در حال آماده‌سازی', ready: 'آماده تحویل', delivered: 'تحویل‌شده', cancelled: 'لغوشده' };

const STCOLOR = { kitchen: '#e8590c', bar: '#1c7ed6', jigar: '#862e9c', hookah: '#0ca678' };
const stTag = (k) => h('span', { class: 'sttag st-' + k }, STATION[k] || k);
const STICON_D = { kitchen: 'M6 13.9A4 4 0 0 1 7.4 6a5 5 0 0 1 9.2 0A4 4 0 0 1 18 13.9V21H6zM6 17h12', bar: 'M8 22h8M12 15v7M5 3h14l-7 12z', jigar: 'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.1-.2-4 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3a2.5 2.5 0 0 0 2.5 2.5z', hookah: 'M12 2v4M9 6h6M10 6v6a4 4 0 1 0 4 0V6M8 22h8' };
const stIcon = (k) => icon(STICON_D[k] || STICON_D.kitchen);

// ---- Persian number-to-words (toman) + 3-digit grouping for price entry ----
const _O = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'], _T = ['ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'];
const _D = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'], _H = ['', 'صد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'], _S = ['', 'هزار', 'میلیون', 'میلیارد', 'تریلیون'];
function _triple(n) { const p = [], h = Math.floor(n / 100), r = n % 100; if (h) p.push(_H[h]); if (r >= 10 && r < 20) p.push(_T[r - 10]); else { if (r >= 20) p.push(_D[Math.floor(r / 10)]); if (r % 10) p.push(_O[r % 10]); } return p.join(' و '); }
function toWords(num) {
  let n = Math.floor(Number(num)); if (!Number.isFinite(n) || n < 0) return ''; if (n === 0) return 'صفر'; if (n > 999999999999999) return '';
  const parts = []; let i = 0; while (n > 0) { const t = n % 1000; if (t) parts.unshift(i === 1 && t === 1 ? 'هزار' : _triple(t) + (_S[i] ? ' ' + _S[i] : '')); n = Math.floor(n / 1000); i++; }
  return parts.join(' و ');
}
const groupDigits = (s) => fa(digits(s) || 0).replace(/^[۰0]$/, '');
// Money input: live 3-digit separators + the amount in words underneath. Value kept as plain digits via .dataset.raw / digits().
function moneyField(name, label, value = '', required = true) {
  const words = h('small', { class: 'words' }, ''), inp = h('input', { name, type: 'text', inputmode: 'numeric', autocomplete: 'off', required: required || undefined, dir: 'ltr', class: 'moneyin' });
  const upd = () => { const raw = digits(inp.value); inp.value = raw ? fa(raw) : ''; words.textContent = raw ? toWords(raw) + ' تومان' : ''; };
  inp.addEventListener('input', upd); inp.value = value; upd();
  return h('label', { class: 'moneyfield' }, label, inp, words);
}

// ---- Jalali (Solar Hijri) <-> Gregorian (jalaali-js algorithm) + calendar-aware date input ----
const _GDM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
function toJalali(gy, gm, gd) { const gy2 = gm > 2 ? gy + 1 : gy; let days = 355666 + 365 * gy + Math.floor((gy2 + 3) / 4) - Math.floor((gy2 + 99) / 100) + Math.floor((gy2 + 399) / 400) + gd + _GDM[gm - 1];
  let jy = -1595 + 33 * Math.floor(days / 12053); days %= 12053; jy += 4 * Math.floor(days / 1461); days %= 1461; if (days > 365) { jy += Math.floor((days - 1) / 365); days = (days - 1) % 365; }
  const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30), jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30); return [jy, jm, jd]; }
function toGregorian(jy, jm, jd) { jy += 1595; let days = -355668 + 365 * jy + Math.floor(jy / 33) * 8 + Math.floor(((jy % 33) + 3) / 4) + jd + (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  let gy = 400 * Math.floor(days / 146097); days %= 146097; if (days > 36524) { gy += 100 * Math.floor(--days / 36524); days %= 36524; if (days >= 365) days++; }
  gy += 4 * Math.floor(days / 1461); days %= 1461; if (days > 365) { gy += Math.floor((days - 1) / 365); days = (days - 1) % 365; }
  let gd = days + 1; const leap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0, dm = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; let gm = 0; while (gm < 13 && gd > dm[gm]) gd -= dm[gm++]; return [gy, gm, gd]; }
const jalaliMonthLen = (jy, jm) => (jm <= 6 ? 31 : jm <= 11 ? 30 : (toGregorian(jy + 1, 1, 1)[0] * 0 + (() => { const a = toGregorian(jy, 12, 29), b = toGregorian(jy + 1, 1, 1); return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 864e5) === 1 ? 29 : 30; })()));
const JMONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const JWEEK = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];
const _p2 = (n) => String(n).padStart(2, '0');
const isoOf = (gy, gm, gd) => `${gy}-${_p2(gm)}-${_p2(gd)}`;
const todayIso = () => { const d = new Date(); return isoOf(d.getFullYear(), d.getMonth() + 1, d.getDate()); };

// dateInput: value stays ISO ('YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM' when time) in a hidden <input name>, so every form/`formData` keeps working.
// Persian calendar -> own popup grid; other calendars -> native picker (the label under it shows the chosen calendar).
function dateInput({ name, value = '', required = false, time = false, onchange = null, min = null }) {
  const nativeType = time ? 'datetime-local' : 'date';
  if (PREFS.calendar !== 'persian') {
    const inp = h('input', { name, type: nativeType, value, required: required || undefined, min: min || undefined });
    const hint = h('small', { class: 'datehint' }), upd = () => { hint.textContent = inp.value ? fd(inp.value, time) : ''; };
    inp.addEventListener('input', upd); inp.addEventListener('change', () => { upd(); onchange && onchange(inp); }); upd();
    return h('span', { class: 'dateinp' }, inp, hint);
  }
  const hid = h('input', { type: 'hidden', name }), [d0, t0] = String(value || '').split('T');
  let iso = d0 || '', tm = t0 || (time ? '12:00' : '');
  const shown = h('button', { type: 'button', class: 'datebtn', 'aria-haspopup': 'dialog' }), tIn = time ? h('input', { type: 'time', class: 'timein', value: tm, 'aria-label': 'ساعت' }) : null;
  const sync = () => { hid.value = iso ? (time ? `${iso}T${tm || '00:00'}` : iso) : ''; shown.textContent = iso ? fd(iso) : 'انتخاب تاریخ…'; shown.classList.toggle('empty', !iso); };
  const wrap = h('span', { class: 'dateinp pdate' }, hid, shown, tIn);
  if (tIn) tIn.addEventListener('input', () => { tm = tIn.value; sync(); onchange && onchange(hid); });
  shown.addEventListener('click', () => {
    let [gy, gm, gd] = (iso || todayIso()).split('-').map(Number); let [jy, jm] = toJalali(gy, gm, gd);
    const pop = h('div', { class: 'jcal', role: 'dialog', 'aria-label': 'تقویم شمسی' });
    const close = () => { pop.remove(); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', esc); };
    const out = (e) => { if (!pop.contains(e.target) && e.target !== shown) close(); }, esc = (e) => { if (e.key === 'Escape') { close(); shown.focus(); } };
    const pick = (y, m, d) => { const [a, b, c] = toGregorian(y, m, d); const v = isoOf(a, b, c); if (min && v < String(min).slice(0, 10)) return; iso = v; sync(); close(); onchange && onchange(hid); };
    const draw = () => {
      const len = jalaliMonthLen(jy, jm), [fy, fm, fd0] = toGregorian(jy, jm, 1), wd = (new Date(fy, fm - 1, fd0).getDay() + 1) % 7; // Saturday = 0
      const [ty, tm2, td] = toJalali(...todayIso().split('-').map(Number)), [sy, sm, sd] = iso ? toJalali(...iso.split('-').map(Number)) : [0, 0, 0];
      const cells = []; for (let i = 0; i < wd; i++) cells.push(h('span')); for (let d = 1; d <= len; d++) { const [a, b, c] = toGregorian(jy, jm, d), dis = min && isoOf(a, b, c) < String(min).slice(0, 10);
        cells.push(h('button', { type: 'button', class: 'jd' + (jy === sy && jm === sm && d === sd ? ' sel' : '') + (jy === ty && jm === tm2 && d === td ? ' today' : ''), disabled: dis || undefined, onclick: () => pick(jy, jm, d) }, fa(d))); }
      const nav = (dm) => () => { jm += dm; if (jm > 12) { jm = 1; jy++; } if (jm < 1) { jm = 12; jy--; } draw(); };
      pop.replaceChildren(h('div', { class: 'jhead' }, h('button', { type: 'button', 'aria-label': 'ماه بعد', onclick: nav(1) }, '‹'), h('b', {}, `${JMONTHS[jm - 1]} ${fa(jy).replace(/[,٬]/g, '')}`), h('button', { type: 'button', 'aria-label': 'ماه قبل', onclick: nav(-1) }, '›')),
        h('div', { class: 'jgrid jw' }, JWEEK.map((w) => h('span', {}, w))), h('div', { class: 'jgrid' }, cells),
        h('div', { class: 'jfoot' }, h('button', { type: 'button', class: 'mini', onclick: () => { const t = toJalali(...todayIso().split('-').map(Number)); pick(...t); } }, 'امروز'), required ? null : h('button', { type: 'button', class: 'mini', onclick: () => { iso = ''; sync(); close(); onchange && onchange(hid); } }, 'پاک کردن')));
    };
    draw(); document.body.append(pop);
    const r = shown.getBoundingClientRect(), w = 280, left = Math.min(Math.max(8, r.right - w), innerWidth - w - 8), below = innerHeight - r.bottom > 330;
    pop.style.cssText = `left:${left}px;${below ? `top:${r.bottom + 6}px` : `bottom:${innerHeight - r.top + 6}px`}`;
    document.addEventListener('mousedown', out, true); document.addEventListener('keydown', esc);
  });
  sync(); return wrap;
}

// ---- decode a barcode / QR / Sayad code from a photo (file input), fully offline via local ZXing ----
let _zx = null;
function loadZx() { return _zx || (_zx = new Promise((ok, no) => { if (window.ZXing) return ok(); const s = document.createElement('script'); s.src = '/zxing.min.js'; s.onload = ok; s.onerror = () => no(new Error('zxing')); document.head.append(s); })); }
async function decodeImageFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('img')); i.src = url; });
    const k = Math.min(1, 1400 / Math.max(img.width, img.height)), cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, cv.width, cv.height);
    if ('BarcodeDetector' in window) { try { const r = await new BarcodeDetector().detect(cv); if (r[0]?.rawValue) return r[0].rawValue; } catch { /* fall through to ZXing */ } }
    await loadZx();
    const reader = new ZXing.MultiFormatReader(), hints = new Map(); hints.set(ZXing.DecodeHintType.TRY_HARDER, true); reader.setHints(hints);
    return reader.decode(new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(cv)))).getText();
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}

// Code input with three ways in: typed/USB scanner gun (the field itself), phone camera pairing, or a photo of the code.
function scanTools(input, { onCode = null, label = 'کد' } = {}) {
  const put = (code) => { input.value = code; input.dispatchEvent(new Event('input', { bubbles: true })); onCode && onCode(code); toast(label + ' ثبت شد'); };
  const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: guard(async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const c = await decodeImageFile(f); c ? put(c) : toast('کدی در عکس پیدا نشد؛ عکس نزدیک‌تر و واضح‌تر بگیرید', true); }) });
  return h('span', { class: 'scantools' }, btn('اسکن با گوشی', async () => phoneScanner((code) => put(code)), 'mini'), btn('عکس / دوربین', async () => file.click(), 'mini'), file);
}
