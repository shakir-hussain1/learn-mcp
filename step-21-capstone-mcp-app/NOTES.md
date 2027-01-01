# Step 21 notes: Capstone — Stockroom Inventory

Live server: https://learn-mcp-step-21.shakirhussain1.workers.dev/mcp
Route: FDE Hackathon
Hours: total 8h

## Agreed Architecture (Stockroom Inventory)

**Product:** **Stockroom Inventory** — an AI-native multi-tenant inventory and purchasing MCP App for small distributors and retailers. Staff and managers ask Claude or ChatGPT in plain language to check stock levels, record stock movements, create purchase orders, and review weekly reorder needs.

### 1. Tenants & Roles
- **Auth & Tenant Context:** Better Auth + Cloudflare D1 (`learn-mcp-step-21-auth`, `organization` plugin) resolves `orgId`, `userId`, and `role` on every `/mcp` request (`resolveTenantContext`).
- **Roles:**
  - `staff` (`member`): view stock, suppliers, and purchase orders; record stock movements (`in`/`out`/`adjustment`); build PO drafts and create pending POs; run bulk stock CSV imports.
  - `manager` (`admin` / `owner`): all `staff` permissions + approve/cancel POs (`cancel_purchase_order` with sealed confirmation), update the company reorder playbook, and view `list_audit_logs`.

### 2. Core Data Model (Neon Postgres, 3NF + `FORCE ROW LEVEL SECURITY`)
Every business table includes `org_id` with `FORCE ROW LEVEL SECURITY` (`org_id = current_setting('app.tenant_id', true)`) and `app_connector` (`NOBYPASSRLS`, no `TRUNCATE`):
- `suppliers` (`org_id`, `supplier_id`, `name`, `email`, `lead_time_days`, `min_order_qty`)
- `products` (`org_id`, `product_id`, `sku`, `name`, `unit_cost`, `reorder_point`, `current_stock`, `primary_supplier_id`)
- `stock_movements` (`org_id`, `movement_id`, `product_id`, `movement_type`, `quantity_delta`, `reason`, `idempotency_key`, `created_by_user_id`, `created_at`)
- `purchase_orders` (`org_id`, `po_id`, `supplier_id`, `status`, `total_cost`, `notes`, `created_by_user_id`, `created_at`)
- `purchase_order_items` (`org_id`, `po_id`, `product_id`, `quantity`, `unit_cost`)
- `audit_logs` (`org_id`, `user_id`, `tool_name`, `outcome`, `detail`, `created_at` — append-only)

### 3. Core Tools, Annotations & Widgets
| Tool | Annotations (`readOnly` / `destructive` / `idempotent` / `openWorld`) | Widget (`_meta.ui`) |
| --- | --- | --- |
| `list_stock` | `true / false / true / false` | `ui://stockroom-inventory/stock-table.html` |
| `get_inventory_kpis` | `true / false / true / false` | `ui://stockroom-inventory/inventory-kpis.html` |
| `list_suppliers` | `true / false / true / false` | — |
| `list_purchase_orders` | `true / false / true / false` | `ui://stockroom-inventory/po-card.html` |
| `open_reorder_form` | `true / false / true / false` | `ui://stockroom-inventory/reorder-form.html` |
| `record_stock_movement` | `false / false / true / false` (idempotency key) | — |
| `create_purchase_order` | `false / false / false / false` | `ui://stockroom-inventory/po-card.html` |
| `cancel_purchase_order` | `false / true / false / false` (manager+, sealed confirmation) | — |
| `list_audit_logs` | `true / false / true / false` (manager+) | — |

### 4. Chosen Extras (with Need, Why Simpler Isn't Enough, Cost & Fallback)
1. **Know-how (`Skills over MCP`):** `weekly-reorder-review` skill + per-company `company_playbook` (reorder rules & approvers) served only to the signed-in company.
   - *Need:* Managers want consistent weekly low-stock reviews tailored to their company's reorder rules without repeating instructions every chat.
   - *Why simpler isn't enough:* Hardcoding rules in tool descriptions leaks one company's rules to all tenants and bloats every request.
   - *Running cost:* \$0 extra (bundled in Worker + small Neon row).
   - *Fallback:* `get_reorder_playbook` plain tool returns the company's playbook and review steps for clients without Skills support.
