// Compares direct SQL oracle totals on Neon against the server's query specs.
// Usage: npm run verify:oracle
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";

function loadEnv(filePath) {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnv(".dev.vars");
const url = process.env.NEON_URL;
if (!url) {
  console.error("Missing NEON_URL in .dev.vars.");
  process.exit(1);
}

const orgId = process.argv[2]?.trim() || "demo-org";
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  const res = await client.query(
    `SELECT COUNT(DISTINCT o.order_id)::int AS orders,
            COALESCE(SUM(oi.quantity * oi.unit_price), 0)::numeric(12,2)::text AS revenue
     FROM orders o
     JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
     WHERE o.org_id = $1`,
    [orgId],
  );
  await client.query("COMMIT");
  console.log(`Oracle baseline for org_id="${orgId}":`, res.rows[0]);
} finally {
  await client.end();
}
