// Accounting v2 UI (replaces the old V.accounting in views2.js). Backend contracts: docs/ACCOUNTING_V2_API.md + API3.md.
// Vanilla DOM only (h(), never innerHTML). Dates: Gregorian ISO to the API, Jalali on screen via fd().
(() => {
'use strict';
const S = String, N = (v) => Number(v || 0);
const WRITER = () => ['admin', 'manager', 'accountant'].includes(state.role);
Object.assign(ERR, {
  not_temporary: 'فقط سند موقت قابل ویرایش یا حذف است', has_reversal: 'این سند ابطال شده است', reconciled: 'این سند در مغایرت‌گیری بانکی استفاده شده است',
  not_found: 'مورد پیدا نشد', exists: 'کد یا عنوان تکراری است', opening_exists: 'سند افتتاحیه این سال قبلاً صادر شده است', not_first_voucher: 'سند افتتاحیه باید قبل از همه اسناد آن سال باشد',
  not_closed: 'ابتدا دوره مالی را ببندید', already_carried: 'انتقال به سال بعد قبلاً انجام شده است', nothing_to_carry: 'مانده‌ای برای انتقال وجود ندارد', same_account: 'حساب مبدأ و مقصد یکی است',
  inactive: 'حساب غیرفعال است', invalid_treasury: 'حساب بانک/صندوق نامعتبر است', invalid_date: 'تاریخ نامعتبر است', invalid_number: 'شماره نامعتبر است', invalid_amount: 'مبلغ نامعتبر است',
  invalid_page: 'صفحه نامعتبر است', invalid_line: 'ردیف سند نامعتبر است', invalid_vat: 'مبلغ مالیات نامعتبر است', invalid_supplier: 'تأمین‌کننده نامعتبر است', exceeds_payable: 'بیشتر از مانده مالیات پرداختنی است',
  nothing_to_settle: 'مبلغی برای تسویه نیست', already_settled: 'این بازه قبلاً تسویه شده است', overlap: 'بازه با دوره دیگری هم‌پوشانی دارد', tax_id_required: 'شماره منحصربه‌فرد مالیاتی لازم است',
  invalid_tax_id: 'شماره منحصربه‌فرد مالیاتی نامعتبر است', already_sent_manual: 'این صورتحساب قبلاً به‌عنوان ارسال‌شده ثبت شده است', has_payslips: 'کارمند فیش حقوقی دارد؛ به‌جای حذف غیرفعالش کنید',
  period_approved: 'حقوق این ماه تأیید شده و دیگر قابل محاسبه مجدد نیست', no_params: 'برای این سال پارامتر حقوق تعریف نشده است', no_employees: 'کارمند فعالی نیست', invalid_period: 'ماه نامعتبر است',
  negative_net: 'خالص پرداختی منفی شد؛ کسورات را بررسی کنید', invalid_brackets: 'جدول پلکانی مالیات نامعتبر است (صعودی، آخرین ردیف بدون سقف)', already_approved: 'حقوق این ماه قبلاً تأیید شده است',
  nothing_to_approve: 'فیشی برای تأیید نیست', not_approved: 'ابتدا حقوق را تأیید کنید', already_paid: 'قبلاً پرداخت شده است', already_remitted: 'قبلاً واریز شده است', nothing_to_remit: 'مبلغی برای واریز نیست',
  reason_required: 'دلیل ابطال را بنویسید', invalid_economic_code: 'کد اقتصادی باید ۱۰ تا ۱۴ رقم باشد', invalid_memory_id: 'شناسه حافظه مالیاتی ۶ حرف/رقم بزرگ انگلیسی است',
  invalid_postal_code: 'کد پستی ۱۰ رقم است', invalid_branch: 'عنوان شعبه نامعتبر است', invalid_mode: 'حالت نامعتبر است', invalid_rate: 'نرخ نامعتبر است', already_closed: 'دوره قبلاً بسته شده است',
  invalid_range: 'بازه تاریخ نامعتبر است', account_required: 'حساب معین را انتخاب کنید', invalid_status: 'وضعیت نامعتبر است', invalid_year: 'سال نامعتبر است', invalid_overrides: 'مقادیر ورودی نامعتبر است',
  already_depreciated: 'استهلاک این ماه قبلاً ثبت شده است', fully_depreciated: 'دارایی به‌طور کامل مستهلک شده است', before_start: 'ماه قبل از تاریخ بهره‌برداری دارایی است', invalid_account: 'حساب نامعتبر است', not_active: 'مورد غیرفعال است',
  invalid_ids: 'شناسه‌ها نامعتبر است', invalid_description: 'شرح نامعتبر است', invalid_level: 'سطح نامعتبر است', detail_required: 'تفصیلی را انتخاب کنید', invalid_tag: 'تفصیلی نامعتبر است', code_required: 'کد حساب لازم است',
  invalid_lines: 'ردیف‌های سند نامعتبر است', invalid_detail: 'تفصیلی نامعتبر است', invalid_cost_center: 'مرکز هزینه نامعتبر است', not_reversible: 'این سند قابل ابطال نیست', already_reversed: 'این سند قبلاً ابطال شده است', invalid_idempotency_key: 'کلید یکتا نامعتبر است',
  invalid_line_ids: 'ردیف‌ها نامعتبر است', line_not_in_account: 'ردیف متعلق به این حساب بانکی نیست', invalid_statement_balance: 'مانده صورت‌حساب نامعتبر است',
});

// ---------- small helpers ----------
const num = (v) => (v == null || v === '' ? '—' : Number.isFinite(Number(v)) ? fa(v) : S(v));
const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== '' && v != null && v !== false) p.set(k, v); const s = p.toString(); return s ? '?' + s : ''; };
const yearStart = () => { const [jy] = toJalali(...todayIso().split('-').map(Number)); return isoOf(...toGregorian(jy, 1, 1)); };
const signed = (s) => { s = S(s || '').trim(); const neg = /^[-−–]/.test(s); const d = digits(s.replace(/^[-−–]/, '')); return d ? (neg ? '-' : '') + d : ''; };
const errMsg = (e) => ERR[e.message] || ERR[e.data?.error] || 'خطا: ' + e.message;
const note = (tone, ...k) => h('div', { class: 'acc2-note ' + tone, role: tone === 'bad' ? 'alert' : 'status' }, ...k);
const A = {
  get: (u) => api('GET', '/accounting' + u),
  post: (u, b) => { REF.clear(); return api('POST', '/accounting' + u, b ?? {}); },
  put: (u, b) => { REF.clear(); return api('PUT', '/accounting' + u, b ?? {}); },
  del: (u) => { REF.clear(); return api('DELETE', '/accounting' + u); },
};
const REF = { m: new Map(), clear() { this.m.clear(); } };
const ref = (k, url, d) => { if (!REF.m.has(k)) REF.m.set(k, api('GET', url).catch(() => d)); return REF.m.get(k); };
const accounts = () => ref('acc', '/accounting/accounts', []);
const names = () => ref('names', '/accounting/details/resolve', {});
const detailsList = () => ref('det', '/accounting/details', []);
const ccList = () => ref('cc', '/accounting/cost-centers', []);
const suppliers = () => ref('sup', '/inventory/suppliers', []);
const customers = () => ref('cus', '/crm/customers', []);
const treasuryList = () => ref('tre', '/accounting/treasury/accounts', []);
const accOpts = async (f = () => true) => (await accounts()).filter((a) => a.level === 3 && f(a)).map((a) => ({ value: a.code, label: `${toPref(a.code)} — ${a.name}`, meta: '' }));

// load a node into a container with loading / error states; stale responses are dropped
async function load(box, fn) {
  const t = (box._t = (box._t || 0) + 1);
  box.replaceChildren(h('p', { class: 'muted', role: 'status' }, 'در حال بارگذاری…'));
  try { const out = await fn(); if (box._t === t) box.replaceChildren(out); }
  catch (e) { if (box._t === t) box.replaceChildren(note('bad', errMsg(e), ' ', h('button', { type: 'button', class: 'mini', onclick: () => load(box, fn) }, 'تلاش دوباره'))); }
}
const ST = { tab: 'dash', sub: {}, f: {}, vq: { page: 1, size: 50 } };
const fst = (k) => (ST.f[k] ||= { from: yearStart(), to: todayIso() });

