import { describe, expect, it } from "vitest";
import migration008 from "../db/migrations/008_imports.sql?raw";
import {
  chunkRows,
  IMPORT_BATCH_SIZE,
  parseOrderCsv,
  validateImportRow,
} from "../src/imports.ts";

describe("Bulk order CSV imports & queue consumer rules", () => {
  it("parses valid CSV rows and rejects missing headers", () => {
    const csv = [
      "customer_id,product_id,quantity,order_date",
      "CUST-01,PROD-01,2,2026-12-20",
      "CUST-02,PROD-03,5,2026-12-21",
    ].join("\n");

    const parsed = parseOrderCsv(csv);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].rowNumber).toBe(1);
    expect(parsed.rows[1].customerId).toBe("CUST-02");

    expect(() => parseOrderCsv("customer_id,quantity\nCUST-01,2")).toThrow(/Missing required column/);
  });

  it("flags bad dates and bad quantities per row without failing valid rows", () => {
    const { rows } = parseOrderCsv(
      [
        "customer_id,product_id,quantity,order_date",
        "CUST-01,PROD-01,2,2026-12-20",
        "CUST-01,PROD-01,2,2026-02-30",
        "CUST-01,PROD-01,0,2026-12-20",
      ].join("\n"),
    );

    expect(validateImportRow(rows[0]).valid).toBe(true);
    expect(validateImportRow(rows[1])).toEqual({
      valid: false,
      reason: 'Calendar-invalid order_date "2026-02-30".',
    });
    expect(validateImportRow(rows[2]).valid).toBe(false);
  });

  it("chunks rows into batches of 50", () => {
    const items = Array.from({ length: 120 }, (_, i) => i + 1);
    const batches = chunkRows(items, IMPORT_BATCH_SIZE);
    expect(batches.map((b) => b.length)).toEqual([50, 50, 20]);
  });

  it("migration 008 enforces FORCE RLS, idempotent import_row index, and no TRUNCATE", () => {
    expect(migration008).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration008).toContain("orders_import_row_uidx");
    expect(migration008).toContain("REVOKE TRUNCATE");
  });
});
