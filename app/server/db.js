const Database = require('better-sqlite3');
const crypto = require('node:crypto');
const MODULES = require('./modules.json');

function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [salt, h] = stored.split(':');
  const a = Buffer.from(hashPassword(pw, salt).split(':')[1], 'hex');
  return crypto.timingSafeEqual(a, Buffer.from(h, 'hex'));
}

// Migrations are append-only; index = version. Never edit a shipped migration.
const MIGRATIONS = [
  `CREATE TABLE users(
     id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
     role TEXT NOT NULL CHECK(role IN ('admin','cashier','accountant','manager','station')),
     must_change_password INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE module_flags(key TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE audit_log(id INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, user_id INTEGER, action TEXT NOT NULL, target TEXT, detail TEXT);`,
  `CREATE TABLE menu_categories(
     id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES menu_categories(id), name TEXT NOT NULL,
     sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE menu_items(
     id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES menu_categories(id), name TEXT NOT NULL, description TEXT,
     station TEXT NOT NULL CHECK(station IN ('kitchen','bar','jigar','hookah')),
     price_toman INTEGER NOT NULL CHECK(price_toman >= 0), image TEXT,
     sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE tables(
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT UNIQUE NOT NULL,
     status TEXT NOT NULL DEFAULT 'free' CHECK(status IN ('free','reserved','occupied','awaiting_settle')),
     reserved_at TEXT, active INTEGER NOT NULL DEFAULT 1);`,
  `ALTER TABLE users ADD COLUMN station TEXT CHECK(station IN ('kitchen','bar','jigar','hookah'));
   CREATE TABLE shifts(
     id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, closed_at TEXT,
     opening_cash_toman INTEGER NOT NULL DEFAULT 0, counted_cash_toman INTEGER, cash_sales_toman INTEGER, card_sales_toman INTEGER, difference_toman INTEGER);
   CREATE TABLE invoices(
     id INTEGER PRIMARY KEY, table_id INTEGER NOT NULL REFERENCES tables(id), status TEXT NOT NULL CHECK(status IN ('open','settled','void')),
     opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, settled_at TEXT, shift_id INTEGER REFERENCES shifts(id), void_reason TEXT);
   CREATE UNIQUE INDEX one_open_invoice_per_table ON invoices(table_id) WHERE status='open';
   CREATE TABLE invoice_items(
     id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id), menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
     name TEXT NOT NULL, station TEXT NOT NULL, qty INTEGER NOT NULL CHECK(qty > 0), unit_price_toman INTEGER NOT NULL CHECK(unit_price_toman >= 0),
     status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','preparing','ready','delivered','cancelled')),
     note TEXT, source TEXT NOT NULL DEFAULT 'staff' CHECK(source IN ('staff','qr')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE INDEX idx_items_station ON invoice_items(station, status);
   CREATE TABLE payments(
     id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id), shift_id INTEGER NOT NULL REFERENCES shifts(id),
     method TEXT NOT NULL CHECK(method IN ('cash','card')), amount_toman INTEGER NOT NULL CHECK(amount_toman > 0), at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`,
  `CREATE TABLE suppliers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE inventory_items(
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL, min_qty INTEGER NOT NULL DEFAULT 0,
     qty INTEGER NOT NULL DEFAULT 0, value_toman INTEGER NOT NULL DEFAULT 0 CHECK(value_toman >= 0), active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE purchases(
     id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES suppliers(id), payment TEXT NOT NULL CHECK(payment IN ('cash','credit')),
     total_toman INTEGER NOT NULL, user_id INTEGER, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE purchase_lines(
     id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id), item_id INTEGER NOT NULL REFERENCES inventory_items(id),
     qty INTEGER NOT NULL CHECK(qty > 0), total_cost_toman INTEGER NOT NULL CHECK(total_cost_toman >= 0), expires_at TEXT);
   CREATE TABLE stock_moves(
     id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES inventory_items(id),
     type TEXT NOT NULL CHECK(type IN ('purchase','consume','waste','adjust','audit')),
     qty_delta INTEGER NOT NULL, value_delta_toman INTEGER NOT NULL, reason TEXT, ref TEXT, user_id INTEGER, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE INDEX idx_moves_item ON stock_moves(item_id, id);
   CREATE INDEX idx_moves_ref ON stock_moves(ref);
   CREATE TABLE recipes(menu_item_id INTEGER NOT NULL REFERENCES menu_items(id), item_id INTEGER NOT NULL REFERENCES inventory_items(id),
     qty INTEGER NOT NULL CHECK(qty > 0), PRIMARY KEY(menu_item_id, item_id));
   CREATE TABLE stocktakes(id INTEGER PRIMARY KEY, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
     opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, closed_at TEXT, user_id INTEGER);
   CREATE UNIQUE INDEX one_open_stocktake ON stocktakes(status) WHERE status='open';
   CREATE TABLE stocktake_lines(stocktake_id INTEGER NOT NULL REFERENCES stocktakes(id), item_id INTEGER NOT NULL REFERENCES inventory_items(id),
     system_qty INTEGER NOT NULL, unit_cost_toman INTEGER NOT NULL, counted_qty INTEGER, PRIMARY KEY(stocktake_id, item_id));`,
  `CREATE TABLE accounts(code TEXT PRIMARY KEY, name TEXT NOT NULL, level INTEGER NOT NULL CHECK(level IN (1,2,3)), parent TEXT,
     nature TEXT NOT NULL CHECK(nature IN ('debit','credit')), active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE journal_vouchers(
     id INTEGER PRIMARY KEY, date TEXT NOT NULL, description TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual',
     ref TEXT, idempotency_key TEXT UNIQUE, user_id INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE journal_lines(
     id INTEGER PRIMARY KEY, voucher_id INTEGER NOT NULL REFERENCES journal_vouchers(id), account TEXT NOT NULL REFERENCES accounts(code),
     debit INTEGER NOT NULL DEFAULT 0 CHECK(debit >= 0), credit INTEGER NOT NULL DEFAULT 0 CHECK(credit >= 0), detail TEXT,
     CHECK((debit > 0) != (credit > 0)));
   CREATE INDEX idx_lines_voucher ON journal_lines(voucher_id, account);
   CREATE INDEX idx_lines_account ON journal_lines(account);
   CREATE INDEX idx_vouchers_date ON journal_vouchers(date);
   CREATE TABLE voucher_reversals(original_id INTEGER PRIMARY KEY REFERENCES journal_vouchers(id), reversal_id INTEGER NOT NULL REFERENCES journal_vouchers(id), reason TEXT NOT NULL);
   CREATE TRIGGER journal_lines_no_update BEFORE UPDATE ON journal_lines BEGIN SELECT RAISE(ABORT, 'immutable'); END;
   CREATE TRIGGER journal_lines_no_delete BEFORE DELETE ON journal_lines BEGIN SELECT RAISE(ABORT, 'immutable'); END;
   CREATE TRIGGER journal_vouchers_no_update BEFORE UPDATE ON journal_vouchers BEGIN SELECT RAISE(ABORT, 'immutable'); END;
   CREATE TRIGGER journal_vouchers_no_delete BEFORE DELETE ON journal_vouchers BEGIN SELECT RAISE(ABORT, 'immutable'); END;
   CREATE TABLE fiscal_periods(id INTEGER PRIMARY KEY, name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')), CHECK(start_date <= end_date));
   CREATE TABLE cheques(
     id INTEGER PRIMARY KEY, direction TEXT NOT NULL CHECK(direction IN ('received','issued')), sayad_id TEXT NOT NULL UNIQUE CHECK(length(sayad_id)=16),
     bank TEXT NOT NULL, party TEXT NOT NULL, amount_toman INTEGER NOT NULL CHECK(amount_toman > 0), due_date TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','cleared','bounced','endorsed')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`,
  `CREATE TABLE customer_cards(id INTEGER PRIMARY KEY, name TEXT NOT NULL, discount_percent INTEGER NOT NULL CHECK(discount_percent BETWEEN 0 AND 100), active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE customers(
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, mobile TEXT NOT NULL UNIQUE CHECK(length(mobile)=11), card_id INTEGER REFERENCES customer_cards(id),
     sms_consent INTEGER NOT NULL DEFAULT 0, points INTEGER NOT NULL DEFAULT 0 CHECK(points >= 0), active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE points_log(id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), delta INTEGER NOT NULL, reason TEXT, ref TEXT, user_id INTEGER, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE sms_log(id INTEGER PRIMARY KEY, customer_id INTEGER, mobile TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('sent','failed')),
     provider_ref TEXT, error TEXT, user_id INTEGER, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   ALTER TABLE invoices ADD COLUMN customer_id INTEGER REFERENCES customers(id);
   ALTER TABLE invoices ADD COLUMN discount_toman INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE invoices ADD COLUMN payable_toman INTEGER;
   ALTER TABLE invoice_items ADD COLUMN cost_toman INTEGER NOT NULL DEFAULT 0;`,
  `CREATE TABLE IF NOT EXISTS company_profile(id INTEGER PRIMARY KEY CHECK(id=1), restaurant_name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', logo_data TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`,
  `CREATE TABLE payments_new(
     id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id), shift_id INTEGER NOT NULL REFERENCES shifts(id),
     method TEXT NOT NULL CHECK(method IN ('cash','card','online')), amount_toman INTEGER NOT NULL CHECK(amount_toman > 0), at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   INSERT INTO payments_new(id, invoice_id, shift_id, method, amount_toman, at) SELECT id, invoice_id, shift_id, method, amount_toman, at FROM payments;
   DROP TABLE payments; ALTER TABLE payments_new RENAME TO payments;
   CREATE INDEX idx_payments_invoice ON payments(invoice_id);`,
  `CREATE TABLE printers(station TEXT PRIMARY KEY CHECK(station IN ('kitchen','bar','jigar','hookah')), ip TEXT, port INTEGER NOT NULL DEFAULT 9100, width_dots INTEGER NOT NULL DEFAULT 576 CHECK(width_dots IN (384,576)), enabled INTEGER NOT NULL DEFAULT 1);
   INSERT INTO printers(station) VALUES ('kitchen'),('bar'),('jigar'),('hookah');
   CREATE TABLE print_jobs(id INTEGER PRIMARY KEY, station TEXT NOT NULL, invoice_id INTEGER NOT NULL, ticket TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('queued','sent','failed','skipped')), error TEXT, attempts INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE INDEX idx_print_jobs_inv ON print_jobs(invoice_id);`,
  `CREATE TABLE zones(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, color TEXT NOT NULL DEFAULT '#6c5ce7', sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
   INSERT INTO zones(name, color, sort) VALUES ('سالن داخلی','#6c5ce7',1),('بالکن','#e17055',2),('آلاچیق','#00a37f',3),('سالن بیرونی (حیاط)','#0984e3',4),('روف‌گاردن','#d63384',5),('اتاق VIP','#d99a1e',6);
   ALTER TABLE tables ADD COLUMN zone_id INTEGER REFERENCES zones(id);
   ALTER TABLE tables ADD COLUMN seats INTEGER NOT NULL DEFAULT 4 CHECK(seats BETWEEN 1 AND 50);
   ALTER TABLE tables ADD COLUMN shape TEXT NOT NULL DEFAULT 'square' CHECK(shape IN ('square','round','rect'));
   ALTER TABLE tables ADD COLUMN pos_x REAL;
   ALTER TABLE tables ADD COLUMN pos_y REAL;
   UPDATE tables SET zone_id=(SELECT id FROM zones ORDER BY sort LIMIT 1);
   CREATE TABLE reservations(
     id INTEGER PRIMARY KEY, table_id INTEGER NOT NULL REFERENCES tables(id), customer_name TEXT NOT NULL, mobile TEXT NOT NULL, party_size INTEGER NOT NULL CHECK(party_size BETWEEN 1 AND 50),
     start_at TEXT NOT NULL, start_ts INTEGER NOT NULL, duration_min INTEGER NOT NULL CHECK(duration_min BETWEEN 15 AND 480), note TEXT,
     status TEXT NOT NULL DEFAULT 'booked' CHECK(status IN ('booked','arrived','completed','cancelled','expired')), source TEXT NOT NULL DEFAULT 'staff' CHECK(source IN ('staff','online')),
     token TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, arrived_at TEXT, user_id INTEGER);
   CREATE INDEX idx_res_table ON reservations(table_id, start_ts);
   CREATE INDEX idx_res_status ON reservations(status, start_ts);
   CREATE TABLE table_calls(id INTEGER PRIMARY KEY, table_id INTEGER NOT NULL REFERENCES tables(id), kind TEXT NOT NULL CHECK(kind IN ('waiter','bill')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, handled_at TEXT, handled_by INTEGER);
   CREATE INDEX idx_calls_pending ON table_calls(handled_at, table_id);`,
  `ALTER TABLE menu_categories ADD COLUMN default_station TEXT CHECK(default_station IS NULL OR default_station IN ('kitchen','bar','jigar','hookah'));
   ALTER TABLE menu_categories ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE menu_items ADD COLUMN prep_min INTEGER;
   ALTER TABLE menu_items ADD COLUMN popular INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE menu_items ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE recipes ADD COLUMN station TEXT CHECK(station IS NULL OR station IN ('kitchen','bar','jigar','hookah'));`,
  `ALTER TABLE inventory_items ADD COLUMN barcode TEXT;
   CREATE TABLE IF NOT EXISTS scan_sessions(token TEXT PRIMARY KEY, barcode TEXT, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`,
  `ALTER TABLE zones ADD COLUMN map_image TEXT;`,
  `ALTER TABLE customer_cards ADD COLUMN price_toman INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE customer_cards ADD COLUMN duration_days INTEGER;
   ALTER TABLE customer_cards ADD COLUMN color TEXT NOT NULL DEFAULT '#6c5ce7';
   ALTER TABLE customer_cards ADD COLUMN points_mult INTEGER NOT NULL DEFAULT 100;
   ALTER TABLE customer_cards ADD COLUMN perks TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE customer_cards ADD COLUMN description TEXT;
   ALTER TABLE customers ADD COLUMN card_started_at TEXT;
   ALTER TABLE customers ADD COLUMN card_expires_at TEXT;
   CREATE TABLE membership_sales(id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), card_id INTEGER NOT NULL REFERENCES customer_cards(id), price_toman INTEGER NOT NULL, method TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT, user_id INTEGER, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE printer_devices(id INTEGER PRIMARY KEY, name TEXT NOT NULL, station TEXT NOT NULL CHECK(station IN ('kitchen','bar','jigar','hookah')), ip TEXT NOT NULL, port INTEGER NOT NULL DEFAULT 9100, width_dots INTEGER NOT NULL DEFAULT 576 CHECK(width_dots IN (384,576)), enabled INTEGER NOT NULL DEFAULT 1);
   INSERT INTO printer_devices(name, station, ip, port, width_dots, enabled) SELECT station, station, ip, port, width_dots, enabled FROM printers WHERE ip IS NOT NULL AND ip!='';
   ALTER TABLE scan_sessions ADD COLUMN seen_at TEXT;`,
   `CREATE INDEX IF NOT EXISTS ix_sessions_user_id ON sessions(user_id);
   CREATE INDEX IF NOT EXISTS ix_menu_items_category_id ON menu_items(category_id);
   CREATE INDEX IF NOT EXISTS ix_tables_zone_id ON tables(zone_id);
   CREATE INDEX IF NOT EXISTS ix_shifts_user_id ON shifts(user_id);
   CREATE INDEX IF NOT EXISTS ix_invoices_customer_id ON invoices(customer_id);
   CREATE INDEX IF NOT EXISTS ix_invoices_shift_id ON invoices(shift_id);
   CREATE INDEX IF NOT EXISTS ix_invoices_status ON invoices(status);
   CREATE INDEX IF NOT EXISTS ix_invoice_items_invoice_id ON invoice_items(invoice_id);
   CREATE INDEX IF NOT EXISTS ix_invoice_items_menu_item_id ON invoice_items(menu_item_id);
   CREATE INDEX IF NOT EXISTS ix_purchase_lines_purchase_id ON purchase_lines(purchase_id);
   CREATE INDEX IF NOT EXISTS ix_purchase_lines_item_id ON purchase_lines(item_id);
   CREATE INDEX IF NOT EXISTS ix_purchases_supplier_id ON purchases(supplier_id);
   CREATE INDEX IF NOT EXISTS ix_recipes_item_id ON recipes(item_id);
   CREATE INDEX IF NOT EXISTS ix_points_log_customer_id ON points_log(customer_id);
   CREATE INDEX IF NOT EXISTS ix_payments_shift_id ON payments(shift_id);
   CREATE INDEX IF NOT EXISTS ix_table_calls_table_id ON table_calls(table_id);
   CREATE INDEX IF NOT EXISTS ix_membership_sales_customer_id ON membership_sales(customer_id);`,
  `ALTER TABLE zones ADD COLUMN kind TEXT NOT NULL DEFAULT 'hall' CHECK(kind IN ('hall','gazebo'));
   ALTER TABLE zones ADD COLUMN has_tables INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE tables ADD COLUMN sub_tables INTEGER NOT NULL DEFAULT 0 CHECK(sub_tables BETWEEN 0 AND 50);
   ALTER TABLE invoice_items ADD COLUMN delivered_at TEXT;
   UPDATE menu_categories SET sort = CASE name WHEN 'غذا' THEN 1 WHEN 'پیش غذا' THEN 2 WHEN 'دسر' THEN 3 WHEN 'جگرسرا' THEN 4 WHEN 'نوشیدنی' THEN 5 WHEN 'قلیان‌سرا' THEN 6 END
     WHERE parent_id IS NULL AND name IN ('غذا','پیش غذا','دسر','جگرسرا','نوشیدنی','قلیان‌سرا') AND sort BETWEEN 1 AND 6;`,
  `ALTER TABLE sessions ADD COLUMN scope TEXT;
   CREATE TABLE waiter_pairs(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, used_at TEXT);`,
  `CREATE TABLE themes(
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, family TEXT NOT NULL DEFAULT 'custom', variant INTEGER NOT NULL DEFAULT 1,
     config TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
     version INTEGER NOT NULL DEFAULT 1, builtin INTEGER NOT NULL DEFAULT 0,
     source TEXT NOT NULL DEFAULT 'internal' CHECK(source IN ('internal','import','preset')),
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE theme_versions(
     id INTEGER PRIMARY KEY, theme_id INTEGER NOT NULL REFERENCES themes(id), version INTEGER NOT NULL,
     config TEXT NOT NULL, note TEXT, user_id INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     UNIQUE(theme_id, version));
   CREATE TABLE theme_imports(
     id INTEGER PRIMARY KEY, source TEXT NOT NULL, filename TEXT, theme_id INTEGER, ok INTEGER NOT NULL DEFAULT 0,
     report TEXT NOT NULL, user_id INTEGER, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   ALTER TABLE invoice_items ADD COLUMN round_no INTEGER;
   CREATE TABLE order_submits(
     id INTEGER PRIMARY KEY, table_id INTEGER NOT NULL REFERENCES tables(id), invoice_id INTEGER NOT NULL REFERENCES invoices(id),
     submit_key TEXT NOT NULL UNIQUE, round_no INTEGER NOT NULL, item_ids TEXT NOT NULL, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE INDEX ix_order_submits_invoice ON order_submits(invoice_id);`,
  `CREATE TABLE menu_snapshots(
     id INTEGER PRIMARY KEY, channel TEXT NOT NULL CHECK(channel IN ('local','online')), version INTEGER NOT NULL,
     hash TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','superseded','failed')),
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(channel, version));
   CREATE INDEX ix_snapshots_channel ON menu_snapshots(channel, status);
   CREATE TABLE sync_channel_state(
     channel TEXT PRIMARY KEY CHECK(channel IN ('local','online')), connection TEXT NOT NULL DEFAULT 'unknown',
     sync_status TEXT NOT NULL DEFAULT 'pending' CHECK(sync_status IN ('pending','synced','failed','not_configured')),
     active_version INTEGER, last_sync_at TEXT, last_error TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE sync_events(
     id INTEGER PRIMARY KEY, channel TEXT NOT NULL CHECK(channel IN ('local','online')), kind TEXT NOT NULL DEFAULT 'snapshot',
     payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','synced','failed')),
     attempts INTEGER NOT NULL DEFAULT 0, error TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, synced_at TEXT);
   CREATE INDEX ix_sync_events_channel ON sync_events(channel, status, id);`,
  // 23: accounting depth — cost centers, budgets, fixed assets and their depreciation.
  `CREATE TABLE cost_centers(
     id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   ALTER TABLE journal_lines ADD COLUMN cost_center INTEGER REFERENCES cost_centers(id);
   CREATE INDEX ix_lines_cost_center ON journal_lines(cost_center);
   CREATE TABLE budgets(
     id INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(code) CHECK(length(account)=4),
     start_date TEXT NOT NULL, end_date TEXT NOT NULL, amount_toman INTEGER NOT NULL CHECK(amount_toman>0), note TEXT,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK(start_date<=end_date));
   CREATE INDEX ix_budgets_account ON budgets(account, start_date, end_date);
   CREATE TABLE fixed_assets(
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, cost_toman INTEGER NOT NULL CHECK(cost_toman>0),
     salvage_toman INTEGER NOT NULL DEFAULT 0 CHECK(salvage_toman>=0 AND salvage_toman<cost_toman),
     months INTEGER NOT NULL CHECK(months>0), start_date TEXT NOT NULL,
     cost_account TEXT NOT NULL DEFAULT '1401', dep_account TEXT NOT NULL DEFAULT '1402', expense_account TEXT NOT NULL DEFAULT '6108',
     status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disposed')),
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE depreciations(
     id INTEGER PRIMARY KEY, asset_id INTEGER NOT NULL REFERENCES fixed_assets(id), period TEXT NOT NULL,
     amount_toman INTEGER NOT NULL CHECK(amount_toman>0), voucher_id INTEGER REFERENCES journal_vouchers(id),
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(asset_id, period));`,
  // 24: accounting v2 — voucher numbers + temporary/permanent status, floating details, treasury accounts, bank reconciliation.
  `CREATE TABLE voucher_meta(
     voucher_id INTEGER PRIMARY KEY REFERENCES journal_vouchers(id), number INTEGER NOT NULL, year TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'temporary' CHECK(status IN ('temporary','permanent')),
     updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(year, number));
   INSERT INTO voucher_meta(voucher_id, number, year, status)
     SELECT id, ROW_NUMBER() OVER (PARTITION BY substr(date,1,4) ORDER BY date, id), substr(date,1,4), 'permanent' FROM journal_vouchers;
   CREATE TABLE detail_accounts(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
     kind TEXT NOT NULL DEFAULT 'other' CHECK(kind IN ('person','bank','cash','cost','other')), active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE bank_accounts(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('bank','cash')), name TEXT NOT NULL, bank TEXT, number TEXT,
     active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE bank_reconciled(line_id INTEGER PRIMARY KEY REFERENCES journal_lines(id));
   DROP TRIGGER journal_lines_no_update; DROP TRIGGER journal_lines_no_delete;
   DROP TRIGGER journal_vouchers_no_update; DROP TRIGGER journal_vouchers_no_delete;
   CREATE TRIGGER journal_lines_no_update BEFORE UPDATE ON journal_lines
     WHEN COALESCE((SELECT status FROM voucher_meta WHERE voucher_id=OLD.voucher_id),'permanent')!='temporary'
       OR COALESCE((SELECT status FROM voucher_meta WHERE voucher_id=NEW.voucher_id),'permanent')!='temporary'
     BEGIN SELECT RAISE(ABORT, 'immutable'); END;
   CREATE TRIGGER journal_lines_no_delete BEFORE DELETE ON journal_lines
     WHEN COALESCE((SELECT status FROM voucher_meta WHERE voucher_id=OLD.voucher_id),'permanent')!='temporary'
     BEGIN SELECT RAISE(ABORT, 'immutable'); END;
   CREATE TRIGGER journal_vouchers_no_update BEFORE UPDATE ON journal_vouchers
     WHEN COALESCE((SELECT status FROM voucher_meta WHERE voucher_id=OLD.id),'permanent')!='temporary'
     BEGIN SELECT RAISE(ABORT, 'immutable'); END;
   CREATE TRIGGER journal_vouchers_no_delete BEFORE DELETE ON journal_vouchers
     WHEN COALESCE((SELECT status FROM voucher_meta WHERE voucher_id=OLD.id),'permanent')!='temporary'
     BEGIN SELECT RAISE(ABORT, 'immutable'); END;
   CREATE TRIGGER voucher_meta_no_unfinalize BEFORE UPDATE ON voucher_meta
     WHEN OLD.status='permanent' AND (NEW.status!='permanent' OR NEW.number!=OLD.number OR NEW.year!=OLD.year)
     BEGIN SELECT RAISE(ABORT, 'immutable'); END;
   CREATE TRIGGER voucher_meta_no_delete BEFORE DELETE ON voucher_meta WHEN OLD.status='permanent'
     BEGIN SELECT RAISE(ABORT, 'immutable'); END;`,
  // 25: tax & payroll — VAT columns on invoices, offline e-invoice export, employees, yearly payroll params (editable), payslips.
  `ALTER TABLE invoices ADD COLUMN vat_toman INTEGER;
   ALTER TABLE invoices ADD COLUMN vat_rate INTEGER;
   CREATE TABLE einvoices(
     id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL UNIQUE REFERENCES invoices(id), serial INTEGER NOT NULL UNIQUE, payload TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','exported','sent_manual','failed')), tax_id TEXT, error TEXT,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE employees(
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, national_id TEXT, position TEXT, hire_date TEXT, base_daily_toman INTEGER NOT NULL DEFAULT 0 CHECK(base_daily_toman>=0),
     married INTEGER NOT NULL DEFAULT 0, children INTEGER NOT NULL DEFAULT 0 CHECK(children>=0), insured INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
     bank_account TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   CREATE TABLE payroll_params(
     year TEXT PRIMARY KEY, min_daily_toman INTEGER NOT NULL, housing INTEGER NOT NULL, bon INTEGER NOT NULL, marriage INTEGER NOT NULL, child_days_factor INTEGER NOT NULL,
     seniority_daily INTEGER NOT NULL, worker_ins_pct INTEGER NOT NULL, employer_ins_pct INTEGER NOT NULL, unemployment_pct INTEGER NOT NULL, insurance_cap_days INTEGER NOT NULL,
     tax_exempt_monthly INTEGER NOT NULL, tax_brackets TEXT NOT NULL);
   INSERT INTO payroll_params VALUES('1405',554185,3000000,2200000,500000,3,16667,7,20,3,7,40000000,'[[40000000,0],[80000000,10],[100000000,15],[120000000,20],[140000000,25],[null,30]]');
   CREATE TABLE payslips(
     id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), period TEXT NOT NULL, jalali_year TEXT NOT NULL, days INTEGER NOT NULL, daily_toman INTEGER NOT NULL,
     base INTEGER NOT NULL, housing INTEGER NOT NULL, bon INTEGER NOT NULL, marriage INTEGER NOT NULL, child INTEGER NOT NULL, seniority INTEGER NOT NULL,
     overtime_hours INTEGER NOT NULL DEFAULT 0, overtime_toman INTEGER NOT NULL DEFAULT 0, bonus_toman INTEGER NOT NULL DEFAULT 0, other_deduction_toman INTEGER NOT NULL DEFAULT 0,
     gross INTEGER NOT NULL, insurable INTEGER NOT NULL, worker_ins INTEGER NOT NULL, employer_ins INTEGER NOT NULL, unemployment INTEGER NOT NULL, taxable INTEGER NOT NULL, tax INTEGER NOT NULL, net INTEGER NOT NULL,
     voucher_id INTEGER REFERENCES journal_vouchers(id), status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','paid')),
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(employee_id, period));`,
];