function rangeForm(st, apply, o = {}) {
  return h('form', { class: 'row acc2-filters', onsubmit: (e) => {
    e.preventDefault(); const d = formData(e.target);
    if (!o.toOnly && d.from && d.to && d.from > d.to) return toast('بازه تاریخ نامعتبر است (از بعد از تا)', true);
    if (!o.toOnly) st.from = d.from || ''; st.to = d.to || ''; o.read?.(d); apply();
  } }, o.toOnly ? null : field('from', 'از تاریخ', { type: 'date', value: st.from }), field('to', 'تا تاریخ', { type: 'date', value: st.to }), o.extra, h('button', { class: 'primary' }, 'اعمال'));
}
function filtered(st, o, render) {
  const content = h('div', { class: 'acc2-content' });
  const draw = () => load(content, () => render(draw));
  const form = rangeForm(st, draw, o);
  draw();
  return h('div', {}, form, content);
}
function withSubs(host, key, items, render) {
  const cur = () => ST.sub[key] || items[0][0];
  const bar = h('div', { class: 'tabs sub-tabs', role: 'tablist' }), content = h('div', { class: 'acc2-content' });
  const paint = () => bar.replaceChildren(items.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': k === cur() ? 'true' : 'false', class: k === cur() ? 'on' : '', onclick: () => { ST.sub[key] = k; paint(); draw(); } }, l)));
  const draw = () => load(content, () => render(cur(), draw));
  host.replaceChildren(bar, content); paint(); draw();
}

// ---------- tables / CSV / print ----------
const C = (hd, get, o = {}) => ({ h: hd, cls: o.cls, f: o.f || ((r) => get(r)), csv: o.csv || ((r) => { const v = get(r); return v == null ? '' : v; }) });
const CN = (hd, get) => ({ h: hd, cls: 'acc2-n', f: (r) => num(get(r)), csv: (r) => (get(r) == null ? '' : S(get(r))) });
const CD = (hd, get) => ({ h: hd, f: (r) => (get(r) ? fd(get(r)) : ''), csv: (r) => (get(r) ? fd(get(r)) : '') });
const textOf = (n) => (n == null ? '' : n.textContent ?? S(n));
function dataTable(cols, rows, o = {}) {
  if (!rows.length) return h('p', { class: 'muted acc2-empty' }, o.empty || 'موردی یافت نشد.');
  const foot = o.foot ? (Array.isArray(o.foot[0]) ? o.foot : [o.foot]) : [];
  const fc = (c, v) => (c.cls === 'acc2-n' && v !== '' && v != null ? fa(v) : v);
  return h('div', { class: 'acc2-tw' }, h('table', { class: 'acc2-tbl' },
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col', class: c.cls || '' }, c.h)))),
    h('tbody', {}, rows.map((r) => h('tr', { class: o.rowCls ? o.rowCls(r) : '' }, cols.map((c) => h('td', { class: c.cls || '' }, c.f(r)))))),
    foot.length ? h('tfoot', {}, foot.map((fr) => h('tr', {}, cols.map((c, i) => h('td', { class: c.cls || '' }, fc(c, fr[i] ?? '')))))) : null));
}
function csvOut(name, head, rows) {
  const esc = (c) => { c = c == null ? '' : S(c); return /[",\r\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; };
  const txt = '\ufeff' + [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })), download: name.replace(/[\\/:*?"<>|\s]+/g, '_') + '.csv' });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function printNode(node, title) {
  document.getElementById('acc2print')?.remove();
  const c = node.cloneNode(true); c.querySelectorAll('.acc2-noprint').forEach((x) => x.remove());
  const root = h('div', { id: 'acc2print', dir: 'rtl' }, h('h2', {}, ($('#sidebarRestaurantName')?.textContent || '') + ' — ' + title), h('p', { class: 'acc2-pmeta' }, 'تاریخ چاپ: ' + fd(new Date(), true)), c);
  document.body.append(root); document.body.classList.add('acc2-printing');
  const done = () => { document.body.classList.remove('acc2-printing'); root.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done); setTimeout(() => window.print(), 30);
}
// report card: title + print + CSV (from displayed rows) + table
function report({ title, sub, cols, rows, foot, empty, extra, rowCls, noCsv }) {
  const footRows = foot ? (Array.isArray(foot[0]) ? foot : [foot]) : [];
  const box = h('section', { class: 'acc2-report table-card-wrap' },
    h('div', { class: 'acc2-rhead' }, h('div', {}, h('h4', {}, title), sub ? h('small', { class: 'muted' }, sub) : null),
      h('div', { class: 'row-actions acc2-noprint' }, btn('چاپ', async () => printNode(box, title), 'mini'),
        noCsv ? null : btn('خروجی CSV', async () => csvOut(title, cols.map((c) => c.h), [...rows.map((r) => cols.map((c) => c.csv(r))), ...footRows.map((fr) => cols.map((c, i) => fr[i] ?? ''))]), 'mini'))),
    extra, dataTable(cols, rows, { foot, empty, rowCls }));
  return box;
}
const kpi = (label, val, color, onclick) => {
  const inner = [h('span', {}, label), h('b', {}, val)];
  return onclick ? h('button', { type: 'button', class: 'acc-metric-card acc2-kbtn', style: `--mc-color:${color}`, onclick }, inner) : h('div', { class: 'acc-metric-card', style: `--mc-color:${color}` }, inner);
};
const stPill = (s) => h('span', { class: 'pill acc2-st ' + s }, s === 'temporary' ? 'موقت' : 'دائم');
const SRC = { manual: 'سند دستی', sale: 'فروش', purchase: 'خرید انبار', cogs: 'بهای کالای فروش‌رفته', expense: 'هزینه', payment: 'پرداخت', receipt: 'دریافت', cheque: 'چک', closing: 'اختتامیه', opening: 'افتتاحیه', reversal: 'ابطال',
  depreciation: 'استهلاک', asset: 'دارایی ثابت', transfer: 'انتقال وجه', vat_input: 'مالیات خرید', vat_settle: 'تسویه مالیات', vat_pay: 'پرداخت مالیات', payroll: 'حقوق', payroll_pay: 'پرداخت حقوق', payroll_remit: 'واریز بیمه/مالیات',
  petty: 'تنخواه', waste: 'ضایعات', stocktake: 'انبارگردانی', staff: 'کارکنان', membership: 'عضویت', qr: 'سفارش QR' };
const srcChip = (s) => h('span', { class: 'chip-source ' + s }, SRC[s] || s);
const pager = (st, total, redraw) => { const pages = Math.max(1, Math.ceil(total / st.size));
  return h('div', { class: 'acc2-pager acc2-noprint' }, h('button', { type: 'button', class: 'mini', disabled: st.page <= 1, onclick: () => { st.page--; redraw(); } }, 'قبلی'),
    h('span', { role: 'status' }, `صفحه ${fa(st.page)} از ${fa(pages)} — ${fa(total)} مورد`), h('button', { type: 'button', class: 'mini', disabled: st.page >= pages, onclick: () => { st.page++; redraw(); } }, 'بعدی')); };
const dl = (pairs) => h('dl', { class: 'acc2-dl' }, pairs.filter(Boolean).map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
const sel = (name, label, opts, cur) => h('label', {}, label, h('select', { name }, opts.map(([v, l]) => h('option', { value: v, selected: S(cur) === S(v) || undefined }, l))));
const chk = (name, label, on) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', name, value: '1', checked: on || undefined }), label);
const subBtns = (...k) => h('div', { class: 'row-actions acc2-noprint' }, ...k);
// numeric text input with live 3-digit grouping (value read with digits())
function amountInput(name, label, value = '', o = {}) {
  const inp = h('input', { name, type: 'text', inputmode: 'numeric', autocomplete: 'off', dir: 'ltr', 'aria-label': o.aria || label, class: 'moneyin acc2-amt', required: o.required || undefined });
  const upd = () => { const t = signed(inp.value); inp.value = t ? (o.neg && t[0] === '-' ? '-' : '') + fa(t.replace('-', '')) : (o.neg && /^[-−–]/.test(inp.value.trim()) ? '-' : ''); };
  inp.addEventListener('input', upd); inp.value = value === '' || value == null ? '' : fa(value); return label ? h('label', {}, label, inp) : inp;
}
async function fileFetch(url) {
  const r = await fetch('/api' + url, { headers: { authorization: 'Bearer ' + state.token } });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.error || 'error'), { status: r.status, data: j }); }
  return r.blob();
}
const saveBlob = (blob, name) => { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
// in-flight lock: Enter/double-click while the request is pending must not post twice
const gl = (fn) => guard(async (e, ...a) => { const t = e?.target; if (t?._busy) return e.preventDefault?.(); if (t) t._busy = true; try { return await fn(e, ...a); } finally { if (t) t._busy = false; } });
const PAGES = {};

// ---------- shared pickers ----------
async function tagOptions() {
  const [det, tre, sup, cus, res] = await Promise.all([detailsList(), treasuryList(), suppliers(), customers(), names()]);
  const m = new Map();
  det.filter((d) => d.active).forEach((d) => m.set(d.tag, { value: d.tag, label: d.name, meta: 'تفصیلی' }));
  tre.forEach((t) => m.set(t.tag, { value: t.tag, label: t.name, meta: t.kind === 'bank' ? 'بانک' : 'صندوق' }));
  sup.forEach((s) => m.set('supplier:' + s.id, { value: 'supplier:' + s.id, label: s.name, meta: 'تأمین‌کننده' }));
  (cus || []).forEach((c) => m.set('customer:' + c.id, { value: 'customer:' + c.id, label: c.name, meta: 'مشتری' }));
  Object.entries(res).forEach(([t, n]) => { if (!m.has(t)) m.set(t, { value: t, label: n, meta: '' }); });
  return [...m.values()];
}
const tagName = async (t) => (t ? (await names())[t] || t : '');

// ---------- voucher modal ----------
async function voucherModal(id, onChange) {
  const v = await A.get('/vouchers/' + id), nm = await names();
  const close = (() => { let c; const body = h('div', { class: 'acc2-vm' }); c = modal(`سند شماره ${fa(v.number ?? v.id)}`, body); body._close = c; draw(body, c); return c; })();
  function draw(body, c) {
    const td = v.lines.reduce((s, l) => s + N(l.debit), 0), tc = v.lines.reduce((s, l) => s + N(l.credit), 0);
    const temp = v.status === 'temporary', w = WRITER();
    const after = () => { c(); onChange?.(); };
    const area = h('div', { class: 'acc2-print-area' },
      dl([['شماره', fa(v.number ?? v.id)], ['سال', toPref(v.year || '')], ['تاریخ', fd(v.date)], ['وضعیت', stPill(v.status)], ['منبع', srcChip(v.source)], ['شرح', v.description], v.reversed_by ? ['ابطال شده با سند', '#' + fa(v.reversed_by)] : null]),
      dataTable([C('کد حساب', (l) => toPref(l.account)), C('نام حساب', (l) => l.account_name), C('تفصیلی', (l) => (l.detail ? nm[l.detail] || l.detail : '')), C('مرکز هزینه', (l) => l.cost_center_name || ''), CN('بدهکار', (l) => (N(l.debit) ? l.debit : '')), CN('بستانکار', (l) => (N(l.credit) ? l.credit : ''))], v.lines, { foot: ['', '', '', 'جمع', S(td), S(tc)] }));
    body.replaceChildren(area, h('div', { class: 'row-actions acc2-noprint' },
      btn('چاپ سند', async () => printNode(area, `سند حسابداری شماره ${fa(v.number ?? v.id)}`), 'mini'),
      w && temp && !v.reversed_by ? btn('ویرایش', async () => { c(); await voucherForm(v, onChange); }, 'mini') : null,
      w && temp ? btn('حذف سند', async () => { if (!confirm('این سند موقت برای همیشه حذف می‌شود. ادامه می‌دهید؟')) return; await A.del('/vouchers/' + v.id); toast('سند حذف شد'); after(); }, 'mini danger') : null,
      w && temp ? btn('تبدیل به دائم', async () => { if (!confirm('سند دائم دیگر قابل ویرایش یا حذف نیست (فقط با ابطال اصلاح می‌شود). ادامه می‌دهید؟')) return; await A.post(`/vouchers/${v.id}/finalize`); toast('سند دائم شد'); after(); }, 'mini primary') : null,
      w && !v.reversed_by && v.source !== 'reversal' && v.source !== 'closing' ? btn('ابطال (سند معکوس)', async () => {
        const r = prompt('دلیل ابطال این سند:'); if (!r || !r.trim()) return; if (!confirm('سند معکوس صادر می‌شود. ادامه می‌دهید؟')) return;
        await A.post(`/vouchers/${v.id}/reverse`, { reason: r.trim() }); toast('سند معکوس صادر شد'); after();
      }, 'mini danger') : null));
  }
  return close;
}

// ---------- voucher form (new / edit) ----------
async function voucherForm(edit, onDone) {
  const [accs, tags, ccs] = await Promise.all([accOpts(), tagOptions(), ccList()]);
  const ccOpts = [{ value: '', label: '— بدون مرکز هزینه —' }, ...ccs.filter((c) => c.active).map((c) => ({ value: S(c.id), label: c.name }))];
  const tagOpts = [{ value: '', label: '— بدون تفصیلی —' }, ...tags];
  const lines = (edit ? edit.lines : [{}, {}]).map((l) => ({ account: l.account || '', debit: N(l.debit) ? S(l.debit) : '', credit: N(l.credit) ? S(l.credit) : '', detail: l.detail || '', cc: l.cost_center != null ? S(l.cost_center) : '' }));
  const tbody = h('tbody'), totals = h('div', { class: 'acc2-vtot', role: 'status', 'aria-live': 'polite' }), save = h('button', { class: 'primary', disabled: true }, edit ? 'ذخیره تغییرات' : 'ثبت سند');
  const tot = () => { const d = lines.reduce((s, l) => s + N(digits(l.debit)), 0), c = lines.reduce((s, l) => s + N(digits(l.credit)), 0); return { d, c, diff: d - c }; };
  const valid = () => { const t = tot(); return lines.length >= 2 && t.d > 0 && t.diff === 0 && lines.every((l) => l.account && (N(digits(l.debit)) > 0) !== (N(digits(l.credit)) > 0)); };
  const paintTot = () => {
    const t = tot(); const ok = valid();
    totals.replaceChildren(h('span', {}, 'جمع بدهکار: ', h('b', {}, money(t.d))), h('span', {}, 'جمع بستانکار: ', h('b', {}, money(t.c))),
      h('span', { class: t.diff === 0 ? 'ok-txt' : 'neg' }, t.diff === 0 ? (t.d > 0 ? 'متوازن ✓' : 'مبلغی وارد نشده') : 'اختلاف: ' + money(Math.abs(t.diff)) + (t.diff > 0 ? ' (بدهکار بیشتر)' : ' (بستانکار بیشتر)')));
    save.disabled = !ok; save.title = ok ? '' : 'سند باید متوازن باشد: هر ردیف فقط یک طرف و حداقل دو ردیف';
  };
  const drawRows = () => {
    tbody.replaceChildren(...lines.map((l, i) => {
      const dI = amountInput('d' + i, '', l.debit, { aria: `بدهکار ردیف ${fa(i + 1)}` }), cI = amountInput('c' + i, '', l.credit, { aria: `بستانکار ردیف ${fa(i + 1)}` });
      dI.addEventListener('input', () => { l.debit = dI.value; if (digits(dI.value)) { l.credit = ''; cI.value = ''; } paintTot(); });
      cI.addEventListener('input', () => { l.credit = cI.value; if (digits(cI.value)) { l.debit = ''; dI.value = ''; } paintTot(); });
      return h('tr', {}, h('td', {}, fa(i + 1)),
        h('td', { class: 'acc2-c-acc' }, dropdown({ options: accs, value: l.account, placeholder: 'انتخاب حساب معین…', onPick: (v) => { l.account = v; paintTot(); } })),
        h('td', { class: 'acc2-c-det' }, dropdown({ options: tagOpts, value: l.detail, placeholder: '— بدون تفصیلی —', onPick: (v) => { l.detail = v; } })),
        h('td', {}, dropdown({ options: ccOpts, value: l.cc, search: false, placeholder: '— بدون مرکز —', onPick: (v) => { l.cc = v; } })),
        h('td', {}, dI), h('td', {}, cI),
        h('td', {}, h('button', { type: 'button', class: 'mini danger', 'aria-label': `حذف ردیف ${fa(i + 1)}`, disabled: lines.length <= 2 || undefined, onclick: () => { lines.splice(i, 1); drawRows(); } }, '✕')));
    })); paintTot();
  };
  let close;
  const f = h('form', { class: 'acc2-vform', onsubmit: gl(async (e) => {
    e.preventDefault(); if (!valid()) return toast('سند متوازن نیست', true);
    const d = formData(e.target);
    const body = { date: d.date, description: d.description, lines: lines.map((l) => ({ account: l.account, ...(N(digits(l.debit)) ? { debit: digits(l.debit) } : { credit: digits(l.credit) }), ...(l.detail ? { detail: l.detail } : {}), ...(l.cc ? { cost_center: Number(l.cc) } : {}) })) };
    if (!d.date) return toast('تاریخ سند را وارد کنید', true);
    if (edit) await A.put('/vouchers/' + edit.id, body); else await A.post('/vouchers', { ...body, status: d.status || 'temporary' });
    close(); toast(edit ? 'سند ویرایش شد' : 'سند ثبت شد'); onDone?.();
  }) },
    h('div', { class: 'acc2-vhead' }, field('date', 'تاریخ سند', { type: 'date', required: true, value: edit?.date || todayIso() }), field('description', 'شرح سند', { required: true, maxlength: 200, value: edit?.description || '' }),
      edit ? null : sel('status', 'وضعیت', [['temporary', 'موقت (قابل ویرایش)'], ['permanent', 'دائم']], 'temporary')),
    h('div', { class: 'acc2-tw' }, h('table', { class: 'acc2-tbl acc2-lines' }, h('thead', {}, h('tr', {}, ['#', 'حساب معین', 'تفصیلی شناور', 'مرکز هزینه', 'بدهکار', 'بستانکار', ''].map((t) => h('th', { scope: 'col' }, t)))), tbody)),
    h('div', { class: 'row-actions' }, btn('+ افزودن ردیف', async () => { lines.push({ account: '', debit: '', credit: '', detail: '', cc: '' }); drawRows(); }, 'mini'),
      btn('تراز خودکار ردیف آخر', async () => { const t = tot(), l = lines[lines.length - 1]; if (!t.diff) return; const cur = N(digits(l.debit)) - N(digits(l.credit)), nd = cur - t.diff; l.debit = nd > 0 ? fa(nd) : ''; l.credit = nd < 0 ? fa(-nd) : ''; drawRows(); }, 'mini')),
    totals, h('div', { class: 'row-actions end' }, save, h('button', { type: 'button', onclick: () => close() }, 'انصراف')));
  drawRows();
  close = modal(edit ? `ویرایش سند موقت شماره ${fa(edit.number ?? edit.id)}` : 'سند حسابداری جدید', f);
}

// ---------- operations: expense / payment / receipt / transfer / petty ----------
async function opModal(kind, onDone) {
  const [tre, sup, cus] = await Promise.all([treasuryList(), suppliers(), customers()]);
  const act = tre.filter((t) => t.active);
  const treSel = (name, label, getKind) => { const s = h('select', { name }); const fill = () => { const k = getKind(); s.replaceChildren(h('option', { value: '' }, '— پیش‌فرض (بدون انتخاب حساب) —'), ...act.filter((t) => t.kind === k).map((t) => h('option', { value: t.id }, t.name))); }; fill(); return { el: h('label', {}, label, s), fill, s }; };
  let close; const post = (url, body, msg) => gl(async (e) => { e.preventDefault(); await A.post(url, body(formData(e.target))); close(); toast(msg); onDone?.(); });
  const tid = (d) => (d.tid ? { treasury_id: Number(d.tid) } : {});
  if (kind === 'expense') {
    const accs = await accOpts((a) => a.code[0] === '6'); let paid = 'cash';
    const ts = treSel('tid', 'حساب بانک/صندوق', () => paid), pw = h('select', { name: 'p', onchange: (e) => { paid = e.target.value; ts.fill(); ts.s.disabled = paid === 'credit'; } }, h('option', { value: 'cash' }, 'نقدی (صندوق)'), h('option', { value: 'bank' }, 'بانک / کارتخوان'), h('option', { value: 'credit' }, 'نسیه (بدهی)'));
    let acc = ''; const f = h('form', { class: 'stack', onsubmit: (e) => { if (!acc) { e.preventDefault(); return toast('سرفصل هزینه را انتخاب کنید', true); } return post('/expenses', (d) => ({ account: acc, amount_toman: digits(d.a), description: d.d, paid_with: d.p, ...(d.p === 'credit' ? {} : tid(d)) }), 'هزینه ثبت شد')(e); } },
      h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'سرفصل هزینه'), dropdown({ options: accs, placeholder: 'انتخاب سرفصل…', onPick: (v) => { acc = v; } })), amountInput('a', 'مبلغ (تومان)', '', { required: true }), field('d', 'شرح', { required: true, maxlength: 200 }),
      h('label', {}, 'روش پرداخت', pw), ts.el, h('button', { class: 'primary' }, 'ثبت هزینه'));
    close = modal('ثبت هزینه', f);
  } else if (kind === 'payment') {
    let from = 'bank'; const ts = treSel('tid', 'حساب بانک/صندوق', () => from);
    const f = h('form', { class: 'stack', onsubmit: post('/payments', (d) => ({ supplier_id: Number(d.s), amount_toman: digits(d.a), from: d.f, ...tid(d) }), 'پرداخت ثبت شد') },
      h('label', {}, 'تأمین‌کننده', h('select', { name: 's', required: true }, sup.map((s) => h('option', { value: s.id }, s.name)))), amountInput('a', 'مبلغ (تومان)', '', { required: true }),
      h('label', {}, 'پرداخت از', h('select', { name: 'f', onchange: (e) => { from = e.target.value; ts.fill(); } }, h('option', { value: 'bank' }, 'بانک'), h('option', { value: 'cash' }, 'صندوق'))), ts.el, h('button', { class: 'primary', disabled: !sup.length || undefined }, 'ثبت پرداخت'));
    close = modal('پرداخت به تأمین‌کننده', sup.length ? null : h('p', { class: 'muted' }, 'تأمین‌کننده‌ای تعریف نشده است (از بخش انبار).'), f);
  } else if (kind === 'receipt') {
    let to = 'bank'; const ts = treSel('tid', 'حساب بانک/صندوق', () => to);
    const f = h('form', { class: 'stack', onsubmit: post('/receipts', (d) => ({ customer_id: Number(d.c), amount_toman: digits(d.a), to: d.t, ...tid(d) }), 'دریافت ثبت شد') },
      h('label', {}, 'مشتری', h('select', { name: 'c', required: true }, (cus || []).map((c) => h('option', { value: c.id }, `${c.name} — ${toPref(c.mobile || '')}`)))), amountInput('a', 'مبلغ (تومان)', '', { required: true }),
      h('label', {}, 'واریز به', h('select', { name: 't', onchange: (e) => { to = e.target.value; ts.fill(); } }, h('option', { value: 'bank' }, 'بانک / کارتخوان'), h('option', { value: 'cash' }, 'صندوق'))), ts.el, h('button', { class: 'primary', disabled: !(cus || []).length || undefined }, 'ثبت دریافت'));
    close = modal('دریافت از مشتری', (cus || []).length ? null : h('p', { class: 'muted' }, 'مشتری‌ای ثبت نشده است (باشگاه مشتریان).'), f);
  } else if (kind === 'transfer') {
    const o = act.map((t) => [t.id, `${t.name} (${t.kind === 'bank' ? 'بانک' : 'صندوق'})`]);
    const f = h('form', { class: 'stack', onsubmit: (e) => { const d = formData(e.target); if (d.from_id === d.to_id) { e.preventDefault(); return toast(ERR.same_account, true); } return post('/treasury/transfer', (d2) => ({ from_id: Number(d2.from_id), to_id: Number(d2.to_id), amount_toman: digits(d2.a), date: d2.date || undefined, description: d2.d || undefined }), 'انتقال ثبت شد')(e); } },
      sel('from_id', 'از حساب', o, ''), sel('to_id', 'به حساب', o.slice().reverse(), ''), amountInput('a', 'مبلغ (تومان)', '', { required: true }), field('date', 'تاریخ', { type: 'date', value: todayIso(), required: true }), field('d', 'شرح (اختیاری)', { maxlength: 200 }),
      h('button', { class: 'primary', disabled: act.length < 2 || undefined }, 'ثبت انتقال'));
    close = modal('انتقال وجه بین حساب‌ها', act.length < 2 ? h('p', { class: 'muted' }, 'حداقل دو حساب فعال لازم است.') : null, f);
  } else if (kind === 'petty') {
    const cash = act.filter((t) => t.kind === 'cash'), accs = await accOpts((a) => a.code[0] === '6'); const rows = [{ account: '', amount: '', description: '' }];
    const tb = h('tbody'), totEl = h('b', {}), draw = () => { tb.replaceChildren(...rows.map((r, i) => { const a = amountInput('pa' + i, '', r.amount, { aria: `مبلغ ردیف ${fa(i + 1)}` }); a.addEventListener('input', () => { r.amount = a.value; upd(); });
      return h('tr', {}, h('td', { class: 'acc2-c-acc' }, dropdown({ options: accs, value: r.account, placeholder: 'سرفصل هزینه…', onPick: (v) => { r.account = v; } })), h('td', {}, a), h('td', {}, h('input', { 'aria-label': 'شرح', maxlength: 120, value: r.description, oninput: (e) => { r.description = e.target.value; } })), h('td', {}, h('button', { type: 'button', class: 'mini danger', 'aria-label': 'حذف ردیف', disabled: rows.length < 2 || undefined, onclick: () => { rows.splice(i, 1); draw(); } }, '✕'))); })); upd(); };
    const upd = () => { totEl.textContent = money(rows.reduce((s, r) => s + N(digits(r.amount)), 0)); };
    const f = h('form', { class: 'stack', onsubmit: (e) => { if (rows.some((r) => !r.account || !N(digits(r.amount)))) { e.preventDefault(); return toast('همه ردیف‌ها باید سرفصل و مبلغ داشته باشند', true); }
      return post('/treasury/petty/settle', (d) => ({ treasury_id: Number(d.tid), date: d.date, description: d.d || undefined, lines: rows.map((r) => ({ account: r.account, amount_toman: digits(r.amount), description: r.description || undefined })) }), 'تسویه تنخواه ثبت شد')(e); } },
      sel('tid', 'صندوق / تنخواه', cash.map((t) => [t.id, t.name]), ''), field('date', 'تاریخ', { type: 'date', value: todayIso(), required: true }), field('d', 'شرح (اختیاری)', { maxlength: 200 }),
      h('div', { class: 'acc2-tw' }, h('table', { class: 'acc2-tbl' }, h('thead', {}, h('tr', {}, ['سرفصل هزینه', 'مبلغ', 'شرح', ''].map((t) => h('th', {}, t)))), tb)),
      btn('+ ردیف', async () => { rows.push({ account: '', amount: '', description: '' }); draw(); }, 'mini'), h('p', {}, 'جمع: ', totEl), h('button', { class: 'primary', disabled: !cash.length || undefined }, 'ثبت تسویه'));
    draw(); close = modal('تسویه تنخواه', cash.length ? null : h('p', { class: 'muted' }, 'ابتدا یک صندوق (نقدی) در «حساب‌های بانک و صندوق» بسازید.'), f);
  }
}

