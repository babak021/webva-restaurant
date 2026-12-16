# Accounting v2 — backend API contract, part 3 (VAT, e-invoice, payroll, petty cash)

Base `/api/accounting`. Same rules as ACCOUNTING_V2_API.md: mutations admin/manager/accountant (else 403 `{error:'forbidden'}`), reads for every role the accounting module allows. Amounts = strings of integer toman. Errors `{error:code}` 4xx (never 500). Dates `YYYY-MM-DD` Gregorian. Every mutation is audited. Manual-style vouchers respect closed periods (409 `period_closed`). Voucher responses = voucherView (see API.md).
Pagination: `page` (default 1), `size` (default 50, max 200) → 400 `invalid_page`.

## 1. VAT
Setting keys in `settings`: `vat_mode` ('off'|'inclusive', default 'off'), `vat_rate` (int 0..30, default 10).
- `GET /vat/settings` → `{vat_mode, vat_rate}` (numbers: rate is int).
- `PUT /vat/settings` `{vat_mode?, vat_rate?}` → same shape. 400 `invalid_mode|invalid_rate`. Applies to sales settled AFTER the change.
- POS settle (existing endpoint) with mode inclusive: `invoices.vat_toman/vat_rate` set; sale voucher credits `2103` with `vat = round_half_up(payable × rate / (100+rate))` and 4101 with `total − vat`. Mode off: voucher identical to before, columns NULL.
  (Deviation from addendum: base is the amount the customer pays, i.e. AFTER discount; discount line 4102 unchanged.)
- `POST /vat/input` `{date?, account:'6xxx', base_toman, vat_toman?, paid_with:'cash'|'bank'|'credit', supplier_id?, treasury_id?, description?, idempotency_key?}` → 201 voucherView (source `vat_input`, permanent). D account base, D 1106 vat, C 1101/1102/2101 (base+vat; credit uses detail `supplier:<id>` if supplier_id). `vat_toman` default `round_half_up(base×vat_rate/100)`; must be ≤ 30% of base. 400 `invalid|invalid_vat|invalid_treasury|invalid_supplier`, 409 `period_closed`. Replay of same idempotency_key → 200 same voucher.
- `GET /vat/summary?from&to` → `{from,to,rate,mode,output_vat,input_vat,net_payable,taxable_sales,invoices,by_month:[{month,output,input}]}`. output/input from lines on 2103/1106 (settle/pay/closing/opening vouchers excluded). `net_payable` may be negative string (= credit). `taxable_sales` = Σ(payable−vat) of VAT-mode invoices whose sale voucher date is in range; `invoices` = their count.
- `GET /vat/return?from&to` → `{from,to,sales_base,output_vat,purchase_base,input_vat,payable_or_credit,carry_credit,settled:bool,settle_voucher_id|null,rows:[{voucher,date,description,account,debit,credit}]}`. `payable_or_credit` = output−input (negative = credit); `carry_credit` = max(0,−that). `purchase_base` = Σ base debits of `vat_input` vouchers.
- `POST /vat/settle` `{from,to,date?}` → 201 voucherView (source `vat_settle`): D 2103 / C 1106 for `min(output,input)`. 400 `invalid_range`, 409 `nothing_to_settle`, 409 `already_settled` (same range), 409 `overlap` (range intersects a non-reversed settle), 409 `period_closed`. Date default = `to`.
- `POST /vat/pay` `{amount_toman, from:'cash'|'bank', treasury_id?, date?}` → 201 voucherView (source `vat_pay`): D 2103 / C cash|bank. 409 `exceeds_payable` if > 2103 balance.
- `GET /reports/vat-ledger?from&to` → `{from,to,accounts:[{account:{code,name,nature}, opening_balance, lines:[{voucher,number,date,description,debit,credit,balance}], closing_balance}]}` for 2103 then 1106.

## 2. E-invoice (offline, honest — never claims transmission to Moodian)
Settings (all optional until needed): `tax_economic_code` (digits 10..14), `tax_memory_id` (6 chars A-Z0-9), `tax_postal_code` (10 digits), `tax_branch` (text ≤60). Empty string/null clears.
- `GET /einvoice/settings` → `{tax_economic_code, tax_memory_id, tax_postal_code, tax_branch}` (null when unset). `PUT /einvoice/settings` same body → same shape; 400 `invalid_economic_code|invalid_memory_id|invalid_postal_code|invalid_branch`.
- `GET /einvoice/readiness` → `{ready:false, missing:[string], note}`. `missing` = unset setting keys + `'sstid (شناسه کالا/خدمت هر قلم)'` + `'official API credentials/certificate (external)'`. `ready` is always false (live submission is not implemented).
- `POST /einvoice/build` `{from,to}` → 201 `{created, skipped, missing:['sstid',...settings keys], ids:[...]}`. Creates `draft` rows for settled invoices (settled date in range) without one; idempotent. 400 `invalid_range`.
- `GET /einvoice?status&from&to&page&size` → `{rows:[{id,invoice_id,serial,status,tax_id,error,total_toman,vat_toman,settled_at,created_at,updated_at}],total,page,size}`. 400 `invalid_status`.
- `GET /einvoice/export?from&to&status?` (writers only) → file download `einvoices-<from>-<to>.json` (Content-Disposition attachment): `{meta:{generated_at, note, seller:{tax_economic_code,tax_memory_id,tax_postal_code,tax_branch}, count, transmitted:false}, invoices:[payload…]}`. Rows of status `draft` become `exported`. Seller `tins` is filled from current settings. 404 if no rows → 404 `not_found`.
- `GET /einvoice/:id` → `{id,invoice_id,serial,status,tax_id,error,created_at,updated_at,payload}` (payload object: Moodian pattern-1 field names `header:{indatim,inty,inp,ins,inno,tins,tprdis,tdis,tadis,tvam,todam,tbill,setm,cap,insp,tvop,...}, body:[{sstid:null,sstt,am,mu,fee,prdis,dis,adis,vra,vam,tsstam}]`). 404 `not_found`.
- `PUT /einvoice/:id` `{status:'draft'|'exported'|'sent_manual'|'failed', tax_id?, error?}` → same as GET :id. `sent_manual` requires `tax_id` (6..30 alnum) else 400 `tax_id_required`; `sent_manual` is terminal (409 `already_sent_manual`). 400 `invalid_status|invalid_tax_id`.

