import { forTenant } from "./db.ts";
import { resolveTenantContext, type TenantContext, type TenantEnvelope } from "./tenant.ts";

export const STOCK_IMPORT_QUEUE_NAME = "learn-mcp-step-21-stock-imports";
export const MAX_CSV_BYTES = 200_000;
export const MAX_CSV_ROWS = 2_000;
export const IMPORT_BATCH_SIZE = 50;

export interface CsvStockRow {
  rowNumber: number;
  productId: string;
  movementType: "in" | "out" | "adjustment";
  quantityDelta: number;
  reason: string;
  raw: string;
}

export interface StockImportQueueMessage {
  tenant: TenantEnvelope;
  importId: string;
  rows: CsvStockRow[];
}

const REQUIRED_HEADERS = ["product_id", "movement_type", "quantity_delta", "reason"] as const;

export function parseStockCsv(csvText: string): { rows: CsvStockRow[] } {
  const bytes = new TextEncoder().encode(csvText).byteLength;
  if (bytes > MAX_CSV_BYTES) {
    throw new Error(`CSV size (${bytes} bytes) exceeds the ${MAX_CSV_BYTES}-byte limit.`);
  }

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) {
    throw new Error("CSV must include header (product_id,movement_type,quantity_delta,reason) and >= 1 row.");
  }

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const missing = REQUIRED_HEADERS.filter((h) => !headers.includes(h));
  if (missing.length > 0) {
    throw new Error(`Missing required CSV header(s): ${missing.join(", ")}.`);
  }

  const dataLines = lines.slice(1);
  if (dataLines.length > MAX_CSV_ROWS) {
    throw new Error(`CSV has ${dataLines.length} rows, exceeding ${MAX_CSV_ROWS}.`);
  }

  const idxProd = headers.indexOf("product_id");
  const idxType = headers.indexOf("movement_type");
  const idxDelta = headers.indexOf("quantity_delta");
  const idxReason = headers.indexOf("reason");

  const rows: CsvStockRow[] = dataLines.map((line, i) => {
    const cols = line.split(",").map((c) => c.trim());
    const delta = Number(cols[idxDelta] ?? "");
    const mType = (cols[idxType] ?? "") as CsvStockRow["movementType"];
    return {
      rowNumber: i + 1,
      productId: cols[idxProd] ?? "",
      movementType: mType,
      quantityDelta: Number.isInteger(delta) ? delta : Number.NaN,
      reason: cols[idxReason] ?? "",
      raw: line.slice(0, 300),
    };
  });

  return { rows };
}

export function validateStockImportRow(row: CsvStockRow): { valid: boolean; reason?: string } {
  if (!row.productId) return { valid: false, reason: "Missing product_id." };
  if (!["in", "out", "adjustment"].includes(row.movementType)) {
    return { valid: false, reason: `Invalid movement_type "${row.movementType}".` };
  }
  if (!Number.isInteger(row.quantityDelta) || row.quantityDelta === 0) {
    return { valid: false, reason: "quantity_delta must be a non-zero integer." };
  }
  if (!row.reason || row.reason.length < 3) {
    return { valid: false, reason: "reason must be at least 3 characters." };
  }
  return { valid: true };
}

export function chunkRows<T>(items: T[], size: number = IMPORT_BATCH_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function processStockImportMessage(
  env: Env,
  msg: StockImportQueueMessage,
): Promise<{ done: number; failed: number; refused: boolean }> {
  // Re-check membership at consumer execution time.
  const tenantCtx = await resolveTenantContext(env.DB, {
    userId: msg.tenant.userId,
    email: "",
    tokenOrgId: msg.tenant.orgId,
  });
  if (!tenantCtx) {
    const fallbackCtx: TenantContext = {
      orgId: msg.tenant.orgId,
      orgName: "Refused",
      userId: "",
      email: "",
      role: "member",
      tier: "shared",
      dbBinding: "NEON_URL",
    };
    await forTenant(env, fallbackCtx, async (client) => {
      await client.query(
        `UPDATE stock_imports SET status = 'refused', refused_reason = $3, updated_at = now()
         WHERE org_id = $1 AND import_id = $2`,
        [msg.tenant.orgId, msg.importId, "User is no longer an active member of this company."],
      );
    });
    return { done: 0, failed: msg.rows.length, refused: true };
  }

  return forTenant(env, tenantCtx, async (client) => {
    await client.query(
      `UPDATE stock_imports SET status = 'processing', updated_at = now()
       WHERE org_id = $1 AND import_id = $2 AND status = 'queued'`,
      [tenantCtx.orgId, msg.importId],
    );

    let done = 0;
    let failed = 0;

    for (const row of msg.rows) {
      const check = validateStockImportRow(row);
      if (!check.valid) {
        await recordFailure(client, tenantCtx.orgId, msg.importId, row.rowNumber, check.reason ?? "Invalid row.", row.raw);
        failed++;
        continue;
      }

      const prod = await client.query<{ current_stock: number }>(
        `SELECT current_stock FROM products WHERE org_id = $1 AND product_id = $2`,
        [tenantCtx.orgId, row.productId],
      );
      if (prod.rows.length === 0) {
        await recordFailure(client, tenantCtx.orgId, msg.importId, row.rowNumber, `Unknown product_id "${row.productId}".`, row.raw);
        failed++;
        continue;
      }

      if (prod.rows[0].current_stock + row.quantityDelta < 0) {
        await recordFailure(client, tenantCtx.orgId, msg.importId, row.rowNumber, "Resulting stock cannot be negative.", row.raw);
        failed++;
        continue;
      }

      const movId = `MOV-${msg.importId.slice(-6)}-${row.rowNumber}`;
      const idempKey = `imp:${msg.importId}:${row.rowNumber}`;
      const inserted = await client.query<{ movement_id: string }>(
        `INSERT INTO stock_movements (org_id, movement_id, product_id, movement_type, quantity_delta, reason, idempotency_key, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (org_id, idempotency_key) DO NOTHING
         RETURNING movement_id`,
        [tenantCtx.orgId, movId, row.productId, row.movementType, row.quantityDelta, row.reason, idempKey, tenantCtx.userId],
      );
      if (inserted.rows.length > 0) {
        await client.query(
          `UPDATE products SET current_stock = current_stock + $3
           WHERE org_id = $1 AND product_id = $2`,
          [tenantCtx.orgId, row.productId, row.quantityDelta],
        );
        done++;
      }
    }

    await client.query(
      `UPDATE stock_imports
       SET done_rows = done_rows + $3,
           failed_rows = failed_rows + $4,
           status = CASE WHEN done_rows + $3 + failed_rows + $4 >= total_rows THEN 'completed' ELSE 'processing' END,
           updated_at = now()
       WHERE org_id = $1 AND import_id = $2`,
      [tenantCtx.orgId, msg.importId, done, failed],
    );

    return { done, failed, refused: false };
  });
}

async function recordFailure(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  orgId: string,
  importId: string,
  rowNumber: number,
  reason: string,
  rawRow: string,
): Promise<void> {
  await client.query(
    `INSERT INTO stock_import_failures (org_id, import_id, row_number, reason, raw_row)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (org_id, import_id, row_number) DO NOTHING`,
    [orgId, importId, rowNumber, reason, rawRow],
  );
}