// ---------- TAB: dashboard ----------
PAGES.dash = async (host) => {
  const st = fst('dash');
  host.replaceChildren(filtered(st, {}, async () => {
    const [d, r] = await Promise.all([A.get('/reports/dashboard' + qs({ from: st.from, to: st.to })), A.get('/reports/ratios' + qs({ from: st.from, to: st.to }))]);
    const go = (tab, sub) => () => { if (sub) ST.sub[tab] = sub; setTab(tab); };
    const mx = Math.max(1, ...d.monthly.flatMap((m) => [N(m.sales), N(m.expenses), Math.abs(N(m.profit))]));
    const mname = (m) => new Intl.DateTimeFormat(_loc(), { month: 'short' }).format(new Date(m + '-15T12:00:00'));
    const chart = h('div', { class: 'acc2-chart', role: 'img', 'aria-label': 'نمودار فروش، هزینه و سود ۱۲ ماه' }, d.monthly.map((m) => h('div', { class: 'acc2-mcol', title: `${mname(m.month)} — فروش ${money(m.sales)} | هزینه ${money(m.expenses)} | سود ${money(m.profit)}` },
      h('div', { class: 'acc2-bars' }, h('i', { class: 'b1', style: `height:${(N(m.sales) / mx) * 100}%` }), h('i', { class: 'b2', style: `height:${(N(m.expenses) / mx) * 100}%` }), h('i', { class: 'b3' + (N(m.profit) < 0 ? ' neg' : ''), style: `height:${(Math.abs(N(m.profit)) / mx) * 100}%` })), h('small', {}, mname(m.month)))));
    const rt = (v, suf = '') => (v == null ? '—' : fa(v) + suf);
    return [
      h('div', { class: 'acc-metrics-grid' },
        kpi('موجودی صندوق', moneyN(d.cash), '#00a37f', go('treasury', 'accounts')), kpi('موجودی بانک', moneyN(d.bank), '#0984e3', go('treasury', 'accounts')), kpi('مطالبات', moneyN(d.receivable), '#e67e22', go('parties', 'aging')), kpi('بدهی به تأمین‌کنندگان', moneyN(d.payable), '#d63031', go('parties', 'aging')),
        kpi('موجودی انبار', moneyN(d.inventory), '#8e44ad'), kpi('فروش دوره', moneyN(d.sales), '#0984e3', go('statements', 'is')), kpi('هزینه‌ها', moneyN(d.expenses), '#e17055'), kpi('سود (زیان) خالص', moneyN(d.net_profit), '#6c5ce7', go('statements', 'is')),
        kpi('چک‌های سررسید گذشته', fa(d.cheques_overdue), '#d63031', go('treasury', 'cheques')), kpi('چک‌های ۷ روز آینده', fa(d.cheques_upcoming), '#e67e22', go('treasury', 'cheques')),
        kpi('اسناد موقت', fa(d.temporary_vouchers), '#6c5ce7', go('vouchers')), d.vat_payable != null ? kpi('مالیات ارزش افزوده پرداختنی', moneyN(d.vat_payable), '#d63031', go('tax')) : null, d.payroll_payable != null ? kpi('حقوق و بیمه پرداختنی', moneyN(d.payroll_payable), '#00b894', go('payroll')) : null),
      d.temporary_vouchers > 0 ? note('warn', `${fa(d.temporary_vouchers)} سند موقت هنوز دائم نشده است.`) : null,
      d.cheques_overdue > 0 ? note('bad', `${fa(d.cheques_overdue)} چک سررسید گذشته و وصول‌نشده دارید.`) : null,
      h('section', { class: 'table-card-wrap' }, h('h4', {}, 'فروش، هزینه و سود ۱۲ ماه منتهی به پایان بازه'),
        h('div', { class: 'acc2-legend' }, h('span', {}, h('i', { class: 'b1' }), 'فروش'), h('span', {}, h('i', { class: 'b2' }), 'هزینه'), h('span', {}, h('i', { class: 'b3' }), 'سود'), h('span', {}, h('i', { class: 'b3 neg' }), 'زیان')), chart),
      h('div', { class: 'acc2-two' },
        report({ title: 'پنج هزینه برتر', cols: [C('حساب', (x) => `${toPref(x.code)} ${x.name}`), CN('مبلغ', (x) => x.amount)], rows: d.top_expenses, empty: 'هزینه‌ای ثبت نشده است.' }),
        report({ title: 'نسبت‌های مالی', cols: [C('شاخص', (x) => x[0]), C('مقدار', (x) => x[1])], noCsv: false, rows: [
          ['نسبت جاری', rt(r.current_ratio)], ['نسبت آنی', rt(r.quick_ratio)], ['حاشیه سود ناخالص', rt(r.gross_margin_pct, '٪')], ['حاشیه سود خالص', rt(r.net_margin_pct, '٪')], ['نسبت هزینه به فروش', rt(r.expense_ratio_pct, '٪')], ['سهم بهای تمام‌شده', rt(r.cogs_pct, '٪')], ['روزهای وصول مطالبات', rt(r.receivable_days)], ['روزهای پرداخت بدهی', rt(r.payable_days)]] })),
    ];
  }));
};

// ---------- TAB: vouchers ----------
PAGES.vouchers = async (host) => {
  const q = ST.vq; const w = WRITER();
  const accs = await accOpts();
  const results = h('div', { class: 'acc2-content' });
  const run = () => load(results, async () => {
    const r = await A.get('/vouchers/search' + qs({ from: q.from, to: q.to, number: q.number, q: q.q, min: q.min, max: q.max, source: q.source, status: q.status, account: q.account, page: q.page, size: q.size }));
    const rows = r.rows;
    const tableEl = report({ title: 'فهرست اسناد حسابداری', sub: `${fa(r.total)} سند`, rows, empty: 'سندی با این فیلترها پیدا نشد.',
      cols: [C('شماره', (x) => fa(x.number ?? x.id), { cls: 'acc2-n', csv: (x) => x.number ?? x.id }), CD('تاریخ', (x) => x.date), C('شرح', (x) => h('button', { type: 'button', class: 'linkbtn', onclick: guard(() => voucherModal(x.id, run)) }, x.description || '(بدون شرح)'), { csv: (x) => x.description }),
        C('منبع', (x) => srcChip(x.source), { csv: (x) => SRC[x.source] || x.source }), C('وضعیت', (x) => h('span', {}, stPill(x.status), x.reversed_by ? h('span', { class: 'pill bad' }, 'ابطال‌شده') : null), { csv: (x) => (x.status === 'temporary' ? 'موقت' : 'دائم') + (x.reversed_by ? ' (ابطال‌شده)' : '') }),
        { h: 'مبلغ', cls: 'acc2-n', f: (x) => moneyN(x.total_debit), csv: (x) => x.total_debit }, C('', (x) => btn('نمایش', () => voucherModal(x.id, run), 'mini'), { csv: () => '' })] });
    return [tableEl, r.total > q.size || q.page > 1 ? pager(q, r.total, run) : null];
  });
  const fi = (k) => ({ name: k, value: q[k] || '' });
  const form = h('form', { class: 'acc2-filters acc2-vsearch', onsubmit: (e) => { e.preventDefault(); const d = formData(e.target);
    if (d.from && d.to && d.from > d.to) return toast('بازه تاریخ نامعتبر است', true);
    for (const k of ['from', 'to', 'q', 'source', 'status']) q[k] = d[k] || ''; for (const k of ['number', 'min', 'max']) q[k] = digits(d[k] || ''); q.page = 1; run(); },
    onreset: () => setTimeout(() => { Object.assign(q, { from: '', to: '', number: '', q: '', min: '', max: '', source: '', status: '', account: '', page: 1 }); PAGES.vouchers(host); }) },
  field('from', 'از تاریخ', { type: 'date', value: q.from || '' }), field('to', 'تا تاریخ', { type: 'date', value: q.to || '' }), numField('number', 'شماره سند', { value: q.number || '' }), field('q', 'شرح شامل', { maxlength: 100, value: q.q || '' }),
  numField('min', 'مبلغ از', { value: q.min || '' }), numField('max', 'مبلغ تا', { value: q.max || '' }),
  sel('source', 'منبع', [['', 'همه'], ...Object.entries(SRC)], q.source), sel('status', 'وضعیت', [['', 'همه'], ['temporary', 'موقت'], ['permanent', 'دائم']], q.status),
  h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'حساب معین'), dropdown({ options: [{ value: '', label: '— همه حساب‌ها —' }, ...accs], value: q.account || '', placeholder: '— همه حساب‌ها —', onPick: (v) => { q.account = v; } })),
  h('div', { class: 'row-actions' }, h('button', { class: 'primary' }, 'جستجو'), h('button', { type: 'reset' }, 'پاک کردن')));
  const bulk = () => { let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); if (!d.from || !d.to || d.from > d.to) return toast('بازه تاریخ نامعتبر است', true);
    if (!confirm(`همه اسناد موقت از ${fd(d.from)} تا ${fd(d.to)} دائم می‌شوند و دیگر قابل ویرایش یا حذف نیستند. ادامه می‌دهید؟`)) return;
    const r = await A.post('/vouchers/finalize', { from: d.from, to: d.to }); close(); toast(`${fa(r.count)} سند دائم شد`); run(); }) },
    field('from', 'از تاریخ', { type: 'date', required: true, value: yearStart() }), field('to', 'تا تاریخ', { type: 'date', required: true, value: todayIso() }), h('button', { class: 'primary' }, 'تبدیل موقت به دائم')); close = modal('تبدیل گروهی اسناد موقت به دائم', f); };
  host.replaceChildren(
    w ? h('div', { class: 'acc-ops-strip' },
      h('button', { type: 'button', class: 'acc-op-card tone-vouch', onclick: guard(() => voucherForm(null, run)) }, h('b', {}, '+ سند جدید'), h('small', {}, 'سند دستی با تراز زنده')),
      h('button', { type: 'button', class: 'acc-op-card tone-exp', onclick: guard(() => opModal('expense', run)) }, h('b', {}, '+ ثبت هزینه'), h('small', {}, 'اجاره، قبوض، ملزومات')),
      h('button', { type: 'button', class: 'acc-op-card tone-pay', onclick: guard(() => opModal('payment', run)) }, h('b', {}, '− پرداخت به تأمین‌کننده'), h('small', {}, 'تسویه فاکتور خرید')),
      h('button', { type: 'button', class: 'acc-op-card tone-rec', onclick: guard(() => opModal('receipt', run)) }, h('b', {}, '+ دریافت از مشتری'), h('small', {}, 'وصول مطالبات')),
      h('button', { type: 'button', class: 'acc-op-card tone-net', onclick: bulk }, h('b', {}, 'تبدیل موقت به دائم'), h('small', {}, 'گروهی، بر اساس بازه تاریخ'))) : null,
    h('details', { class: 'acc2-fold', open: true }, h('summary', {}, 'جستجوی اسناد'), form), results);
  run();
};

// ---------- TAB: review & books ----------
PAGES.review = async (host) => withSubs(host, 'review', [['drill', 'مرور حساب'], ['journal', 'دفتر روزنامه'], ['kol', 'دفتر کل'], ['moein', 'دفتر معین'], ['detail', 'دفتر تفصیلی']], (k) => {
  const el = h('div');
  if (k === 'drill') drillView(el); else if (k === 'journal') journalView(el); else if (k === 'kol') kolBook(el); else if (k === 'moein') moeinBook(el); else detailBook(el);
  return el;
});
const nbal = (d, c, nature) => (nature === 'credit' ? N(c) - N(d) : N(d) - N(c));
function ledgerReport(title, sub, data, opts = {}) {
  const opening = data.opening_balance;
  return report({ title, sub, rows: data.lines, empty: 'گردشی در این بازه نیست.',
    extra: h('p', { class: 'muted' }, 'مانده ابتدای دوره: ', h('b', {}, money(opening))),
    cols: [C('سند', (l) => h('button', { type: 'button', class: 'linkbtn', onclick: guard(() => voucherModal(l.voucher)) }, '#' + fa(l.number ?? l.voucher)), { csv: (l) => l.number ?? l.voucher }), CD('تاریخ', (l) => l.date), C('شرح', (l) => l.description || ''),
      ...(opts.account ? [C('حساب', (l) => (l.account ? toPref(l.account) : ''))] : []), CN('بدهکار', (l) => (N(l.debit) ? l.debit : '')), CN('بستانکار', (l) => (N(l.credit) ? l.credit : '')), CN('مانده', (l) => l.balance)],
    foot: data.closing_balance != null ? [...Array(opts.account ? 6 : 5).fill(''), data.closing_balance].map((x, i, a) => (i === 2 ? 'مانده پایان' : x)) : null });
}
function drillView(el) {
  const st = fst('drill'), path = ST.drill || (ST.drill = []);
  const body = h('div', { class: 'acc2-content' });
  const draw = () => load(body, async () => {
    const cur = path[path.length - 1];
    const crumbs = h('nav', { class: 'acc2-crumbs', 'aria-label': 'مسیر' }, h('button', { type: 'button', class: 'linkbtn', onclick: () => { path.length = 0; draw(); } }, 'گروه‌ها'),
      path.flatMap((p, i) => [h('span', { 'aria-hidden': 'true' }, ' ‹ '), h('button', { type: 'button', class: 'linkbtn', onclick: () => { path.length = i + 1; draw(); } }, p.name)]));
    const sub = `${fd(st.from)} تا ${fd(st.to)}`;
    if (cur?.kind === 'ledger') { const d = await A.get('/reports/ledger/' + cur.code + qs({ from: st.from, to: st.to }));
      return [crumbs, ledgerReport(`دفتر معین — ${d.account.name}`, sub, { ...d, closing_balance: d.lines.length ? d.lines[d.lines.length - 1].balance : d.opening_balance })]; }
    if (cur?.kind === 'detail') { const d = await A.get('/reports/detail-ledger' + qs({ detail: cur.code, account: cur.acc, from: st.from, to: st.to })); return [crumbs, ledgerReport(d.title, sub, d)]; }
    const level = path.length; // 0 groups, 1 kol of group, 2 moein of kol, 3 details of moein
    const r = await A.get('/reports/account-review' + qs({ level, code: cur?.code, from: st.from, to: st.to }));
    const titles = ['گروه‌های حساب', 'حساب‌های کل', 'حساب‌های معین', 'تفصیلی‌ها'];
    const open = (x) => { path.push(level === 3 ? { kind: 'detail', code: x.code, name: x.name, acc: cur.code } : level === 2 && !x.has_children ? { kind: 'ledger', code: x.code, name: x.name } : { kind: ['group', 'kol', 'moein'][level], code: x.code, name: x.name }); draw(); };
    return [crumbs, report({ title: titles[level], sub, rows: r.rows, empty: 'حساب دارای گردش در این بازه نیست.', rowCls: () => 'acc2-click',
      extra: level === 3 ? subBtns(btn('دفتر کامل این حساب معین', async () => { path.push({ kind: 'ledger', code: cur.code, name: 'دفتر ' + cur.name }); draw(); }, 'mini')) : null,
      cols: [C('کد', (x) => h('button', { type: 'button', class: 'linkbtn', onclick: () => open(x) }, x.code && !x.code.includes(':') ? toPref(x.code) : x.code || '—'), { csv: (x) => x.code }), C('عنوان', (x) => x.name), C('ماهیت', (x) => h('i', { class: 'nat nat-' + x.nature }, x.nature === 'debit' ? 'بدهکار' : 'بستانکار'), { csv: (x) => (x.nature === 'debit' ? 'بدهکار' : 'بستانکار') }),
        CN('گردش بدهکار', (x) => x.debit), CN('گردش بستانکار', (x) => x.credit), CN('مانده بدهکار', (x) => x.balance_debit), CN('مانده بستانکار', (x) => x.balance_credit)] })];
  });
  el.append(rangeForm(st, draw), body, h('p', { class: 'muted' }, 'روی کد حساب کلیک کنید تا یک سطح پایین‌تر بروید؛ در آخرین سطح ریز اسناد دیده می‌شود و با کلیک روی شماره سند، خود سند باز می‌شود.'));
  draw();
}
function journalView(el) {
  const st = fst('journal');
  el.append(filtered(st, {}, async () => {
    const [vs, nm] = [await A.get('/reports/journal' + qs({ from: st.from, to: st.to })), await names()];
    const rows = vs.flatMap((v) => v.lines.map((l, i) => ({ v, l, first: i === 0 })));
    return report({ title: 'دفتر روزنامه', sub: `${fd(st.from)} تا ${fd(st.to)} — ${fa(vs.length)} سند`, rows, empty: 'سندی در این بازه نیست.', rowCls: (r) => (r.first ? 'acc2-first' : ''),
      cols: [C('شماره سند', (r) => (r.first ? h('button', { type: 'button', class: 'linkbtn', onclick: guard(() => voucherModal(r.v.id)) }, '#' + fa(r.v.number ?? r.v.id)) : ''), { csv: (r) => r.v.number ?? r.v.id }), C('تاریخ', (r) => (r.first ? fd(r.v.date) : ''), { csv: (r) => fd(r.v.date) }), C('شرح سند', (r) => (r.first ? r.v.description : ''), { csv: (r) => r.v.description }),
        C('حساب', (r) => `${toPref(r.l.account)} ${r.l.account_name}`), C('تفصیلی', (r) => (r.l.detail ? nm[r.l.detail] || r.l.detail : '')), CN('بدهکار', (r) => (N(r.l.debit) ? r.l.debit : '')), CN('بستانکار', (r) => (N(r.l.credit) ? r.l.credit : ''))],
      foot: ['', '', '', '', 'جمع', S(rows.reduce((s, r) => s + N(r.l.debit), 0)), S(rows.reduce((s, r) => s + N(r.l.credit), 0))] });
  }));
}
function kolBook(el) {
  const st = fst('kol'); let code = ST.kolCode || '', grp = ST.kolGroup || '';
  const holder = h('div');
  accounts().then((accs) => {
    const opts = accs.filter((a) => a.level <= 2).map((a) => ({ value: a.code, label: `${toPref(a.code)} — ${a.name}`, meta: a.level === 1 ? 'گروه' : 'کل' }));
    const draw = () => { holder.replaceChildren(h('div', { class: 'acc2-content' })); if (!code) return holder.firstChild.replaceChildren(h('p', { class: 'muted' }, 'یک حساب کل (یا گروه) را انتخاب کنید.'));
      load(holder.firstChild, async () => { const path = '/reports/ledger-kol/' + code + qs({ from: st.from, to: st.to, group: grp });
        const d = await A.get(path), nm = d.account.name;
        if (grp === 'month') return report({ title: `دفتر کل ماهانه — ${nm}`, sub: `${fd(st.from)} تا ${fd(st.to)}`, rows: d.rows, extra: h('p', { class: 'muted' }, 'مانده ابتدای دوره: ', h('b', {}, money(d.opening_balance))), empty: 'گردشی نیست.',
          cols: [C('ماه', (r) => new Intl.DateTimeFormat(_loc(), { year: 'numeric', month: 'long' }).format(new Date(r.month + '-15T12:00:00')), { csv: (r) => r.month }), CN('بدهکار', (r) => r.debit), CN('بستانکار', (r) => r.credit), CN('مانده', (r) => r.balance)] });
        return ledgerReport(`دفتر کل — ${nm}`, `${fd(st.from)} تا ${fd(st.to)}`, d, { account: true }); }); };
    const f = rangeForm(st, draw, { extra: [h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'حساب کل / گروه'), dropdown({ options: opts, value: code, placeholder: 'انتخاب حساب…', onPick: (v) => { code = ST.kolCode = v; draw(); } })), sel('grp', 'نمایش', [['', 'روزانه (ریز)'], ['month', 'ماهانه (خلاصه)']], grp)], read: (d) => { grp = ST.kolGroup = d.grp || ''; } });
    el.append(f, holder); draw();
  });
}
function moeinBook(el) {
  const st = fst('moein'); let code = ST.moeinCode || '';
  const holder = h('div', { class: 'acc2-content' });
  accOpts().then((opts) => {
    const draw = () => { if (!code) return holder.replaceChildren(h('p', { class: 'muted' }, 'یک حساب معین را انتخاب کنید.'));
      load(holder, async () => { const d = await A.get('/reports/ledger/' + code + qs({ from: st.from, to: st.to })); return ledgerReport(`دفتر معین — ${toPref(d.account.code)} ${d.account.name}`, `${fd(st.from)} تا ${fd(st.to)}`, { ...d, closing_balance: d.lines.length ? d.lines[d.lines.length - 1].balance : d.opening_balance }, {}); }); };
    el.append(rangeForm(st, draw, { extra: h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'حساب معین'), dropdown({ options: opts, value: code, placeholder: 'انتخاب حساب…', onPick: (v) => { code = ST.moeinCode = v; draw(); } })) }), holder); draw();
  });
}
function detailBook(el) {
  const st = fst('detailbook'); let tag = ST.detailTag || '', acc = ST.detailAcc || '';
  const holder = h('div', { class: 'acc2-content' });
  Promise.all([tagOptions(), accOpts()]).then(([tags, accs]) => {
    const draw = () => { if (!tag) return holder.replaceChildren(h('p', { class: 'muted' }, 'یک تفصیلی (طرف‌حساب، بانک، صندوق، …) را انتخاب کنید.'));
      load(holder, async () => { const d = await A.get('/reports/detail-ledger' + qs({ detail: tag, account: acc, from: st.from, to: st.to })); return ledgerReport(d.title, `${fd(st.from)} تا ${fd(st.to)}`, d, { account: !acc }); }); };
    el.append(rangeForm(st, draw, { extra: [h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'تفصیلی'), dropdown({ options: tags, value: tag, placeholder: 'انتخاب تفصیلی…', onPick: (v) => { tag = ST.detailTag = v; draw(); } })),
      h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'محدود به حساب معین (اختیاری)'), dropdown({ options: [{ value: '', label: '— همه حساب‌ها —' }, ...accs], value: acc, placeholder: '— همه حساب‌ها —', onPick: (v) => { acc = ST.detailAcc = v; draw(); } }))] }), holder); draw();
  });
}

