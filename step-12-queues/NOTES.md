# Step 12 notes: Background Work with Queues

Live server: https://learn-mcp-step-12.shakirhussain.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

Stockroom's multi-tenant MCP server (`learn-mcp-step-12`) extended with **Cloudflare Queues** (`learn-mcp-step-12-order-imports` and dead-letter queue `learn-mcp-step-12-order-imports-dlq`) for background CSV order imports:

- **Migration `008_imports.sql`** ([`db/migrations/008_imports.sql`](db/migrations/008_imports.sql)):
  - Adds `imports` (`queued` / `processing` / `completed` / `refused`, `total_rows`, `done_rows`, `failed_rows`, `refused_reason`) and `import_failures` (`row_number`, `reason`, `raw_row`), both with `ENABLE` + `FORCE ROW LEVEL SECURITY` and `TRUNCATE` revoked from `app_connector`.
  - Adds `(org_id, import_id, import_row)` unique index `orders_import_row_uidx` on `orders` so at-least-once queue retries never create duplicate orders.
- **Tools & consumer ([`src/imports.ts`](src/imports.ts), [`src/index.ts`](src/index.ts)):**
  - `bulk_import_orders`: validates CSV header (`customer_id,product_id,quantity,order_date`) and size limit (`200,000` bytes / `2,000` rows), creates an `imports` row in Neon, queues batches of `50` rows wrapped in `TenantEnvelope`, and returns `importId` immediately.
  - `queue()` handler: re-checks caller membership in D1 (`resolveTenantContext`) before writing (marks import `refused` if the user was removed mid-import), inserts valid rows idempotently via `ON CONFLICT DO NOTHING`, records per-row validation/lookup errors in `import_failures`, and handles DLQ messages so failed batches still mark rows failed instead of leaving the import stuck.
  - `get_import_status`: returns `doneRows`, `failedRows`, `finished`, and up to 25 failure reasons for the signed-in company.

### Looking ahead: MCP File Uploads

- Today `bulk_import_orders` receives CSV text inside the tool call (capped at `200,000` bytes so it stays safe inside the model's context).
- Once clients support the experimental **MCP File Uploads** extension, `bulk_import_orders` can return a pre-signed Cloudflare R2 upload URL scoped to `org:<orgId>:imports/<importId>.csv` so the client uploads the CSV directly over HTTPS without passing file bytes through the model, and the Worker streams/chunks it from R2 onto the queue.

## Reflection

- What I learned: I learned how Cloudflare Queues decouple slow bulk CSV imports from the `/mcp` tool response using producer batches, idempotent `(org_id, import_id, import_row)` inserts for at-least-once delivery, dead-letter queue handling, and runtime membership re-checks from `TenantEnvelope`.
- What was hard, and how I got past it: Designing the consumer so bad CSV rows (bad dates, unknown IDs) are recorded in `import_failures` and acknowledged rather than retried forever, while transient DB errors still retry up to `maxRetries` before landing in the DLQ consumer.
- What I will learn next on my own: In Step 13 I will orchestrate multi-step durable jobs with waits and retries using Cloudflare Workflows.
