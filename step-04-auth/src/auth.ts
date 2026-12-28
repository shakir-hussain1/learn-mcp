import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { safeFetchClientMetadata } from "./cimd-fetch.ts";

export interface AuthEnv {
  DB: D1Database;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
}

function getBaseUrl(rawUrl: string): string {
  return rawUrl.replace(/\/+$/, "");
}

function personalOrgSlug(userId: string): string {
  return `personal-${userId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20)}`;
}

// Ensure every new user automatically gets a personal company (tenant) with
// role "admin" so their notes are always scoped to org:<orgId>:user:<userId>.
export async function ensurePersonalOrganization(
  db: D1Database,
  user: { id: string; name?: string | null; email: string },
): Promise<{ orgId: string; orgName: string; role: string }> {
  const existing = await db
    .prepare(
      `SELECT m.organizationId as orgId, o.name as orgName, m.role as role
       FROM member m
       JOIN organization o ON o.id = m.organizationId
       WHERE m.userId = ?
       ORDER BY m.createdAt ASC
       LIMIT 1`,
    )
    .bind(user.id)
    .first<{ orgId: string; orgName: string; role: string }>();

  if (existing) {
    return existing;
  }

  const orgId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const displayName = user.name?.trim() || user.email.split("@")[0] || "User";
  const orgName = `${displayName}'s Workspace`;
  const slug = `${personalOrgSlug(user.id)}-${orgId.slice(0, 6)}`;
  const now = new Date().toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO organization (id, name, slug, createdAt)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(orgId, orgName, slug, now),
    db
      .prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(memberId, orgId, user.id, "admin", now),
  ]);

  return { orgId, orgName, role: "admin" };
}

export async function lookupMembership(
  db: D1Database,
  userId: string,
  preferredOrgId?: string,
): Promise<{ orgId: string; orgName: string; role: string } | null> {
  if (preferredOrgId) {
    const exact = await db
      .prepare(
        `SELECT m.organizationId as orgId, o.name as orgName, m.role as role
         FROM member m
         JOIN organization o ON o.id = m.organizationId
         WHERE m.userId = ? AND m.organizationId = ?
         LIMIT 1`,
      )
      .bind(userId, preferredOrgId)
      .first<{ orgId: string; orgName: string; role: string }>();
    if (exact) return exact;
  }

  return db
    .prepare(
      `SELECT m.organizationId as orgId, o.name as orgName, m.role as role
       FROM member m
       JOIN organization o ON o.id = m.organizationId
       WHERE m.userId = ?
       ORDER BY m.createdAt ASC
       LIMIT 1`,
    )
    .bind(userId)
    .first<{ orgId: string; orgName: string; role: string }>();
}

export function createAuth(env: AuthEnv) {
  const baseURL = getBaseUrl(env.BETTER_AUTH_URL);
  const mcpResource = `${baseURL}/mcp`;

  return betterAuth({
    database: env.DB,
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await ensurePersonalOrganization(env.DB, {
              id: user.id,
              name: user.name,
              email: user.email,
            });
          },
        },
      },
    },
    plugins: [
      organization(),
      jwt(),
      mcp({
        resource: mcpResource,
        loginPage: "/login",
        consentPage: "/consent",
        // Keep Dynamic Client Registration enabled as a fallback for clients
        // that do not yet support Client ID Metadata Documents (CIMD).
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        customAccessTokenClaims: async ({ user }) => {
          if (!user) return {};
          const membership = await ensurePersonalOrganization(env.DB, {
            id: user.id,
            name: user.name,
            email: user.email,
          });
          // Embed the selected company (org_id) in the signed token.
          // Roles are always looked up fresh in D1 on every request.
          return {
            org_id: membership.orgId,
            email: user.email,
          };
        },
      }),
      cimd({
        fetchClientMetadataResource: safeFetchClientMetadata,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
  });
}

export type AppAuth = ReturnType<typeof createAuth>;
