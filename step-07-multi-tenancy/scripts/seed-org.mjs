// Copies sample sales data from 'demo-org' into your target company org_id
// under FORCE ROW LEVEL SECURITY by reading as 'demo-org' and writing as targetOrgId.
// Usage: npm run db:seed -- <your-org-id>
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

const targetOrgId = process.argv[2]?.trim();
if (!targetOrgId) {
  console.error("Usage: npm run db:seed -- <your-org-id>");
  process.exit(1);
}

const connectionString = process.env.NEON_OWNER_URL || process.env.NEON_URL;
if (!connectionString) {
  console.error("Missing NEON_OWNER_URL (or NEON_URL) in .dev.vars or environment.");
  process.exit(1);
}

const client = new pg.Client({ connectionString });
client.on("error", (err) => {
  console.error("Postgres client error:", err.message);
});

await client.connect();
try {
  // Phase 1: read demo-org rows inside a demo-org tenant transaction.
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', 'demo-org', true)");
  const categories = (await client.query("SELECT category_id, name FROM categories WHERE org_id = 'demo-org'")).rows;
  const customers = (await client.query("SELECT customer_id, name, email, city FROM customers WHERE org_id = 'demo-org'")).rows;
  const products = (await client.query("SELECT product_id, category_id, name, catalog_price FROM products WHERE org_id = 'demo-org'")).rows;
  const orders = (await client.query("SELECT order_id, customer_id, order_date FROM orders WHERE org_id = 'demo-org'")).rows;
  const orderItems = (await client.query("SELECT order_id, product_id, unit_price, quantity FROM order_items WHERE org_id = 'demo-org'")).rows;
  const flatSales = (await client.query("SELECT order_id, order_date, customer_id, customer_name, customer_email, customer_city, product_cell, product_id, product_name, category_name, catalog_price, unit_price, quantity FROM staging.flat_sales WHERE org_id = 'demo-org'")).rows;
  await client.query("COMMIT");

  // Phase 2: insert under targetOrgId so FORCE RLS WITH CHECK passes.
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [targetOrgId]);

  for (const r of categories) {
    await client.query(
      "INSERT INTO categories (org_id, category_id, name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [targetOrgId, r.category_id, r.name],
    );
  }
  for (const r of customers) {
    await client.query(
      "INSERT INTO customers (org_id, customer_id, name, email, city) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING",
      [targetOrgId, r.customer_id, r.name, r.email, r.city],
    );
  }
  for (const r of products) {
    await client.query(
      "INSERT INTO products (org_id, product_id, category_id, name, catalog_price) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING",
      [targetOrgId, r.product_id, r.category_id, r.name, r.catalog_price],
    );
  }
  for (const r of orders) {
    await client.query(
      "INSERT INTO orders (org_id, order_id, customer_id, order_date) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
      [targetOrgId, r.order_id, r.customer_id, r.order_date],
    );
  }
  for (const r of orderItems) {
    await client.query(
      "INSERT INTO order_items (org_id, order_id, product_id, unit_price, quantity) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING",
      [targetOrgId, r.order_id, r.product_id, r.unit_price, r.quantity],
    );
  }
  const existingFlat = await client.query(
    "SELECT 1 FROM staging.flat_sales WHERE org_id = $1 LIMIT 1",
    [targetOrgId],
  );
  if (existingFlat.rowCount === 0) {
    for (const r of flatSales) {
      await client.query(
        `INSERT INTO staging.flat_sales (
          org_id, order_id, order_date, customer_id, customer_name, customer_email, customer_city,
          product_cell, product_id, product_name, category_name, catalog_price, unit_price, quantity
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          targetOrgId, r.order_id, r.order_date, r.customer_id, r.customer_name,
          r.customer_email, r.customer_city, r.product_cell, r.product_id,
          r.product_name, r.category_name, r.catalog_price, r.unit_price, r.quantity,
        ],
      );
    }
  }
  await client.query("COMMIT");
  console.log(`Seeded ${orders.length} orders and ${orderItems.length} items into org_id="${targetOrgId}" under FORCE RLS.`);
} catch (err) {
  await client.query("ROLLBACK");
  throw err;
} finally {
  await client.end();
}
