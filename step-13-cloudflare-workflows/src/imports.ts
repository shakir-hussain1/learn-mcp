import { forTenant } from "./db.ts";
import { resolveTenantContext, type TenantContext, type TenantEnvelope } from "./tenant.ts";

export const IMPORT_QUEUE_NAME = "learn-mcp-step-12-order-imports";
export const IMPORT_DLQ_NAME = "learn-mcp-step-12-order-imports-dlq";
export const MAX_CSV_BYTES = 200_000;
export const MAX_CSV_ROWS = 2_000;
export const IMPORT_BATCH_SIZE = 50;

export interface CsvImportRow {
  rowNumber: number;
  customerId: string;
  productId: string;
  quantity: number;
  orderDate: string;
  raw: string;
}

export interface ImportQueueMessage {
  tenant: TenantEnvelope;
  importId: string;
  rows: CsvImportRow[];
}

export interface ValidatedRowResult {
  valid: boolean;
  reason?: string;
}

const REQUIRED_HEADERS = ["customer_id", "product_id", "quantity", "order_date"] as const;

export function parseOrderCsv(csvText: string): {
  rows: CsvImportRow[];
} {
  const bytes = new TextEncoder().encode(csvText).byteLength;
  if (bytes > MAX_CSV_BYTES) {
    throw new Error(
      `CSV size (${bytes} bytes) exceeds the ${MAX_CSV_BYTES}-byte inline limit. Split the file or wait for MCP File Uploads support.`,
    );
  }

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error(
      "CSV must include a header row (customer_id,product_id,quantity,order_date) and at least one data row.",
    );
  }

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const missing = REQUIRED_HEADERS.filter((h) => !headers.includes(h));
  if (missing.length > 0) {
    throw new Error(
      `Invalid CSV header. Missing required column(s): ${missing.join(", ")}. Expected: customer_id,product_id,quantity,order_date.`,
    );
  }

  const dataLines = lines.slice(1);
  if (dataLines.length > MAX_CSV_ROWS) {
    throw new Error(
      `CSV has ${dataLines.length} rows, exceeding the ${MAX_CSV_ROWS}-row limit.`,
    );
  }

  const idxCustomer = headers.indexOf("customer_id");
  const idxProduct = headers.indexOf("product_id");
  const idxQty = headers.indexOf("quantity");
  const idxDate = headers.indexOf("order_date");

  const rows: CsvImportRow[] = dataLines.map((line, i) => {
    const cols = line.split(",").map((c) => c.trim());
    const qtyRaw = cols[idxQty] ?? "";
    const parsedQty = Number(qtyRaw);
    return {
      rowNumber: i + 1,
      customerId: cols[idxCustomer] ?? "",
      productId: cols[idxProduct] ?? "",
      quantity: Number.isInteger(parsedQty) ? parsedQty : Number.NaN,
      orderDate: cols[idxDate] ?? "",
      raw: line.slice(0, 300),
    };
  });

  return { rows };
}

