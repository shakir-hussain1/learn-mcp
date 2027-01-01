-- 002_rls_and_role.sql
-- Least-privilege app_connector role (NOBYPASSRLS, no TRUNCATE) + FORCE ROW LEVEL SECURITY
-- on every Stockroom Inventory table.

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

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_connector;

REVOKE ALL ON TABLE
  suppliers, products, stock_movements, purchase_orders, purchase_order_items,
  stock_imports, stock_import_failures, company_playbook, audit_logs
FROM PUBLIC;

REVOKE TRUNCATE ON TABLE
  suppliers, products, stock_movements, purchase_orders, purchase_order_items,
  stock_imports, stock_import_failures, company_playbook, audit_logs
FROM app_connector;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  suppliers, products, stock_movements, purchase_orders, purchase_order_items,
  stock_imports, stock_import_failures, company_playbook
TO app_connector;

-- audit_logs is append-only for app_connector
REVOKE UPDATE, DELETE ON TABLE audit_logs FROM app_connector;
GRANT SELECT, INSERT ON TABLE audit_logs TO app_connector;

ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppliers FORCE ROW LEVEL SECURITY;

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;

ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements FORCE ROW LEVEL SECURITY;

ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders FORCE ROW LEVEL SECURITY;

ALTER TABLE purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_items FORCE ROW LEVEL SECURITY;

ALTER TABLE stock_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_imports FORCE ROW LEVEL SECURITY;

ALTER TABLE stock_import_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_import_failures FORCE ROW LEVEL SECURITY;

ALTER TABLE company_playbook ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_playbook FORCE ROW LEVEL SECURITY;

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON suppliers;
DROP POLICY IF EXISTS tenant_isolation ON products;
DROP POLICY IF EXISTS tenant_isolation ON stock_movements;
DROP POLICY IF EXISTS tenant_isolation ON purchase_orders;
DROP POLICY IF EXISTS tenant_isolation ON purchase_order_items;
DROP POLICY IF EXISTS tenant_isolation ON stock_imports;
DROP POLICY IF EXISTS tenant_isolation ON stock_import_failures;
DROP POLICY IF EXISTS tenant_isolation ON company_playbook;
DROP POLICY IF EXISTS tenant_isolation ON audit_logs;

CREATE POLICY tenant_isolation ON suppliers FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON products FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON stock_movements FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON purchase_orders FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON purchase_order_items FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON stock_imports FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON stock_import_failures FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON company_playbook FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON audit_logs FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
