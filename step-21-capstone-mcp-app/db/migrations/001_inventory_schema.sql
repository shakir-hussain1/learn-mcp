-- 001_inventory_schema.sql
-- Stockroom Inventory 3NF schema: suppliers, products, stock_movements,
-- purchase_orders, purchase_order_items, stock_imports, company_playbook, and audit_logs.

CREATE TABLE IF NOT EXISTS suppliers (
  org_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  lead_time_days INTEGER NOT NULL DEFAULT 3 CHECK (lead_time_days >= 1 AND lead_time_days <= 90),
  min_order_qty INTEGER NOT NULL DEFAULT 1 CHECK (min_order_qty >= 1),
  PRIMARY KEY (org_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS products (
  org_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  unit_cost NUMERIC(12, 2) NOT NULL CHECK (unit_cost >= 0),
  reorder_point INTEGER NOT NULL DEFAULT 10 CHECK (reorder_point >= 0),
  current_stock INTEGER NOT NULL DEFAULT 0 CHECK (current_stock >= 0),
  primary_supplier_id TEXT NOT NULL,
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, sku),
  FOREIGN KEY (org_id, primary_supplier_id)
    REFERENCES suppliers (org_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  org_id TEXT NOT NULL,
  movement_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('in', 'out', 'adjustment')),
  quantity_delta INTEGER NOT NULL CHECK (quantity_delta <> 0),
  reason TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, movement_id),
  UNIQUE (org_id, idempotency_key),
  FOREIGN KEY (org_id, product_id)
    REFERENCES products (org_id, product_id)
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  org_id TEXT NOT NULL,
  po_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('pending_approval', 'approved', 'received', 'cancelled')),
  total_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, po_id),
  FOREIGN KEY (org_id, supplier_id)
    REFERENCES suppliers (org_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  org_id TEXT NOT NULL,
  po_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost NUMERIC(12, 2) NOT NULL CHECK (unit_cost >= 0),
  PRIMARY KEY (org_id, po_id, product_id),
  FOREIGN KEY (org_id, po_id)
    REFERENCES purchase_orders (org_id, po_id)
    ON DELETE CASCADE,
  FOREIGN KEY (org_id, product_id)
    REFERENCES products (org_id, product_id)
);

CREATE TABLE IF NOT EXISTS stock_imports (
  org_id TEXT NOT NULL,
  import_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'refused')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  done_rows INTEGER NOT NULL DEFAULT 0,
  failed_rows INTEGER NOT NULL DEFAULT 0,
  refused_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE IF NOT EXISTS stock_import_failures (
  org_id TEXT NOT NULL,
  import_id TEXT NOT NULL,
  row_number INTEGER NOT NULL,
  reason TEXT NOT NULL,
  raw_row TEXT NOT NULL,
  PRIMARY KEY (org_id, import_id, row_number),
  FOREIGN KEY (org_id, import_id)
    REFERENCES stock_imports (org_id, import_id)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS company_playbook (
  org_id TEXT PRIMARY KEY,
  reorder_rules TEXT NOT NULL,
  approver_rules TEXT NOT NULL,
  safety_stock_days INTEGER NOT NULL DEFAULT 14 CHECK (safety_stock_days >= 1 AND safety_stock_days <= 180),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'error', 'confirmation_required')),
  detail TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_products_org_stock ON products (org_id, current_stock, reorder_point);
CREATE INDEX IF NOT EXISTS idx_movements_org_created ON stock_movements (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_po_org_created ON purchase_orders (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_org_created ON audit_logs (org_id, created_at DESC);
