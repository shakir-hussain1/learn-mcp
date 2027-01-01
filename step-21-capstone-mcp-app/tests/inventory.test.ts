import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import migration001 from "../db/migrations/001_inventory_schema.sql?raw";
import migration002 from "../db/migrations/002_rls_and_role.sql?raw";
import { parseStockCsv, validateStockImportRow } from "../src/imports.ts";
import { createServer } from "../src/index.ts";
import { createConfirmationCodec, redactSecrets, verifyTokenClaims } from "../src/security.ts";
import { createTenantSkillSource, renderCompanyPlaybookSkillMd } from "../src/skills-source.ts";
import { runWithTenant, type TenantContext } from "../src/tenant.ts";
import { getUserStateStub, WRITE_RATE_LIMIT } from "../src/user-state.ts";

describe("Stockroom Inventory Capstone (Core + Extras)", () => {
  it("enforces FORCE ROW LEVEL SECURITY and revokes TRUNCATE across all inventory tables", () => {
    expect(migration001).toContain("CREATE TABLE IF NOT EXISTS products");
    expect(migration001).toContain("CREATE TABLE IF NOT EXISTS purchase_orders");
    expect(migration002).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration002).toContain("REVOKE TRUNCATE ON TABLE");
    expect(migration002).toContain("REVOKE UPDATE, DELETE ON TABLE audit_logs FROM app_connector");
  });

  it("isolates UserState PO drafts per company and enforces write rate limit", async () => {
    const stubA = getUserStateStub(env, { orgId: "org-alpha", userId: "same-user" });
    const stubB = getUserStateStub(env, { orgId: "org-beta", userId: "same-user" });

    await stubA.addToDraft("SUP-01", [{ productId: "SKU-101", quantity: 10 }]);
    const draftA = await stubA.getDraft();
    const draftB = await stubB.getDraft();

    expect(draftA?.supplierId).toBe("SUP-01");
    expect(draftA?.items).toEqual([{ productId: "SKU-101", quantity: 10 }]);
    expect(draftB).toBeNull();

    const rateStub = getUserStateStub(env, { orgId: "org-rate", userId: "burst-user" });
    for (let i = 0; i < WRITE_RATE_LIMIT; i++) {
      expect((await rateStub.checkAndConsumeWriteRateLimit()).allowed).toBe(true);
    }
    expect((await rateStub.checkAndConsumeWriteRateLimit()).allowed).toBe(false);
  });

  it("parses and validates stock CSV import rows cleanly", () => {
    const csv = "product_id,movement_type,quantity_delta,reason\nSKU-101,in,20,Restock\nSKU-102,out,0,Zero";
    const { rows } = parseStockCsv(csv);
    expect(rows.length).toBe(2);
    expect(validateStockImportRow(rows[0]).valid).toBe(true);
    expect(validateStockImportRow(rows[1]).valid).toBe(false);
  });

  it("serves company-scoped inventory skills with quoted untrusted data", async () => {
    const md = renderCompanyPlaybookSkillMd("Alpha Co", {
      reorderRules: "Always reorder below 25 units.",
      approverRules: "Manager approves over 30,000 PKR.",
      safetyStockDays: 14,
    });
    expect(md).toContain("> Always reorder below 25 units.");

    const src = createTenantSkillSource(async () => ({
      orgId: "org-alpha",
      orgName: "Alpha Co",
      settings: {
        reorderRules: "Rule A",
        approverRules: "Approver A",
        safetyStockDays: 14,
      },
    }));
    const listed = await src.list({}, {} as never);
    expect(listed.skills.map((s) => s.uri)).toEqual([
      "skill://weekly-reorder-review/SKILL.md",
      "skill://company-playbook/SKILL.md",
    ]);
  });

  it("enforces token audience, sealed PO cancellation confirmations, and secret redaction", async () => {
    const issuer = "https://learn-mcp-step-21.shakirhussain1.workers.dev/api/auth";
    const aud = "https://learn-mcp-step-21.shakirhussain1.workers.dev/mcp";
    const now = 1_800_000_000;

    expect(verifyTokenClaims({ iss: issuer, aud, exp: now + 60 }, issuer, aud, now).ok).toBe(true);
    expect(verifyTokenClaims({ iss: issuer, aud: "https://other/mcp", exp: now + 60 }, issuer, aud, now).ok).toBe(false);

    const codec = createConfirmationCodec("0123456789abcdef0123456789abcdef", {
      orgId: "org-a",
      userId: "user-1",
      toolName: "cancel_purchase_order",
      targetId: "PO-1001",
    });
    const token = await codec.mint(
      { orgId: "org-a", userId: "user-1", toolName: "cancel_purchase_order", targetId: "PO-1001", issuedAt: Date.now() },
      {} as never,
    );
    expect((await codec.verify(token, {} as never)).targetId).toBe("PO-1001");

    const codecB = createConfirmationCodec("0123456789abcdef0123456789abcdef", {
      orgId: "org-b",
      userId: "user-1",
      toolName: "cancel_purchase_order",
      targetId: "PO-1001",
    });
    await expect(codecB.verify(token, {} as never)).rejects.toThrow();

    expect(redactSecrets("postgresql://app_connector:pw@host/db")).toBe("postgresql://[REDACTED]");

    const ctx: TenantContext = {
      orgId: "org-a",
      orgName: "Alpha Co",
      userId: "user-1",
      email: "u@a.test",
      role: "admin",
      tier: "shared",
      dbBinding: "NEON_URL",
    };
    const srv = runWithTenant(ctx, () => createServer());
    expect(srv).toBeDefined();
  });
});
