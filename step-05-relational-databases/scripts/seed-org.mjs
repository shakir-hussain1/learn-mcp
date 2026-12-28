// Copies the sample data from 'demo-org' into your own signed-in company org_id.
// Usage: npm run db:seed -- <your-org-id>
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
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

const connectionString = process.env.NEON_URL;
if (!connectionString) {
  console.error("Missing NEON_URL in .dev.vars or environment.");
  process.exit(1);
}

const client = new pg.Client({ connectionString });
client.on("error", (err) => {
  console.error("Postgres client error:", err.message);
});

await client.connect();
try {
  await client.query("BEGIN");
  await client.query(
    `INSERT INTO categories (org_id, category_id, name)
     SELECT $1, category_id, name FROM categories WHERE org_id = 'demo-org'
     ON CONFLICT DO NOTHING`,
    [targetOrgId],
  );
  await client.query(
    `INSERT INTO customers (org_id, customer_id, name, email, city)
     SELECT $1, customer_id, name, email, city FROM customers WHERE org_id = 'demo-org'
     ON CONFLICT DO NOTHING`,
    [targetOrgId],
  );
  await client.query(
    `INSERT INTO products (org_id, product_id, category_id, name, catalog_price)
     SELECT $1, product_id, category_id, name, catalog_price FROM products WHERE org_id = 'demo-org'
     ON CONFLICT DO NOTHING`,
    [targetOrgId],
  );
  await client.query(
    `INSERT INTO orders (org_id, order_id, customer_id, order_date)
     SELECT $1, order_id, customer_id, order_date FROM orders WHERE org_id = 'demo-org'
     ON CONFLICT DO NOTHING`,
    [targetOrgId],
  );
  await client.query(
    `INSERT INTO order_items (org_id, order_id, product_id, unit_price, quantity)
     SELECT $1, order_id, product_id, unit_price, quantity FROM order_items WHERE org_id = 'demo-org'
     ON CONFLICT DO NOTHING`,
    [targetOrgId],
  );
  await client.query(
    `INSERT INTO staging.flat_sales (
       org_id, order_id, order_date, customer_id, customer_name, customer_email, customer_city,
       product_cell, product_id, product_name, category_name, catalog_price, unit_price, quantity
     )
     SELECT
       $1, order_id, order_date, customer_id, customer_name, customer_email, customer_city,
       product_cell, product_id, product_name, category_name, catalog_price, unit_price, quantity
     FROM staging.flat_sales
     WHERE org_id = 'demo-org'
       AND NOT EXISTS (SELECT 1 FROM staging.flat_sales WHERE org_id = $1)`,
    [targetOrgId],
  );
  await client.query("COMMIT");
  console.log(`Seeded sample sales data into org_id="${targetOrgId}".`);
} catch (err) {
  await client.query("ROLLBACK");
  throw err;
} finally {
  await client.end();
}