// ---------- TAB: trial balance ----------
PAGES.trial = async (host) => {
  const st = fst('tb'); const o = ST.tb || (ST.tb = { cols: 8, level: 3, account: '' });
  const holder = h('div', { class: 'acc2-content' }); const accs = await accOpts();
  const COLSETS = { 2: [['turnover_debit', 'گردش بدهکار'], ['turnover_credit', 'گردش بستانکار']],
    4: [['turnover_debit', 'گردش بدهکار'], ['turnover_credit', 'گردش بستانکار'], ['closing_debit', 'مانده بدهکار'], ['closing_credit', 'مانده بستانکار']],
    6: [['opening_debit', 'ابتدا بدهکار'], ['opening_credit', 'ابتدا بستانکار'], ['turnover_debit', 'گردش بدهکار'], ['turnover_credit', 'گردش بستانکار'], ['closing_debit', 'مانده بدهکار'], ['closing_credit', 'مانده بستانکار']],
    8: [['opening_debit', 'ابتدا بدهکار'], ['opening_credit', 'ابتدا بستانکار'], ['turnover_debit', 'گردش بدهکار'], ['turnover_credit', 'گردش بستانکار'], ['balance_debit', 'گردش خالص بدهکار'], ['balance_credit', 'گردش خالص بستانکار'], ['closing_debit', 'مانده بدهکار'], ['closing_credit', 'مانده بستانکار']] };
  const draw = () => {
    if (o.level === 4 && !o.account) return holder.replaceChildren(note('warn', 'برای سطح «تفصیلی»، حساب معین را انتخاب کنید.'));
    load(holder, async () => {
      const t = await A.get('/reports/trial-balance' + qs({ from: st.from, to: st.to, level: o.level, account: o.level === 4 ? o.account : '' }));
      const cs = COLSETS[o.cols], LV = { 1: 'گروه', 2: 'کل', 3: 'معین', 4: 'تفصیلی' };
      const cols = [C('کد', (r) => (o.level === 4 ? '' : toPref(r.code)), { csv: (r) => r.code }), C('عنوان', (r) => (o.level === 3 ? h('button', { type: 'button', class: 'linkbtn', onclick: () => { ST.moeinCode = r.code; ST.sub.review = 'moein'; setTab('review'); } }, r.name) : r.name), { csv: (r) => r.name }), ...cs.map(([k, l]) => CN(l, (r) => (N(r[k]) ? r[k] : '')))];
      return [o.level === 4 ? note('ok', 'سطح تفصیلی فقط یک حساب معین را نشان می‌دهد؛ توازن کل در سطوح گروه/کل/معین بررسی می‌شود.') : h('div', { class: 'acc2-bal ' + (t.balanced ? 'ok' : 'bad'), role: 'status' }, t.balanced ? '✓ تراز متوازن است' : '⚠ تراز نامتوازن است — اسناد را بررسی کنید'),
        report({ title: `تراز آزمایشی ${fa(o.cols)} ستونی — سطح ${LV[o.level]}`, sub: `${fd(st.from)} تا ${fd(st.to)}`, rows: t.rows, cols, empty: 'حسابی با گردش یا مانده در این بازه نیست.', foot: ['', 'جمع', ...cs.map(([k]) => t.totals[k])] })];
    });
  };
  host.replaceChildren(rangeForm(st, draw, { read: (d) => { o.cols = Number(d.cols); o.level = Number(d.level); }, extra: [
    sel('cols', 'تعداد ستون', [[2, '۲ ستونی (گردش)'], [4, '۴ ستونی (گردش + مانده)'], [6, '۶ ستونی (ابتدا + گردش + مانده)'], [8, '۸ ستونی (کامل)']], o.cols), sel('level', 'سطح', [[1, 'گروه'], [2, 'کل'], [3, 'معین'], [4, 'تفصیلی']], o.level),
    h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'حساب معین (فقط سطح تفصیلی)'), dropdown({ options: accs, value: o.account, placeholder: 'انتخاب حساب…', onPick: (v) => { o.account = v; } }))] }), holder);
  draw();
};

// ---------- TAB: financial statements ----------
PAGES.statements = async (host) => withSubs(host, 'stm', [['is', 'سود و زیان'], ['bs', 'ترازنامه'], ['cf', 'جریان وجوه نقد'], ['cmp', 'مقایسه دوره‌ها'], ['ratios', 'نسبت‌های مالی'], ['cc', 'به تفکیک مرکز هزینه']], (k) => {
  const st = fst('stm_' + k), el = h('div');
  if (k === 'is') el.append(filtered(st, {}, async () => {
    const i = await A.get('/reports/income-statement' + qs({ from: st.from, to: st.to }));
    const rows = [['فروش خالص و درآمد عملیاتی', i.net_sales_toman, 1], ['بهای تمام‌شده کالای فروش‌رفته', i.cogs_toman], ['سود ناخالص', i.gross_profit_toman, 1], ['سایر درآمدها', i.other_income_toman], ['هزینه‌های عملیاتی', i.expenses_toman], ['سود (زیان) خالص', i.net_profit_toman, 1]];
    return [h('div', { class: 'acc-metrics-grid' }, kpi('فروش خالص', moneyN(i.net_sales_toman), '#0984e3'), kpi('سود ناخالص', moneyN(i.gross_profit_toman), '#00b894'), kpi('هزینه‌ها', moneyN(i.expenses_toman), '#e17055'), kpi('سود (زیان) خالص', moneyN(i.net_profit_toman), '#6c5ce7')),
      report({ title: 'صورت سود و زیان', sub: `${fd(st.from)} تا ${fd(st.to)}`, rows, rowCls: (r) => (r[2] ? 'acc2-strong' : ''), cols: [C('شرح', (r) => r[0]), { h: 'مبلغ (تومان)', cls: 'acc2-n', f: (r) => moneyN(r[1]), csv: (r) => r[1] }] }),
      report({ title: 'تفکیک هزینه‌ها', sub: `${fd(st.from)} تا ${fd(st.to)}`, rows: i.expense_breakdown, empty: 'هزینه‌ای ثبت نشده است.', cols: [C('حساب', (x) => `${toPref(x.code)} ${x.name}`), CN('مبلغ', (x) => x.amount_toman)] })];
  }));
  else if (k === 'bs') el.append(filtered(st, { toOnly: true }, async () => {
    const b = await A.get('/reports/balance-sheet-detail' + qs({ to: st.to }));
    const rows = b.groups.flatMap((g) => [{ lvl: 1, code: g.code, name: g.name, amt: g.total }, ...g.kols.flatMap((kk) => [{ lvl: 2, code: kk.code, name: kk.name, amt: kk.balance }, ...kk.moein.map((m) => ({ lvl: 3, code: m.code, name: m.name, amt: m.balance }))])]);
    rows.push({ lvl: 2, code: '', name: 'سود (زیان) دوره', amt: b.profit_of_period });
    return [h('div', { class: 'acc2-bal ' + (b.balanced ? 'ok' : 'bad'), role: 'status' }, b.balanced ? '✓ ترازنامه متوازن است (دارایی‌ها = بدهی‌ها + حقوق صاحبان سهام)' : '⚠ ترازنامه نامتوازن است'),
      h('div', { class: 'acc-metrics-grid' }, kpi('جمع دارایی‌ها', moneyN(b.total_assets), '#00a37f'), kpi('جمع بدهی‌ها و حقوق صاحبان سهام', moneyN(b.total_liabilities_equity), '#d63031')),
      report({ title: 'ترازنامه (صورت وضعیت مالی)', sub: 'تا ' + fd(st.to), rows, rowCls: (r) => 'acc2-lv' + r.lvl, cols: [C('کد', (r) => (r.code ? toPref(r.code) : ''), { csv: (r) => r.code }), C('عنوان', (r) => r.name), CN('مبلغ', (r) => r.amt)] })];
  }));
  else if (k === 'cf') el.append(filtered(st, {}, async () => {
    const c = await A.get('/reports/cash-flow' + qs({ from: st.from, to: st.to })), BK = { operating: 'عملیاتی', investing: 'سرمایه‌گذاری', financing: 'تأمین مالی' };
    return [h('div', { class: 'acc-metrics-grid' }, kpi('جریان عملیاتی', moneyN(c.operating_toman), '#00b894'), kpi('جریان سرمایه‌گذاری', moneyN(c.investing_toman), '#0984e3'), kpi('جریان تأمین مالی', moneyN(c.financing_toman), '#8e44ad'), kpi('خالص تغییر نقد', moneyN(c.net_toman), '#6c5ce7')),
      note(c.reconciles ? 'ok' : 'warn', c.reconciles ? 'جمع سه بخش با تغییر واقعی نقد برابر است.' : 'تطبیق برقرار نیست؛ اسناد چندحسابی نقدی را بررسی کنید.'),
      report({ title: 'صورت جریان وجوه نقد (روش مستقیم)', sub: `${fd(st.from)} تا ${fd(st.to)}`, rows: c.rows, empty: 'گردش نقدی نیست.', cols: [C('بخش', (x) => BK[x.bucket] || x.bucket), C('حساب', (x) => `${toPref(x.account)} ${x.name}`), CN('مبلغ', (x) => x.amount_toman)] })];
  }));
  else if (k === 'cmp') el.append(filtered(st, {}, async () => {
    const c = await A.get('/reports/comparative' + qs({ from: st.from, to: st.to })), L = [['net_sales', 'فروش خالص'], ['cogs', 'بهای تمام‌شده'], ['gross', 'سود ناخالص'], ['other_income', 'سایر درآمدها'], ['expenses', 'هزینه‌ها'], ['net', 'سود خالص']];
    return report({ title: 'مقایسه با دوره قبل هم‌طول', sub: `جاری ${fd(c.current.from)} تا ${fd(c.current.to)} — قبلی ${fd(c.previous.from)} تا ${fd(c.previous.to)}`, rows: L,
      cols: [C('شرح', (r) => r[1]), CN('دوره جاری', (r) => c.current[r[0]]), CN('دوره قبل', (r) => c.previous[r[0]]), CN('تغییر', (r) => c.delta[r[0]]), { h: 'درصد تغییر', cls: 'acc2-n', f: (r) => (c.pct[r[0]] == null ? '—' : h('span', { class: c.pct[r[0]] < 0 ? 'neg' : 'ok-txt' }, fa(c.pct[r[0]]) + '٪')), csv: (r) => c.pct[r[0]] ?? '' }] });
  }));
  else if (k === 'ratios') el.append(filtered(st, {}, async () => {
    const r = await A.get('/reports/ratios' + qs({ from: st.from, to: st.to })), t = (v, s = '') => (v == null ? 'نامشخص (مخرج صفر)' : fa(v) + s);
    return report({ title: 'نسبت‌های مالی', sub: `${fd(r.from)} تا ${fd(r.to)}`, rows: [['نسبت جاری', t(r.current_ratio)], ['نسبت آنی', t(r.quick_ratio)], ['حاشیه سود ناخالص', t(r.gross_margin_pct, '٪')], ['حاشیه سود خالص', t(r.net_margin_pct, '٪')], ['نسبت هزینه به فروش', t(r.expense_ratio_pct, '٪')], ['سهم بهای تمام‌شده از فروش', t(r.cogs_pct, '٪')],
      ['روزهای وصول مطالبات', t(r.receivable_days)], ['روزهای پرداخت بدهی', t(r.payable_days)], ['موجودی نقد (تومان)', fa(r.cash_toman)], ['مطالبات (تومان)', fa(r.receivable_toman)], ['بدهی تأمین‌کنندگان (تومان)', fa(r.payable_toman)], ['موجودی انبار (تومان)', fa(r.inventory_toman)]], cols: [C('شاخص', (x) => x[0]), C('مقدار', (x) => x[1])] });
  }));
  else el.append(filtered(st, {}, async () => {
    const r = await A.get('/reports/by-cost-center' + qs({ from: st.from, to: st.to }));
    return report({ title: 'گردش به تفکیک مرکز هزینه', sub: `${fd(st.from)} تا ${fd(st.to)}`, rows: r.rows, empty: 'سندی با مرکز هزینه ثبت نشده است.', cols: [C('مرکز', (x) => x.name), CN('بدهکار', (x) => x.debit), CN('بستانکار', (x) => x.credit), CN('خالص', (x) => x.net), CN('تعداد ردیف', (x) => x.lines)] });
  }));
  return el;
});