export function validateImportRow(row: CsvImportRow): ValidatedRowResult {
  if (!row.customerId) return { valid: false, reason: "Missing customer_id." };
  if (!row.productId) return { valid: false, reason: "Missing product_id." };
  if (!Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 1000) {
    return { valid: false, reason: "Quantity must be an integer between 1 and 1000." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.orderDate)) {
    return { valid: false, reason: `Invalid order_date "${row.orderDate}" (expected YYYY-MM-DD).` };
  }
  const parsed = new Date(`${row.orderDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== row.orderDate) {
    return { valid: false, reason: `Calendar-invalid order_date "${row.orderDate}".` };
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

export async function processImportMessage(
  env: Env,
  msg: ImportQueueMessage,
): Promise<{ done: number; failed: number; refused: boolean }> {
  // Re-check membership and authority at consumer execution time.
  const tenantCtx = await resolveTenantContext(env.DB, {
    userId: msg.tenant.userId,
    email: "",
    tokenOrgId: msg.tenant.orgId,
  });
  if (!tenantCtx) {
    await markImportRefused(
      env,
      msg.tenant.orgId,
      msg.importId,
      "User is no longer an active member of this company.",
    );
    return { done: 0, failed: msg.rows.length, refused: true };
  }

  return forTenant(env, tenantCtx, async (client) => {
    const imp = await client.query<{ status: string }>(
      `SELECT status FROM imports WHERE org_id = $1 AND import_id = $2`,
      [tenantCtx.orgId, msg.importId],
    );
    if (imp.rows.length === 0) {
      throw new Error(`Import ${msg.importId} not found for company ${tenantCtx.orgId}.`);
    }
    if (imp.rows[0].status === "refused") {
      return { done: 0, failed: 0, refused: true };
    }

    await client.query(
      `UPDATE imports SET status = 'processing', updated_at = now()
       WHERE org_id = $1 AND import_id = $2 AND status = 'queued'`,
      [tenantCtx.orgId, msg.importId],
    );

    let done = 0;
    let failed = 0;

    for (const row of msg.rows) {
      const check = validateImportRow(row);
      if (!check.valid) {
        await recordRowFailure(client, tenantCtx.orgId, msg.importId, row.rowNumber, check.reason ?? "Invalid row.", row.raw);
        failed++;
        continue;
      }

      const cust = await client.query<{ customer_id: string }>(
        `SELECT customer_id FROM customers WHERE org_id = $1 AND customer_id = $2`,
        [tenantCtx.orgId, row.customerId],
      );
      if (cust.rows.length === 0) {
        await recordRowFailure(client, tenantCtx.orgId, msg.importId, row.rowNumber, `Unknown customer_id "${row.customerId}".`, row.raw);
        failed++;
        continue;
      }

      const prod = await client.query<{ catalog_price: string }>(
        `SELECT catalog_price::text AS catalog_price FROM products WHERE org_id = $1 AND product_id = $2`,
        [tenantCtx.orgId, row.productId],
      );
      if (prod.rows.length === 0) {
        await recordRowFailure(client, tenantCtx.orgId, msg.importId, row.rowNumber, `Unknown product_id "${row.productId}".`, row.raw);
        failed++;
        continue;
      }

      const orderId = `IMP-${msg.importId.slice(-6)}-${row.rowNumber}`;
      const inserted = await client.query<{ order_id: string }>(
        `INSERT INTO orders (org_id, order_id, customer_id, order_date, import_id, import_row)
         VALUES ($1, $2, $3, $4::date, $5, $6)
         ON CONFLICT (org_id, import_id, import_row) WHERE import_id IS NOT NULL DO NOTHING
         RETURNING order_id`,
        [tenantCtx.orgId, orderId, row.customerId, row.orderDate, msg.importId, row.rowNumber],
      );

      if (inserted.rows.length > 0) {
        const unitPrice = Number(prod.rows[0].catalog_price);
        await client.query(
          `INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (org_id, order_id, product_id) DO NOTHING`,
          [tenantCtx.orgId, orderId, row.productId, row.quantity, unitPrice],
        );
        done++;
      }
    }

    await refreshImportCounters(client, tenantCtx.orgId, msg.importId);
    return { done, failed, refused: false };
  });
}

export async function processDlqMessage(env: Env, msg: ImportQueueMessage): Promise<void> {
  const ctx: TenantContext = {
    orgId: msg.tenant.orgId,
    orgName: "DLQ",
    userId: msg.tenant.userId,
    email: "",
    role: "member",
    tier: "shared",
    dbBinding: "NEON_URL",
  };
  await forTenant(env, ctx, async (client) => {
    for (const row of msg.rows) {
      await recordRowFailure(
        client,
        msg.tenant.orgId,
        msg.importId,
        row.rowNumber,
        "Moved to dead-letter queue after exhausting retries.",
        row.raw,
      );
    }
    await refreshImportCounters(client, msg.tenant.orgId, msg.importId);
  });
}

async function markImportRefused(
  env: Env,
  orgId: string,
  importId: string,
  reason: string,
): Promise<void> {
  const ctx: TenantContext = {
    orgId,
    orgName: "Refused",
    userId: "",
    email: "",
    role: "member",
    tier: "shared",
    dbBinding: "NEON_URL",
  };
  await forTenant(env, ctx, async (client) => {
    await client.query(
      `UPDATE imports
       SET status = 'refused', refused_reason = $3, updated_at = now()
       WHERE org_id = $1 AND import_id = $2`,
      [orgId, importId, reason],
    );
  });
}

async function recordRowFailure(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  orgId: string,
  importId: string,
  rowNumber: number,
  reason: string,
  rawRow: string,
): Promise<void> {
  await client.query(
    `INSERT INTO import_failures (org_id, import_id, row_number, reason, raw_row)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (org_id, import_id, row_number) DO NOTHING`,
    [orgId, importId, rowNumber, reason, rawRow],
  );
}

async function refreshImportCounters(
  client: { query: <R = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: R[] }> },
  orgId: string,
  importId: string,
): Promise<void> {
  await client.query(
    `UPDATE imports i
     SET
       done_rows = (SELECT COUNT(*)::int FROM orders o WHERE o.org_id = i.org_id AND o.import_id = i.import_id),
       failed_rows = (SELECT COUNT(*)::int FROM import_failures f WHERE f.org_id = i.org_id AND f.import_id = i.import_id),
       status = CASE
         WHEN i.status = 'refused' THEN 'refused'
         WHEN (
           (SELECT COUNT(*)::int FROM orders o WHERE o.org_id = i.org_id AND o.import_id = i.import_id) +
           (SELECT COUNT(*)::int FROM import_failures f WHERE f.org_id = i.org_id AND f.import_id = i.import_id)
         ) >= i.total_rows THEN 'completed'
         ELSE 'processing'
       END,
       updated_at = now()
     WHERE i.org_id = $1 AND i.import_id = $2`,
    [orgId, importId],
  );
}
