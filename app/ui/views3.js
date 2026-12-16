// ---------- Tables: salon floor plan by zone, per-table QR, reservations ----------
const TSTATUS = { free: 'آزاد', reserved: 'رزرو', occupied: 'اشغال', awaiting_settle: 'آماده تسویه' };
const SHAPE = { square: 'مربع', round: 'گرد', rect: 'مستطیل' };
const RSTATUS = { booked: 'رزرو شده', arrived: 'حاضر شد', completed: 'پایان یافته', cancelled: 'لغو شده', expired: 'منقضی (عدم حضور)' };
const fdt = (s) => fd(s, true);
const nowLocalIso = (plusMin = 0) => { const d = new Date(Date.now() + plusMin * 60000); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

function modal(title, ...kids) {
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const ov = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', onclick: (e) => { if (e.target === ov) close(); } },
    h('div', { class: 'modal-box' }, h('header', {}, h('h3', {}, title), h('button', { type: 'button', class: 'x', 'aria-label': 'بستن', onclick: close }, '✕')), h('div', { class: 'mb' }, ...kids)));
  document.body.append(ov); document.addEventListener('keydown', esc); return close;
}
V._qr = V._qr || new Map();
async function qrBlobUrl(id, code) { const k = id + ':' + (code || ''); if (code && V._qr.has(k)) return V._qr.get(k); const u = URL.createObjectURL(await api('GET', `/tables/${id}/qr.svg`)); if (code) V._qr.set(k, u); return u; }
// Prints a sheet of QR stickers (one per table) through the OS print dialog.
async function printQrSheet(list) {
  const cells = [];
  for (const t of list) { const u = await qrBlobUrl(t.id); cells.push(h('div', { class: 'qrcell' }, h('b', {}, t.name), h('small', {}, t.zone_name || ''), h('img', { src: u, alt: 'QR ' + t.name }), h('small', {}, 'برای دیدن منو و ثبت سفارش اسکن کنید'))); }
  document.querySelector('#qrsheet')?.remove();
  const sheet = h('div', { id: 'qrsheet', dir: 'rtl' }, cells); document.body.append(sheet);
  const done = () => { sheet.remove(); window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); setTimeout(() => window.print(), 300);
}

