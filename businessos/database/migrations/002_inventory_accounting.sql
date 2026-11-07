CREATE TABLE products (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sku text NOT NULL UNIQUE, name text NOT NULL,
  sale_price_toman bigint NOT NULL CHECK (sale_price_toman >= 0), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE stock_balances (warehouse_id bigint NOT NULL REFERENCES warehouses, product_id bigint NOT NULL REFERENCES products,
  qty bigint NOT NULL DEFAULT 0 CHECK (qty >= 0), avg_cost_toman bigint NOT NULL DEFAULT 0 CHECK (avg_cost_toman >= 0),
  PRIMARY KEY (warehouse_id, product_id));
CREATE TABLE stock_movements (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  warehouse_id bigint NOT NULL REFERENCES warehouses, product_id bigint NOT NULL REFERENCES products,
  qty bigint NOT NULL CHECK (qty <> 0), unit_cost_toman bigint NOT NULL, ref_type text NOT NULL, ref_id bigint NOT NULL);
CREATE INDEX stock_movements_product_at ON stock_movements (product_id, at);

CREATE TABLE accounts (code text PRIMARY KEY, name text NOT NULL, parent_code text REFERENCES accounts);
INSERT INTO accounts(code, name, parent_code) VALUES
  ('1', 'دارایی‌ها', NULL), ('11', 'موجودی نقد و بانک', '1'), ('1101', 'صندوق', '11'),
  ('13', 'موجودی کالا', '1'), ('1104', 'موجودی کالای انبار', '13'),
  ('2', 'بدهی‌ها', NULL), ('21', 'حساب‌های پرداختنی', '2'), ('2101', 'تأمین‌کنندگان', '21'),
  ('4', 'درآمدها', NULL), ('41', 'فروش', '4'), ('4101', 'درآمد فروش کالا', '41'),
  ('5', 'بهای تمام‌شده', NULL), ('51', 'بهای تمام‌شده کالای فروش‌رفته', '5'), ('5101', 'بهای تمام‌شده کالای فروش‌رفته', '51');

CREATE TABLE journal_entries (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  description text NOT NULL, ref_type text, ref_id bigint);
CREATE TABLE journal_lines (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id bigint NOT NULL REFERENCES journal_entries, account_code text NOT NULL REFERENCES accounts,
  debit bigint NOT NULL DEFAULT 0 CHECK (debit >= 0), credit bigint NOT NULL DEFAULT 0 CHECK (credit >= 0),
  CHECK ((debit = 0) <> (credit = 0)));
CREATE INDEX journal_lines_entry ON journal_lines (entry_id);
CREATE INDEX journal_lines_account ON journal_lines (account_code);

CREATE FUNCTION check_journal_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT sum(debit) <> sum(credit) FROM journal_lines WHERE entry_id = NEW.entry_id) THEN
    RAISE EXCEPTION 'unbalanced journal entry %', NEW.entry_id;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_balanced AFTER INSERT OR UPDATE ON journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_journal_balanced();

CREATE TABLE sales (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  warehouse_id bigint NOT NULL REFERENCES warehouses, user_id bigint REFERENCES users,
  total bigint NOT NULL DEFAULT 0, journal_entry_id bigint REFERENCES journal_entries);
CREATE TABLE sales_items (sale_id bigint NOT NULL REFERENCES sales ON DELETE CASCADE, product_id bigint NOT NULL REFERENCES products,
  qty bigint NOT NULL CHECK (qty > 0), unit_price_toman bigint NOT NULL, unit_cost_toman bigint NOT NULL,
  PRIMARY KEY(sale_id,product_id));
