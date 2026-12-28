import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import rlsSql from "../../db/migrations/004_rls_and_role.sql?raw";
import tenantsSql from "../../db/migrations/005_tenants_and_settings.sql?raw";
import {
  createTenantEnvelope,
  resolveTenantConnectionString,
  resolveTenantContext,
  tenantKey,
  tenantObjectName,
} from "../../src/tenant.ts";

describe("step-07 cross-tenant isolation & helpers", () => {
  beforeAll(async () => {
    await env.DB.batch([
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS "user" ("id" TEXT PRIMARY KEY NOT NULL, "name" TEXT NOT NULL, "email" TEXT NOT NULL UNIQUE, "emailVerified" INTEGER NOT NULL DEFAULT 0, "image" TEXT, "createdAt" TEXT NOT NULL, "updatedAt" TEXT NOT NULL)`,
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS "organization" ("id" TEXT PRIMARY KEY NOT NULL, "name" TEXT NOT NULL, "slug" TEXT UNIQUE, "logo" TEXT, "createdAt" TEXT NOT NULL, "metadata" TEXT)`,
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS "member" ("id" TEXT PRIMARY KEY NOT NULL, "organizationId" TEXT NOT NULL, "userId" TEXT NOT NULL, "role" TEXT NOT NULL, "createdAt" TEXT NOT NULL)`,
      ),
    ]);

    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`,
      ).bind("u-alice", "Alice", "alice@companya.test", now, now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`,
      ).bind("u-bob", "Bob", "bob@companyb.test", now, now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO "organization" (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind("org-a", "Company A (Shared)", "company-a", now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO "organization" (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind("org-b", "Company B (Enterprise)", "company-b", now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO "member" (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("m-a", "org-a", "u-alice", "admin", now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO "member" (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("m-b", "org-b", "u-bob", "member", now),
    ]);
  });

  it("prefixes KV keys, Durable Object names, and envelopes with verified tenant IDs", () => {
    const ctxA = { orgId: "org-a", userId: "u-alice" };
    const ctxB = { orgId: "org-b", userId: "u-bob" };

    expect(tenantKey(ctxA, "settings")).toBe("org:org-a:settings");
    expect(tenantKey(ctxB, "settings")).toBe("org:org-b:settings");
    expect(tenantKey(ctxA, "settings")).not.toBe(tenantKey(ctxB, "settings"));

    expect(tenantObjectName(ctxA, "user")).toBe("org:org-a:user:u-alice");
    expect(tenantObjectName(ctxA, "org")).toBe("org:org-a");

    const envA = createTenantEnvelope(ctxA, "req-123");
    expect(envA).toEqual({
      orgId: "org-a",
      userId: "u-alice",
      requestId: "req-123",
    });
  });

  it("routes shared-tier and enterprise-tier companies to their own database URL", () => {
    const dbEnv = {
      NEON_URL: "postgresql://shared.neon.tech/db",
      ENTERPRISE_DB_URL: "postgresql://enterprise.neon.tech/db",
    };

    expect(
      resolveTenantConnectionString(dbEnv, {
        tier: "shared",
        dbBinding: "NEON_URL",
      }),
    ).toBe("postgresql://shared.neon.tech/db");

    expect(
      resolveTenantConnectionString(dbEnv, {
        tier: "enterprise",
        dbBinding: "ENTERPRISE_DB_URL",
      }),
    ).toBe("postgresql://enterprise.neon.tech/db");
  });

  it("denies access to a company the user does not belong to", async () => {
    // Alice belongs only to org-a, never org-b.
    const allowed = await resolveTenantContext(env.DB, {
      userId: "u-alice",
      email: "alice@companya.test",
      tokenOrgId: "org-a",
    });
    expect(allowed?.orgId).toBe("org-a");
    expect(allowed?.role).toBe("admin");

    const denied = await resolveTenantContext(env.DB, {
      userId: "u-alice",
      email: "alice@companya.test",
      tokenOrgId: "org-b",
    });
    expect(denied).toBeNull();
  });

  it("revokes access immediately when a member is removed or demoted", async () => {
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`,
    )
      .bind("u-temp", "Temp User", "temp@companya.test", now, now)
      .run();
    await env.DB.prepare(
      `INSERT OR REPLACE INTO "member" (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
    )
      .bind("m-temp", "org-a", "u-temp", "admin", now)
      .run();

    // Initially admin
    const before = await resolveTenantContext(env.DB, {
      userId: "u-temp",
      email: "temp@companya.test",
      tokenOrgId: "org-a",
    });
    expect(before?.role).toBe("admin");

    // Demote to member -> next call immediately sees role = 'member'
    await env.DB.prepare(`UPDATE member SET role = 'member' WHERE id = ?`)
      .bind("m-temp")
      .run();
    const demoted = await resolveTenantContext(env.DB, {
      userId: "u-temp",
      email: "temp@companya.test",
      tokenOrgId: "org-a",
    });
    expect(demoted?.role).toBe("member");

    // Remove membership -> next call is immediately denied (null -> 403)
    await env.DB.prepare(`DELETE FROM member WHERE id = ?`)
      .bind("m-temp")
      .run();
    const removed = await resolveTenantContext(env.DB, {
      userId: "u-temp",
      email: "temp@companya.test",
      tokenOrgId: "org-a",
    });
    expect(removed).toBeNull();
  });

  it("enforces FORCE RLS on tenants, company_settings, and all business tables", () => {
    expect(rlsSql).toContain("FORCE ROW LEVEL SECURITY");
    expect(tenantsSql).toContain("ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;");
    expect(tenantsSql).toContain("ALTER TABLE tenants FORCE ROW LEVEL SECURITY;");
    expect(tenantsSql).toContain(
      "ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;",
    );
    expect(tenantsSql).toContain(
      "ALTER TABLE company_settings FORCE ROW LEVEL SECURITY;",
    );
    expect(tenantsSql).toContain(
      "USING (org_id = current_setting('app.tenant_id', true))",
    );
    expect(tenantsSql).toContain(
      "WITH CHECK (org_id = current_setting('app.tenant_id', true))",
    );
  });
});
