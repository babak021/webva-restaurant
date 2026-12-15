// ---------- Inventory (موجودی با سرچ، ورود کالا با اسکنر/موبایل، تنظیم هشدار هر کالا) ----------
const UNITS = { 'وزنی': ['کیلوگرم', 'گرم', 'مثقال'], 'حجمی': ['لیتر', 'میلی‌لیتر', 'سی‌سی'], 'تعدادی': ['عدد', 'دانه', 'سیخ', 'پرس', 'قطعه'], 'بسته‌بندی': ['بسته', 'کارتن', 'جعبه', 'قوطی', 'بطری', 'کیسه', 'پاکت', 'شاخه'] };
const unitSelect = (cur) => { const all = Object.values(UNITS).flat(); return h('label', {}, 'واحد سنجش', h('select', { name: 'unit', required: true }, Object.entries(UNITS).map(([g, us]) => h('optgroup', { label: g }, us.map((u) => h('option', { value: u, selected: u === cur || undefined }, u)))), cur && !all.includes(cur) ? h('optgroup', { label: 'سایر' }, h('option', { value: cur, selected: true }, cur)) : null)); };
// Pairs a phone camera with the panel: shows a QR (HTTPS LAN URL), waits for the phone, then calls onCode(barcode, item) for every scan.
async function phoneScanner(onCode, { keepOpen = false } = {}) {
  const sess = await api('POST', '/inventory/scanner/session');
  const status = h('p', { class: 'scan-status wait' }, 'در انتظار اتصال گوشی…'), last = h('p', { class: 'muted' }, '');
  let timer = null;
  const close = modal('اتصال دوربین گوشی به پنل', h('div', { class: 'scanner-bridge-modal' },
    h('p', {}, 'گوشی و این سیستم باید روی یک شبکه Wi-Fi باشند. QR را با دوربین گوشی اسکن کنید و اگر هشدار گواهی آمد «ادامه» را بزنید (فقط بار اول).'),
    h('img', { class: 'qrimg', src: '', alt: 'QR اسکنر' }), h('small', { class: 'muted ltr' }, sess.scan_url), status, last,
    h('div', { class: 'row-actions' }, btn('بستن', () => close()))));
  api('GET', `/inventory/scanner/qr.svg?token=${sess.token}`).then((b) => { document.querySelector('.scanner-bridge-modal .qrimg').src = URL.createObjectURL(b); });
  const stop = () => clearInterval(timer);
  timer = setInterval(async () => {
    if (!document.querySelector('.scanner-bridge-modal')) return stop();
    try {
      const p = await api('GET', `/inventory/scanner/poll/${sess.token}`);
      if (p.connected) { status.textContent = '✓ گوشی متصل است — بارکد را مقابل دوربین بگیرید'; status.className = 'scan-status ok'; }
      if (p.barcode) { beep(); last.textContent = 'آخرین بارکد: ' + p.barcode; onCode(p.barcode, p.item); if (!keepOpen) { stop(); close(); } }
    } catch { stop(); }
  }, 1200);
}
V.inventory = async (box, tab = 'items') => {
  const reload = (t = tab) => V.inventory(box, t);
  const tabs = h('div', { class: 'tabs' }, [['items', 'موجودی انبار'], ['purchase', 'ورود کالا / خرید']]
    .map(([k, l]) => h('button', { class: k === tab ? 'on' : '', onclick: () => reload(k) }, l)));
  
  const items = await api('GET', '/inventory/items');
  const lowCount = items.filter((i) => i.low).length;

  // Dialog for editing item settings (alert threshold min_qty, barcode, unit, name)
  function editItemDialog(it) {
    const f = h('form', { class: 'stack invform', onsubmit: guard(async (e) => {
      e.preventDefault();
      const d = formData(e.target);
      const payload = {
        name: d.name,
        unit: d.unit,
        min_qty: Number(digits(d.min_qty)) || 0,
        barcode: d.barcode.trim() || null,
        ...(it ? {} : { qty: digits(d.qty) || '0', unit_cost_toman: digits(d.unit_cost) || '0' })
      };
      it ? await api('PUT', '/inventory/items/' + it.id, payload) : await api('POST', '/inventory/items', payload);
      close();
      toast('اطلاعات ذخیره شد');
      reload('items');
    })},
      field('name', 'نام کالا', { value: it?.name || '', required: true, maxlength: 100, class: 'full' }),
      h('div', { class: 'row4' },
        it ? h('label', {}, 'موجودی فعلی', h('input', { value: `${fa(it.qty)}`, disabled: true, dir: 'ltr', title: 'تغییر موجودی از «ورود کالا»، «ضایعات» یا «انبارگردانی»' })) : numField('qty', 'موجودی فعلی', { value: '0', required: true }),
        unitSelect(it?.unit || 'عدد'),
        numField('min_qty', 'هشدار کمبود', { value: String(it?.min_qty ?? 5), required: true }),
        it ? h('label', {}, 'مبلغ هر واحد (تومان)', h('input', { value: fa(Math.round(Number(it.avg_cost_toman || 0))), disabled: true, dir: 'ltr' })) : moneyField('unit_cost', 'مبلغ هر واحد (تومان)', '', false)),
      (() => { const bc = field('barcode', 'اسکن / بارگذاری QR یا بارکد محصول', { value: it?.barcode || '', dir: 'ltr', placeholder: 'اسکن با دستگاه، گوشی یا عکس' }); return h('div', { class: 'row-scan' }, bc, scanTools(bc.querySelector('input'), { label: 'بارکد' })); })(),
      h('div', { class: 'row-actions end' }, h('button', { class: 'primary' }, it ? 'ذخیره' : 'افزودن کالا'))
    );
    const close = modal(it ? 'تنظیمات و هشدار کالا: ' + it.name : 'تعریف کالای جدید در انبار', f);
  }

  let body;
  if (tab === 'items') {
    let q = '';
    const searchInp = h('input', { type: 'search', placeholder: 'جستجو در نام کالا، بارکد یا واحد...', class: 'inv-search', dir: 'rtl' });
    const tableContainer = h('div', { class: 'inv-table-wrap' });

    const drawTable = () => {
      const term = q.trim().toLowerCase();
      const filtered = items.filter((i) => !term || i.name.toLowerCase().includes(term) || (i.barcode || '').toLowerCase().includes(term) || i.unit.toLowerCase().includes(term));
      
      tableContainer.replaceChildren(
        table([
          ['نام کالا', (i) => h('div', { class: 'inv-name-cell' }, h('b', {}, i.name), i.barcode ? h('small', { class: 'muted ltr' }, 'بارکد: ' + i.barcode) : null)],
          ['موجودی فعلی', (i) => h('b', { class: 'inv-qty' }, `${fa(i.qty)} ${i.unit}`)],
          ['نقطه هشدار (حداقل)', (i) => h('button', { type: 'button', class: 'btn-min-qty', title: 'کلیک جهت تغییر نقطه هشدار', onclick: () => editItemDialog(i) }, `${fa(i.min_qty)} ${i.unit} ✎`)],
          ['وضعیت هشدار', (i) => i.low ? h('span', { class: 'badge-alert warn' }, `کمبود موجودی ⚠️ (حداقل: ${fa(i.min_qty)})`) : h('span', { class: 'badge-alert ok' }, 'کافی ✓')],
          ['تنظیمات', (i) => btn('ویرایش / بارکد', () => editItemDialog(i), 'mini')]
        ], filtered, 'کالایی مطابق جستجو یافت نشد.')
      );
    };

    searchInp.addEventListener('input', (e) => {
      q = e.target.value;
      drawTable();
    });

    const kpiStrip = h('div', { class: 'inv-kpi-strip' },
      h('div', { class: 'kpi-card' }, h('span', {}, 'تعداد کل اقلام انبار'), h('b', {}, fa(items.length))),
      h('div', { class: 'kpi-card ' + (lowCount > 0 ? 'warn' : '') }, h('span', {}, 'اقلام با هشدار کمبود'), h('b', {}, fa(lowCount)))
    );

    const topBar = h('div', { class: 'inv-top-bar' },
      h('div', { class: 'inv-search-box' }, icon('M21 21l-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z'), searchInp),
      btn('+ تعریف کالای جدید', () => editItemDialog(null), 'primary')
    );

    body = [kpiStrip, topBar, tableContainer];
    drawTable();
  } else if (tab === 'purchase') {
    const [suppliers, purchases] = await Promise.all([
      api('GET', '/inventory/suppliers'),
      api('GET', '/inventory/purchases').catch(() => [])
    ]);

    const itemSelect = h('select', { name: 'item', required: true },
      h('option', { value: '' }, '— انتخاب کالا —'),
      items.map((i) => h('option', { value: i.id }, `${i.name} (موجودی: ${fa(i.qty)} ${i.unit})`))
    );
    const supplierSelect = h('select', { name: 'supplier', required: true },
      h('option', { value: '' }, '— انتخاب تأمین‌کننده —'),
      suppliers.map((s) => h('option', { value: s.id }, s.name))
    );
    const qtyInput = numField('qty', 'مقدار / تعداد خرید', { required: true, size: 8 });
    const costInput = moneyField('cost', 'بهای کل فاکتور (تومان)');

    // Function to select an item by barcode or id
    const selectItemByCode = (code) => {
      const it = items.find((x) => x.barcode === code || String(x.id) === code || x.name.includes(code));
      if (it) {
        itemSelect.value = it.id;
        toast(`کالا انتخاب شد: ${it.name}`);
        qtyInput.querySelector('input')?.focus();
        return true;
      }
      toast(`کالایی با بارکد «${code}» یافت نشد.`, true);
      return false;
    };

    const openMobileScanner = () => phoneScanner((code) => selectItemByCode(code));

    // Direct barcode reader input for USB scanner guns
    const barcodeGunInput = h('input', {
      type: 'text',
      placeholder: 'بارکد کالا را اینجا اسکن کنید (یا تایپ و Enter)...',
      class: 'barcode-gun-input',
      dir: 'ltr',
      onkeydown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const val = e.target.value.trim();
          if (val) {
            selectItemByCode(val);
            e.target.value = '';
          }
        }
      }
    });

    // Supplier creation quick modal
    const addSupplier = () => {
      const f = h('form', { class: 'stack', onsubmit: guard(async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        const s = await api('POST', '/inventory/suppliers', { name: d.name, phone: d.phone || null });
        close();
        toast('تأمین‌کننده ثبت شد');
        reload('purchase');
      })},
        field('name', 'نام فروشگاه / تأمین‌کننده', { required: true }),
        field('phone', 'شماره تماس', { inputmode: 'tel' }),
        h('button', { class: 'primary' }, 'افزودن تأمین‌کننده')
      );
      const close = modal('ثبت تأمین‌کننده جدید', f);
    };

    const scannerBar = h('div', { class: 'inv-scanner-bar' },
      h('div', { class: 'scanner-gun-wrap' },
        icon('M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8zm-4-9h8v2H8z'),
        barcodeGunInput
      ),
      btn('📱 اتصال دوربین موبایل به پنل', openMobileScanner, 'primary scanner-btn')
    );

    const purchaseForm = h('form', { class: 'inv-purchase-form', onsubmit: guard(async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      const rawCost = digits(f.cost);
      if (!f.item) return toast('لطفاً کالا را انتخاب کنید', true);
      if (!f.supplier) return toast('لطفاً تأمین‌کننده را انتخاب کنید', true);
      if (!rawCost) return toast('مبلغ فاکتور را وارد کنید', true);
      
      await api('POST', '/inventory/purchases', {
        supplier_id: Number(f.supplier),
        payment: f.payment,
        lines: [{
          item_id: Number(f.item),
          qty: Number(digits(f.qty)),
          total_cost_toman: rawCost,
          expires_at: f.exp || undefined
        }]
      });
      toast('ورود کالا به انبار با موفقیت ثبت شد');
      reload('purchase');
    })},
      h('h3', {}, 'ثبت فاکتور ورود کالا / خرید'),
      h('div', { class: 'form-grid' },
        h('div', { class: 'fld-with-add' },
          h('label', {}, 'تأمین‌کننده / فروشنده', supplierSelect),
          btn('+', addSupplier, 'mini btn-add-sup')
        ),
        h('label', {}, 'کالای انبار', itemSelect),
        qtyInput,
        costInput,
        h('label', {}, 'روش پرداخت',
          h('select', { name: 'payment' },
            h('option', { value: 'cash' }, 'نقدی (صندوق / بانک)'),
            h('option', { value: 'credit' }, 'نسیه (بدهکاری به تأمین‌کننده)')
          )
        ),
        field('exp', 'تاریخ انقضا (اختیاری)', { type: 'date' })
      ),
      h('div', { class: 'row-actions' },
        h('button', { class: 'primary btn-submit-purchase' }, 'ثبت ورود کالا به انبار')
      )
    );

    const historySection = h('div', { class: 'purchase-history-wrap' },
      h('h3', {}, 'آخرین فاکتورهای ورود کالا'),
      table([
        ['شماره فاکتور', (p) => '#' + fa(p.id)],
        ['تأمین‌کننده', (p) => p.supplier_name || '—'],
        ['کالاها و مقدار', (p) => p.items_desc || '—'],
        ['مبلغ کل', (p) => moneyN(p.total_toman)],
        ['نوع پرداخت', (p) => p.payment === 'cash' ? 'نقدی' : 'نسیه'],
        ['تاریخ و ساعت', (p) => fdt(p.at)]
      ], purchases, 'هنوز فاکتور خریدی ثبت نشده است.', ['100px','130px','auto','130px','100px','150px'])
    );

    body = [scannerBar, purchaseForm, historySection];
  }

  box.replaceChildren(tabs, body);
};