// ---------- TAB: treasury ----------
PAGES.treasury = async (host) => withSubs(host, 'tre', [['accounts', 'حساب‌های بانک و صندوق'], ['ops', 'دریافت، پرداخت و انتقال'], ['cheques', 'چک‌ها'], ['recon', 'مغایرت‌گیری بانکی']], (k, redraw) => {
  const w = WRITER(), el = h('div');
  if (k === 'accounts') return (async () => {
    const [s] = await Promise.all([A.get('/treasury/summary')]);
    const addF = () => { let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); await A.post('/treasury/accounts', { kind: d.kind, name: d.name, bank: d.bank || undefined, number: d.number || undefined }); close(); toast('حساب ثبت شد'); redraw(); }) },
      sel('kind', 'نوع', [['bank', 'حساب بانکی'], ['cash', 'صندوق / تنخواه']], 'bank'), field('name', 'عنوان', { required: true, maxlength: 80 }), field('bank', 'نام بانک', { maxlength: 60 }), field('number', 'شماره حساب / کارت', { maxlength: 40, dir: 'ltr' }), h('button', { class: 'primary' }, 'ثبت')); close = modal('حساب بانک / صندوق جدید', f); };
    const edit = (a) => { let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); await A.put('/treasury/accounts/' + a.id, { name: d.name, bank: d.bank, number: d.number }); close(); toast('ذخیره شد'); redraw(); }) },
      field('name', 'عنوان', { required: true, maxlength: 80, value: a.name }), field('bank', 'نام بانک', { maxlength: 60, value: a.bank || '' }), field('number', 'شماره', { maxlength: 40, dir: 'ltr', value: a.number || '' }), h('button', { class: 'primary' }, 'ذخیره')); close = modal('ویرایش ' + a.name, f); };
    return [h('div', { class: 'acc-metrics-grid' }, kpi('موجودی صندوق (کل)', moneyN(s.cash), '#00a37f'), kpi('موجودی بانک (کل)', moneyN(s.bank), '#0984e3'), kpi('چک‌های دریافتی در جریان', moneyN(s.cheques_in_progress_received), '#e67e22'), kpi('چک‌های پرداختی در جریان', moneyN(s.cheques_in_progress_issued), '#d63031')),
      w ? subBtns(btn('+ حساب جدید', async () => addF(), 'primary')) : null,
      report({ title: 'حساب‌های بانک و صندوق', rows: s.by_account, empty: 'حسابی تعریف نشده است.', cols: [C('عنوان', (a) => a.name), C('نوع', (a) => (a.kind === 'bank' ? 'بانک' : 'صندوق')), C('بانک', (a) => a.bank || ''), C('شماره', (a) => (a.number ? toPref(a.number) : '')), CN('موجودی', (a) => a.balance), C('وضعیت', (a) => (a.active ? h('span', { class: 'pill ok' }, 'فعال') : h('span', { class: 'pill' }, 'غیرفعال')), { csv: (a) => (a.active ? 'فعال' : 'غیرفعال') }),
        ...(w ? [C('', (a) => h('span', { class: 'row-actions' }, btn('ویرایش', async () => edit(a), 'mini'), btn(a.active ? 'غیرفعال' : 'فعال', async () => { await A.put('/treasury/accounts/' + a.id, { active: !a.active }); redraw(); }, 'mini')), { csv: () => '' })] : [])] })];
  })();
  if (k === 'ops') {
    const T = [['receipt', '+ دریافت از مشتری', 'tone-rec', 'وصول مطالبات'], ['payment', '− پرداخت به تأمین‌کننده', 'tone-pay', 'تسویه فاکتور خرید'], ['expense', '+ ثبت هزینه', 'tone-exp', 'نقد، بانک یا نسیه'], ['transfer', '⇄ انتقال وجه', 'tone-vouch', 'بانک ↔ صندوق'], ['petty', 'تسویه تنخواه', 'tone-net', 'چند هزینه از صندوق']];
    if (!w) return note('warn', 'ثبت عملیات مالی فقط برای مدیر، سرپرست و حسابدار ممکن است.');
    return [h('div', { class: 'acc-ops-strip' }, T.map(([kk, l, tone, s]) => h('button', { type: 'button', class: 'acc-op-card ' + tone, onclick: guard(() => opModal(kk, () => redraw())) }, h('b', {}, l), h('small', {}, s)))),
      h('p', { class: 'muted' }, 'سند هر عملیات بلافاصله ثبت می‌شود و در «اسناد حسابداری» قابل مشاهده است. انتخاب حساب بانک/صندوق اختیاری است و برای مغایرت‌گیری لازم است.')];
  }
  if (k === 'cheques') return chequesView(redraw);
  return reconView(el);
});
async function chequesView(redraw) {
  const w = WRITER(), [c, al] = await Promise.all([A.get('/cheques'), A.get('/cheques/alerts')]);
  const STT = { in_progress: 'در جریان وصول', cleared: 'وصول‌شده', bounced: 'برگشت‌خورده', endorsed: 'واگذارشده' };
  const form = h('form', { class: 'table-card-wrap acc2-fold-form', onsubmit: gl(async (e) => { e.preventDefault(); const f = formData(e.target); const sy = digits(f.sayad); if (!/^\d{16}$/.test(sy)) return toast('شناسه صیاد باید ۱۶ رقم باشد', true);
    await A.post('/cheques', { direction: f.dir, sayad_id: sy, bank: f.bank, party: f.party, amount_toman: digits(f.amount), due_date: f.due }); toast('چک ثبت شد'); redraw(); }) },
    h('h4', {}, 'ثبت چک جدید'), h('div', { class: 'form-grid' }, sel('dir', 'نوع چک', [['received', 'دریافتی (از مشتری)'], ['issued', 'پرداختی (به تأمین‌کننده)']], 'received'),
      (() => { const sy = field('sayad', 'شناسه صیاد ۱۶ رقمی', { required: true, maxlength: 16, inputmode: 'numeric', dir: 'ltr' }), inp = sy.querySelector('input'); inp.addEventListener('input', () => { const m = digits(inp.value).match(/\d{16}/); if (m && inp.value !== m[0]) inp.value = m[0]; }); return h('div', { class: 'fld-scan' }, sy, scanTools(inp, { label: 'شناسه صیاد' })); })(),
      field('bank', 'بانک', { required: true, maxlength: 40 }), field('party', 'طرف‌حساب', { required: true, maxlength: 80 }), amountInput('amount', 'مبلغ (تومان)', '', { required: true }), field('due', 'سررسید', { type: 'date', required: true })),
    h('div', { class: 'row-actions' }, h('button', { class: 'primary' }, 'ثبت چک')));
  return [al.overdue.length ? note('bad', `${fa(al.overdue.length)} چک سررسید گذشته و وصول‌نشده`) : null, al.upcoming.length ? note('warn', `${fa(al.upcoming.length)} چک در ۷ روز آینده سررسید دارند`) : null, w ? form : null,
    report({ title: 'فهرست چک‌ها', rows: c, empty: 'چکی ثبت نشده است.', cols: [C('نوع', (x) => h('span', { class: 'pill ' + (x.direction === 'received' ? 'ok' : 'info') }, x.direction === 'received' ? 'دریافتی' : 'پرداختی'), { csv: (x) => (x.direction === 'received' ? 'دریافتی' : 'پرداختی') }), C('صیاد', (x) => h('code', { class: 'ltr' }, toPref(x.sayad_id)), { csv: (x) => x.sayad_id }), C('بانک', (x) => x.bank), C('طرف‌حساب', (x) => x.party), CN('مبلغ', (x) => x.amount_toman), CD('سررسید', (x) => x.due_date),
      C('وضعیت', (x) => h('span', { class: 'status-tag ' + x.status }, STT[x.status] || x.status), { csv: (x) => STT[x.status] || x.status }),
      ...(w ? [C('', (x) => (x.status !== 'in_progress' ? '' : h('span', { class: 'row-actions' }, btn('وصول', async () => { await A.put(`/cheques/${x.id}/status`, { status: 'cleared' }); toast('چک وصول شد'); redraw(); }, 'mini ok'), btn('برگشت', async () => { if (!confirm('چک برگشت‌خورده ثبت می‌شود. ادامه می‌دهید؟')) return; await A.put(`/cheques/${x.id}/status`, { status: 'bounced' }); toast('چک برگشت خورد'); redraw(); }, 'mini danger'), x.direction === 'received' ? btn('واگذاری', async () => { if (!confirm('چک واگذار می‌شود. ادامه می‌دهید؟')) return; await A.put(`/cheques/${x.id}/status`, { status: 'endorsed' }); redraw(); }, 'mini') : null)), { csv: () => '' })] : [])] })];
}
function reconView(el) {
  const holder = h('div', { class: 'acc2-content' }); const o = ST.rec || (ST.rec = { id: '', to: todayIso() }); const w = WRITER();
  treasuryList().then((tre) => {
    const banks = tre.filter((t) => t.kind === 'bank');
    if (!banks.length) return el.append(note('warn', 'حساب بانکی تعریف نشده است. در «حساب‌های بانک و صندوق» یک حساب بانکی بسازید.'));
    if (!o.id) o.id = S(banks[0].id);
    const selected = new Set(); let stmt = '', data = null;
    const draw = () => load(holder, async () => { data = await A.get(`/treasury/reconcile/${o.id}` + qs({ to: o.to })); selected.clear(); return paint(); });
    const paint = (extraDiff) => {
      const selSum = () => data.lines.filter((l) => selected.has(l.line_id)).reduce((s, l) => s + N(l.debit) - N(l.credit), 0);
      const diff = h('b', {}), upd = () => { const st2 = signed(stmt); const base = N(data.reconciled_balance) + selSum(); const d = st2 === '' ? null : N(st2) - base; diff.className = d === 0 ? 'ok-txt' : 'neg'; diff.textContent = d == null ? 'مانده صورت‌حساب را وارد کنید' : d === 0 ? 'اختلاف: ۰ ✓' : 'اختلاف: ' + money(d); };
      const all = h('input', { type: 'checkbox', 'aria-label': 'انتخاب همه', onchange: (e) => { data.lines.forEach((l) => (e.target.checked ? selected.add(l.line_id) : selected.delete(l.line_id))); boxes.forEach((b) => (b.checked = e.target.checked)); upd(); } });
      const boxes = data.lines.map((l) => h('input', { type: 'checkbox', 'aria-label': 'سند ' + (l.number ?? l.voucher), disabled: !w || undefined, onchange: (e) => { e.target.checked ? selected.add(l.line_id) : selected.delete(l.line_id); upd(); } }));
      const si = amountInput('stmt', 'مانده طبق صورت‌حساب بانک (تومان)', stmt, { neg: true }); si.querySelector('input').addEventListener('input', (e) => { stmt = e.target.value; upd(); });
      const run = (un) => guard(async () => { if (!selected.size) return toast('ردیفی انتخاب نشده است', true); const r = await A.post(`/treasury/${un ? 'unreconcile' : 'reconcile'}/${o.id}`, { line_ids: [...selected], to: o.to, statement_balance: signed(stmt) || undefined }); toast(`${fa(r.changed)} ردیف ${un ? 'از مغایرت خارج' : 'تطبیق'} شد`); draw(); });
      const out = [h('div', { class: 'acc-metrics-grid' }, kpi('مانده دفتر', moneyN(data.book_balance), '#0984e3'), kpi('مانده تطبیق‌شده', moneyN(data.reconciled_balance), '#00b894'), kpi('تطبیق‌نشده', moneyN(N(data.book_balance) - N(data.reconciled_balance)), '#e67e22')),
        h('div', { class: 'row' }, si, h('p', { class: 'acc2-diff', role: 'status', 'aria-live': 'polite' }, diff), w ? h('div', { class: 'row-actions' }, h('button', { type: 'button', class: 'primary', onclick: run(false) }, 'تطبیق ردیف‌های انتخاب‌شده')) : null),
        data.lines.length ? h('div', { class: 'acc2-tw' }, h('table', { class: 'acc2-tbl' }, h('thead', {}, h('tr', {}, h('th', {}, w ? all : ''), ...['سند', 'تاریخ', 'شرح', 'بدهکار', 'بستانکار'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, data.lines.map((l, i) => h('tr', {}, h('td', {}, boxes[i]), h('td', {}, '#' + fa(l.number ?? l.voucher)), h('td', {}, fd(l.date)), h('td', {}, l.description), h('td', { class: 'acc2-n' }, N(l.debit) ? fa(l.debit) : ''), h('td', { class: 'acc2-n' }, N(l.credit) ? fa(l.credit) : '')))))) : h('p', { class: 'muted acc2-empty' }, 'ردیف تطبیق‌نشده‌ای نیست.')];
      upd(); return out; };
    const f = h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); const d = formData(e.target); o.id = d.id; o.to = d.to || todayIso(); draw(); } }, sel('id', 'حساب بانکی', banks.map((b) => [b.id, b.name]), o.id), field('to', 'تا تاریخ', { type: 'date', value: o.to }), h('button', { class: 'primary' }, 'نمایش'));
    el.append(f, holder, h('p', { class: 'muted' }, 'فقط ردیف‌های حساب بانکی‌ای که هنگام ثبت (دریافت/پرداخت/انتقال) انتخاب شده در این فهرست دیده می‌شوند.')); draw();
  });
  return el;
}

// ---------- TAB: parties ----------
PAGES.parties = async (host) => withSubs(host, 'par', [['aging', 'سنّی مطالبات و بدهی‌ها'], ['stmt', 'صورت‌حساب طرف‌حساب'], ['details', 'تفصیلی‌های شناور']], (k, redraw) => {
  const el = h('div');
  if (k === 'aging') {
    const st = ST.f.aging || (ST.f.aging = { to: todayIso() });
    el.append(filtered(st, { toOnly: true }, async () => {
      const [ar, ap, nm] = await Promise.all([A.get('/reports/aging' + qs({ kind: 'receivable', as_of: st.to })), A.get('/reports/aging' + qs({ kind: 'payable', as_of: st.to })), names()]);
      const mk = (a, t) => report({ title: `${t} — سنّی تا ${fd(a.as_of)}`, rows: a.rows, empty: 'مانده بازی نیست.', cols: [C('طرف‌حساب', (x) => nm[x.detail] || x.detail), CN('۰ تا ۳۰ روز', (x) => x.b0_30), CN('۳۱ تا ۶۰', (x) => x.b31_60), CN('۶۱ تا ۹۰', (x) => x.b61_90), CN('بیش از ۹۰', (x) => x.b90_plus), CN('جمع', (x) => x.total_toman)], foot: ['جمع کل', '', '', '', '', a.total_toman] });
      return [mk(ar, 'مطالبات از مشتریان'), mk(ap, 'بدهی به تأمین‌کنندگان')];
    }));
    return el;
  }
  if (k === 'stmt') {
    const st = fst('party'); let tag = ST.partyTag || '';
    const holder = h('div', { class: 'acc2-content' });
    tagOptions().then((tags) => {
      const parties = tags.filter((t) => /^(supplier|customer):/.test(t.value) || t.meta === 'تفصیلی');
      const draw = () => { if (!tag) return holder.replaceChildren(h('p', { class: 'muted' }, 'طرف‌حساب را انتخاب کنید.'));
        load(holder, async () => { const d = await A.get('/reports/party-statement' + qs({ tag, from: st.from, to: st.to }));
          return ledgerReport(`صورت‌حساب ${d.name}`, `${fd(st.from)} تا ${fd(st.to)} — ماهیت: ${d.nature === 'credit' ? 'بستانکار (تأمین‌کننده)' : 'بدهکار (مشتری)'}`, d, { account: true }); }); };
      el.append(rangeForm(st, draw, { extra: h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'طرف‌حساب'), dropdown({ options: parties, value: tag, placeholder: 'انتخاب طرف‌حساب…', onPick: (v) => { tag = ST.partyTag = v; draw(); } })) }), holder); draw();
    });
    return el;
  }
  return (async () => {
    const [det] = await Promise.all([A.get('/details')]); const w = WRITER(); const KIND = { person: 'شخص', bank: 'بانک', cash: 'صندوق', cost: 'هزینه', other: 'سایر' };
    const form = (d) => { let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const x = formData(e.target); const b = { name: x.name, kind: x.kind, ...(x.code ? { code: x.code } : {}) }; if (d) await A.put('/details/' + d.id, b); else await A.post('/details', b); close(); toast('ذخیره شد'); redraw(); }) },
      field('name', 'نام', { required: true, maxlength: 100, value: d?.name || '' }), sel('kind', 'نوع', Object.entries(KIND), d?.kind || 'other'), field('code', 'کد (اختیاری)', { maxlength: 20, dir: 'ltr', value: d?.code || '' }), h('button', { class: 'primary' }, 'ذخیره')); close = modal(d ? 'ویرایش تفصیلی' : 'تفصیلی شناور جدید', f); };
    return [w ? subBtns(btn('+ تفصیلی جدید', async () => form(null), 'primary')) : null, h('p', { class: 'muted' }, 'تفصیلی شناور برچسبی است که هنگام ثبت سند به هر ردیف حساب اضافه می‌شود (مثلاً شخص، پروژه یا صندوق) و در «دفتر تفصیلی» و تراز سطح تفصیلی دیده می‌شود.'),
      report({ title: 'تفصیلی‌های شناور', rows: det, empty: 'تفصیلی‌ای تعریف نشده است.', cols: [C('کد', (d) => toPref(d.code)), C('نام', (d) => d.name), C('نوع', (d) => KIND[d.kind] || d.kind), C('برچسب', (d) => h('code', { class: 'ltr' }, d.tag), { csv: (d) => d.tag }), C('وضعیت', (d) => (d.active ? 'فعال' : 'غیرفعال')),
        ...(w ? [C('', (d) => h('span', { class: 'row-actions' }, btn('ویرایش', async () => form(d), 'mini'), btn(d.active ? 'غیرفعال' : 'فعال', async () => { await A.put('/details/' + d.id, { active: !d.active }); redraw(); }, 'mini')), { csv: () => '' })] : [])] })];
  })();
});

