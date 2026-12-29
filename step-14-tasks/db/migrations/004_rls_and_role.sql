-- 004_rls_and_role.sql
-- Least-privilege connector role + forced Row-Level Security (RLS) on every business table.
--
-- IMPORTANT: We create app_connector in SQL with NOBYPASSRLS instead of in the
-- Neon console/API, because roles created via the Neon console join neon_superuser
-- and inherit BYPASSRLS, which silently skips every RLS policy.
--
-- After applying this migration, set app_connector's password manually in Neon SQL Editor:
--   ALTER ROLE app_connector WITH PASSWORD '<strong-random-password>';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
    CREATE ROLE app_connector
      LOGIN
      NOBYPASSRLS
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT;
  END IF;
END
$$;

-- Ensure the connector role can use the public schema, never create objects in it.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_connector;

-- Business tables: least-privilege DML only (no TRUNCATE, no DDL).
-- RLS does NOT apply to TRUNCATE, so revoke TRUNCATE from PUBLIC and app_connector.
REVOKE ALL ON TABLE categories, customers, products, orders, order_items FROM PUBLIC;
REVOKE TRUNCATE ON TABLE categories, customers, products, orders, order_items FROM app_connector;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE categories, customers, products, orders, order_items
  TO app_connector;

-- Keep staging.flat_sales read-only for compare_designs (never writable by connector).
GRANT USAGE ON SCHEMA staging TO app_connector;
REVOKE ALL ON TABLE staging.flat_sales FROM PUBLIC;
REVOKE TRUNCATE, INSERT, UPDATE, DELETE ON TABLE staging.flat_sales FROM app_connector;
GRANT SELECT ON TABLE staging.flat_sales TO app_connector;

-- Enable AND FORCE Row-Level Security on every business table + staging.flat_sales.
-- FORCE makes policies apply even to the table owner, closing owner bypass bugs.
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories FORCE ROW LEVEL SECURITY;

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers FORCE ROW LEVEL SECURITY;

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders FORCE ROW LEVEL SECURITY;

ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items FORCE ROW LEVEL SECURITY;

ALTER TABLE staging.flat_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.flat_sales FORCE ROW LEVEL SECURITY;

-- Drop existing policies so the migration stays idempotent if re-run.
DROP POLICY IF EXISTS tenant_isolation ON categories;
DROP POLICY IF EXISTS tenant_isolation ON customers;
DROP POLICY IF EXISTS tenant_isolation ON products;
DROP POLICY IF EXISTS tenant_isolation ON orders;
DROP POLICY IF EXISTS tenant_isolation ON order_items;
DROP POLICY IF EXISTS tenant_isolation ON staging.flat_sales;

-- Fail-closed tenant isolation policies for ALL roles (including table owner).
-- current_setting('app.tenant_id', true) returns NULL when unset, so a query
-- outside forTenant() sees 0 rows and cannot write any rows.
CREATE POLICY tenant_isolation ON categories
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON customers
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON products
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON orders
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON order_items
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON staging.flat_sales
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
