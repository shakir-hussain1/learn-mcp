-- 001_staging_flat_sales.sql
-- Deliberately denormalized spreadsheet loaded into staging.flat_sales.
-- Demonstrates 1NF violations (multiple products in one cell), update anomalies
-- (Karachi Foods appears with two different cities), insert anomalies, and delete anomalies.

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE IF NOT EXISTS staging.flat_sales (
  row_id SERIAL PRIMARY KEY,
  org_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_date DATE NOT NULL,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  -- 1NF violation on a few rows: comma-separated products in a single cell
  product_cell TEXT NOT NULL,
  product_id TEXT,
  product_name TEXT,
  category_name TEXT,
  catalog_price NUMERIC(10, 2),
  unit_price NUMERIC(10, 2),
  quantity INTEGER
);

TRUNCATE TABLE staging.flat_sales;

-- Seed 12 months of realistic Stockroom distributor sales into 'demo-org'
INSERT INTO staging.flat_sales (
  org_id, order_id, order_date,
  customer_id, customer_name, customer_email, customer_city,
  product_cell, product_id, product_name, category_name, catalog_price, unit_price, quantity
) VALUES
  -- January 2026
  ('demo-org', 'ORD-1001', '2026-01-08', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Cooking Oil 5L', 'PROD-01', 'Cooking Oil 5L', 'Pantry', 2400.00, 2250.00, 12),
  ('demo-org', 'ORD-1001', '2026-01-08', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Basmati Rice 10kg', 'PROD-02', 'Basmati Rice 10kg', 'Grains', 3800.00, 3600.00, 8),
  ('demo-org', 'ORD-1002', '2026-01-19', 'CUST-02', 'Lahore Mart', 'sana@lahoremart.pk', 'Lahore', 'Dish Soap 1L', 'PROD-03', 'Dish Soap 1L', 'Cleaning', 650.00, 600.00, 30),
  -- February 2026
  ('demo-org', 'ORD-1003', '2026-02-05', 'CUST-03', 'Islamabad Grocers', 'omar@isbgrocers.pk', 'Islamabad', 'Green Tea 500g', 'PROD-04', 'Green Tea 500g', 'Beverages', 1450.00, 1400.00, 15),
  ('demo-org', 'ORD-1004', '2026-02-18', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Wheat Flour 20kg', 'PROD-05', 'Wheat Flour 20kg', 'Grains', 2950.00, 2800.00, 10),
  -- March 2026 (update anomaly: Karachi Foods recorded as 'Hyderabad' here!)
  ('demo-org', 'ORD-1005', '2026-03-04', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Hyderabad', 'Cooking Oil 5L', 'PROD-01', 'Cooking Oil 5L', 'Pantry', 2400.00, 2300.00, 14),
  ('demo-org', 'ORD-1006', '2026-03-22', 'CUST-04', 'Multan Cash & Carry', 'bilal@multancc.pk', 'Multan', 'Laundry Powder 2kg', 'PROD-06', 'Laundry Powder 2kg', 'Cleaning', 1100.00, 1050.00, 20),
  -- April 2026 (1NF violation: two products stuffed in one cell)
  ('demo-org', 'ORD-1007', '2026-04-11', 'CUST-02', 'Lahore Mart', 'sana@lahoremart.pk', 'Lahore', 'Cooking Oil 5L, Dish Soap 1L', NULL, NULL, NULL, NULL, 2350.00, 6),
  ('demo-org', 'ORD-1008', '2026-04-27', 'CUST-05', 'Peshawar Traders', 'zain@peshawartraders.pk', 'Peshawar', 'Basmati Rice 10kg', 'PROD-02', 'Basmati Rice 10kg', 'Grains', 3800.00, 3700.00, 9),
  -- May 2026
  ('demo-org', 'ORD-1009', '2026-05-09', 'CUST-03', 'Islamabad Grocers', 'omar@isbgrocers.pk', 'Islamabad', 'Black Tea 1kg', 'PROD-07', 'Black Tea 1kg', 'Beverages', 2200.00, 2100.00, 12),
  ('demo-org', 'ORD-1010', '2026-05-24', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Basmati Rice 10kg', 'PROD-02', 'Basmati Rice 10kg', 'Grains', 3800.00, 3750.00, 16),
  -- June 2026
  ('demo-org', 'ORD-1011', '2026-06-14', 'CUST-04', 'Multan Cash & Carry', 'bilal@multancc.pk', 'Multan', 'Cooking Oil 5L', 'PROD-01', 'Cooking Oil 5L', 'Pantry', 2400.00, 2400.00, 10),
  ('demo-org', 'ORD-1012', '2026-06-28', 'CUST-02', 'Lahore Mart', 'sana@lahoremart.pk', 'Lahore', 'Green Tea 500g', 'PROD-04', 'Green Tea 500g', 'Beverages', 1450.00, 1450.00, 18),
  -- July 2026 (1NF violation: repeating products inside a single cell)
  ('demo-org', 'ORD-1013', '2026-07-06', 'CUST-05', 'Peshawar Traders', 'zain@peshawartraders.pk', 'Peshawar', 'Wheat Flour 20kg, Black Tea 1kg', NULL, NULL, NULL, NULL, 2900.00, 5),
  ('demo-org', 'ORD-1014', '2026-07-21', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Dish Soap 1L', 'PROD-03', 'Dish Soap 1L', 'Cleaning', 650.00, 620.00, 40),
  -- August 2026
  ('demo-org', 'ORD-1015', '2026-08-12', 'CUST-03', 'Islamabad Grocers', 'omar@isbgrocers.pk', 'Islamabad', 'Cooking Oil 5L', 'PROD-01', 'Cooking Oil 5L', 'Pantry', 2400.00, 2400.00, 15),
  ('demo-org', 'ORD-1016', '2026-08-29', 'CUST-04', 'Multan Cash & Carry', 'bilal@multancc.pk', 'Multan', 'Basmati Rice 10kg', 'PROD-02', 'Basmati Rice 10kg', 'Grains', 3800.00, 3800.00, 11),
  -- September 2026
  ('demo-org', 'ORD-1017', '2026-09-10', 'CUST-02', 'Lahore Mart', 'sana@lahoremart.pk', 'Lahore', 'Laundry Powder 2kg', 'PROD-06', 'Laundry Powder 2kg', 'Cleaning', 1100.00, 1080.00, 25),
  ('demo-org', 'ORD-1018', '2026-09-25', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Black Tea 1kg', 'PROD-07', 'Black Tea 1kg', 'Beverages', 2200.00, 2150.00, 14),
  -- October 2026
  ('demo-org', 'ORD-1019', '2026-10-08', 'CUST-05', 'Peshawar Traders', 'zain@peshawartraders.pk', 'Peshawar', 'Cooking Oil 5L', 'PROD-01', 'Cooking Oil 5L', 'Pantry', 2400.00, 2400.00, 18),
  ('demo-org', 'ORD-1020', '2026-10-22', 'CUST-03', 'Islamabad Grocers', 'omar@isbgrocers.pk', 'Islamabad', 'Wheat Flour 20kg', 'PROD-05', 'Wheat Flour 20kg', 'Grains', 2950.00, 2950.00, 12),
  -- November 2026
  ('demo-org', 'ORD-1021', '2026-11-11', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Hyderabad', 'Basmati Rice 10kg', 'PROD-02', 'Basmati Rice 10kg', 'Grains', 3800.00, 3800.00, 14),
  ('demo-org', 'ORD-1022', '2026-11-26', 'CUST-04', 'Multan Cash & Carry', 'bilal@multancc.pk', 'Multan', 'Green Tea 500g', 'PROD-04', 'Green Tea 500g', 'Beverages', 1450.00, 1450.00, 22),
  -- December 2026
  ('demo-org', 'ORD-1023', '2026-12-07', 'CUST-02', 'Lahore Mart', 'sana@lahoremart.pk', 'Lahore', 'Cooking Oil 5L', 'PROD-01', 'Cooking Oil 5L', 'Pantry', 2400.00, 2400.00, 20),
  ('demo-org', 'ORD-1024', '2026-12-19', 'CUST-01', 'Karachi Foods', 'ali@karachifoods.pk', 'Karachi', 'Black Tea 1kg', 'PROD-07', 'Black Tea 1kg', 'Beverages', 2200.00, 2200.00, 10);
