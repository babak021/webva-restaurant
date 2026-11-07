ALTER TABLE products ADD COLUMN barcode text UNIQUE;
ALTER TABLE products ADD COLUMN description text NOT NULL DEFAULT '';
CREATE INDEX products_name_search ON products(name);