function openDb(path = ':memory:') {
  const db = new Database(path);
  if (path !== ':memory:') try { require('node:fs').chmodSync(path, 0o600); } catch {} // owner-only (POSIX; Windows uses per-user %APPDATA% ACL)
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000'); db.pragma('synchronous = NORMAL');
  const v = db.pragma('user_version', { simple: true });
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.transaction(() => { db.exec(MIGRATIONS[i]); db.pragma(`user_version = ${i + 1}`); })();
  }
  // Permanent vouchers must also refuse NEW lines (migration 24 only guarded UPDATE/DELETE). IF NOT EXISTS: re-run safe, no schema version bump.
  db.exec(`CREATE TRIGGER IF NOT EXISTS journal_lines_no_insert BEFORE INSERT ON journal_lines
    WHEN (SELECT status FROM voucher_meta WHERE voucher_id=NEW.voucher_id)='permanent' -- no meta yet = voucher being created
    BEGIN SELECT RAISE(ABORT, 'immutable'); END;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS voucher_reversals_no_update BEFORE UPDATE ON voucher_reversals BEGIN SELECT RAISE(ABORT, 'immutable'); END;
    CREATE TRIGGER IF NOT EXISTS voucher_reversals_no_delete BEFORE DELETE ON voucher_reversals BEGIN SELECT RAISE(ABORT, 'immutable'); END;`); // un-reversing would silently re-open a cancelled voucher
  // Voiding a settled invoice: when and in which cash drawer (shift) the refund happened. Column check instead of a migration: no schema version bump.
  const invCols = db.prepare('PRAGMA table_info(invoices)').all().map((c) => c.name);
  if (!invCols.includes('voided_at')) db.exec('ALTER TABLE invoices ADD COLUMN voided_at TEXT');
  if (!invCols.includes('void_shift_id')) db.exec('ALTER TABLE invoices ADD COLUMN void_shift_id INTEGER REFERENCES shifts(id)');
  require('./accounts').seedAccounts(db);
  // Idempotent seeds on every boot (never gated on count===0): new modules appear on upgrade.
  const flag = db.prepare('INSERT OR IGNORE INTO module_flags(key, enabled) VALUES (?, 1)');
  MODULES.forEach((m) => flag.run(m.key));
  const user = db.prepare('INSERT OR IGNORE INTO users(username, password_hash, role, must_change_password) VALUES (?,?,?,1)');
  // Default accounts only before first-run setup; afterwards the owner's account is the only one (no admin/admin123 backdoor on reboot).
  if (!db.prepare("SELECT 1 FROM settings WHERE key='setup_complete'").get()) {
    user.run('admin', hashPassword('admin123'), 'admin');
    user.run('cashier', hashPassword('cashier123'), 'cashier');
  }
  return db;
}
module.exports = { MIGRATIONS, openDb, hashPassword, verifyPassword };
