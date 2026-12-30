import type pg from "pg";
import { withSpan } from "./observability.ts";
import {
  resolveTenantConnectionString,
  type TenantContext,
  type TenantDbEnv,
} from "./tenant.ts";

export { resolveTenantConnectionString, type TenantDbEnv };

// Opens a single transaction scoped to ctx.orgId via set_config(..., true).
// When the transaction ends (COMMIT or ROLLBACK), the setting clears
// automatically so pooled Hyperdrive connections can never leak tenant state.
export async function forTenant<T>(
  env: TenantDbEnv,
  ctx: TenantContext,
  fn: (client: pg.Client) => Promise<T>,
): Promise<T> {
  return withSpan("neon.forTenant", { orgId: ctx.orgId }, async () => {
    const connectionString = resolveTenantConnectionString(env, ctx);
    const { default: pgMod } = await import("pg");
    const client = new pgMod.Client({ connectionString });
    client.on("error", (err) => {
      console.error("Postgres client error:", err.message);
    });

    await client.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [
        ctx.orgId,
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
  });
}