## 3. Payroll
Employee view: `{id,name,national_id,position,hire_date,base_daily_toman,married:bool,children,insured:bool,active:bool,bank_account,created_at}` (`base_daily_toman` string; 0 = use minimum wage).
- `GET /payroll/employees?active=1` → `[employee]`. `POST /payroll/employees` `{name, national_id?(10 digits), position?, hire_date?, base_daily_toman?, married?, children?(0..20), insured?(default true), bank_account?}` → 201 employee. `PUT /payroll/employees/:id` (partial) → employee. `DELETE /payroll/employees/:id` → `{ok:true}`, 409 `has_payslips`. 400 `invalid`, 404 `not_found`.
- `GET /payroll/params` → `[params]` newest year first; `GET /payroll/params/:year` → params, 404 `not_found`.
  params: `{year, min_daily_toman, housing, bon, marriage, child_days_factor(int), seniority_daily, worker_ins_pct, employer_ins_pct, unemployment_pct, insurance_cap_days (ints), tax_exempt_monthly, tax_brackets:[[upTo|null, pct]]}`; toman fields are strings; brackets `upTo` string (null = open top). Seeded year `1405`. Figures are the user's data; sources disagree → UI notice «جدول از منابع عمومی است؛ با بخشنامه سال جاری تطبیق دهید».
- `PUT /payroll/params/:year` partial body of the same keys; creating a new year copies the latest year then applies body. Brackets: ascending `upTo`, last `null`, pct 0..100 → 400 `invalid_brackets`. 400 `invalid|invalid_year`. Does not change existing payslips (re-run drafts). `tax_exempt_monthly` is informational (defaults to first 0% bracket); brackets are authoritative.
- `POST /payroll/run` `{period:'YYYY-MM', year?:'1405', employees?:[ids], overrides?:{"<empId>":{days?(0..31, default 30), overtime_hours?, overtime_toman?, bonus_toman?, other_deduction_toman?}}}` → 201 `{period, year, count, payslips:[payslip], totals}`. Replaces existing drafts for the period (selected/all active employees); 409 `period_approved` if any non-draft payslip exists for the period; 409 `no_params` (year has no params; `year` default = Jalali year of the 15th of the period month); 400 `no_employees|invalid_period|invalid_overrides|negative_net`.
- `GET /payroll/payslips?period&status&employee_id` → `[payslip]`. `GET /payroll/payslips/:id` → payslip + `employee:{…}`, `params:{…}` snapshot (print data). 404.
  payslip: `{id,employee_id,employee_name,period,jalali_year,days,daily_toman,base,housing,bon,marriage,child,seniority,overtime_hours,overtime_toman,bonus_toman,other_deduction_toman,gross,insurable,worker_ins,employer_ins,unemployment,taxable,tax,net,voucher_id,status}` (money strings).
- `POST /payroll/approve` `{period, date?}` → 201 `{period, voucher:voucherView, count, totals}`; ONE permanent voucher (source `payroll`, ref `payroll:<period>`): D 6106 `gross − other_deduction`; D 6110 `employer_ins+unemployment`; C 2107 net per employee (detail `emp:<id>`); C 2105 `worker+employer+unemployment`; C 2106 tax. (Deviation: other deductions reduce the 6106 debit so the voucher balances.) Default date = last day of the period month. 409 `already_approved|nothing_to_approve|period_closed`.
- `POST /payroll/pay` `{period, from:'cash'|'bank', treasury_id?, date?}` → 201 voucherView: D 2107 per employee (`emp:<id>`), C cash|bank. Payslips → `paid`. 409 `not_approved|already_paid`.
- `POST /payroll/remit` `{period, kind:'insurance'|'tax', from, treasury_id?, date?}` → 201 voucherView: D 2105 (insurance) or 2106 (tax) / C cash|bank. 409 `not_approved|already_remitted|nothing_to_remit`.
- `GET /payroll/summary?from&to` (dates; periods compared by month) → `{from,to,count,totals:{gross,worker_ins,employer_ins,unemployment,tax,net,other_deduction},by_period:[{period,count,status,gross,net,tax,insurance,insurance_remitted:bool,tax_remitted:bool}],payable:{salary(2107),insurance(2105),tax(2106)}}`.

## 4. Treasury extra
- `POST /treasury/petty/settle` `{treasury_id (kind cash), date?, description?, lines:[{account:'6xxx', amount_toman, description?}]}` → 201 voucherView (source `petty`): D each expense, C 1101 total with detail `cashbox:<id>`. 400 `invalid|invalid_treasury`, 409 `period_closed`.

## 5. Dashboard (additive)
`GET /reports/dashboard` adds `vat_payable` (2103 credit balance − 1106 debit balance, may be negative), `payroll_payable` (2107+2105+2106 credit balances).

## Accounts added
`1106` VAT purchase receivable, `2103` VAT sales payable, `2105` insurance payable, `2106` payroll tax payable, `2107` salaries payable, `6110` employer insurance expense. Detail tag `emp:<id>` resolves to the employee name in `/details/resolve`.
