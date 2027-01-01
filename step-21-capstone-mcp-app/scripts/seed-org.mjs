// Seeds Stockroom Inventory sample data for 'demo-org', 'lahore-wholesale',
// or any target org_id passed as CLI arg under FORCE ROW LEVEL SECURITY.
// Usage: npm run db:seed [-- <your-org-id>]
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvFile(".dev.vars");
const url = process.env.NEON_OWNER_URL || process.env.NEON_URL;
if (!url) {
  console.error("Missing NEON_OWNER_URL (or NEON_URL) in .dev.vars.");
  process.exit(1);
}

const targetOrgs = process.argv[2]?.trim()
  ? [process.argv[2].trim()]
  : ["demo-org", "lahore-wholesale"];

const client = new pg.Client({ connectionString: url });
await client.connect();

try {
  for (const orgId of targetOrgs) {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);

    await client.query(
      `INSERT INTO suppliers (org_id, supplier_id, name, email, lead_time_days, min_order_qty)
       VALUES
         ($1, 'SUP-01', 'Indus Agro Mills', 'orders@indusagro.example', 3, 10),
         ($1, 'SUP-02', 'Crescent Consumer Goods', 'supply@crescent.example', 5, 12),
         ($1, 'SUP-03', 'Ravi Packaging Co', 'sales@ravipack.example', 2, 20)
       ON CONFLICT (org_id, supplier_id) DO NOTHING`,
      [orgId],
    );

    await client.query(
      `INSERT INTO products (org_id, product_id, sku, name, unit_cost, reorder_point, current_stock, primary_supplier_id)
       VALUES
         ($1, 'SKU-101', 'OIL-5L', 'Cooking Oil 5L', 2100.00, 25, 14, 'SUP-01'),
         ($1, 'SKU-102', 'RICE-10K', 'Basmati Rice 10kg', 2950.00, 20, 42, 'SUP-01'),
         ($1, 'SKU-103', 'TEA-1K', 'Black Tea 1kg', 1250.00, 30, 18, 'SUP-02'),
         ($1, 'SKU-104', 'FLR-20K', 'Wheat Flour 20kg', 1800.00, 15, 35, 'SUP-01'),
         ($1, 'SKU-105', 'SOAP-1L', 'Dish Soap 1L', 420.00, 40, 22, 'SUP-02'),
         ($1, 'SKU-106', 'BOX-MED', 'Shipping Carton Medium', 95.00, 100, 250, 'SUP-03')
       ON CONFLICT (org_id, product_id) DO NOTHING`,
      [orgId],
    );

    await client.query(
      `INSERT INTO stock_movements (org_id, movement_id, product_id, movement_type, quantity_delta, reason, idempotency_key, created_by_user_id)
       VALUES
         ($1, 'MOV-001', 'SKU-101', 'in', 20, 'Opening stock count', 'seed-mov-001', 'seed'),
         ($1, 'MOV-002', 'SKU-101', 'out', -6, 'Dispatched to Karachi Foods', 'seed-mov-002', 'seed'),
         ($1, 'MOV-003', 'SKU-103', 'out', -12, 'Dispatched to Lahore Mart', 'seed-mov-003', 'seed')
       ON CONFLICT (org_id, movement_id) DO NOTHING`,
      [orgId],
    );

    await client.query(
      `INSERT INTO purchase_orders (org_id, po_id, supplier_id, status, total_cost, notes, created_by_user_id)
       VALUES
         ($1, 'PO-1001', 'SUP-01', 'pending_approval', 42000.00, 'Weekly Cooking Oil restock', 'seed'),
         ($1, 'PO-1002', 'SUP-02', 'approved', 25000.00, 'Black Tea replenishment', 'seed')
       ON CONFLICT (org_id, po_id) DO NOTHING`,
      [orgId],
    );

    await client.query(
      `INSERT INTO purchase_order_items (org_id, po_id, product_id, quantity, unit_cost)
       VALUES
         ($1, 'PO-1001', 'SKU-101', 20, 2100.00),
         ($1, 'PO-1002', 'SKU-103', 20, 1250.00)
       ON CONFLICT (org_id, po_id, product_id) DO NOTHING`,
      [orgId],
    );

    await client.query(
      `INSERT INTO company_playbook (org_id, reorder_rules, approver_rules, safety_stock_days)
       VALUES (
         $1,
         'Reorder any SKU at or below reorder_point up to 14 days of cover, respecting supplier min_order_qty.',
         'Staff may draft POs; managers or owners must approve POs over PKR 30,000 or cancel any PO.',
         14
       )
       ON CONFLICT (org_id) DO NOTHING`,
      [orgId],
    );

    await client.query("COMMIT");
    console.log(`Seeded Stockroom Inventory data for org_id="${orgId}" under FORCE RLS.`);
  }
} finally {
  await client.end();
}
