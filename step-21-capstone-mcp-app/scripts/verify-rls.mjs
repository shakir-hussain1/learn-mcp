// Live RLS & least-privilege verification matrix against Neon Postgres for Stockroom Inventory.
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
const connectorUrl = process.env.NEON_URL;
if (!connectorUrl) {
  console.error("Missing NEON_URL in .dev.vars.");
  process.exit(1);
}

const TABLES = [
  "suppliers",
  "products",
  "stock_movements",
  "purchase_orders",
  "purchase_order_items",
  "stock_imports",
  "stock_import_failures",
  "company_playbook",
  "audit_logs",
];

const client = new pg.Client({ connectionString: connectorUrl });
await client.connect();

try {
  const roleRes = await client.query(
    `SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`,
  );
  const role = roleRes.rows[0];
  console.log("Role check:", role);
  if (role.rolbypassrls || role.rolsuper) {
    throw new Error(`FAIL: Role ${role.rolname} has BYPASSRLS or SUPERUSER!`);
  }

  for (const table of TABLES) {
    const trunc = await client.query(
      `SELECT has_table_privilege(current_user, $1, 'TRUNCATE') AS can_truncate`,
      [table],
    );
    if (trunc.rows[0].can_truncate) {
      throw new Error(`FAIL: ${role.rolname} can TRUNCATE ${table}!`);
    }
  }

  for (const table of TABLES) {
    const res = await client.query(`SELECT COUNT(*)::int AS cnt FROM ${table}`);
    if (res.rows[0].cnt !== 0) {
      throw new Error(`FAIL: ${table} returned ${res.rows[0].cnt} rows with no tenant set!`);
    }
  }

  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', 'other-tenant-probe', true)");
  for (const table of TABLES) {
    const res = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM ${table} WHERE org_id = 'demo-org'`,
    );
    if (res.rows[0].cnt !== 0) {
      throw new Error(`FAIL: Cross-tenant leak detected on ${table}!`);
    }
  }
  let blocked = false;
  try {
    await client.query(
      `INSERT INTO suppliers (org_id, supplier_id, name, email) VALUES ('demo-org', 'SUP-EVIL', 'Evil', 'e@evil.test')`,
    );
  } catch {
    blocked = true;
  }
  await client.query("ROLLBACK");
  if (!blocked) {
    throw new Error("FAIL: Cross-tenant INSERT was not blocked by WITH CHECK!");
  }

  console.log("PASS: All Stockroom Inventory RLS, NOBYPASSRLS, no-TRUNCATE, and cross-tenant checks passed!");
} finally {
  await client.end();
}
