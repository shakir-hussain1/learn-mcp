-- 012_audit_log.sql
-- Append-only per-tenant audit log for MCP tool calls and security decisions.
-- Protected with FORCE ROW LEVEL SECURITY and INSERT/SELECT-only grants for app_connector.

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'error', 'confirmation_required')),
  detail TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
  ON audit_logs (org_id, created_at DESC);

-- Append-only for app_connector: SELECT and INSERT only (no UPDATE, DELETE, or TRUNCATE).
REVOKE ALL ON TABLE audit_logs FROM PUBLIC;
REVOKE TRUNCATE, UPDATE, DELETE ON TABLE audit_logs FROM app_connector;
GRANT SELECT, INSERT ON TABLE audit_logs TO app_connector;

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON audit_logs;
CREATE POLICY tenant_isolation ON audit_logs
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
