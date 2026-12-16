# Accounting v2 — backend API contract

All under `/api/accounting`. Auth as before. Mutations: admin/manager/accountant (else 403 `{error:'forbidden'}`). Amounts are strings (integer toman). Errors: `{error:code}` with 4xx. Bad/unknown ids → 404 (path) or 400 (body).
Dates `YYYY-MM-DD` Gregorian. Detail tags: `supplier:N customer:N cheque:N detail:N bank:N cashbox:N`.

## Voucher view (additive)
`{id, number, status:'temporary'|'permanent', year, date, description, source, ref, reversed_by, lines:[{account, account_name, debit, credit, detail, cost_center, cost_center_name}]}`
`number` = per-year sequence (meta). Manual vouchers start `temporary`; all auto sources, reversals, transfers, carry-forward are `permanent`. `POST /vouchers` accepts optional `status:'permanent'` (else 400 `invalid_status`).

## Vouchers
- `GET /vouchers/search?from&to&number&q&min&max&source&status&account&detail&page=1&size=50` → `{rows:[voucherView+total_debit], total, page, size}`; newest first; size ≤ 200; bad filter → 400 (`invalid_date|invalid_number|invalid_amount|invalid_status|invalid_page`).
- `PUT /vouchers/:id` body `{date, description, lines:[{account,debit|credit,detail?,cost_center?}]}` → voucherView. Errors: 404 `not_found`, 409 `not_temporary`, 409 `period_closed`, 409 `has_reversal`, 409 `reconciled`, 400 validation (`unbalanced`, `invalid_line`…). Number kept unless year changes (new number in new year).
- `DELETE /vouchers/:id` → `{ok:true}`; same 409s.
- `POST /vouchers/finalize` body `{ids:[int]}` or `{from,to}` → `{count}`. 400 otherwise.
- `POST /vouchers/:id/finalize` → voucherView; 409 `not_temporary` if already permanent; 404.

## Floating details
- `GET /details` → `[{id, code, name, kind, active, created_at, tag:'detail:<id>'}]`
- `POST /details` `{name, kind?='other' (person|bank|cash|cost|other), code?}` → 201 detail (code defaults to next number); 409 `exists`.
- `PUT /details/:id` `{name?, code?, kind?, active?}` → detail; 409 `exists`.
- `GET /details/resolve` → `{ "<tag>": "<display name>" }` for every tag used in lines (unknown → tag itself).

## Treasury
Account view: `{id, kind:'bank'|'cash', name, bank, number, active, created_at, account_code:'1102'|'1101', tag:'bank:<id>'|'cashbox:<id>', balance}`.
- `GET /treasury/accounts` → `[account]`; `POST /treasury/accounts` `{kind,name,bank?,number?}` → 201; `PUT /treasury/accounts/:id` `{name?,bank?,number?,active?}`.
- `POST /treasury/transfer` `{from_id,to_id,amount_toman,date?,description?}` → 201 voucherView (permanent, source `transfer`). 400 `invalid|same_account|invalid_description`, 409 `inactive`, 409 `period_closed`.
- `GET /treasury/summary` → `{cash, bank, cheques_in_progress_received, cheques_in_progress_issued, by_account:[account]}`.
- `POST /payments`, `/receipts`, `/expenses`: optional `treasury_id` (int; must be active, kind must match from/to/paid_with bank|cash; not allowed with `paid_with:'credit'`) → else 400 `invalid_treasury`. Adds tag to the cash/bank line.
- Reconcile (bank kind only; else 404): 
  - `GET /treasury/reconcile/:id?to=` → `{account, to, lines:[{line_id, voucher, number, date, description, debit, credit}] (unreconciled), book_balance, reconciled_balance}`.
  - `POST /treasury/reconcile/:id` `{line_ids:[int], statement_balance?, to?}` ; `POST /treasury/unreconcile/:id` same body. Response = GET shape + `changed` and, if statement_balance given (may be negative string), `statement_balance` and `difference = statement_balance − reconciled_balance`. 400 `invalid_line_ids|line_not_in_account|invalid_statement_balance`.