// ---------- TAB: assets / budgets / cost centers ----------
PAGES.assets = async (host) => withSubs(host, 'ast', [['assets', 'دارایی ثابت و استهلاک'], ['budget', 'بودجه'], ['cc', 'مراکز هزینه']], (k, redraw) => {
  const w = WRITER();
  if (k === 'assets') return (async () => {
    const assets = await A.get('/fixed-assets'), month = todayIso().slice(0, 7);
    const form = h('form', { class: 'table-card-wrap acc2-fold-form', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target);
      await A.post('/fixed-assets', { name: d.name, cost_toman: digits(d.cost), salvage_toman: digits(d.salvage || '0'), months: digits(d.months), start_date: d.start }); toast('دارایی ثبت و سند خرید صادر شد'); redraw(); }) },
      h('h4', {}, 'ثبت دارایی ثابت'), h('div', { class: 'form-grid' }, field('name', 'نام دارایی', { required: true, maxlength: 80 }), amountInput('cost', 'بهای تمام‌شده', '', { required: true }), amountInput('salvage', 'ارزش اسقاط'), numField('months', 'عمر مفید (ماه)', { required: true }), field('start', 'تاریخ بهره‌برداری', { type: 'date', required: true })),
      h('div', { class: 'row-actions' }, h('button', { class: 'primary' }, 'ثبت دارایی')));
    return [w ? form : null, report({ title: 'دارایی‌های ثابت', rows: assets, empty: 'دارایی ثابتی ثبت نشده است.', cols: [C('دارایی', (x) => x.name), CN('بهای تمام‌شده', (x) => x.cost_toman), CN('اسقاط', (x) => x.salvage_toman), CN('عمر (ماه)', (x) => x.months), CN('استهلاک ماهانه', (x) => x.monthly_toman), CN('استهلاک انباشته', (x) => x.depreciation_toman),
      ...(w ? [C('', (x) => btn('استهلاک ' + jMonthOf(month + '-15'), async () => { await A.post(`/fixed-assets/${x.id}/depreciate`, { period: month }); toast('سند استهلاک صادر شد'); redraw(); }, 'mini primary'), { csv: () => '' })] : [])] }),
      h('p', { class: 'muted' }, 'استهلاک خط مستقیم: (بهای تمام‌شده − اسقاط) ÷ عمر مفید؛ هر ماه فقط یک‌بار قابل ثبت است.')];
  })();
  if (k === 'budget') return (async () => {
    const st = fst('bud'), accs = await accOpts((a) => /^[46]/.test(a.code)); const budgets = await A.get('/budgets'); let acc = '';
    const form = h('form', { class: 'table-card-wrap acc2-fold-form', onsubmit: gl(async (e) => { e.preventDefault(); if (!acc) return toast('سرفصل را انتخاب کنید', true); const d = formData(e.target); if (d.start > d.end) return toast('بازه تاریخ نامعتبر است', true);
      await A.post('/budgets', { account: acc, amount_toman: digits(d.amount), start_date: d.start, end_date: d.end, note: d.note }); toast('بودجه ثبت شد'); redraw(); }) },
      h('h4', {}, 'ثبت بودجه'), h('div', { class: 'form-grid' }, h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'سرفصل درآمد/هزینه'), dropdown({ options: accs, placeholder: 'انتخاب…', onPick: (v) => { acc = v; } })), amountInput('amount', 'مبلغ بودجه', '', { required: true }), field('start', 'از تاریخ', { type: 'date', required: true }), field('end', 'تا تاریخ', { type: 'date', required: true }), field('note', 'توضیح', { maxlength: 120 })),
      h('div', { class: 'row-actions' }, h('button', { class: 'primary' }, 'ثبت بودجه')));
    const bva = h('div', { class: 'acc2-content' });
    const drawB = () => load(bva, async () => { const r = await A.get('/reports/budget-vs-actual' + qs({ from: st.from, to: st.to }));
      return report({ title: 'بودجه در برابر عملکرد', sub: `${fd(st.from)} تا ${fd(st.to)}`, rows: r.rows, empty: 'برای این بازه بودجه‌ای نیست.', cols: [C('سرفصل', (x) => `${toPref(x.account)} ${x.name}`), CN('بودجه', (x) => x.budget_toman), CN('عملکرد', (x) => x.actual_toman), CN('انحراف', (x) => x.variance_toman), { h: 'مصرف', cls: 'acc2-n', f: (x) => (x.used_pct == null ? '—' : h('span', { class: 'pill' + (x.used_pct > 100 ? ' bad' : '') }, fa(x.used_pct) + '٪')), csv: (x) => x.used_pct ?? '' }] }); });
    drawB();
    return [w ? form : null, report({ title: 'بودجه‌های ثبت‌شده', rows: budgets, empty: 'بودجه‌ای ثبت نشده است.', cols: [C('سرفصل', (x) => toPref(x.account)), C('دوره', (x) => `${fd(x.start_date)} تا ${fd(x.end_date)}`), CN('مبلغ', (x) => x.amount_toman), C('توضیح', (x) => x.note || ''),
      ...(w ? [C('', (x) => btn('حذف', async () => { if (!confirm('این بودجه حذف شود؟')) return; await A.del('/budgets/' + x.id); toast('حذف شد'); redraw(); }, 'mini danger'), { csv: () => '' })] : [])] }), rangeForm(st, drawB), bva];
  })();
  return (async () => {
    const ccs = await A.get('/cost-centers');
    const form = h('form', { class: 'row', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); await A.post('/cost-centers', { name: d.name, code: d.code || undefined }); toast('مرکز هزینه ثبت شد'); redraw(); }) }, field('name', 'نام مرکز هزینه', { required: true, maxlength: 80 }), field('code', 'کد (اختیاری)', { maxlength: 20, dir: 'ltr' }), h('button', { class: 'primary' }, '+ افزودن'));
    return [w ? form : null, report({ title: 'مراکز هزینه', rows: ccs, empty: 'مرکز هزینه‌ای نیست.', cols: [C('کد', (x) => x.code || '—'), C('نام', (x) => x.name), C('وضعیت', (x) => (x.active ? h('span', { class: 'pill ok' }, 'فعال') : h('span', { class: 'pill' }, 'غیرفعال')), { csv: (x) => (x.active ? 'فعال' : 'غیرفعال') }),
      ...(w ? [C('', (x) => btn(x.active ? 'غیرفعال' : 'فعال', async () => { await A.put('/cost-centers/' + x.id, { active: !x.active }); redraw(); }, 'mini'), { csv: () => '' })] : [])] })];
  })();
});

// ---------- TAB: fiscal year & year-end ----------
PAGES.yearend = async (host) => withSubs(host, 'ye', [['periods', 'سال مالی و پایان سال'], ['opening', 'سند افتتاحیه'], ['check', 'فهرست بررسی پایان سال'], ['coding', 'کدینگ حساب‌ها']], (k, redraw) => {
  const w = WRITER();
  if (k === 'periods') return (async () => {
    const ps = await A.get('/periods');
    const form = h('form', { class: 'row', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); if (!d.start || !d.end || d.start > d.end) return toast('بازه تاریخ نامعتبر است', true); await A.post('/periods', { name: d.name, start: d.start, end: d.end }); toast('دوره مالی تعریف شد'); redraw(); }) },
      field('name', 'عنوان دوره (مثلاً ۱۴۰۵)', { required: true, maxlength: 60 }), field('start', 'از تاریخ', { type: 'date', required: true }), field('end', 'تا تاریخ', { type: 'date', required: true }), h('button', { class: 'primary' }, 'تعریف دوره مالی'));
    return [w ? form : null, report({ title: 'دوره‌های مالی', rows: ps, empty: 'دوره‌ای تعریف نشده است.', cols: [C('نام', (x) => x.name), CD('شروع', (x) => x.start_date), CD('پایان', (x) => x.end_date), C('وضعیت', (x) => (x.status === 'open' ? h('span', { class: 'pill ok' }, 'باز') : h('span', { class: 'pill' }, 'بسته')), { csv: (x) => (x.status === 'open' ? 'باز' : 'بسته') }),
      ...(w ? [C('عملیات', (x) => (x.status === 'open' ? btn('بستن دوره و سند اختتامیه', async () => { if (!confirm('با بستن دوره، سند اختتامیه صادر و ثبت هر سند جدید در این بازه مسدود می‌شود؛ بازگشت ندارد. ادامه می‌دهید؟')) return; await A.post(`/periods/${x.id}/close`); toast('دوره بسته شد'); redraw(); }, 'mini danger')
        : btn('انتقال مانده‌ها به سال بعد', async () => { if (!confirm(`مانده حساب‌های دارایی، بدهی و حقوق صاحبان سهام (به‌تفکیک تفصیلی) در سند اختتامیه دائم صفر می‌شود و با یک سند افتتاحیه دائم به روز بعد از «${x.name}» منتقل می‌گردد. این کار قابل بازگشت نیست؛ فقط یک‌بار برای هر دوره ممکن است. ادامه می‌دهید؟`)) return;
          const v = await A.post(`/periods/${x.id}/carry-forward`, {}); toast(`سند افتتاحیه شماره ${fa(v.number ?? v.id)} صادر شد`); redraw(); }, 'mini primary')), { csv: () => '' })] : [])] }),
      h('p', { class: 'muted' }, 'روند پایان سال: ۱) همه اسناد موقت را دائم کنید ۲) دوره را ببندید ۳) مانده‌ها را به سال بعد منتقل کنید. دوره بسته بازگشایی نمی‌شود.')];
  })();
  if (k === 'opening') return (async () => {
    const accs = await accOpts(), tags = await tagOptions(); const rows = [{}, {}];
    const tb = h('tbody'), totals = h('div', { class: 'acc2-vtot', role: 'status' }), save = h('button', { class: 'primary', disabled: true }, 'ثبت سند افتتاحیه');
    const tot = () => ({ d: rows.reduce((s, r) => s + N(digits(r.debit)), 0), c: rows.reduce((s, r) => s + N(digits(r.credit)), 0) });
    const ok = () => { const t = tot(); return t.d > 0 && t.d === t.c && rows.every((r) => r.account && (N(digits(r.debit)) > 0) !== (N(digits(r.credit)) > 0)); };
    const paint = () => { const t = tot(); totals.replaceChildren(h('span', {}, 'جمع بدهکار: ', h('b', {}, money(t.d))), h('span', {}, 'جمع بستانکار: ', h('b', {}, money(t.c))), h('span', { class: t.d === t.c && t.d ? 'ok-txt' : 'neg' }, t.d === t.c ? (t.d ? 'متوازن ✓' : '') : 'اختلاف: ' + money(Math.abs(t.d - t.c)))); save.disabled = !ok(); };
    const draw = () => { tb.replaceChildren(...rows.map((r, i) => { const d = amountInput('d' + i, '', r.debit, { aria: 'بدهکار' }), c = amountInput('c' + i, '', r.credit, { aria: 'بستانکار' });
      d.addEventListener('input', () => { r.debit = d.value; if (digits(d.value)) { r.credit = ''; c.value = ''; } paint(); }); c.addEventListener('input', () => { r.credit = c.value; if (digits(c.value)) { r.debit = ''; d.value = ''; } paint(); });
      return h('tr', {}, h('td', { class: 'acc2-c-acc' }, dropdown({ options: accs, value: r.account || '', placeholder: 'حساب…', onPick: (v) => { r.account = v; paint(); } })), h('td', { class: 'acc2-c-det' }, dropdown({ options: [{ value: '', label: '— بدون تفصیلی —' }, ...tags], value: r.detail || '', placeholder: '— بدون تفصیلی —', onPick: (v) => { r.detail = v; } })), h('td', {}, d), h('td', {}, c),
        h('td', {}, h('button', { type: 'button', class: 'mini danger', 'aria-label': 'حذف ردیف', disabled: rows.length < 3 || undefined, onclick: () => { rows.splice(i, 1); draw(); } }, '✕'))); })); paint(); };
    draw();
    const f = h('form', { class: 'table-card-wrap', onsubmit: gl(async (e) => { e.preventDefault(); if (!ok()) return toast('سند متوازن نیست', true); const d = formData(e.target); if (!d.date) return toast('تاریخ را وارد کنید', true);
      if (!confirm('سند افتتاحیه دائم است و برای هر سال فقط یک‌بار صادر می‌شود. ادامه می‌دهید؟')) return;
      const v = await A.post('/opening-balances', { date: d.date, description: d.description || undefined, lines: rows.map((r) => ({ account: r.account, ...(N(digits(r.debit)) ? { debit: digits(r.debit) } : { credit: digits(r.credit) }), ...(r.detail ? { detail: r.detail } : {}) })) }); toast(`سند افتتاحیه شماره ${fa(v.number ?? v.id)} ثبت شد`); redraw(); }) },
      h('h4', {}, 'سند افتتاحیه'), h('p', { class: 'muted' }, 'برای شروع کار با مانده‌های سال قبل. باید قبل از هر سند دیگری در آن سال صادر شود. اگر از «انتقال مانده‌ها به سال بعد» استفاده کرده‌اید، نیازی به این فرم نیست.'),
      h('div', { class: 'acc2-vhead' }, field('date', 'تاریخ سند (روز اول سال مالی)', { type: 'date', required: true, value: yearStart() }), field('description', 'شرح', { maxlength: 200 })),
      h('div', { class: 'acc2-tw' }, h('table', { class: 'acc2-tbl acc2-lines' }, h('thead', {}, h('tr', {}, ['حساب', 'تفصیلی', 'بدهکار', 'بستانکار', ''].map((t) => h('th', { scope: 'col' }, t)))), tb)),
      h('div', { class: 'row-actions' }, btn('+ ردیف', async () => { rows.push({}); draw(); }, 'mini')), totals, h('div', { class: 'row-actions end' }, save));
    return w ? f : note('warn', 'ثبت سند افتتاحیه فقط برای مدیر، سرپرست و حسابدار ممکن است.');
  })();
  if (k === 'check') return (async () => {
    const [dash, tb, bs] = await Promise.all([A.get('/reports/dashboard' + qs({ from: yearStart(), to: todayIso() })), A.get('/reports/trial-balance' + qs({ level: 3 })), A.get('/reports/balance-sheet' + qs({ to: todayIso() }))]);
    const ps = await A.get('/periods'); const open = ps.filter((p) => p.status === 'open');
    const items = [[dash.temporary_vouchers === 0, `اسناد موقت باقی‌مانده: ${fa(dash.temporary_vouchers)}`, 'همه اسناد باید دائم شوند.'], [!!tb.balanced, tb.balanced ? 'تراز آزمایشی متوازن است' : 'تراز آزمایشی نامتوازن است', ''], [!!bs.balanced, bs.balanced ? 'ترازنامه متوازن است' : 'ترازنامه نامتوازن است', ''],
      [dash.cheques_overdue === 0, `چک‌های سررسید گذشته: ${fa(dash.cheques_overdue)}`, 'وضعیت چک‌ها را مشخص کنید.'], [open.length > 0, open.length ? `دوره مالی باز: ${open.map((p) => p.name).join('، ')}` : 'دوره مالی بازی تعریف نشده است', '']];
    return [report({ title: 'فهرست بررسی پیش از بستن سال', rows: items, noCsv: true, cols: [C('', (r) => h('span', { class: r[0] ? 'ok-txt' : 'neg', 'aria-label': r[0] ? 'تأیید' : 'مشکل' }, r[0] ? '✓' : '✕')), C('مورد', (r) => r[1]), C('توضیح', (r) => (r[0] ? '' : r[2]))] }),
      h('div', { class: 'row-actions' }, btn('مشاهده اسناد موقت', async () => { Object.assign(ST.vq, { status: 'temporary', page: 1 }); setTab('vouchers'); }, 'mini'))];
  })();
  return (async () => {
    const [accs, tree] = await Promise.all([accounts(), A.get('/accounts/tree' + qs({ as_of: todayIso() }))]);
    const kols = accs.filter((a) => a.level === 2); let kol = kols[0]?.code || '';
    const f = h('form', { class: 'row', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); const code = digits(d.code); if (!/^\d{4}$/.test(code) || !code.startsWith(d.kol)) return toast('کد معین باید ۴ رقمی و با کد حساب کل شروع شود', true);
      await A.post('/accounts', { code, name: d.name }); toast('سرفصل معین اضافه شد'); redraw(); }) },
      sel('kol', 'حساب کل والد', kols.map((a) => [a.code, `${toPref(a.code)} — ${a.name}`]), kol), numField('code', 'کد معین ۴ رقمی', { required: true, maxlength: 4 }), field('name', 'عنوان', { required: true, maxlength: 100 }), h('button', { class: 'primary' }, 'افزودن سرفصل'));
    const rows = tree.groups.flatMap((g) => [{ lv: 1, a: g }, ...g.children.flatMap((kk) => [{ lv: 2, a: { nature: g.nature, ...kk } }, ...kk.children.map((m) => ({ lv: 3, a: m }))])]); // kol rows carry no nature from the API: inherit the group's
    return [w ? h('section', { class: 'table-card-wrap' }, h('h4', {}, 'افزودن حساب معین'), f) : null, report({ title: 'درخت کدینگ حساب‌ها', sub: 'مانده تا امروز', rows, rowCls: (r) => 'acc2-lv' + r.lv, cols: [C('کد', (r) => toPref(r.a.code), { csv: (r) => r.a.code }), C('عنوان', (r) => r.a.name), C('سطح', (r) => ['', 'گروه', 'کل', 'معین'][r.lv]), C('ماهیت', (r) => h('i', { class: 'nat nat-' + r.a.nature }, r.a.nature === 'debit' ? 'بدهکار' : 'بستانکار'), { csv: (r) => (r.a.nature === 'debit' ? 'بدهکار' : 'بستانکار') }), CN('مانده (بدهکار − بستانکار)', (r) => r.a.balance)] })];
  })();
});

