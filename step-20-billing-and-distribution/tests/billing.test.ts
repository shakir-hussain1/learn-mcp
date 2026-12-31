import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import migration013 from "../db/migrations/013_billing.sql?raw";
import {
  applyStripeWebhookEvent,
  createStripeCheckoutSession,
  formatLimitExceededMessage,
  getCompanyBillingStub,
  PLANS,
  verifyStripeWebhookSignature,
  type StripeEventPayload,
} from "../src/billing.ts";
import { type TenantContext } from "../src/tenant.ts";

async function signStripePayload(rawBody: string, secret: string, ts: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${ts}.${rawBody}`),
  );
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `t=${ts},v1=${hex}`;
}

describe("Step 20 billing, Stripe webhook security, and usage metering", () => {
  it("migration 013 enforces FORCE ROW LEVEL SECURITY and revokes TRUNCATE", () => {
    expect(migration013).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration013).toContain("REVOKE TRUNCATE ON TABLE company_plans, stripe_checkout_sessions, stripe_webhook_events");
    expect(migration013).toContain("lookup_checkout_session_org");
  });

  it("refuses a member who is not an owner or admin from creating an upgrade checkout", async () => {
    const memberCtx: TenantContext = {
      orgId: "org-a",
      orgName: "Org A",
      userId: "user-member",
      email: "m@orga.test",
      role: "member",
      tier: "shared",
      dbBinding: "NEON_URL",
    };

    await expect(
      createStripeCheckoutSession(
        { NEON_URL: "postgresql://x:y@localhost/db", BETTER_AUTH_URL: "https://example.workers.dev" },
        memberCtx,
        "pro",
      ),
    ).rejects.toThrow("Forbidden: only company owners or admins");
  });

  it("verifies Stripe webhook HMAC signatures on raw body bytes", async () => {
    const secret = "whsec_test_secret_12345";
    const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", created: 1_800_000_000 });
    const ts = 1_800_000_000;
    const header = await signStripePayload(body, secret, ts);

    await expect(verifyStripeWebhookSignature(body, header, secret, ts)).resolves.toBe(true);
    await expect(verifyStripeWebhookSignature(`${body} `, header, secret, ts)).resolves.toBe(false);
    await expect(verifyStripeWebhookSignature(body, header, "wrong_secret", ts)).resolves.toBe(false);
  });

  it("never lets 20 concurrent calls exceed the CompanyBilling DO monthly limit", { timeout: 45_000 }, async () => {
    const stub = getCompanyBillingStub(env, { orgId: `org-race-${crypto.randomUUID()}` });
    const month = "2026-12";
    const limit = 10;

    const results = await Promise.all(
      Array.from({ length: 20 }, () => stub.checkAndConsume(month, limit, 1)),
    );
    const allowedCount = results.filter((r) => r.allowed).length;
    const refusedCount = results.filter((r) => !r.allowed).length;

    expect(allowedCount).toBe(10);
    expect(refusedCount).toBe(10);
    await expect(stub.getUsage(month)).resolves.toBe(10);
  });

  it("hides plans and checkout links in chatgpt_directory mode while keeping limits", () => {
    const standard = formatLimitExceededMessage({
      plan: PLANS.free,
      used: 30,
      limit: 30,
      listingMode: "standard",
    });
    expect(standard).toContain("upgrade_plan");

    const chatgpt = formatLimitExceededMessage({
      plan: PLANS.free,
      used: 30,
      limit: 30,
      listingMode: "chatgpt_directory",
    });
    expect(chatgpt).not.toContain("Pro");
    expect(chatgpt).not.toContain("upgrade_plan");
    expect(chatgpt).not.toContain("Stripe");
    expect(chatgpt).toContain("resets on");
  });

  it("binds webhook updates strictly to server-recorded session org_id, deduplicates events, and ignores stale events", async () => {
    const seenEvents = new Set<string>();
    const plans = new Map<string, { tier: string; epoch: number }>();

    const spoofedEvent: StripeEventPayload = {
      id: "evt_spoof_test",
      type: "checkout.session.completed",
      created: 1_800_000_200,
      data: {
        object: {
          id: "cs_test_recorded_for_org_a",
          metadata: { org_id: "org-b-attacker" },
        },
      },
    };

    const hooks = {
      dedupeEvent: async (id: string) => {
        if (seenEvents.has(id)) return false;
        seenEvents.add(id);
        return true;
      },
      lookupSessionOrg: async (sessionId: string) =>
        sessionId === "cs_test_recorded_for_org_a"
          ? { org_id: "org-a", target_plan: "pro" as const }
          : null,
      readPrevEpoch: async (orgId: string) => plans.get(orgId)?.epoch ?? 0,
      savePlan: async (orgId: string, tier: string, _status: string, epoch: number) => {
        plans.set(orgId, { tier, epoch });
      },
    };

    const first = await applyStripeWebhookEvent(
      { NEON_URL: "postgresql://test:test@127.0.0.1:5432/test" },
      spoofedEvent,
      hooks,
    );
    expect(first).toMatchObject({ ok: true, orgId: "org-a", planTier: "pro" });
    expect(plans.get("org-b-attacker")).toBeUndefined();

    // Duplicate delivery of the same event ID is ignored.
    const dup = await applyStripeWebhookEvent(
      { NEON_URL: "postgresql://test:test@127.0.0.1:5432/test" },
      spoofedEvent,
      hooks,
    );
    expect(dup).toEqual({ ok: true, deduplicated: true });

    // Older event arriving later does not undo the newer plan change.
    const stale = await applyStripeWebhookEvent(
      { NEON_URL: "postgresql://test:test@127.0.0.1:5432/test" },
      { ...spoofedEvent, id: "evt_older", created: 1_800_000_100, type: "customer.subscription.deleted" },
      hooks,
    );
    expect(stale).toMatchObject({ ok: true, ignoredStale: true, orgId: "org-a" });
    expect(plans.get("org-a")?.tier).toBe("pro");
  });
});
