CREATE TABLE stock_transfers(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 from_warehouse_id bigint NOT NULL REFERENCES warehouses,
 to_warehouse_id bigint NOT NULL REFERENCES warehouses,
 user_id bigint REFERENCES users,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(from_warehouse_id<>to_warehouse_id)
);
CREATE TABLE stock_transfer_items(
 transfer_id bigint NOT NULL REFERENCES stock_transfers ON DELETE CASCADE,
 product_id bigint NOT NULL REFERENCES products,
 qty bigint NOT NULL CHECK(qty>0),
 unit_cost_toman bigint NOT NULL CHECK(unit_cost_toman>=0),
 PRIMARY KEY(transfer_id,product_id)
);
