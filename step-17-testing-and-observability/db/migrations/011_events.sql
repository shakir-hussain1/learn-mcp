-- 011_events.sql
-- Transactional outbox and webhook subscriptions for the MCP Events extension.
-- Protected with FORCE ROW LEVEL SECURITY and least-privilege app_connector grants.

CREATE TABLE IF NOT EXISTS event_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id TEXT NOT NULL,
  event_id UUID NOT NULL UNIQUE,
  event_name TEXT NOT NULL CHECK (event_name IN ('order.created', 'sales.threshold_reached')),
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'failed')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS event_subscriptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  event_name TEXT NOT NULL CHECK (event_name IN ('order.created', 'sales.threshold_reached')),
  record_json JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_outbox_org_created
  ON event_outbox (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_event_outbox_status
  ON event_outbox (org_id, status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_event_subscriptions_org_name
  ON event_subscriptions (org_id, event_name);

-- Least-privilege grants for app_connector (no TRUNCATE, no DDL).
REVOKE ALL ON TABLE event_outbox, event_subscriptions FROM PUBLIC;
REVOKE TRUNCATE ON TABLE event_outbox, event_subscriptions FROM app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE event_outbox, event_subscriptions TO app_connector;

-- Enable AND FORCE Row-Level Security so even table owners cannot leak across tenants.
ALTER TABLE event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_outbox FORCE ROW LEVEL SECURITY;

ALTER TABLE event_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON event_outbox;
DROP POLICY IF EXISTS tenant_isolation ON event_subscriptions;

CREATE POLICY tenant_isolation ON event_outbox
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON event_subscriptions
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
