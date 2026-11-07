CREATE TABLE suppliers (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE purchases (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id bigint NOT NULL REFERENCES suppliers,
  warehouse_id bigint NOT NULL REFERENCES warehouses,
  user_id bigint REFERENCES users,
  total_toman bigint NOT NULL CHECK (total_toman >= 0),
  journal_entry_id bigint NOT NULL REFERENCES journal_entries,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE purchase_items (
  purchase_id bigint NOT NULL REFERENCES purchases ON DELETE CASCADE,
  product_id bigint NOT NULL REFERENCES products,
  qty bigint NOT NULL CHECK (qty > 0),
  unit_cost_toman bigint NOT NULL CHECK (unit_cost_toman >= 0),
  PRIMARY KEY (purchase_id, product_id)
);
CREATE INDEX purchases_supplier_created ON purchases(supplier_id, created_at);
