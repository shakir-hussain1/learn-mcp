import { describe, expect, it } from "vitest";
import dashboardEvals from "../evals/dashboard-evals.json";
import kpiCardApp from "../widgets/kpi-card/App.tsx?raw";
import { getSalesKpisInputSchema, getSalesKpisOutputSchema } from "../src/schemas.ts";

describe("Step 19 generative UI sales dashboard", () => {
  it("validates get_sales_kpis input and output schemas", () => {
    expect(getSalesKpisInputSchema.parse({ period: "last_quarter" })).toEqual({
      period: "last_quarter",
    });

    const sample = getSalesKpisOutputSchema.safeParse({
      period: "this_year",
      periodLabel: "This Year (2026)",
      totalRevenue: "774220.00",
      orderCount: 24,
      averageOrderValue: "32259.17",
      topProduct: "Cooking Oil 5L",
      topCustomer: "Karachi Foods",
    });
    expect(sample.success).toBe(true);
  });

  it("ships 20 realistic dashboard intent eval prompts mapped to tools and widgets", () => {
    expect(dashboardEvals.length).toBe(20);
    const widgets = new Set(dashboardEvals.map((e) => e.expectedWidget).filter(Boolean));
    expect(widgets.has("ui://stockroom/kpi-card.html")).toBe(true);
    expect(widgets.has("ui://stockroom/sales-chart.html")).toBe(true);
    expect(widgets.has("ui://stockroom/orders-table.html")).toBe(true);
    expect(widgets.has("ui://stockroom/order-form.html")).toBe(true);
    expect(widgets.has("ui://stockroom/task-status.html")).toBe(true);
  });

  it("keeps the SalesKpiCard widget free of dangerouslySetInnerHTML", () => {
    expect(kpiCardApp).not.toContain("dangerouslySetInnerHTML");
    expect(kpiCardApp).toContain("SalesKpiCard");
  });
});
