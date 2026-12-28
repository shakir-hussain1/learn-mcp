-- 005_tenants_and_settings.sql
-- Multi-tenant registry and per-company settings, both protected by FORCE RLS.
-- Every table is accessible to app_connector without TRUNCATE or DDL.

CREATE TABLE IF NOT EXISTS tenants (
  org_id TEXT PRIMARY KEY,
  tier TEXT NOT NULL DEFAULT 'shared' CHECK (tier IN ('shared', 'enterprise')),
  db_binding TEXT NOT NULL DEFAULT 'NEON_URL',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS company_settings (
  org_id TEXT PRIMARY KEY,
  currency TEXT NOT NULL DEFAULT 'PKR' CHECK (currency IN ('PKR', 'USD', 'EUR', 'GBP', 'AED')),
  fiscal_year_start TEXT NOT NULL DEFAULT '07-01' CHECK (fiscal_year_start ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  sales_threshold NUMERIC(12, 2) NOT NULL DEFAULT 50000.00 CHECK (sales_threshold >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenants, company_settings TO app_connector;
REVOKE TRUNCATE ON TABLE tenants, company_settings FROM PUBLIC, app_connector;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;

ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON tenants;
CREATE POLICY tenant_isolation ON tenants
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON company_settings;
CREATE POLICY tenant_isolation ON company_settings
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Register demo-org as a shared-tier tenant with default settings.
INSERT INTO tenants (org_id, tier, db_binding)
VALUES ('demo-org', 'shared', 'NEON_URL')
ON CONFLICT (org_id) DO NOTHING;

INSERT INTO company_settings (org_id, currency, fiscal_year_start, sales_threshold)
VALUES ('demo-org', 'PKR', '07-01', 50000.00)
ON CONFLICT (org_id) DO NOTHING;
