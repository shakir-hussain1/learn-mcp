import rlsSql from "../db/migrations/004_rls_and_role.sql?raw";
import { describe, expect, it } from "vitest";
import { BUSINESS_QUERY_MAP, FLAT_COMPARISON_QUERIES } from "../src/queries.ts";
import {
  BUSINESS_QUESTIONS,
  createOrderInputSchema,
  getSalesSummaryInputSchema,
  listOrdersInputSchema,
} from "../src/schemas.ts";

const BUSINESS_TABLES = [
  "categories",
  "customers",
  "products",
  "orders",
  "order_items",
  "staging.flat_sales",
];

describe("step-06 RLS migration, query audit & production tool schemas", () => {
  it("enables and forces RLS with USING and WITH CHECK on every business table", () => {
    for (const table of BUSINESS_TABLES) {
      expect(rlsSql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      expect(rlsSql).toContain(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`);
      expect(rlsSql).toContain(`CREATE POLICY tenant_isolation ON ${table}`);
    }
    expect(rlsSql).toContain("USING (org_id = current_setting('app.tenant_id', true))");
    expect(rlsSql).toContain("WITH CHECK (org_id = current_setting('app.tenant_id', true))");
  });

  it("creates app_connector with NOBYPASSRLS and revokes TRUNCATE", () => {
    const sqlNoComments = rlsSql.replace(/--.*$/gm, "");
    expect(sqlNoComments).toContain("NOBYPASSRLS");
    expect(sqlNoComments.replaceAll("NOBYPASSRLS", "")).not.toMatch(
      /\bBYPASSRLS\b/i,
    );
    expect(sqlNoComments).toContain(
      "REVOKE TRUNCATE ON TABLE categories, customers, products, orders, order_items FROM app_connector;",
    );
  });

  it("catches queries missing an explicit org_id filter (planted bug #3 check)", () => {
    for (const q of BUSINESS_QUESTIONS) {
      expect(BUSINESS_QUERY_MAP[q].sql).toContain("org_id = $1");
    }
    for (const k of Object.keys(FLAT_COMPARISON_QUERIES) as Array<
      keyof typeof FLAT_COMPARISON_QUERIES
    >) {
      expect(FLAT_COMPARISON_QUERIES[k].sql).toContain("org_id = $1");
    }
  });

  it("validates list_orders, get_sales_summary, and create_order schemas tightly", () => {
    expect(listOrdersInputSchema.safeParse({ limit: 50 }).success).toBe(true);
    expect(listOrdersInputSchema.safeParse({ limit: 500 }).success).toBe(false);
    expect(
      listOrdersInputSchema.safeParse({ startDate: "not-a-date" }).success,
    ).toBe(false);

    expect(
      getSalesSummaryInputSchema.safeParse({ groupBy: "month" }).success,
    ).toBe(true);
    expect(
      getSalesSummaryInputSchema.safeParse({ groupBy: "arbitrary" }).success,
    ).toBe(false);

    expect(
      createOrderInputSchema.safeParse({
        customerId: "CUST-01",
        items: [{ productId: "PROD-01", quantity: 2 }],
      }).success,
    ).toBe(true);
    expect(
      createOrderInputSchema.safeParse({
        customerId: "CUST-01",
        items: [{ productId: "PROD-01", quantity: -3 }],
      }).success,
    ).toBe(false);
    expect(
      createOrderInputSchema.safeParse({
        customerId: "CUST-01",
        items: [],
      }).success,
    ).toBe(false);
  });
});
