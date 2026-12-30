-- 010_tasks.sql
-- Extends sales_reports to support MCP Tasks lifecycle (input_required, cancelled, months window, and input metadata).

ALTER TABLE sales_reports
  ADD COLUMN IF NOT EXISTS months INTEGER NOT NULL DEFAULT 12 CHECK (months >= 1 AND months <= 36),
  ADD COLUMN IF NOT EXISTS ttl_ms BIGINT,
  ADD COLUMN IF NOT EXISTS poll_interval_ms INTEGER;

ALTER TABLE sales_reports DROP CONSTRAINT IF EXISTS sales_reports_status_check;
ALTER TABLE sales_reports
  ADD CONSTRAINT sales_reports_status_check
  CHECK (status IN ('running', 'input_required', 'waiting_approval', 'published', 'refused', 'failed', 'cancelled'));
