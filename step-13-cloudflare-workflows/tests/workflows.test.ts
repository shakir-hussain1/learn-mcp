import { describe, expect, it } from "vitest";
import migration009 from "../db/migrations/009_reports.sql?raw";
import { aggregateSalesReport } from "../src/sales-report-workflow.ts";

describe("Durable sales report Workflow & migration 009", () => {
  it("aggregates order rows by month, product, and customer deterministically", () => {
    const summary = aggregateSalesReport(2026, [
      {
        order_id: "ORD-1",
        order_date: "2026-01-10",
        customer_id: "CUST-01",
        customer_name: "Karachi Foods",
        product_id: "PROD-01",
        product_name: "Cooking Oil 5L",
        line_total: 4800,
      },
      {
        order_id: "ORD-2",
        order_date: "2026-02-15",
        customer_id: "CUST-02",
        customer_name: "Lahore Mart",
        product_id: "PROD-01",
        product_name: "Cooking Oil 5L",
        line_total: 7200,
      },
    ]);

    expect(summary.totalOrders).toBe(2);
    expect(summary.totalRevenue).toBe(12000);
    expect(summary.byMonth).toEqual([
      { month: "2026-01", revenue: 4800 },
      { month: "2026-02", revenue: 7200 },
    ]);
    expect(summary.byProduct[0]).toEqual({ product: "Cooking Oil 5L", revenue: 12000 });
    expect(summary.byCustomer[0]).toEqual({ customer: "Lahore Mart", revenue: 7200 });
  });

  it("migration 009 enforces FORCE ROW LEVEL SECURITY and revokes TRUNCATE", () => {
    expect(migration009).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration009).toContain("REVOKE TRUNCATE ON TABLE sales_reports");
  });
});
