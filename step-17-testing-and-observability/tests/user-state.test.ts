import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { getUserStateStub, WRITE_RATE_LIMIT } from "../src/user-state.ts";

describe("UserState Durable Object (per-user isolation & rate limiting)", () => {
  it("isolates two users with the same userId across different companies", async () => {
    const stubA = getUserStateStub(env, { orgId: "org-alpha", userId: "same-user" });
    const stubB = getUserStateStub(env, { orgId: "org-beta", userId: "same-user" });

    await stubA.addToDraft("CUST-01", [{ productId: "PROD-01", quantity: 2 }]);
    const draftA = await stubA.getDraft();
    const draftB = await stubB.getDraft();

    expect(draftA?.customerId).toBe("CUST-01");
    expect(draftA?.items).toEqual([{ productId: "PROD-01", quantity: 2 }]);
    expect(draftB).toBeNull();

    await stubA.clearDraft();
    expect(await stubA.getDraft()).toBeNull();
  });

  it("enforces 20 write-tool calls per minute even under truly simultaneous calls", async () => {
    const ctx = { orgId: "org-rate-test", userId: `user-${crypto.randomUUID()}` };
    const stub = getUserStateStub(env, ctx);

    const results = await Promise.all(
      Array.from({ length: WRITE_RATE_LIMIT + 3 }, () =>
        stub.checkAndConsumeWriteRateLimit(),
      ),
    );

    const allowedCount = results.filter((r) => r.allowed).length;
    const blocked = results.filter((r) => !r.allowed);

    expect(allowedCount).toBe(WRITE_RATE_LIMIT);
    expect(blocked.length).toBe(3);
    expect(blocked[0].retryAfterSeconds).toBeGreaterThan(0);
  });
});
