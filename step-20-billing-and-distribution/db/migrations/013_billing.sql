-- 013_billing.sql
-- Multi-tenant plans, Stripe Checkout session bindings, and idempotent webhook event log.

CREATE TABLE IF NOT EXISTS company_plans (
  org_id TEXT PRIMARY KEY,
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'team')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'cancelled')),
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  plan_updated_at_epoch BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stripe_checkout_sessions (
  session_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  target_plan TEXT NOT NULL CHECK (target_plan IN ('pro', 'team')),
  created_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  event_created_epoch BIGINT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE company_plans, stripe_checkout_sessions, stripe_webhook_events FROM PUBLIC;
REVOKE TRUNCATE ON TABLE company_plans, stripe_checkout_sessions, stripe_webhook_events FROM app_connector;
GRANT SELECT, INSERT, UPDATE ON TABLE company_plans, stripe_checkout_sessions TO app_connector;
GRANT SELECT, INSERT ON TABLE stripe_webhook_events TO app_connector;

ALTER TABLE company_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_plans FORCE ROW LEVEL SECURITY;

ALTER TABLE stripe_checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE stripe_checkout_sessions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON company_plans;
CREATE POLICY tenant_isolation ON company_plans
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON stripe_checkout_sessions;
CREATE POLICY tenant_isolation ON stripe_checkout_sessions
  FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Narrow lookup used ONLY by the signed Stripe webhook handler (which has no user token)
-- to resolve the owning org_id for a server-recorded Checkout session ID.
CREATE OR REPLACE FUNCTION lookup_checkout_session_org(p_session_id TEXT)
RETURNS TABLE(org_id TEXT, target_plan TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT org_id, target_plan
  FROM stripe_checkout_sessions
  WHERE session_id = p_session_id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION lookup_checkout_session_org(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lookup_checkout_session_org(TEXT) TO app_connector;
