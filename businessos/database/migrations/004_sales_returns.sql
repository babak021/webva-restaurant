CREATE TABLE sales_returns (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id bigint NOT NULL REFERENCES sales,
  user_id bigint REFERENCES users,
  total_toman bigint NOT NULL CHECK (total_toman >= 0),
  journal_entry_id bigint NOT NULL REFERENCES journal_entries,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sales_return_items (
  return_id bigint NOT NULL REFERENCES sales_returns ON DELETE CASCADE,
  sale_id bigint NOT NULL,
  product_id bigint NOT NULL REFERENCES products,
  qty bigint NOT NULL CHECK (qty > 0),
  unit_price_toman bigint NOT NULL,
  unit_cost_toman bigint NOT NULL,
  PRIMARY KEY(return_id,product_id),
  FOREIGN KEY(sale_id,product_id) REFERENCES sales_items(sale_id,product_id)
);
CREATE INDEX sales_returns_sale ON sales_returns(sale_id,created_at);