// Accounting UI lives in accounting.js (V.accounting).

// ---------- Financial reports ----------
V.reports = async (box) => {
  const f = box._f || (box._f = { from: '', to: '' });
  const q = `?${f.from ? 'from=' + f.from + '&' : ''}${f.to ? 'to=' + f.to : ''}`;
  const [s, items, days, pm, sd, iv] = await Promise.all(['summary', 'items', 'sales-by-day', 'payments', 'supplier-debt', 'inventory-value'].map((p) => api('GET', '/reports/' + p + q)));
  box.replaceChildren(
    h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); Object.assign(f, formData(e.target)); V.reports(box); } }, field('from', 'از', { type: 'date', value: f.from }), field('to', 'تا', { type: 'date', value: f.to }), h('button', {}, 'اعمال')),
    h('ul', { class: 'kv' }, [['فروش', moneyN(s.sales_toman)], ['تعداد فاکتور', fa(s.invoice_count)], ['میانگین فاکتور', moneyN(s.average_invoice_toman)], ['نقدی', moneyN(s.cash_toman)], ['کارتخوان', moneyN(s.card_toman)], ['درگاه آنلاین', moneyN(s.online_toman)], ['تخفیف‌ها', moneyN(s.discount_toman)], ['فاکتور ابطال‌شده', fa(s.void_count)],
      ['سود خالص', s.net_profit_toman == null ? '—' : moneyN(s.net_profit_toman)], ['ارزش انبار', moneyN(iv.total_toman)]].map(([k, v]) => h('li', {}, h('span', {}, k), h('b', {}, v)))),
    h('h4', {}, 'فروش روزانه'), table([['روز', (x) => x.day], ['فروش', (x) => moneyN(x.sales_toman)], ['فاکتور', (x) => fa(x.invoice_count)]], days),
    h('h4', {}, 'سودآوری آیتم‌ها'), table([['آیتم', (x) => x.name], ['تعداد', (x) => fa(x.qty)], ['فروش', (x) => moneyN(x.revenue_toman)], ['بها', (x) => moneyN(x.cost_toman)], ['سود', (x) => moneyN(x.profit_toman)]], items),
    h('h4', {}, 'بدهی به تأمین‌کنندگان'), table([['تأمین‌کننده', (x) => x.name], ['مانده', (x) => moneyN(x.balance_toman)]], sd, 'بدهی‌ای نیست'),
    h('div', { class: 'row' }, ['items', 'sales-by-day', 'payments'].map((n) => btn('Excel: ' + n, () => download(`/reports/export/${n}.csv${q}`, n + '.csv')))));
};