// ---------- TAB: tax & e-invoice ----------
const LINKS = h('section', { class: 'table-card-wrap acc2-links' }, h('h4', {}, 'پیوندهای رسمی سازمان امور مالیاتی'),
  h('ul', {}, h('li', {}, h('a', { href: 'https://tp.tax.gov.ir', target: '_blank', rel: 'noopener noreferrer' }, 'سامانه مودیان / کارپوشه'), ' — ورود و ارسال صورتحساب (tp.tax.gov.ir)'),
    h('li', {}, h('a', { href: 'https://my.tax.gov.ir', target: '_blank', rel: 'noopener noreferrer' }, 'درگاه ملی خدمات مالیاتی'), ' — ثبت‌نام و دریافت شناسه یکتای حافظه مالیاتی (my.tax.gov.ir)')),
  h('ol', { class: 'acc2-steps' }, ['ورود به درگاه ملی با my.tax.gov.ir', 'دریافت شناسه یکتای حافظه مالیاتی', 'ثبت کلید/گواهی', 'آپلود/ثبت صورتحساب با فایل خروجی همین بخش', 'ثبت شماره منحصربه‌فرد مالیاتی در همین نرم‌افزار'].map((t) => h('li', {}, t))),
  h('small', { class: 'muted' }, 'این پیوندها ثابت‌اند و صحت دسترسی به آن‌ها از این نرم‌افزار بررسی نشده است.'));
const E_ST = { draft: 'پیش‌نویس', exported: 'خروجی گرفته‌شده', sent_manual: 'ثبت‌شده دستی در سامانه', failed: 'ناموفق' };
PAGES.tax = async (host) => withSubs(host, 'tax', [['vat', 'مالیات بر ارزش افزوده'], ['einv', 'صورتحساب الکترونیکی']], (k, redraw) => {
  const w = WRITER();
  if (k === 'vat') return (async () => {
    const st = fst('vat'), set = await A.get('/vat/settings');
    const setF = h('form', { class: 'row', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); const r = digits(d.rate); await A.put('/vat/settings', { vat_mode: d.mode, vat_rate: Number(r) }); toast('تنظیمات مالیات ذخیره شد'); redraw(); }) },
      sel('mode', 'حالت', [['off', 'غیرفعال'], ['inclusive', 'قیمت‌ها شامل مالیات است']], set.vat_mode), numField('rate', 'نرخ (درصد)', { value: set.vat_rate, maxlength: 2 }), w ? h('button', { class: 'primary' }, 'ذخیره') : null);
    const body = h('div', { class: 'acc2-content' });
    const draw = () => load(body, async () => {
      const [s, r] = await Promise.all([A.get('/vat/summary' + qs({ from: st.from, to: st.to })), A.get('/vat/return' + qs({ from: st.from, to: st.to }))]);
      const mx = Math.max(1, ...s.by_month.flatMap((m) => [N(m.output), N(m.input)]));
      const settleF = () => { let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); await A.post('/vat/settle', { from: st.from, to: st.to, date: d.date || undefined }); close(); toast('تسویه مالیات ثبت شد'); redraw(); }) },
        h('p', {}, `کسر مالیات خرید از مالیات فروش برای بازه ${fd(st.from)} تا ${fd(st.to)}.`), field('date', 'تاریخ سند', { type: 'date', value: st.to }), h('button', { class: 'primary' }, 'ثبت تسویه')); close = modal('تسویه مالیات دوره', f); };
      const payF = () => { let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); await A.post('/vat/pay', { amount_toman: digits(d.a), from: d.f, date: d.date || undefined, ...(d.tid ? { treasury_id: Number(d.tid) } : {}) }); close(); toast('پرداخت مالیات ثبت شد'); redraw(); }) },
        amountInput('a', 'مبلغ پرداخت (تومان)', '', { required: true }), sel('f', 'پرداخت از', [['bank', 'بانک'], ['cash', 'صندوق']], 'bank'), field('date', 'تاریخ', { type: 'date', value: todayIso() }), h('button', { class: 'primary' }, 'ثبت پرداخت')); close = modal('پرداخت مالیات ارزش افزوده', f); };
      const inF = async () => { const accs = await accOpts((a) => a.code[0] === '6'), sups = await suppliers(); let acc = ''; let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); if (!acc) return toast('سرفصل هزینه را انتخاب کنید', true); const d = formData(e.target);
        await A.post('/vat/input', { account: acc, base_toman: digits(d.base), ...(digits(d.vat) ? { vat_toman: digits(d.vat) } : {}), paid_with: d.p, date: d.date || undefined, description: d.desc || undefined, ...(d.p === 'credit' && d.sup ? { supplier_id: Number(d.sup) } : {}) }); close(); toast('مالیات خرید ثبت شد'); redraw(); }) },
        h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'سرفصل هزینه'), dropdown({ options: accs, placeholder: 'انتخاب…', onPick: (v) => { acc = v; } })), amountInput('base', 'مبلغ پایه (بدون مالیات)', '', { required: true }), amountInput('vat', 'مالیات (خالی = طبق نرخ)'), sel('p', 'پرداخت', [['cash', 'نقدی'], ['bank', 'بانک'], ['credit', 'نسیه']], 'cash'),
        h('label', {}, 'تأمین‌کننده (فقط نسیه)', h('select', { name: 'sup' }, h('option', { value: '' }, '—'), ...sups.map((x) => h('option', { value: x.id }, x.name)))), field('date', 'تاریخ', { type: 'date', value: todayIso() }), field('desc', 'شرح', { maxlength: 200 }), h('button', { class: 'primary' }, 'ثبت')); close = modal('ثبت خرید دارای مالیات ارزش افزوده', f); };
      return [h('div', { class: 'acc-metrics-grid' }, kpi('مالیات فروش', moneyN(s.output_vat), '#d63031'), kpi('مالیات خرید', moneyN(s.input_vat), '#00a37f'), kpi(N(s.net_payable) < 0 ? 'اعتبار مالیاتی' : 'قابل پرداخت', moneyN(Math.abs(N(s.net_payable))), '#6c5ce7'), kpi('فروش مشمول', moneyN(s.taxable_sales), '#0984e3'), kpi('تعداد فاکتور مشمول', fa(s.invoices), '#e67e22')),
        w ? subBtns(btn('تسویه مالیات دوره', async () => settleF(), 'primary'), btn('پرداخت مالیات', async () => payF()), btn('ثبت خرید دارای مالیات', async () => inF())) : null,
        r.settled ? note('ok', 'این بازه تسویه شده است' + (r.settle_voucher_id ? ` (سند ${fa(r.settle_voucher_id)})` : '') + '.') : null,
        h('section', { class: 'table-card-wrap' }, h('h4', {}, 'مالیات ماهانه'), h('div', { class: 'acc2-legend' }, h('span', {}, h('i', { class: 'b2' }), 'فروش'), h('span', {}, h('i', { class: 'b1' }), 'خرید')),
          s.by_month.length ? h('div', { class: 'acc2-chart', role: 'img', 'aria-label': 'نمودار مالیات ماهانه' }, s.by_month.map((m) => h('div', { class: 'acc2-mcol', title: `${m.month}: فروش ${money(m.output)} | خرید ${money(m.input)}` }, h('div', { class: 'acc2-bars' }, h('i', { class: 'b2', style: `height:${(N(m.output) / mx) * 100}%` }), h('i', { class: 'b1', style: `height:${(N(m.input) / mx) * 100}%` })), h('small', {}, toPref(m.month))))) : h('p', { class: 'muted' }, 'داده‌ای در این بازه نیست.')),
        report({ title: 'برگه اظهارنامه فصلی', sub: `${fd(st.from)} تا ${fd(st.to)}`, rows: [['فروش مشمول (مبنا)', r.sales_base], ['مالیات فروش', r.output_vat], ['مبنای خرید', r.purchase_base], ['مالیات خرید', r.input_vat], [N(r.payable_or_credit) < 0 ? 'اعتبار مالیاتی' : 'مالیات قابل پرداخت', S(Math.abs(N(r.payable_or_credit)))], ['اعتبار قابل انتقال', r.carry_credit]], cols: [C('شرح', (x) => x[0]), CN('مبلغ (تومان)', (x) => x[1])] }),
        report({ title: 'ریز اسناد مالیاتی', rows: r.rows, empty: 'سندی نیست.', cols: [C('سند', (x) => h('button', { type: 'button', class: 'linkbtn', onclick: guard(() => voucherModal(x.voucher)) }, '#' + fa(x.voucher)), { csv: (x) => x.voucher }), CD('تاریخ', (x) => x.date), C('شرح', (x) => x.description), C('حساب', (x) => toPref(x.account)), CN('بدهکار', (x) => (N(x.debit) ? x.debit : '')), CN('بستانکار', (x) => (N(x.credit) ? x.credit : ''))] })];
    });
    draw();
    return [h('section', { class: 'table-card-wrap' }, h('h4', {}, 'تنظیمات مالیات بر ارزش افزوده'), setF, h('p', { class: 'muted' }, 'در حالت «شامل مالیات»، قیمت منو و فاکتور تغییری نمی‌کند؛ هنگام تسویه فاکتور، سهم مالیات (= مبلغ × نرخ ÷ (۱۰۰ + نرخ)) از درآمد جدا و به حساب مالیات فروش منتقل می‌شود. تغییر فقط روی فروش‌های بعدی اثر دارد.')), rangeForm(st, draw), body];
  })();
  return (async () => {
    const st = fst('einv'), q = ST.eq || (ST.eq = { page: 1, size: 50, status: '' });
    const [set, ready] = await Promise.all([A.get('/einvoice/settings'), A.get('/einvoice/readiness')]);
    const setF = h('form', { class: 'table-card-wrap', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); await A.put('/einvoice/settings', { tax_economic_code: digits(d.ec), tax_memory_id: (d.mid || '').trim().toUpperCase(), tax_postal_code: digits(d.pc), tax_branch: d.br }); toast('اطلاعات مالیاتی ذخیره شد'); redraw(); }) },
      h('h4', {}, 'اطلاعات مالیاتی فروشنده'), h('div', { class: 'form-grid' }, numField('ec', 'کد اقتصادی (۱۰ تا ۱۴ رقم)', { value: set.tax_economic_code || '', maxlength: 14 }), field('mid', 'شناسه یکتای حافظه مالیاتی (۶ حرف/رقم)', { value: set.tax_memory_id || '', maxlength: 6, dir: 'ltr' }), numField('pc', 'کد پستی (۱۰ رقم)', { value: set.tax_postal_code || '', maxlength: 10 }), field('br', 'شعبه', { value: set.tax_branch || '', maxlength: 60 })),
      w ? h('div', { class: 'row-actions' }, h('button', { class: 'primary' }, 'ذخیره')) : null);
    const list = h('div', { class: 'acc2-content' });
    const draw = () => load(list, async () => {
      const r = await A.get('/einvoice' + qs({ status: q.status, from: st.from, to: st.to, page: q.page, size: q.size }));
      const mark = (x) => { let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); const t = (d.t || '').trim(); if (!/^[A-Za-z0-9]{6,30}$/.test(t)) return toast('شماره منحصربه‌فرد مالیاتی ۶ تا ۳۰ حرف/رقم انگلیسی است', true);
        if (!confirm('پس از ثبت، وضعیت قابل بازگشت نیست. فقط اگر صورتحساب را واقعاً در سامانه مودیان ثبت کرده‌اید ادامه دهید.')) return; await A.put('/einvoice/' + x.id, { status: 'sent_manual', tax_id: t }); close(); toast('ثبت شد'); draw(); }) },
        h('p', {}, 'این نرم‌افزار چیزی به سامانه مودیان ارسال نمی‌کند. پس از ثبت دستی صورتحساب در سامانه، شماره منحصربه‌فرد مالیاتی را اینجا وارد کنید.'), field('t', 'شماره منحصربه‌فرد مالیاتی', { required: true, maxlength: 30, dir: 'ltr' }), h('button', { class: 'primary' }, 'ثبت')); close = modal(`ثبت دستی — سریال ${fa(x.serial)}`, f); };
      const view = async (x) => { const d = await A.get('/einvoice/' + x.id); modal(`صورتحساب سریال ${fa(d.serial)}`, h('pre', { class: 'acc2-json', dir: 'ltr' }, JSON.stringify(d.payload, null, 2))); };
      return [report({ title: 'صورتحساب‌های الکترونیکی', sub: `${fa(r.total)} مورد`, rows: r.rows, empty: 'صورتحسابی ساخته نشده است. ابتدا «ساخت پیش‌نویس» را بزنید.',
        cols: [CN('سریال داخلی', (x) => x.serial), C('فاکتور', (x) => '#' + fa(x.invoice_id), { csv: (x) => x.invoice_id }), CN('جمع', (x) => x.total_toman), CN('مالیات', (x) => x.vat_toman), CD('تسویه', (x) => x.settled_at), C('وضعیت', (x) => h('span', { class: 'pill acc2-es ' + x.status }, E_ST[x.status] || x.status), { csv: (x) => E_ST[x.status] || x.status }), C('شماره مالیاتی', (x) => x.tax_id || '', { csv: (x) => x.tax_id || '' }),
          C('', (x) => h('span', { class: 'row-actions' }, btn('مشاهده', async () => view(x), 'mini'), w && x.status !== 'sent_manual' ? btn('ثبت دستی', async () => mark(x), 'mini') : null), { csv: () => '' })] }), r.total > q.size ? pager(q, r.total, draw) : null];
    });
    const build = guard(async () => { if (!st.from || !st.to) return toast('بازه را مشخص کنید', true); const r = await A.post('/einvoice/build', { from: st.from, to: st.to }); toast(`${fa(r.created)} پیش‌نویس ساخته شد، ${fa(r.skipped)} مورد قبلاً وجود داشت`); draw(); });
    const exp = guard(async () => { const b = await fileFetch('/accounting/einvoice/export' + qs({ from: st.from, to: st.to, status: q.status })); saveBlob(b, `einvoices-${st.from}-${st.to}.json`); toast('فایل خروجی ذخیره شد'); draw(); });
    return [note('warn', h('b', {}, 'ارسال مستقیم به سامانه مؤدیان نیاز به گواهی و حافظه مالیاتی ثبت‌شده دارد؛ این بخش خروجی آماده می‌سازد.'), ' هیچ صورتحسابی از این نرم‌افزار ارسال نمی‌شود و وضعیت «ارسال‌شده» فقط ثبت دستی شماست.'),
      h('section', { class: 'table-card-wrap' }, h('h4', {}, 'آمادگی'), h('p', { class: ready.ready ? 'ok-txt' : 'neg' }, ready.ready ? 'آماده' : 'آماده ارسال نیست'), h('ul', {}, ready.missing.map((m) => h('li', {}, m))), h('p', { class: 'muted' }, ready.note)),
      w ? setF : null, LINKS,
      h('form', { class: 'row acc2-filters', onsubmit: (e) => { e.preventDefault(); const d = formData(e.target); if (d.from > d.to) return toast('بازه نامعتبر است', true); st.from = d.from; st.to = d.to; q.status = d.status; q.page = 1; draw(); } },
        field('from', 'از تاریخ', { type: 'date', value: st.from }), field('to', 'تا تاریخ', { type: 'date', value: st.to }), sel('status', 'وضعیت', [['', 'همه'], ...Object.entries(E_ST)], q.status), h('button', { class: 'primary' }, 'نمایش'),
        w ? h('span', { class: 'row-actions' }, h('button', { type: 'button', onclick: build }, 'ساخت پیش‌نویس برای بازه'), h('button', { type: 'button', onclick: exp }, 'خروجی JSON')) : null), list];
  })();
});

