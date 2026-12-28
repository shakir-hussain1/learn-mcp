import pg from "pg";
import type { CallerIdentity } from "./auth-context.ts";

// Every database call runs inside a single transaction with app.tenant_id set
// locally via set_config(..., true) from the verified OAuth token only.
// When the transaction ends (COMMIT or ROLLBACK), the setting clears
// automatically so a pooled Hyperdrive connection can never leak it to
// another caller.
export async function forTenant<T>(
  connectionString: string,
  caller: CallerIdentity,
  fn: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString });
  client.on("error", (err) => {
    console.error("Postgres client error:", err.message);
  });

  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      caller.orgId,
    ]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
      console.error("Postgres rollback error:", rollbackErr);
    });
    throw err;
  } finally {
    await client.end().catch((closeErr: unknown) => {
      console.error("Postgres close error:", closeErr);
    });
  }
}

// Helper to resolve the Hyperdrive connection string when bound, falling back
// to the NEON_URL secret for local development or pre-Hyperdrive deploys.
export function getDbConnectionString(env: {
  NEON_URL: string;
  HYPERDRIVE?: { connectionString: string };
}): string {
  return env.HYPERDRIVE?.connectionString ?? env.NEON_URL;
}
