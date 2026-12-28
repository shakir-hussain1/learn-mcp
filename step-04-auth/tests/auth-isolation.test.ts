import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { safeFetchClientMetadata } from "../src/cimd-fetch.ts";
import {
  createNote,
  deleteNote,
  getNote,
  listNotes,
} from "../src/notes-store.ts";

describe("learn-mcp-step-04 auth & tenant isolation", () => {
  beforeAll(async () => {
    // Seed minimal org + member + user tables in local Vitest D1 instance.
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
  });

  it("rejects unauthenticated /mcp requests with 401 and WWW-Authenticate", async () => {
    const response = await exports.default.fetch(
      new Request("https://learn-mcp-step-04.shakirhussain.workers.dev/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
        }),
      }),
    );

    expect(response.status).toBe(401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge.toLowerCase()).toContain("bearer");
  });

  it("returns 404 for unknown routes", async () => {
    const response = await exports.default.fetch(
      new Request("https://learn-mcp-step-04.shakirhussain.workers.dev/unknown"),
    );
    expect(response.status).toBe(404);
  });

  it("serves /login and /consent pages", async () => {
    const login = await exports.default.fetch(
      new Request("https://learn-mcp-step-04.shakirhussain.workers.dev/login"),
    );
    expect(login.status).toBe(200);
    expect(await login.text()).toContain("Sign in to Stockroom MCP");

    const consent = await exports.default.fetch(
      new Request("https://learn-mcp-step-04.shakirhussain.workers.dev/consent"),
    );
    expect(consent.status).toBe(200);
    expect(await consent.text()).toContain("Authorize Stockroom MCP Access");
  });

  it("prevents one user from listing, reading, or deleting another user's note", async () => {
    const alice = { orgId: "org-acme", userId: "user-alice" };
    const bobSameOrg = { orgId: "org-acme", userId: "user-bob" };
    const carolOtherOrg = { orgId: "org-globex", userId: "user-alice" };

    const aliceNote = await createNote(env.NOTES, alice, {
      title: "Alice private pricing",
      body: "Confidential quote for Karachi Foods.",
      account: "Karachi Foods",
      tags: ["pricing"],
    });

    // Alice can read her own note
    const foundByAlice = await getNote(env.NOTES, alice, aliceNote.id);
    expect(foundByAlice?.title).toBe("Alice private pricing");

    // Bob (same org, different user) cannot list, read, or delete Alice's note
    expect(await getNote(env.NOTES, bobSameOrg, aliceNote.id)).toBeNull();
    expect(await deleteNote(env.NOTES, bobSameOrg, aliceNote.id)).toBeNull();
    const bobList = await listNotes(env.NOTES, bobSameOrg, {
      sort: "newest",
      limit: 20,
    });
    expect(bobList.notes).toEqual([]);

    // Carol (different org, even with same userId string) cannot access Alice's note
    expect(await getNote(env.NOTES, carolOtherOrg, aliceNote.id)).toBeNull();
    expect(await deleteNote(env.NOTES, carolOtherOrg, aliceNote.id)).toBeNull();

    // Clean up Alice's note
    const deleted = await deleteNote(env.NOTES, alice, aliceNote.id);
    expect(deleted?.id).toBe(aliceNote.id);
  });

  it("refuses CIMD redirects (301/302/303/307/308) and allows 304 Not Modified", async () => {
    const originalFetch = globalThis.fetch;
    try {
      for (const status of [301, 302, 303, 307, 308]) {
        globalThis.fetch = vi.fn(
          async () =>
            new Response(null, {
              status,
              headers: { Location: "https://evil.example/client.json" },
            }),
        ) as unknown as typeof fetch;

        await expect(
          safeFetchClientMetadata("https://chatgpt.com/oauth/client.json"),
        ).rejects.toThrow(`Refused redirect (HTTP ${status})`);
      }

      // 304 Not Modified must pass through for If-None-Match revalidation
      globalThis.fetch = vi.fn(
        async () => new Response(null, { status: 304 }),
      ) as unknown as typeof fetch;

      const notModified = await safeFetchClientMetadata(
        "https://chatgpt.com/oauth/client.json",
      );
      expect(notModified.status).toBe(304);

      // Plain HTTP URLs must be rejected
      await expect(
        safeFetchClientMetadata("http://insecure.example/client.json"),
      ).rejects.toThrow("HTTPS");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("enforces admin vs member role lookup in D1", async () => {
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`,
      ).bind("u-admin", "Admin User", "admin@stockroom.test", now, now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`,
      ).bind("u-member", "Member User", "member@stockroom.test", now, now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO "organization" (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
      ).bind("org-test", "Test Co", "test-co", now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO "member" (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("m-admin", "org-test", "u-admin", "admin", now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO "member" (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
      ).bind("m-member", "org-test", "u-member", "member", now),
    ]);

    const { lookupMembership } = await import("../src/auth.ts");
    const adminMembership = await lookupMembership(env.DB, "u-admin", "org-test");
    const memberMembership = await lookupMembership(env.DB, "u-member", "org-test");
    expect(adminMembership?.role).toBe("admin");
    expect(memberMembership?.role).toBe("member");
  });
});
