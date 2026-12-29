-- 008_imports.sql
-- Tracks background CSV bulk imports and per-row failures under FORCE ROW LEVEL SECURITY,
-- plus idempotent (org_id, import_id, import_row) tracking on orders so Queue retries never duplicate rows.

CREATE TABLE IF NOT EXISTS imports (
  org_id TEXT NOT NULL,
  import_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'refused')),
  total_rows INTEGER NOT NULL CHECK (total_rows >= 0),
  done_rows INTEGER NOT NULL DEFAULT 0 CHECK (done_rows >= 0),
  failed_rows INTEGER NOT NULL DEFAULT 0 CHECK (failed_rows >= 0),
  refused_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE IF NOT EXISTS import_failures (
  org_id TEXT NOT NULL,
  import_id TEXT NOT NULL,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  reason TEXT NOT NULL,
  raw_row TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id, row_number),
  FOREIGN KEY (org_id, import_id)
    REFERENCES imports (org_id, import_id)
    ON DELETE CASCADE
);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS import_id TEXT,
  ADD COLUMN IF NOT EXISTS import_row INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS orders_import_row_uidx
  ON orders (org_id, import_id, import_row)
  WHERE import_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE imports, import_failures TO app_connector;
REVOKE TRUNCATE ON TABLE imports, import_failures FROM PUBLIC, app_connector;

ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;

ALTER TABLE import_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_failures FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON imports;
CREATE POLICY tenant_isolation ON imports
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON import_failures;
CREATE POLICY tenant_isolation ON import_failures
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
