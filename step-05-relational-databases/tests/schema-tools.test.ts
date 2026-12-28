import { describe, expect, it } from "vitest";
import { BUSINESS_QUERY_MAP, FLAT_COMPARISON_QUERIES } from "../src/queries.ts";
import { BUSINESS_QUESTIONS } from "../src/schemas.ts";
import {
  answerBusinessQuestionInputSchema,
  compareDesignsInputSchema,
} from "../src/schemas.ts";

describe("learn-mcp-step-05 relational database MCP server", () => {
  it("defines exactly 10 fixed, org_id-scoped parameterized business queries", () => {
    expect(BUSINESS_QUESTIONS.length).toBe(10);
    for (const q of BUSINESS_QUESTIONS) {
      const spec = BUSINESS_QUERY_MAP[q];
      expect(spec.sql).toContain("org_id = $1");
      expect(spec.description.length).toBeGreaterThan(10);
    }
  });

  it("defines flat-vs-3NF comparison queries scoped by org_id", () => {
    for (const key of Object.keys(FLAT_COMPARISON_QUERIES) as Array<
      keyof typeof FLAT_COMPARISON_QUERIES
    >) {
      expect(FLAT_COMPARISON_QUERIES[key].sql).toContain("org_id = $1");
      expect(FLAT_COMPARISON_QUERIES[key].explanation.length).toBeGreaterThan(20);
    }
  });

  it("rejects arbitrary SQL or invalid question names via Zod 4 enum schemas", () => {
    const bad = answerBusinessQuestionInputSchema.safeParse({
      question: "SELECT * FROM customers; --",
    });
    expect(bad.success).toBe(false);

    const good = compareDesignsInputSchema.safeParse({
      question: "customer_city_anomalies",
    });
    expect(good.success).toBe(true);
  });
});
