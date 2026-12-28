# Step 13 notes: Durable Jobs with Cloudflare Workflows

Live server: https://learn-mcp-step-13.shakirhussain.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

Stockroom's multi-tenant MCP server (`learn-mcp-step-13`) extended with a durable **`GenerateSalesReportWorkflow`** ([`src/sales-report-workflow.ts`](src/sales-report-workflow.ts)) bound inside the same Worker:

- **Migration `009_reports.sql`** ([`db/migrations/009_reports.sql`](db/migrations/009_reports.sql)): adds `sales_reports` (`org_id`, `run_id`, `user_id`, `year`, `status`, `current_step`, `summary_json`, `approved_by`, `refused_reason`) under `ENABLE` + `FORCE ROW LEVEL SECURITY` with `TRUNCATE` revoked from `app_connector`.
- **Workflow steps (`GenerateSalesReportWorkflow`):**
  1. `init-report-record`: idempotent `ON CONFLICT (org_id, run_id) DO NOTHING` insert.
  2. `read-orders-page-<n>`: deterministic paged reads (`ORDER BY order_date, order_id, product_id`, 100 rows/page) scoped to `tenant.orgId` via `forTenant()`.
  3. `compute-and-save-summary`: aggregates totals by month, product, and customer and sets `status = 'waiting_approval'`.
  4. `wait-for-admin-approval`: pauses with **zero CPU** via `step.waitForEvent("wait-for-admin-approval", { type: "report-approval", timeout: "7 days" })`.
  5. `verify-authority-and-publish`: re-checks in D1 that **both** the starter is still a company member and the approver is still an admin before marking `published` (otherwise marks `refused`).
- **MCP tools ([`src/index.ts`](src/index.ts)):**
  - `start_sales_report`: creates a Workflow instance with `TenantEnvelope` params and returns `runId` immediately.
  - `get_report_status`: reads `sales_reports` inside `forTenant()` (so one company can never read another company's run) and combines it with `instance.status()`.
  - `approve_report`: admin-only (`403` for members); sends the `report-approval` event to the Workflow instance.

### Verification summary

- Neon migration `009_reports.sql`: applied on `ep-quiet-silence-brwhcuf1-pooler`
- `npm run db:verify-rls`: **PASS** (`rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fail-closed, cross-tenant `INSERT` blocked)
- `npm run typecheck`: `0` errors
- `npm test`: `18/18` passed (`tests/workflows.test.ts` 2/2 + `tests/imports.test.ts` 4/4 + `tests/widgets.test.ts` 3/3 + `tests/tenancy/retrieval.test.ts` 4/4 + `tests/skills.test.ts` 3/3 + `tests/user-state.test.ts` 2/2)
- `npm run build`: passed (`896` modules)
- `work-checker rules`: `0` exceptions
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`
- Live org seeded (`3becbc8b-03a3-4e3d-8eeb-ff75ed36d296`): 24 orders, 27 items under `FORCE ROW LEVEL SECURITY`

## Client tests

Tested the live server (`https://learn-mcp-step-13.shakirhussain.workers.dev/mcp`) end-to-end in both **Claude** and **ChatGPT**:

### Claude
- `claude-mcp.png` — Custom connector `step-13-cloudflare-workflows` connected (`start_sales_report`, `get_report_status`, `approve_report`).
- `claude.png` — *"Start a year-end sales report for 2026."* → Workflow generated the 2026 summary (`774,220` total sales, `24` orders; top product `Cooking Oil 5L` `219,800`; top customer `Karachi Foods` `306,100`) and paused at `waiting_approval`.
- `claude1.png` — *"Check the status of my 2026 sales report."* → confirmed `waiting_approval`, then *"Approve the 2026 sales report and check its status again."* → approved and published.

### ChatGPT
- `chatgpt-mcp.png` — `step-13-cloudflare-workflows` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` — *"Start a year-end sales report for 2026."* → started Workflow run `cf_83ca8d649387608cad781e3b500e6418153148bdac69b1831c8ed01682cb68cd`.
- `chatgpt1.png` & `chatgpt2.png` — *"Check the status of my 2026 sales report."* → showed `Current step: Waiting for approval`, `Total revenue: 774,220`, `Total orders: 24`.
- `chatgpt3.png` & `chatgpt4.png` — *"Approve the 2026 sales report and check its status again."* → sent approval event and confirmed `Current step: published`, `Workflow status: complete`.

## Reflection

- What I learned: I learned how Cloudflare Workflows (`WorkflowEntrypoint`, `step.do`, `step.waitForEvent`) run multi-stage jobs with durable step checkpoints, zero-CPU waiting for human approval, and runtime authority re-checks before publishing.
- What was hard, and how I got past it: Keeping each step idempotent under automatic retries required `ON CONFLICT DO NOTHING` on initialization, deterministic `ORDER BY` pagination when reading Neon, and re-checking both starter and approver roles in D1 right before publishing.
- What I will learn next on my own: In Step 14 I will expose this same Workflow through the standard MCP Tasks extension (`@modelcontextprotocol/server/ext/tasks`).
