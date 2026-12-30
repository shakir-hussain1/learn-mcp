import { describe, expect, it } from "vitest";
import prompts from "../evals/prompts.json";
import { createServer } from "../src/index.ts";
import { createStructuredToolLog, withSpan } from "../src/observability.ts";
import { runWithTenant, type TenantContext } from "../src/tenant.ts";

describe("Step 17 observability, eval set, and MCP server integration", () => {
  it("builds structured JSON tool logs without secrets or PII", () => {
    const log = createStructuredToolLog({
      traceId: "trace-123",
      tool: "create_order",
      ctx: { orgId: "org-a", userId: "user-1" },
      durationMs: 42.6,
      outcome: "tool_error",
      errorType: "postgresql://user:secret@host/db failed",
    });

    expect(log.event).toBe("mcp_tool_call");
    expect(log.orgId).toBe("org-a");
    expect(log.userId).toBe("user-1");
    expect(log.durationMs).toBe(43);
    expect(log.errorType).not.toContain("secret");
    expect(log.errorType).toContain("postgresql://[REDACTED]");
  });

  it("wraps async work in trace spans and propagates errors cleanly", async () => {
    const ok = await withSpan("neon.forTenant", { orgId: "org-a" }, async () => 99);
    expect(ok).toBe(99);

    await expect(
      withSpan("queue.publish", { orgId: "org-a" }, async () => {
        throw new RangeError("bad queue payload");
      }),
    ).rejects.toThrow("bad queue payload");
  });

  it("ships 30 eval prompts covering read/write tools and MCP App widgets", () => {
    expect(prompts.length).toBe(30);
    for (const p of prompts) {
      expect(typeof p.prompt).toBe("string");
      expect(typeof p.expectedTool).toBe("string");
      expect(["read", "write"]).toContain(p.mode);
    }
  });

  it("constructs isolated McpServer instances per tenant context", () => {
    const orgA: TenantContext = {
      orgId: "org-a",
      orgName: "Alpha Foods",
      userId: "user-a",
      email: "a@alpha.test",
      role: "admin",
      tier: "shared",
      dbBinding: "NEON_URL",
    };
    const orgB: TenantContext = {
      orgId: "org-b",
      orgName: "Beta Mart",
      userId: "user-b",
      email: "b@beta.test",
      role: "member",
      tier: "shared",
      dbBinding: "NEON_URL",
    };

    const serverA = runWithTenant(orgA, () => createServer());
    const serverB = runWithTenant(orgB, () => createServer());
    expect(serverA).not.toBe(serverB);
  });
});