2. **Consistent per-user state (`Durable Objects`):** `UserState` DO (`org:<orgId>:user:<userId>`) for multi-message PO drafts (`add_to_po_draft`, `view_po_draft`, `clear_po_draft`, `submit_po_draft`) and per-user write rate limiting (20 calls/min).
   - *Need:* Buyers build a purchase order across several turns while checking stock and want burst protection against runaway tool loops.
   - *Why simpler isn't enough:* Stateless Workers lose in-progress drafts between requests, and KV is eventually consistent (cannot enforce strict 20/min rate limits).
   - *Running cost:* Included in Cloudflare Workers Paid (\$5/mo base + negligible SQLite DO storage/requests).
3. **Background work (`Queues`):** `bulk_import_stock` + `get_import_status` backed by Cloudflare Queue (`learn-mcp-step-21-stock-imports` + DLQ) for CSV stock counts and supplier price updates.
   - *Need:* Warehouses upload hundreds of stock-count rows from CSVs and need per-row error reporting without timing out a chat tool call.
   - *Why simpler isn't enough:* Synchronous inserts inside one HTTP tool call risk Worker CPU/request timeouts and partial failures.
   - *Running cost:* Included in Cloudflare Workers Paid (\$5/mo base + \$0.40/million queue operations beyond 1M free).

### 5. Omitted Extras (One-Line Reasons)
- **Resources and prompts:** Model-driven tools + `weekly-reorder-review` skill already cover catalog lookups and review starters cleanly.
- **Company sign-in (SSO):** Target pilot distributors are SMBs using email/password or standard OAuth without an enterprise IdP.
- **Enterprise tier (dedicated DB):** All pilot companies share one EU/APAC Neon database safely under `FORCE ROW LEVEL SECURITY`.
- **Search by meaning (`pgvector`):** SKU, supplier, and stock lookups are exact structured queries (`sku`, `supplier_id`), not long policy prose.
- **Fast, slightly stale data (`Workers KV`):** Inventory levels must be strongly consistent from Neon so buyers never double-order stock.
- **Multi-step job with waiting (`Workflows`) & `Tasks`:** Simple PO status transitions (`pending_approval` -> `approved` -> `received`) in Neon are sufficient without long-running Workflow waits.
- **Telling the client when something happens (`Events`):** Weekly stock checks are manager-initiated; low-stock alerts appear directly in `list_stock` and `inventory-kpis`.
- **Self-serve plans and billing (`Stripe`) & Directory listing:** Pilot engagements are sold as B2B custom connectors and invoiced directly per company rather than via public directory self-serve checkout.

### 6. Pricing Summary
- **Running cost:** ~\$5/month (Cloudflare Workers Paid + D1 + DO + Queues) + \$0–\$19/month (Neon Launch) = **~\$5–\$24/month** fixed platform cost.
- **Suggested monthly price:** **\$49/month per company** (pilot/starter tier up to 5 staff) — healthy gross margin while saving a distributor hours of manual spreadsheet stock checks each week.

### 7. Architecture Diagram
```mermaid
flowchart LR
  Client["Claude / ChatGPT (MCP + Apps)"] -->|"Streamable HTTP /mcp + OAuth"| Worker["Cloudflare Worker (learn-mcp-step-21)"]
  Worker -->|"Auth + Orgs"| D1["Cloudflare D1 (learn-mcp-step-21-auth)"]
  Worker -->|"PO Drafts + 20/min Rate Limit"| DO["Durable Object (UserState)"]
  Worker -->|"Bulk CSV Jobs"| Queue["Cloudflare Queue (STOCK_IMPORTS + DLQ)"]
  Worker -->|"Tenant-Scoped SQL (FORCE RLS)"| Neon["Neon Postgres (app_connector)"]
  Queue -->|"Re-check Tenant + Apply Rows"| Neon
```

### 8. Setup Steps for a New Client
1. **Create company & owner in Better Auth:** Sign up at `https://learn-mcp-step-21.shakirhussain1.workers.dev` (creates the company in D1) or invite staff as `member` / `admin`.
2. **Seed or import catalog:** Run `npm run db:seed -- <org_id>` for demo data, or upload the client's initial stock CSV via `bulk_import_stock`.
3. **Configure company reorder playbook:** Run `update_reorder_playbook` (or edit `company_playbook`) with the client's safety-stock days and PO approval threshold.
4. **Connect in Claude / ChatGPT:** Add `https://learn-mcp-step-21.shakirhussain1.workers.dev/mcp` as a custom MCP connector and authorize with the client's account.
5. **Verify isolation & oracle:** Confirm `list_my_companies` shows only the client's company and `get_inventory_kpis` matches their opening stock count.

