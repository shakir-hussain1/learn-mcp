-- 002_normalize_1nf.sql
-- First Normal Form (1NF):
--   Rule: every cell holds a single atomic value; no repeating groups in a cell.
--   Violation fixed: staging.flat_sales.product_cell held comma-separated products
--   like 'Cooking Oil 5L, Dish Soap 1L' on ORD-1007 and ORD-1013.

CREATE SCHEMA IF NOT EXISTS norm1;

CREATE TABLE IF NOT EXISTS norm1.sales_1nf (
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  order_date DATE NOT NULL,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  product_name TEXT NOT NULL,
  category_name TEXT NOT NULL,
  catalog_price NUMERIC(10, 2) NOT NULL CHECK (catalog_price >= 0),
  unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_id, product_id)
);

-- Copy atomic rows directly
INSERT INTO norm1.sales_1nf (
  org_id, order_id, product_id, order_date,
  customer_id, customer_name, customer_email, customer_city,
  product_name, category_name, catalog_price, unit_price, quantity
)
SELECT
  org_id, order_id, product_id, order_date,
  customer_id, customer_name, customer_email, customer_city,
  product_name, category_name, catalog_price, unit_price, quantity
FROM staging.flat_sales
WHERE product_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- Split the two multi-product cells into individual atomic rows
INSERT INTO norm1.sales_1nf (
  org_id, order_id, product_id, order_date,
  customer_id, customer_name, customer_email, customer_city,
  product_name, category_name, catalog_price, unit_price, quantity
) VALUES
  ('demo-org', 'ORD-1007', 'PROD-01', '2026-04-11', 'CUST-02', 'Lahore Mart', 'sana@lahoremart.pk', 'Lahore', 'Cooking Oil 5L', 'Pantry', 2400.00, 2350.00, 4),
  ('demo-org', 'ORD-1007', 'PROD-03', '2026-04-11', 'CUST-02', 'Lahore Mart', 'sana@lahoremart.pk', 'Lahore', 'Dish Soap 1L', 'Cleaning', 650.00, 620.00, 6),
  ('demo-org', 'ORD-1013', 'PROD-05', '2026-07-06', 'CUST-05', 'Peshawar Traders', 'zain@peshawartraders.pk', 'Peshawar', 'Wheat Flour 20kg', 'Grains', 2950.00, 2900.00, 5),
  ('demo-org', 'ORD-1013', 'PROD-07', '2026-07-06', 'CUST-05', 'Peshawar Traders', 'zain@peshawartraders.pk', 'Peshawar', 'Black Tea 1kg', 'Beverages', 2200.00, 2150.00, 4)
ON CONFLICT DO NOTHING;
