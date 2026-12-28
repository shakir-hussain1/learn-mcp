// Applies every numbered SQL migration in db/migrations/ across ALL configured
// tenant databases (shared + optional dedicated enterprise database) in one run.
// Usage: npm run db:migrate
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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

const targets = [];
if (process.env.NEON_OWNER_URL || process.env.NEON_URL) {
  targets.push({
    name: "shared",
    url: process.env.NEON_OWNER_URL || process.env.NEON_URL,
  });
}
if (process.env.ENTERPRISE_DB_URL) {
  targets.push({
    name: "enterprise",
    url: process.env.ENTERPRISE_DB_URL,
  });
}

if (targets.length === 0) {
  console.error("Missing NEON_OWNER_URL (or NEON_URL) in .dev.vars or environment.");
  process.exit(1);
}

const migrationsDir = join(process.cwd(), "db", "migrations");
const files = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort();

for (const target of targets) {
  console.log(`\n=== Migrating target: ${target.name} ===`);
  const client = new pg.Client({ connectionString: target.url });
  client.on("error", (err) => {
    console.error(`[${target.name}] Postgres error:`, err.message);
  });

  await client.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const applied = new Set(
      (await client.query("SELECT filename FROM schema_migrations")).rows.map(
        (r) => r.filename,
      ),
    );

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`[${target.name}] Skipping already applied: ${file}`);
        continue;
      }
      const sql = readFileSync(join(migrationsDir, file), "utf8");
      console.log(`[${target.name}] Applying: ${file}`);
      await client.query("BEGIN");
      try {
        await client.query("SELECT set_config('app.tenant_id', 'demo-org', true)");
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (filename) VALUES ($1)",
          [file],
        );
        await client.query("COMMIT");
        console.log(`[${target.name}] Applied: ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
  } finally {
    await client.end();
  }
}

console.log(`\nAll migrations applied across ${targets.length} database target(s).`);
