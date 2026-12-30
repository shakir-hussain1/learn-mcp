import { describe, expect, it } from "vitest";
import ordersTableHtml from "../src/widgets/dist/orders-table.html?raw";
import salesChartHtml from "../src/widgets/dist/sales-chart.html?raw";
import orderFormHtml from "../src/widgets/dist/order-form.html?raw";
import taskStatusHtml from "../src/widgets/dist/task-status.html?raw";

const WIDGETS: Array<[string, string]> = [
  ["orders-table", ordersTableHtml],
  ["sales-chart", salesChartHtml],
  ["order-form", orderFormHtml],
  ["task-status", taskStatusHtml],
];

describe("MCP Apps widgets (self-contained single-file bundles)", () => {
  for (const [name, html] of WIDGETS) {
    it(`${name} is a non-empty self-contained HTML bundle without external CDN scripts`, () => {
      expect(html.length).toBeGreaterThan(1000);
      expect(html.toLowerCase()).toContain("<!doctype html>");
      expect(html).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
      expect(html).not.toContain("window.openai");
    });
  }
});
