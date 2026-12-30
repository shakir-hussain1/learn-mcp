-- 007_company_playbook.sql
-- Adds per-company playbook fields to company_settings (already protected by FORCE RLS).

ALTER TABLE company_settings
  ADD COLUMN IF NOT EXISTS sales_targets TEXT NOT NULL DEFAULT 'Achieve steady month-over-month revenue growth while keeping discounts within company policy.',
  ADD COLUMN IF NOT EXISTS product_terms TEXT NOT NULL DEFAULT 'Standard wholesale payment and delivery terms apply unless specified on the invoice.',
  ADD COLUMN IF NOT EXISTS sign_off_steps TEXT NOT NULL DEFAULT '1. Sales rep prepares monthly summary. 2. Regional manager reviews discounts above 10%. 3. Finance confirms receivables.';
