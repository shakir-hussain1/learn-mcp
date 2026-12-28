// Live RLS & least-privilege verification matrix against Neon Postgres.
// Run with: npm run db:verify-rls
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
  console.error("Missing NEON_URL in .dev.vars or environment.");
  process.exit(1);
}

const TABLES = [
  "categories",
  "customers",
  "products",
  "orders",
  "order_items",
  "staging.flat_sales",
];

const client = new pg.Client({ connectionString: connectorUrl });
client.on("error", (err) => console.error("Postgres error:", err.message));
await client.connect();

try {
  // 1. Verify current role has NO BYPASSRLS.
  const roleRes = await client.query(
    `SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`,
  );
  const role = roleRes.rows[0];
  console.log("Role check:", role);
  if (role.rolbypassrls || role.rolsuper) {
    throw new Error(`FAIL: Role ${role.rolname} has BYPASSRLS or SUPERUSER!`);
  }

  // 2. Verify NO TRUNCATE privilege on business tables.
  for (const table of TABLES) {
    const trunc = await client.query(
      `SELECT has_table_privilege(current_user, $1, 'TRUNCATE') AS can_truncate`,
      [table],
    );
    if (trunc.rows[0].can_truncate) {
      throw new Error(`FAIL: ${role.rolname} can TRUNCATE ${table}!`);
    }
  }

  // 3. Verify fail-closed: with NO app.tenant_id set, every table returns 0 rows.
  for (const table of TABLES) {
    const res = await client.query(`SELECT COUNT(*)::int AS cnt FROM ${table}`);
    if (res.rows[0].cnt !== 0) {
      throw new Error(`FAIL: ${table} returned ${res.rows[0].cnt} rows with no tenant set!`);
    }
  }

  // 4. Verify cross-tenant isolation matrix: acting as 'other-tenant-probe' returns 0 demo-org rows.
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
  // Verify WITH CHECK blocks inserting a row for 'demo-org' while scoped to 'other-tenant-probe'.
  let blocked = false;
  try {
    await client.query(
      `INSERT INTO categories (org_id, category_id, name) VALUES ('demo-org', 'CAT-EVIL', 'Evil')`,
    );
  } catch {
    blocked = true;
  }
  await client.query("ROLLBACK");
  if (!blocked) {
    throw new Error("FAIL: WITH CHECK allowed inserting a row for another org!");
  }

  console.log("PASS: All RLS, NOBYPASSRLS, no-TRUNCATE, fail-closed, and cross-tenant matrix checks passed!");
} finally {
  await client.end();
}