// ---------- TAB: payroll ----------
const P_ST = { draft: 'پیش‌نویس', approved: 'تأییدشده', paid: 'پرداخت‌شده' };
const jMonthOf = (iso) => { const [y, m] = toJalali(...iso.split('-').map(Number)); return `${JMONTHS[m - 1]} ${toPref(y)}`; };
const periodOpts = () => { const o = [], d = new Date(); for (let i = -3; i < 18; i++) { const x = new Date(d.getFullYear(), d.getMonth() - i, 15); const v = `${x.getFullYear()}-${_p2(x.getMonth() + 1)}`; o.push([v, jMonthOf(v + '-15') + ' (' + v + ')']); } return o; };
PAGES.payroll = async (host) => withSubs(host, 'pay', [['run', 'محاسبه و فیش‌ها'], ['emp', 'کارمندان'], ['params', 'پارامترهای سال'], ['sum', 'خلاصه']], (k, redraw) => {
  const w = WRITER();
  if (k === 'emp') return (async () => {
    const emps = await A.get('/payroll/employees');
    const form = (e0) => { let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); const b = { name: d.name, national_id: digits(d.nid) || null, position: d.pos || null, hire_date: d.hire || null, base_daily_toman: digits(d.daily || '0'), married: !!d.married, children: Number(digits(d.kids || '0')), insured: !!d.insured, bank_account: d.bank || null };
      if (b.national_id && !/^\d{10}$/.test(b.national_id)) return toast('کد ملی ۱۰ رقم است', true); if (e0) await A.put('/payroll/employees/' + e0.id, { ...b, active: e0.active }); else await A.post('/payroll/employees', b); close(); toast('ذخیره شد'); redraw(); }) },
      field('name', 'نام و نام خانوادگی', { required: true, maxlength: 80, value: e0?.name || '' }), numField('nid', 'کد ملی', { maxlength: 10, value: e0?.national_id || '' }), field('pos', 'سمت', { maxlength: 60, value: e0?.position || '' }), field('hire', 'تاریخ استخدام', { type: 'date', value: e0?.hire_date || '' }),
      amountInput('daily', 'دستمزد روزانه (۰ = حداقل دستمزد)', e0 ? e0.base_daily_toman : '0'), numField('kids', 'تعداد فرزند', { value: e0 ? e0.children : 0, maxlength: 2 }), field('bank', 'شماره حساب / شبا', { maxlength: 40, dir: 'ltr', value: e0?.bank_account || '' }),
      chk('married', 'متأهل', e0?.married), chk('insured', 'بیمه‌شده', e0 ? e0.insured : true), h('button', { class: 'primary' }, 'ذخیره')); close = modal(e0 ? 'ویرایش کارمند' : 'کارمند جدید', f); };
    return [w ? subBtns(btn('+ کارمند جدید', async () => form(null), 'primary')) : null, report({ title: 'کارمندان', rows: emps, empty: 'کارمندی ثبت نشده است.', cols: [C('نام', (x) => x.name), C('سمت', (x) => x.position || ''), C('کد ملی', (x) => (x.national_id ? toPref(x.national_id) : '')), CN('دستمزد روزانه', (x) => (N(x.base_daily_toman) ? x.base_daily_toman : 'حداقل')), C('وضعیت', (x) => (x.active ? 'فعال' : 'غیرفعال')),
      ...(w ? [C('', (x) => h('span', { class: 'row-actions' }, btn('ویرایش', async () => form(x), 'mini'), btn(x.active ? 'غیرفعال' : 'فعال', async () => { await A.put('/payroll/employees/' + x.id, { active: !x.active }); redraw(); }, 'mini'),
        btn('حذف', async () => { if (!confirm(`«${x.name}» حذف شود؟`)) return; await A.del('/payroll/employees/' + x.id); toast('حذف شد'); redraw(); }, 'mini danger')), { csv: () => '' })] : [])] })];
  })();
  if (k === 'params') return (async () => {
    const list = await A.get('/payroll/params'); const o = ST.pyear || (ST.pyear = list[0]?.year || ''); const p0 = list.find((x) => x.year === ST.pyear) || list[0];
    const TF = [['min_daily_toman', 'حداقل دستمزد روزانه'], ['housing', 'حق مسکن'], ['bon', 'بن خواربار'], ['marriage', 'حق تأهل'], ['seniority_daily', 'پایه سنوات (روزانه)'], ['tax_exempt_monthly', 'معافیت ماهانه مالیات']], IF = [['child_days_factor', 'ضریب روز برای حق اولاد'], ['worker_ins_pct', 'بیمه سهم کارگر ٪'], ['employer_ins_pct', 'بیمه سهم کارفرما ٪'], ['unemployment_pct', 'بیمه بیکاری ٪'], ['insurance_cap_days', 'سقف بیمه (برابر حداقل روزانه)']];
    const br = (p0?.tax_brackets || [[null, 0]]).map(([u, p]) => ({ u: u == null ? '' : S(u), p: S(p) })); const tb = h('tbody');
    const drawB = () => tb.replaceChildren(...br.map((b, i) => h('tr', {}, h('td', {}, h('input', { 'aria-label': 'سقف ردیف ' + (i + 1), dir: 'ltr', inputmode: 'numeric', placeholder: i === br.length - 1 ? 'بدون سقف' : '', value: b.u ? fa(b.u) : '', disabled: i === br.length - 1 || undefined, oninput: (e) => { b.u = digits(e.target.value); e.target.value = b.u ? fa(b.u) : ''; } })),
      h('td', {}, h('input', { 'aria-label': 'درصد ردیف ' + (i + 1), dir: 'ltr', inputmode: 'numeric', value: toPref(b.p), oninput: (e) => { b.p = digits(e.target.value); } })), h('td', {}, h('button', { type: 'button', class: 'mini danger', 'aria-label': 'حذف', disabled: br.length < 2 || undefined, onclick: () => { br.splice(i, 1); drawB(); } }, '✕')))));
    drawB();
    const yearSel = h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); ST.pyear = digits(formData(e.target).y); redraw(); } }, numField('y', 'سال شمسی', { value: ST.pyear, maxlength: 4 }), h('button', {}, 'نمایش / ایجاد سال جدید'), h('small', { class: 'muted' }, 'سال جدید از آخرین سال کپی می‌شود.'));
    const f = h('form', { class: 'table-card-wrap', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); const body = {};
      for (const [kk] of TF) body[kk] = digits(d[kk]); for (const [kk] of IF) body[kk] = Number(digits(d[kk]));
      body.tax_brackets = br.map((b, i) => [i === br.length - 1 ? null : b.u, Number(b.p || 0)]); if (br.slice(0, -1).some((b) => !b.u)) return toast('سقف همه ردیف‌ها به‌جز آخری لازم است', true);
      await A.put('/payroll/params/' + ST.pyear, body); toast('پارامترها ذخیره شد'); redraw(); }) },
      h('h4', {}, `پارامترهای حقوق سال ${toPref(ST.pyear || '—')}`), note('warn', 'جدول از منابع عمومی است؛ با بخشنامه سال جاری تطبیق دهید.'),
      h('div', { class: 'form-grid' }, TF.map(([kk, l]) => amountInput(kk, l, p0?.[kk] ?? '', {})), IF.map(([kk, l]) => numField(kk, l, { value: p0?.[kk] ?? '', maxlength: 3 }))),
      h('h4', {}, 'جدول پلکانی مالیات ماهانه'), h('div', { class: 'acc2-tw' }, h('table', { class: 'acc2-tbl' }, h('thead', {}, h('tr', {}, ['تا سقف (تومان)', 'نرخ ٪', ''].map((t) => h('th', {}, t)))), tb)),
      h('div', { class: 'row-actions' }, btn('+ ردیف', async () => { br.splice(br.length - 1, 0, { u: '', p: '0' }); drawB(); }, 'mini'), w ? h('button', { class: 'primary' }, 'ذخیره پارامترها') : null));
    return [yearSel, p0 ? f : note('warn', 'پارامتری برای این سال نیست؛ سال را وارد و نمایش دهید.'), h('p', { class: 'muted' }, 'تغییر پارامترها روی فیش‌های تأییدشده اثر ندارد؛ برای پیش‌نویس‌ها «محاسبه» را دوباره بزنید.'), LINKS_PAY];
  })();
  if (k === 'sum') { const st = fst('paysum'); const e = h('div'); e.append(filtered(st, {}, async () => { const s = await A.get('/payroll/summary' + qs({ from: st.from, to: st.to }));
    return [h('div', { class: 'acc-metrics-grid' }, kpi('ناخالص', moneyN(s.totals.gross), '#0984e3'), kpi('خالص پرداختی', moneyN(s.totals.net), '#00b894'), kpi('مالیات حقوق', moneyN(s.totals.tax), '#d63031'), kpi('بیمه (کارگر+کارفرما+بیکاری)', moneyN(N(s.totals.worker_ins) + N(s.totals.employer_ins) + N(s.totals.unemployment)), '#8e44ad'),
      kpi('حقوق پرداختنی', moneyN(s.payable.salary), '#e67e22'), kpi('بیمه پرداختنی', moneyN(s.payable.insurance), '#e67e22'), kpi('مالیات پرداختنی', moneyN(s.payable.tax), '#e67e22')),
      report({ title: 'خلاصه ماهانه حقوق', rows: s.by_period, empty: 'حقوقی ثبت نشده است.', cols: [C('ماه', (x) => jMonthOf(x.period + '-15'), { csv: (x) => x.period }), CN('تعداد', (x) => x.count), C('وضعیت', (x) => P_ST[x.status] || x.status), CN('ناخالص', (x) => x.gross), CN('خالص', (x) => x.net), CN('مالیات', (x) => x.tax), CN('بیمه', (x) => x.insurance), C('واریز بیمه', (x) => (x.insurance_remitted ? '✓' : '—')), C('واریز مالیات', (x) => (x.tax_remitted ? '✓' : '—'))] })]; })); return e; }
  return payrollRun(redraw);
});
const LINKS_PAY = h('section', { class: 'table-card-wrap acc2-links' }, h('h4', {}, 'پیوندهای رسمی'),
  h('ul', {}, h('li', {}, h('a', { href: 'https://eservices.tamin.ir', target: '_blank', rel: 'noopener noreferrer' }, 'سامانه خدمات الکترونیک تأمین اجتماعی'), ' — لیست بیمه و پرداخت حق بیمه (eservices.tamin.ir)'),
    h('li', {}, h('a', { href: 'https://my.tax.gov.ir', target: '_blank', rel: 'noopener noreferrer' }, 'درگاه ملی خدمات مالیاتی'), ' — مالیات حقوق (my.tax.gov.ir)')),
  h('small', { class: 'muted' }, 'این نرم‌افزار لیست بیمه یا اظهارنامه‌ای به این سامانه‌ها ارسال نمی‌کند؛ فقط اسناد حسابداری را ثبت می‌کند.'));
async function payrollRun(redraw) {
  const w = WRITER(), o = ST.prun || (ST.prun = { period: todayIso().slice(0, 7) });
  const slips = await A.get('/payroll/payslips' + qs({ period: o.period })); const emps = await A.get('/payroll/employees' + qs({ active: 1 }));
  const status = slips.length ? slips[0].status : 'none', anyNonDraft = slips.some((s) => s.status !== 'draft');
  const runF = () => { let close; const ov = {}; const rows = emps.map((e) => h('tr', {}, h('td', {}, e.name), ...['days', 'overtime_hours', 'overtime_toman', 'bonus_toman', 'other_deduction_toman'].map((k) => h('td', {}, h('input', { 'aria-label': k + ' ' + e.name, dir: 'ltr', inputmode: 'numeric', placeholder: k === 'days' ? '۳۰' : '۰', style: 'min-width:90px', oninput: (ev) => { const v = digits(ev.target.value); ev.target.value = v ? fa(v) : ''; (ov[e.id] ||= {})[k] = v === '' ? undefined : Number(v) || v; } })))));
    const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const clean = {}; for (const [id, v] of Object.entries(ov)) { const x = Object.fromEntries(Object.entries(v).filter(([, y]) => y !== undefined).map(([a, b]) => [a, a === 'days' || a === 'overtime_hours' ? Number(b) : S(b)])); if (Object.keys(x).length) clean[id] = x; }
      const r = await A.post('/payroll/run', { period: o.period, overrides: clean }); close(); toast(`${fa(r.count)} فیش محاسبه شد`); redraw(); }) },
      h('p', { class: 'muted' }, 'روز کارکرد پیش‌فرض ۳۰ است. خالی = پیش‌فرض.'), h('div', { class: 'acc2-tw' }, h('table', { class: 'acc2-tbl' }, h('thead', {}, h('tr', {}, ['کارمند', 'روز کارکرد', 'اضافه‌کار (ساعت)', 'اضافه‌کار (تومان)', 'پاداش', 'کسورات دیگر'].map((t) => h('th', {}, t)))), h('tbody', {}, rows))), h('button', { class: 'primary' }, 'محاسبه حقوق')); close = modal(`محاسبه حقوق ${jMonthOf(o.period + '-15')}`, f); };
  const payF = (kind) => { let close; const f = h('form', { class: 'stack', onsubmit: gl(async (e) => { e.preventDefault(); const d = formData(e.target); const base = { period: o.period, from: d.f, date: d.date || undefined, ...(d.tid ? { treasury_id: Number(d.tid) } : {}) };
    await A.post(kind === 'pay' ? '/payroll/pay' : '/payroll/remit', kind === 'pay' ? base : { ...base, kind }); close(); toast('ثبت شد'); redraw(); }) }, sel('f', 'از', [['bank', 'بانک'], ['cash', 'صندوق']], 'bank'), field('date', 'تاریخ', { type: 'date', value: todayIso() }), h('button', { class: 'primary' }, 'ثبت')); close = modal({ pay: 'پرداخت حقوق', insurance: 'واریز بیمه', tax: 'واریز مالیات حقوق' }[kind], f); };
  const view = async (s) => { const d = await A.get('/payroll/payslips/' + s.id); const L = [['دستمزد پایه', d.base], ['حق مسکن', d.housing], ['بن', d.bon], ['حق تأهل', d.marriage], ['حق اولاد', d.child], ['سنوات', d.seniority], ['اضافه‌کار', d.overtime_toman], ['پاداش', d.bonus_toman], ['جمع ناخالص', d.gross], ['حقوق مشمول بیمه', d.insurable], ['بیمه سهم کارگر', d.worker_ins], ['مشمول مالیات', d.taxable], ['مالیات', d.tax], ['سایر کسورات', d.other_deduction_toman], ['خالص پرداختی', d.net], ['— بیمه سهم کارفرما', d.employer_ins], ['— بیمه بیکاری', d.unemployment]];
    const area = h('div', { class: 'acc2-print-area' }, dl([['کارمند', d.employee_name], ['ماه', jMonthOf(d.period + '-15')], ['روز کارکرد', fa(d.days)], ['دستمزد روزانه', money(d.daily_toman)]]), dataTable([C('شرح', (r) => r[0]), CN('مبلغ (تومان)', (r) => r[1])], L.filter((r) => N(r[1]) || /خالص|ناخالص/.test(r[0]))));
    modal(`فیش حقوقی ${d.employee_name}`, area, h('div', { class: 'row-actions acc2-noprint' }, btn('چاپ فیش', async () => printNode(area, `فیش حقوقی ${d.employee_name} — ${jMonthOf(d.period + '-15')}`), 'mini'))); };
  const tot = (k) => S(slips.reduce((s, x) => s + N(x[k]), 0));
  return [h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); o.period = formData(e.target).p; redraw(); } }, sel('p', 'ماه', periodOpts(), o.period), h('button', { class: 'primary' }, 'نمایش'), h('span', {}, 'وضعیت: ', status === 'none' ? 'محاسبه نشده' : h('b', {}, P_ST[status] || status))),
    w ? subBtns(btn(slips.length ? 'محاسبه مجدد (پیش‌نویس‌ها)' : 'محاسبه حقوق', async () => runF(), 'primary'), slips.length && status === 'draft' ? btn('تأیید و صدور سند حقوق', async () => { if (!confirm(`حقوق ${jMonthOf(o.period + '-15')} تأیید و یک سند دائم صادر می‌شود؛ پس از آن قابل محاسبه مجدد نیست. ادامه می‌دهید؟`)) return; const r = await A.post('/payroll/approve', { period: o.period }); toast(`سند حقوق شماره ${fa(r.voucher.number ?? r.voucher.id)} صادر شد`); redraw(); }) : null,
      status === 'approved' ? btn('پرداخت حقوق', async () => payF('pay')) : null, anyNonDraft ? btn('واریز بیمه', async () => payF('insurance')) : null, anyNonDraft ? btn('واریز مالیات حقوق', async () => payF('tax')) : null) : null,
    report({ title: `فیش‌های حقوقی ${jMonthOf(o.period + '-15')}`, rows: slips, empty: 'برای این ماه فیشی نیست.', cols: [C('کارمند', (x) => x.employee_name), CN('روز', (x) => x.days), CN('ناخالص', (x) => x.gross), CN('بیمه کارگر', (x) => x.worker_ins), CN('مالیات', (x) => x.tax), CN('خالص', (x) => x.net), C('وضعیت', (x) => P_ST[x.status] || x.status), C('', (x) => btn('فیش', async () => view(x), 'mini'), { csv: () => '' })],
      foot: slips.length ? ['جمع', '', tot('gross'), tot('worker_ins'), tot('tax'), tot('net'), '', ''] : null }), LINKS_PAY];
}

// ---------- shell ----------
const TABS = [['dash', 'داشبورد مالی'], ['vouchers', 'اسناد حسابداری'], ['review', 'مرور حساب و دفاتر'], ['trial', 'تراز آزمایشی'], ['statements', 'صورت‌های مالی'], ['treasury', 'خزانه و بانک'], ['parties', 'طرف‌حساب‌ها'], ['tax', 'مالیات و صورتحساب الکترونیکی'], ['payroll', 'حقوق و دستمزد'], ['assets', 'دارایی، بودجه و مراکز هزینه'], ['yearend', 'سال مالی و پایان سال']];
// extension point: later phases push [key,label] to V.accountingTabs.tabs and set V.accountingTabs.pages[key] = async (host) => {...}
V.accountingTabs = { tabs: TABS, pages: PAGES };
let HOST = null;
function setTab(t) { ST.tab = t; paintShell(); }
function paintShell() {
  const bar = h('div', { class: 'tabs acc2-tabs', role: 'tablist', 'aria-label': 'بخش‌های حسابداری' }, TABS.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': k === ST.tab ? 'true' : 'false', class: k === ST.tab ? 'on' : '', onclick: () => setTab(k) }, l)));
  const body = h('div', { class: 'acc2-body' });
  HOST.replaceChildren(!WRITER() ? note('warn', 'دسترسی شما فقط مشاهده است؛ ثبت و ویرایش غیرفعال شده است.') : null, bar, body);
  load(body, async () => { const c = h('div'); await PAGES[ST.tab](c); return c; });
}
V.accounting = async (box) => { HOST = box; REF.clear(); if (!PAGES[ST.tab]) ST.tab = 'dash'; paintShell(); };
})();
