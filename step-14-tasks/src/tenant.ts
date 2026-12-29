import { AsyncLocalStorage } from "node:async_hooks";

export type IsolationTier = "shared" | "enterprise";

export interface TenantContext {
  orgId: string;
  orgName: string;
  userId: string;
  email: string;
  role: string;
  tier: IsolationTier;
  dbBinding: string;
}

// Standard envelope carried by every queue message, Workflow param, task, and event
// in steps 11-15 so background consumers can re-check membership and scope writes.
export interface TenantEnvelope {
  orgId: string;
  userId: string;
  requestId: string;
}

const tenantStorage = new AsyncLocalStorage<TenantContext>();

export function runWithTenant<T>(ctx: TenantContext, fn: () => T): T {
  return tenantStorage.run(ctx, fn);
}

export function getTenant(): TenantContext {
  const ctx = tenantStorage.getStore();
  if (!ctx) {
    throw new Error("Unauthorized: missing verified tenant context.");
  }
  return ctx;
}

// Tenant-scoped KV key builder. Always prefixes keys with org:<orgId> so two
// companies can never collide on a cache entry.
export function tenantKey(
  ctx: Pick<TenantContext, "orgId">,
  ...parts: string[]
): string {
  const cleanOrg = ctx.orgId.trim();
  if (!cleanOrg) {
    throw new Error("tenantKey requires a non-empty orgId.");
  }
  const cleanParts = parts
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (cleanParts.length === 0) {
    throw new Error("tenantKey requires at least one key segment.");
  }
  return `org:${cleanOrg}:${cleanParts.join(":")}`;
}

// Tenant-scoped Durable Object name builder (reused in step 11+).
// Uses the verified company and user IDs — never tool input.
export function tenantObjectName(
  ctx: Pick<TenantContext, "orgId" | "userId">,
  scope: "user" | "org" = "user",
): string {
  const cleanOrg = ctx.orgId.trim();
  if (!cleanOrg) {
    throw new Error("tenantObjectName requires a non-empty orgId.");
  }
  if (scope === "org") {
    return `org:${cleanOrg}`;
  }
  const cleanUser = ctx.userId.trim();
  if (!cleanUser) {
    throw new Error("tenantObjectName('user') requires a non-empty userId.");
  }
  return `org:${cleanOrg}:user:${cleanUser}`;
}

export interface TenantDbEnv {
  NEON_URL: string;
  HYPERDRIVE?: { connectionString: string };
  ENTERPRISE_HYPERDRIVE?: { connectionString: string };
  ENTERPRISE_DB_URL?: string;
}

// Tenant router decision: shared-tier vs dedicated enterprise database URL.
export function resolveTenantConnectionString(
  env: TenantDbEnv,
  ctx: Pick<TenantContext, "tier" | "dbBinding">,
): string {
  if (ctx.tier === "enterprise") {
    if (env.ENTERPRISE_HYPERDRIVE?.connectionString) {
      return env.ENTERPRISE_HYPERDRIVE.connectionString;
    }
    if (env.ENTERPRISE_DB_URL) {
      return env.ENTERPRISE_DB_URL;
    }
  }
  return env.HYPERDRIVE?.connectionString ?? env.NEON_URL;
}

export function createTenantEnvelope(
  ctx: Pick<TenantContext, "orgId" | "userId">,
  requestId?: string,
): TenantEnvelope {
  return {
    orgId: ctx.orgId,
    userId: ctx.userId,
    requestId: requestId ?? crypto.randomUUID(),
  };
}

// Resolves membership and current role from D1 on EVERY request.
// A removed member or demoted admin loses access on the very next call,
// even if their OAuth token has not expired yet.
export async function resolveTenantContext(
  db: D1Database,
  claims: { userId: string; email: string; tokenOrgId?: string },
): Promise<TenantContext | null> {
  let row: { orgId: string; orgName: string; role: string } | null = null;

  if (claims.tokenOrgId) {
    row = await db
      .prepare(
        `SELECT m.organizationId as orgId, o.name as orgName, m.role as role
         FROM member m
         JOIN organization o ON o.id = m.organizationId
         WHERE m.userId = ? AND m.organizationId = ?
         LIMIT 1`,
      )
      .bind(claims.userId, claims.tokenOrgId)
      .first<{ orgId: string; orgName: string; role: string }>();

    // Strict check: if the token named a specific company and the user is no
    // longer a member of it, DENY immediately (never silently fall back to
    // another company!).
    if (!row) {
      return null;
    }
  } else {
    row = await db
      .prepare(
        `SELECT m.organizationId as orgId, o.name as orgName, m.role as role
         FROM member m
         JOIN organization o ON o.id = m.organizationId
         WHERE m.userId = ?
         ORDER BY m.createdAt ASC
         LIMIT 1`,
      )
      .bind(claims.userId)
      .first<{ orgId: string; orgName: string; role: string }>();
  }

  if (!row) {
    return null;
  }

  return {
    orgId: row.orgId,
    orgName: row.orgName,
    userId: claims.userId,
    email: claims.email,
    role: row.role,
    tier: "shared",
    dbBinding: "NEON_URL",
  };
}
