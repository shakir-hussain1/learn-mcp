import { describe, expect, it } from "vitest";
import pgvectorSql from "../../db/migrations/006_pgvector_policies.sql?raw";
import {
  EMBED_DIMENSIONS,
  assertValidVector,
  cosineSimilarity,
  deterministicEmbed,
  splitIntoPassages,
} from "../../src/embed.ts";
import {
  addPolicyDocumentInputSchema,
  findProductsInputSchema,
  searchSalesPolicyInputSchema,
} from "../../src/schemas.ts";

describe("step-08 pgvector retrieval, citations, abstention & cross-tenant isolation", () => {
  it("enforces vector(1024) and FORCE RLS on policy_documents and policy_passages", () => {
    expect(pgvectorSql).toContain("CREATE EXTENSION IF NOT EXISTS vector;");
    expect(pgvectorSql).toContain("embedding vector(1024) NOT NULL");
    expect(pgvectorSql).toContain("description_embedding vector(1024)");
    expect(pgvectorSql).toContain(
      "ALTER TABLE policy_documents ENABLE ROW LEVEL SECURITY;",
    );
    expect(pgvectorSql).toContain(
      "ALTER TABLE policy_documents FORCE ROW LEVEL SECURITY;",
    );
    expect(pgvectorSql).toContain(
      "ALTER TABLE policy_passages ENABLE ROW LEVEL SECURITY;",
    );
    expect(pgvectorSql).toContain(
      "ALTER TABLE policy_passages FORCE ROW LEVEL SECURITY;",
    );
    expect(pgvectorSql).toContain(
      "USING (org_id = current_setting('app.tenant_id', true))",
    );
    expect(pgvectorSql).toContain(
      "WITH CHECK (org_id = current_setting('app.tenant_id', true))",
    );
    expect(pgvectorSql).toContain("USING hnsw (embedding vector_cosine_ops)");
  });

  it("produces deterministic 1,024-dim unit vectors and rejects wrong dimensions", () => {
    const v1 = deterministicEmbed("discount approval for large orders");
    const v2 = deterministicEmbed("discount approval for large orders");
    const vUnrelated = deterministicEmbed("weather forecast in Tokyo tomorrow");

    expect(v1.length).toBe(EMBED_DIMENSIONS);
    expect(cosineSimilarity(v1, v2)).toBeCloseTo(1, 5);
    expect(cosineSimilarity(v1, vUnrelated)).toBeLessThan(0.45);

    expect(() => assertValidVector([0.1, 0.2], "bad-len")).toThrow("1024");
  });

  it("splits policy documents into 1-based line passages", () => {
    const passages = splitIntoPassages("Rule one\n\nRule two\nRule three");
    expect(passages).toEqual([
      { line: 1, content: "Rule one" },
      { line: 3, content: "Rule two" },
      { line: 4, content: "Rule three" },
    ]);
  });

  it("validates search_sales_policy, find_products, and add_policy_document schemas", () => {
    expect(
      searchSalesPolicyInputSchema.safeParse({
        question: "Can I return opened cooking oil?",
      }).success,
    ).toBe(true);
    expect(
      searchSalesPolicyInputSchema.safeParse({ question: "a" }).success,
    ).toBe(false);

    expect(
      findProductsInputSchema.safeParse({ query: "tea for cafes", limit: 3 })
        .success,
    ).toBe(true);

    expect(
      addPolicyDocumentInputSchema.safeParse({
        documentId: "shipping.md",
        title: "Shipping Policy",
        content: "Orders ship within 24 hours across Karachi and Lahore.",
      }).success,
    ).toBe(true);
    expect(
      addPolicyDocumentInputSchema.safeParse({
        documentId: "../evil.sql",
        title: "Bad",
        content: "Should fail filename regex.",
      }).success,
    ).toBe(false);
  });
});