### 9. Known Limits and Fallbacks
- **Skills over MCP client support:** Not all MCP clients fetch `SkillsExtension` (`skill://...`) yet. **Fallback:** `get_reorder_playbook` and `update_reorder_playbook` expose the exact same per-company rules as standard MCP tools.
- **Write rate limit:** `UserState` caps mutations at 20 writes/minute per user (`RATE_LIMITED`). **Fallback:** Large stock updates should use `bulk_import_stock` (queued asynchronously in chunks).
- **CSV import size & errors:** Malformed CSV rows do not fail the whole batch; invalid rows are recorded in `stock_import_failures` and surfaced by `get_import_status`.
- **Single-company context per token:** Users in multiple companies switch active company via Better Auth org selection or check `list_my_companies`.

### 10. Three-Minute Demo Script
1. **0:00–0:45 (KPIs & Low Stock):** Ask *"Show me our current stockroom inventory KPIs and low-stock items."* Show `inventory-kpis` (`total_skus`, `low_stock_skus`, `stock_value`) and `stock-table` highlighting items at/below `reorder_point`.
2. **0:45–1:30 (Playbook + Stateful Draft):** Ask *"Check our reorder playbook, add 20 units of SKU-101 for SUP-01 to my PO draft, then submit it."* Show `get_reorder_playbook` / `weekly-reorder-review`, `UserState` draft persistence across messages, and the rendered `po-card` widget (`pending_approval`).
3. **1:30–2:15 (Bulk CSV Queue):** Paste a 2-row CSV into *"Bulk import this stock adjustment CSV and check the import status."* Show `STOCK_IMPORTS` queue processing and per-job counts via `get_import_status`.
4. **2:15–3:00 (Safety & Isolation):** Ask *"Cancel purchase order PO-1001."* Show the two-step HMAC-sealed confirmation prompt (plus `FORCE ROW LEVEL SECURITY` isolation across companies).

### 11. Verification, Live Client Tests & Screenshots
- **Build & Typecheck:** `npm run build:widgets` (4 React widgets), `npm run typecheck` (0 errors), `npm run build` (`897` modules built).
- **Tests & Security:** `npm test` (**5/5 passed** in `tests/inventory.test.ts`), `npm run db:verify-rls` (**PASS** on Neon `step-21` branch).
- **Business Oracle:** `npm run verify:oracle` (**PASS**: `{ total_skus: 6, low_stock_skus: 3, stock_value: '271790.00' }` for `demo-org`).
- **Deployed Endpoint:** `https://learn-mcp-step-21.shakirhussain1.workers.dev/mcp` (Worker `learn-mcp-step-21`, D1 `learn-mcp-step-21-auth`, DO `UserState`, Queue `STOCK_IMPORTS` + DLQ).
- **Claude Screenshots:** `claude.png`, `claude-mcp.png`, `claode1.png`, `claude2.png`, `claude3.png`, `claude4.png`, `claude5.png`, `claude6.png`, `claude7.png`
- **ChatGPT Screenshots:** `chatgpt.png`, `chatgpt-mcp.png`, `chatgpt1.png`, `chatgpt2.png`, `chatgpt3.png`, `chatgpt4.png`, `chatgpt5.png`, `chatgpt6.png`, `chatgpt7.png`, `chatgpt8.png`, `chatgpt9.png`, `chatgpt10.png`, `chatgpt11.png`

Hours: total 8h

## Reflection
- **What I learned:** How to design and ship a complete multi-tenant MCP App (`Stockroom Inventory`) from a clean base — combining Neon Postgres `FORCE ROW LEVEL SECURITY`, Better Auth organizations, 4 intent-driven MCP App widgets, `SkillsExtension` + fallback playbook tools, `UserState` Durable Object drafts/rate limits, and `STOCK_IMPORTS` Queue background processing.
- **What was hard and how I got past it:** After signing into the new D1 auth database (`learn-mcp-step-21-auth`), the personal workspace (`d38452d9-a43c-47ee-a934-c92c6f8c8c98`) initially showed `0` SKUs because sample data was only seeded for `demo-org` and `lahore-wholesale`. Querying D1 for the new `organization.id` and running `npm run db:seed -- <org_id>` populated the workspace cleanly under `FORCE RLS`.
- **What I will learn next on my own:** Adding automated browser end-to-end Playwright checks against the staging Worker and refining the 25-prompt evaluation harness (`evals/inventory-evals.json`) across model updates.
