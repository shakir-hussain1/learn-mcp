-- 003_normalize_2nf_3nf.sql
-- Second Normal Form (2NF) & Third Normal Form (3NF) with composite org_id keys:
--   2NF rule: every non-key attribute depends on the WHOLE composite key (order_id, product_id),
--             not just order_id (order_date, customer_*) or just product_id (product_name, catalog_price).
--   3NF rule: no non-key attribute depends on another non-key attribute.
--             - customer_name, customer_email, customer_city depend on customer_id -> customers table.
--             - category_name depends on category_id -> categories table.
--   Copy kept on purpose: order_items.unit_price deliberately captures the sale price at order
--                         time so historical invoices never change when products.catalog_price changes.
--   Multi-tenancy: every primary key and foreign key includes org_id so no row can ever
--                  reference another company's row.

CREATE TABLE IF NOT EXISTS categories (
  org_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS customers (
  org_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  city TEXT NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE IF NOT EXISTS products (
  org_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  catalog_price NUMERIC(10, 2) NOT NULL CHECK (catalog_price >= 0),
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id)
    REFERENCES categories (org_id, category_id)
);

CREATE TABLE IF NOT EXISTS orders (
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  order_date DATE NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id)
    REFERENCES customers (org_id, customer_id)
);

CREATE TABLE IF NOT EXISTS order_items (
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  -- Deliberate copy of price at sale time (does not change when catalog_price updates)
  unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id)
    REFERENCES orders (org_id, order_id)
    ON DELETE CASCADE,
  FOREIGN KEY (org_id, product_id)
    REFERENCES products (org_id, product_id)
);

-- Populate categories from 1NF staging
INSERT INTO categories (org_id, category_id, name) VALUES
  ('demo-org', 'CAT-PANTRY', 'Pantry'),
  ('demo-org', 'CAT-GRAINS', 'Grains'),
  ('demo-org', 'CAT-CLEANING', 'Cleaning'),
  ('demo-org', 'CAT-BEVERAGES', 'Beverages')
ON CONFLICT DO NOTHING;

-- Populate customers (single canonical city per customer: Karachi Foods -> Karachi)
INSERT INTO customers (org_id, customer_id, name, email, city) VALUES
  ('demo-org', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi'),
  ('demo-org', 'CUST-02', 'Lahore Mart', 'sana@lahoremart.pk', 'Lahore'),
  ('demo-org', 'CUST-03', 'Islamabad Grocers', 'omar@isbgrocers.pk', 'Islamabad'),
  ('demo-org', 'CUST-04', 'Multan Cash & Carry', 'bilal@multancc.pk', 'Multan'),
  ('demo-org', 'CUST-05', 'Peshawar Traders', 'zain@peshawartraders.pk', 'Peshawar')
ON CONFLICT DO NOTHING;

-- Populate products linked to categories
INSERT INTO products (org_id, product_id, category_id, name, catalog_price)
SELECT DISTINCT
  s.org_id,
  s.product_id,
  c.category_id,
  s.product_name,
  s.catalog_price
FROM norm1.sales_1nf s
JOIN categories c
  ON c.org_id = s.org_id AND c.name = s.category_name
ON CONFLICT DO NOTHING;

-- Populate orders
INSERT INTO orders (org_id, order_id, customer_id, order_date)
SELECT DISTINCT org_id, order_id, customer_id, order_date
FROM norm1.sales_1nf
ON CONFLICT DO NOTHING;

-- Populate order_items
INSERT INTO order_items (org_id, order_id, product_id, unit_price, quantity)
SELECT org_id, order_id, product_id, unit_price, quantity
FROM norm1.sales_1nf
ON CONFLICT DO NOTHING;