## Reports (existing ones unchanged except trial-balance additive)
- `GET /reports/trial-balance?from&to&level=1|2|3|4&account=` → `{level, from, to, rows:[{code,name,opening_debit,opening_credit,turnover_debit,turnover_credit,balance_debit,balance_credit,closing_debit,closing_credit}], totals:{same 8 keys}, balanced}`. `balance_*` = net of turnover only (legacy meaning); `closing_*` = opening+turnover. level 3 = moein (legacy rows), 1 = group, 2 = kol, 4 = per detail tag of moein `account` (code=tag, name resolved; 400 `account_required`). Zero rows omitted. Opening before `from`.
- `GET /reports/ledger-kol/:code` (1–2 digit) → `{account:{code,name,nature}, opening_balance, lines:[{voucher, number, date, description, account, debit, credit, balance}]}`; `?group=month` → `{account, opening_balance, rows:[{month:'YYYY-MM', debit, credit, balance}]}`. 404 bad code.
- `GET /reports/detail-ledger?detail=TAG&account?&from&to` → `{title, detail, name, account|null, opening_balance, lines:[{voucher, number, date, description, account, detail, debit, credit, balance}], closing_balance}`; 400 `detail_required|invalid_account`.
- `GET /reports/party-statement?tag=&from&to` → `{tag, name, nature, from, to, opening_balance, lines, closing_balance}` (accounts 1103/2101; supplier = credit nature else debit). 400 `invalid_tag`.
- `GET /reports/account-review?level=0..3&code=&from&to&all=1` → `{level, code, from, to, rows:[{code,name,level,nature,debit,credit,balance_debit,balance_credit,has_children}]}`. level 0 groups; 1 kol of group `code`; 2 moein of kol `code`; 3 detail tags of moein `code` (row `code` = tag). `debit/credit` = turnover in range, `balance_*` = closing incl. opening. Zero rows hidden unless `all=1`. 400 `invalid_level|code_required`, 404 unknown code.
- `GET /reports/balance-sheet-detail?to=` → `{to, groups:[{code,name,total,kols:[{code,name,balance,moein:[{code,name,balance}]}]}] (groups 1,2,3), profit_of_period, total_assets, total_liabilities_equity, balanced}`.
- `GET /reports/ratios?from&to` (default current year) → `{from,to,current_ratio(2dp),quick_ratio(2dp),gross_margin_pct,net_margin_pct,expense_ratio_pct,cogs_pct,receivable_days,payable_days (numbers, 1dp, null if denominator 0),cash_toman,receivable_toman,payable_toman,inventory_toman}`.
- `GET /reports/dashboard?from&to` (default current year) → `{from,to,cash,bank,receivable,payable,inventory,sales,cogs,expenses,net_profit,cheques_overdue,cheques_upcoming,temporary_vouchers,monthly:[12×{month,sales,expenses,profit}],top_expenses:[{code,name,amount}]}`; balances as of `to`, sales..net_profit in range.

## Year end
`POST /periods/:id/carry-forward` `{date?}` (default day after end_date; must be > end_date) → 201 voucherView of the permanent `opening` voucher (ref `carry:<id>`). Also posts a permanent `closing` voucher (ref `carry:<id>`, dated end_date) that zeroes the 1xxx–3xxx balances, so balances are not doubled (see deviations). Errors: 404, 409 `not_closed`, 409 `already_carried` (also if the target year already has a non-item opening voucher), 409 `nothing_to_carry`. `/opening-balances` returns `opening_exists` for a year that has a carry voucher.

## Audit actions
`accounting.voucher.update|delete|finalize`, `accounting.detail.create|update`, `accounting.treasury.create|update|transfer|reconcile|unreconcile`, `accounting.period.carry_forward`.