V.tables = async (box, opts = {}) => {
  const tab = opts.tab || 'map', zoneSel = opts.zone ?? 'all', editing = !!opts.edit;
  const [ts, zones, sum, mods, calls] = await Promise.all([api('GET', '/tables'), api('GET', '/tables/zones'), api('GET', '/tables/summary'), api('GET', '/modules'), api('GET', '/tables/calls/pending').catch(() => [])]);
  const admin = state.role === 'admin', resOn = !!mods.find((m) => m.key === 'reservations' && m.effective);
  const reload = (o = {}) => V.tables(box, { tab, zone: zoneSel, edit: editing, ...o });
  const count = (k) => ts.filter((t) => t.status === k).length;
  const kpi = h('div', { class: 'tkpi' }, ['free', 'reserved', 'occupied', 'awaiting_settle'].map((k) => h('div', { class: 'k st-' + k }, h('i'), h('b', {}, fa(count(k))), h('span', {}, TSTATUS[k]))),
    h('div', { class: 'k seats' }, h('b', {}, fa(ts.reduce((s, t) => s + t.seats, 0))), h('span', {}, 'ظرفیت کل (نفر)')));
  const callBar = calls.length ? h('div', { class: 'callbar' }, calls.map((c) => h('div', { class: 'call ' + c.kind }, h('b', {}, c.kind === 'bill' ? 'درخواست صورتحساب' : 'درخواست گارسون'), h('span', {}, c.table_name), h('small', {}, age(c.created_at)),
    btn('انجام شد', async () => { await api('POST', `/tables/calls/${c.id}/handle`); reload(); }, 'mini')))) : null;
  if (calls.length > (V._lastCalls || 0)) beep(); V._lastCalls = calls.length;

  const zoneTabs = h('div', { class: 'tabs ztabs' }, h('button', { class: zoneSel === 'all' ? 'on' : '', onclick: () => reload({ zone: 'all' }) }, 'همه فضاها', h('span', { class: 'cnt' }, fa(ts.length))),
    zones.map((z) => h('button', { class: 'zt' + (String(zoneSel) === String(z.id) ? ' on' : ''), style: `--zc:${z.color}`, onclick: () => reload({ zone: z.id }) }, z.name, h('span', { class: 'cnt' }, fa(z.tables)))));

  const tabs = h('div', { class: 'tabs' }, h('button', { class: tab === 'map' ? 'on' : '', onclick: () => reload({ tab: 'map' }) }, 'نقشه سالن'),
    resOn ? h('button', { class: tab === 'res' ? 'on' : '', onclick: () => reload({ tab: 'res' }) }, 'رزروها') : null,
    h('span', { class: 'tools' }, btn('⟳ رفرش', async () => { toast('به‌روزرسانی شد'); reload(); }, 'mini'), admin ? [btn('+ میز جدید', () => tableForm(null)), btn('مدیریت فضاها', zonesDialog), btn(editing ? 'پایان ویرایش چیدمان' : 'ویرایش چیدمان', () => reload({ edit: !editing }), editing ? 'primary' : ''), btn('چاپ QR همه میزها', () => printQrSheet(ts))] : null));

  // ----- table dialogs -----
  function tableForm(t) {
    const zoneOf = (id) => zones.find((z) => z.id === Number(id)), first = zones.find((z) => z.id === t?.zone_id) || zones[0];
    const zsel = h('select', { name: 'zone' }, zones.map((z) => h('option', { value: z.id, selected: (t ? t.zone_id === z.id : z.id === first?.id) || undefined }, `${z.name}${z.kind === 'gazebo' ? ' (آلاچیق)' : ''}`)));
    const nameF = field('name', 'نام / شماره', { value: t?.name || '', required: true, maxlength: 60 });
    const seatsF = numField('seats', 'تعداد نفرات (ظرفیت)', { value: String(t?.seats ?? 4), required: true });
    const subF = numField('sub', 'تعداد میز داخل آلاچیق', { value: String(t?.sub_tables ?? 0) });
    const shapeF = h('label', {}, 'شکل', h('select', { name: 'shape' }, Object.entries(SHAPE).map(([k, l]) => h('option', { value: k, selected: t?.shape === k || undefined }, l))));
    const sync = () => { const z = zoneOf(zsel.value), g = z?.kind === 'gazebo', plain = g && !z.has_tables;
      nameF.firstChild.textContent = g ? 'شماره / نام آلاچیق' : 'نام / شماره میز'; subF.hidden = !(g && z.has_tables); seatsF.hidden = plain; shapeF.hidden = plain; };
    zsel.addEventListener('change', sync);
    const f = h('form', { class: 'stack', onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target), z = zoneOf(d.zone), plain = z?.kind === 'gazebo' && !z.has_tables;
      const payload = { name: d.name, seats: plain ? (t?.seats || 4) : Number(digits(d.seats)), zone_id: d.zone ? Number(d.zone) : null, shape: plain ? (t?.shape || 'square') : d.shape, sub_tables: z?.kind === 'gazebo' && z.has_tables ? Number(digits(d.sub)) || 0 : 0 };
      t ? await api('PUT', '/tables/' + t.id, payload) : await api('POST', '/tables', payload); close(); toast('ذخیره شد'); reload(); }) },
      h('label', {}, 'فضا', zsel), nameF, seatsF, subF, shapeF, h('p', { class: 'muted' }, 'جای میز یا آلاچیق را پس از ذخیره با «ویرایش چیدمان» روی نقشه فضا بکشید و رها کنید.'), h('button', { class: 'primary' }, t ? 'ذخیره تغییرات' : 'افزودن'));
    sync(); const close = modal(t ? 'ویرایش ' + t.name : 'میز / آلاچیق جدید', f);
  }
  function zonesDialog() {
    const body = h('div', { class: 'stack' });
    const KIND = { hall: 'سالن / فضای میزدار', gazebo: 'آلاچیق' };
    const row = (z) => { const kindSel = h('select', { name: 'kind', 'aria-label': 'نوع فضا' }, Object.entries(KIND).map(([k, l]) => h('option', { value: k, selected: z.kind === k || undefined }, l)));
      const hasT = h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'has', checked: !!z.has_tables || undefined }), 'میزدار');
      const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: guard(async (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 4 * 1024 * 1024) return toast('حجم نقشه بیش از ۴ مگابایت است', true); await api('POST', `/tables/zones/${z.id}/map`, undefined, { type: f.type, data: f }); toast('نقشه بارگذاری شد'); await draw(); reload(); }) });
      return h('form', { class: 'zcard', style: `--zc:${z.color}`, onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target); await api('PUT', '/tables/zones/' + z.id, { name: d.name, color: d.color, kind: d.kind, has_tables: !!d.has }); toast('ذخیره شد'); await draw(); reload(); }) },
        h('div', { class: 'zl1' }, h('input', { type: 'color', name: 'color', value: z.color, 'aria-label': 'رنگ' }), h('input', { name: 'name', value: z.name, maxlength: 40, 'aria-label': 'نام فضا' })),
        h('div', { class: 'zl2' }, kindSel, hasT),
        h('small', { class: 'muted zinfo' }, `${fa(z.tables)} مورد • ${fa(z.seats)} نفر`),
        h('div', { class: 'zl3' }, h('button', { class: 'mini primary' }, 'ذخیره'), file, btn(z.map_image ? 'تغییر نقشه' : 'بارگذاری نقشه', async () => file.click(), 'mini'),
          z.map_image ? btn('حذف نقشه', async () => { await api('DELETE', `/tables/zones/${z.id}/map`); await draw(); reload(); }, 'mini danger') : null,
          btn('حذف فضا', async () => { if (!confirm(`فضای «${z.name}» حذف شود؟`)) return; await api('DELETE', '/tables/zones/' + z.id); toast('فضا حذف شد'); await draw(); reload(); }, 'mini danger'))); };
    const draw = async () => { const zs = await api('GET', '/tables/zones'); zones.splice(0, zones.length, ...zs);
      body.replaceChildren(zs.map(row),
        h('form', { class: 'zcard zadd', onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target); await api('POST', '/tables/zones', { name: d.name, color: d.color, kind: d.kind, has_tables: !!d.has }); toast('فضا افزوده شد'); await draw(); reload(); }) },
          h('div', { class: 'zl1' }, h('input', { type: 'color', name: 'color', value: '#6c5ce7', 'aria-label': 'رنگ' }), h('input', { name: 'name', placeholder: 'نام فضای جدید (مثلاً تراس یا آلاچیق‌ها)', required: true, maxlength: 40 })),
          h('div', { class: 'zl2' }, h('select', { name: 'kind', 'aria-label': 'نوع فضا' }, Object.entries(KIND).map(([k, l]) => h('option', { value: k }, l))), h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'has', checked: true }), 'میزدار')),
          h('div', { class: 'zl3' }, h('button', { class: 'primary mini' }, '+ افزودن فضا')))); };
    draw(); modal('مدیریت فضاها (تغییرات بلافاصله اعمال می‌شود)', body, h('p', { class: 'muted' }, 'آلاچیق بدون «میزدار» فقط شماره و چیدمان دارد؛ با «میزدار» می‌توانید تعداد میز داخل آن را هم ثبت کنید. فضایی که مورد ثبت‌شده دارد قابل حذف نیست.'));
  }
  async function tableDrawer(t) {
    const qr = h('img', { class: 'qrimg', alt: 'QR ' + t.name }); qrBlobUrl(t.id).then((u) => (qr.src = u));
    const qrs = await api('GET', `/tables/${t.id}/qr-url`);
    const others = ts.filter((x) => x.id !== t.id && x.status === 'free');
    const close = modal(`${t.name} — ${t.zone_name || ''}`,
      h('div', { class: 'drawer' }, h('div', { class: 'dleft' },
        h('div', { class: 'tmeta' }, h('span', { class: 'pill st-' + t.status }, TSTATUS[t.status]), h('span', {}, `${fa(t.seats)} نفر`), h('span', {}, SHAPE[t.shape])),
        t.invoice_number ? h('p', {}, 'فاکتور باز: ', h('b', {}, '#' + fa(t.invoice_number)), t.seated_minutes != null ? ` — ${fa(t.seated_minutes)} دقیقه از نشستن` : '') : null,
        t.reservation ? h('p', { class: 'note-res' }, `رزرو: ${t.reservation.customer_name} — ${fdt(t.reservation.start_at)} — ${fa(t.reservation.party_size)} نفر`) : null,
        t.next_reservation ? h('p', { class: 'muted' }, `رزرو بعدی: ${t.next_reservation.customer_name} — ${fdt(t.next_reservation.start_at)}`) : null,
        h('div', { class: 'row-actions' },
          t.invoice_number ? btn('رفتن به صندوق', () => { close(); show('pos'); }) : null,
          t.status === 'free' ? btn('ثبت سفارش', () => { close(); show('pos'); }) : null,
          t.status === 'reserved' && !t.reservation ? btn('آزاد کردن', async () => { await api('PUT', `/tables/${t.id}/status`, { status: 'free' }); close(); reload(); }) : null,
          t.reservation ? btn('آزاد کردن (لغو رزرو)', async () => { await api('PUT', `/tables/${t.id}/status`, { status: 'free' }); close(); reload(); }) : null,
          resOn && t.status === 'free' ? btn('رزرو این میز', () => { close(); reservationForm(t); }) : null),
        t.invoice_number && others.length ? h('form', { class: 'row', onsubmit: guard(async (e) => { e.preventDefault(); await api('POST', `/tables/${t.id}/move`, { to_table_id: Number(formData(e.target).to) }); close(); toast('فاکتور جابه‌جا شد'); reload(); }) },
          h('label', {}, 'جابه‌جایی مهمان‌ها به میز', h('select', { name: 'to' }, others.map((o) => h('option', { value: o.id }, `${o.name} (${fa(o.seats)} نفر)`)))), h('button', {}, 'جابه‌جا کن')) : null,
        admin ? h('div', { class: 'row-actions' }, btn('ویرایش', () => { close(); tableForm(t); }), btn('QR جدید (باطل‌کردن قبلی)', async () => { if (confirm('QR فعلی از کار می‌افتد. ادامه؟')) { await api('POST', `/tables/${t.id}/rotate-qr`); close(); reload(); } }), btn('حذف میز', async () => { if (confirm('میز حذف شود؟')) { await api('DELETE', '/tables/' + t.id); close(); reload(); } }, 'danger')) : null),
      h('div', { class: 'dright' }, qr, h('small', { class: 'muted ltr' }, qrs.local),
        qrs.online ? h('div', {}, h('small', { class: 'muted' }, 'آدرس آنلاین (خارج از شبکه رستوران):'), h('small', { class: 'muted ltr' }, qrs.online)) : h('small', { class: 'muted' }, 'برای QR آنلاین، «آدرس عمومی» را در همگام‌سازی تنظیم کنید.'),
        h('div', { class: 'row-actions' }, btn('چاپ QR این میز', () => printQrSheet([t])), h('a', { href: qrs.local, target: '_blank', rel: 'noopener' }, 'باز کردن منو')))));
  }
  function reservationForm(pre) {
    let party = 2;
    const close = modal('رزرو میز', h('form', { class: 'stack', onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target);
      await api('POST', '/reservations', { table_id: Number(d.table), customer_name: d.name, mobile: digits(d.mobile), party_size: Number(digits(d.party)), start_at: d.at, note: d.note || undefined }); close(); toast('رزرو ثبت شد'); reload({ tab: 'res' }); }) },
      h('label', {}, 'میز', h('select', { name: 'table' }, ts.map((t) => h('option', { value: t.id, selected: pre?.id === t.id || undefined }, `${t.name} — ${t.zone_name || ''} (${fa(t.seats)} نفر)`)))),
      field('name', 'نام مشتری', { required: true }), field('mobile', 'موبایل', { required: true, inputmode: 'numeric', placeholder: '۰۹…' }), numField('party', 'تعداد نفرات', { value: '2', required: true }),
      field('at', 'زمان رزرو', { type: 'datetime-local', required: true, value: nowLocalIso(60), min: nowLocalIso(0) }), field('note', 'توضیح (اختیاری)', { maxlength: 200 }),
      h('p', { class: 'muted' }, 'میز تا ۱۵ دقیقه بعد از زمان رزرو نگه داشته می‌شود؛ در صورت عدم حضور، رزرو خودکار لغو و میز آزاد می‌شود.'), h('button', { class: 'primary' }, 'ثبت رزرو')));
  }

  // ----- floor plan -----
  const visible = ts.filter((t) => zoneSel === 'all' || String(t.zone_id) === String(zoneSel));
  const groups = zones.map((z) => ({ z, list: visible.filter((t) => t.zone_id === z.id) })).filter((g) => g.list.length || (editing && zoneSel === 'all'));
  const pos = new Map(); // id -> {x,y} in %
  groups.forEach(({ list }) => { const cols = Math.max(1, Math.ceil(Math.sqrt(list.length * 1.6))); list.forEach((t, i) => pos.set(t.id, { x: t.pos_x ?? ((i % cols) + 0.5) / cols * 100, y: t.pos_y ?? ((Math.floor(i / cols) + 0.5) / Math.ceil(list.length / cols)) * 100 })); });
  const qrThumb = (t) => { const im = h('img', { class: 'tqr', alt: 'QR ' + t.name, draggable: 'false' }); qrBlobUrl(t.id, t.code).then((u) => (im.src = u)).catch(() => im.remove()); return im; };
  const tcard = (t) => {
    const p = pos.get(t.id);
    const el = h('button', { type: 'button', class: `tbl shape-${t.shape} ts-${t.status}` + (t.new_order ? ' neworder' : '') + (t.calls.length ? ' calling' : ''), style: `left:${p.x}%;top:${p.y}%;--zc:${t.zone_color || '#6c5ce7'}`, 'data-id': t.id, onclick: () => { if (!editing) tableDrawer(t); } },
      h('b', {}, t.name), t.zone_kind === 'gazebo' && !t.zone_has_tables ? h('small', {}, 'آلاچیق') : h('small', {}, `${fa(t.seats)} نفر${t.zone_kind === 'gazebo' && t.sub_tables ? ' • ' + fa(t.sub_tables) + ' میز' : ''}`), qrThumb(t),
      t.reservation ? h('em', {}, t.reservation.customer_name) : t.next_reservation ? h('em', { class: 'soft' }, 'رزرو بعدی ' + ft(t.next_reservation.start_at)) : null,
      t.status === 'awaiting_settle' ? h('em', {}, 'تسویه!') : t.status === 'occupied' && t.seated_minutes != null ? h('em', { class: 'soft' }, fa(t.seated_minutes) + ' دقیقه') : null,
      t.calls.length ? h('span', { class: 'bell' }, t.calls.includes('bill') ? 'صورتحساب' : 'گارسون') : null);
    if (editing) {
      let drag = null;
      el.addEventListener('pointerdown', (e) => { drag = { room: el.parentElement.getBoundingClientRect() }; el.setPointerCapture(e.pointerId); el.classList.add('drag'); });
      el.addEventListener('pointermove', (e) => { if (!drag) return; const x = Math.min(94, Math.max(6, ((e.clientX - drag.room.left) / drag.room.width) * 100)), y = Math.min(92, Math.max(8, ((e.clientY - drag.room.top) / drag.room.height) * 100)); pos.set(t.id, { x, y }); el.style.left = x + '%'; el.style.top = y + '%'; });
      el.addEventListener('pointerup', () => { drag = null; el.classList.remove('drag'); });
    }
    return el;
  };
  const plan = h('div', { class: 'plan' + (editing ? ' editing' : '') }, groups.length ? groups.map(({ z, list }) => h('section', { class: 'room', style: `--zc:${z.color}` },
    h('header', {}, h('b', {}, z.name), h('small', {}, `${fa(list.length)} میز • ${fa(list.reduce((s, t) => s + t.seats, 0))} نفر • ${fa(list.filter((t) => t.status === 'free').length)} آزاد`)),
    h('div', { class: 'floor' + (z.map_image ? ' hasmap' : ''), style: z.map_image ? '' : `min-height:${Math.max(170, Math.ceil(list.length / Math.max(1, Math.ceil(Math.sqrt(list.length * 1.6)))) * 130 + 30)}px` },
      z.map_image ? h('img', { class: 'floormap', src: z.map_image, alt: 'نقشه ' + z.name, draggable: 'false' }) : null,
      list.length ? list.map(tcard) : h('p', { class: 'muted empty' }, 'میزی در این فضا نیست')))) : h('p', { class: 'muted' }, 'میزی ثبت نشده است. با «+ میز جدید» شروع کنید.'));
  const legend = h('div', { class: 'legend' }, Object.entries(TSTATUS).map(([k, l]) => h('span', { class: 'lg st-' + k }, h('i'), l)), editing ? h('span', { class: 'muted' }, ' — میزها را بکشید و در جای دلخواه رها کنید؛ سپس «ذخیره چیدمان».') : null,
    editing ? btn('ذخیره چیدمان', async () => { await api('PUT', '/tables/layout', { tables: [...pos].map(([id, p]) => ({ id, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })) }); toast('چیدمان ذخیره شد'); reload({ edit: false }); }, 'primary') : null);

  // ----- reservations tab -----
  async function resTab() {
    const date = opts.date || nowLocalIso(0).slice(0, 10);
    const [list, cfg] = await Promise.all([api('GET', '/reservations?date=' + date), api('GET', '/reservations/config')]);
    const left = (r) => { const m = Math.round((new Date(r.start_at).getTime() + cfg.grace_min * 60000 - Date.now()) / 60000); return m > 0 ? `مهلت حضور: ${fa(m)} دقیقه` : 'مهلت تمام شد'; };
    return h('div', {}, h('div', { class: 'row' }, h('div', { class: 'fld' }, h('span', { class: 'flab' }, 'تاریخ'), dateInput({ name: 'date', value: date, required: true, onchange: (i) => i.value && reload({ tab: 'res', date: i.value }) })), btn('+ رزرو جدید', () => reservationForm(null), 'primary')),
      h('div', { class: 'rlist' }, list.length ? list.map((r) => h('article', { class: 'rcard rs-' + r.status },
        h('header', {}, h('b', {}, ft(r.start_at)), h('span', {}, r.customer_name), h('span', { class: 'pill rs-' + r.status }, RSTATUS[r.status])),
        h('p', {}, `${r.table_name}${r.zone_name ? ' — ' + r.zone_name : ''} • ${fa(r.party_size)} نفر • ${r.mobile}`, r.source === 'online' ? h('em', { class: 'src' }, 'آنلاین') : null),
        r.note ? h('small', { class: 'muted' }, r.note) : null, r.status === 'booked' ? h('small', { class: 'hold' }, left(r)) : null,
        h('div', { class: 'row-actions' }, r.status === 'booked' ? [btn('مشتری رسید', async () => { await api('POST', `/reservations/${r.id}/arrive`); reload({ tab: 'res', date }); }, 'mini'), btn('لغو', async () => { await api('POST', `/reservations/${r.id}/cancel`); reload({ tab: 'res', date }); }, 'mini danger')] : null,
          r.status === 'arrived' ? btn('پایان', async () => { await api('POST', `/reservations/${r.id}/complete`); reload({ tab: 'res', date }); }, 'mini') : null))) : h('p', { class: 'muted' }, 'رزروی برای این روز نیست')),
      admin ? h('details', { class: 'neworder' }, h('summary', {}, 'قوانین رزرو'), h('form', { class: 'row', onsubmit: guard(async (e) => { e.preventDefault(); const d = formData(e.target);
        await api('PUT', '/reservations/config', { grace_min: Number(digits(d.g)), duration_min: Number(digits(d.d)), lead_min: Number(digits(d.l)), online_booking: !!d.o }); toast('ذخیره شد'); reload({ tab: 'res', date }); }) },
        numField('g', 'مهلت حضور (دقیقه، حداکثر ۱۵)', { value: String(cfg.grace_min) }), numField('d', 'مدت پیش‌فرض نشستن (دقیقه)', { value: String(cfg.duration_min) }), numField('l', 'نگه‌داشتن میز از چند دقیقه قبل', { value: String(cfg.lead_min) }),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'o', checked: cfg.online_booking || undefined }), 'رزرو آنلاین مشتری (برای تور مجازی / سایت)'), h('button', { class: 'primary' }, 'ذخیره'))) : null);
  }

  box.replaceChildren(callBar, kpi, tabs, tab === 'res' && resOn ? await resTab() : [zoneTabs, legend, plan]);
  V._live = () => { if (currentView === 'tables' && !editing) reload(); };
  clearInterval(V._tblTimer); V._tblTimer = setInterval(() => { if (currentView !== 'tables' || editing || document.querySelector('.overlay') || !document.body.contains(box.querySelector('.tkpi'))) return; reload(); }, 15000);
};
