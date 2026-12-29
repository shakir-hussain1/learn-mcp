# Step 14 notes: Long-Running Work with Tasks

Live server: https://learn-mcp-step-14.shakirhussain1.workers.dev/mcp   (Version ID `3743408f-3cd7-4644-a2b9-4a032b8a9b09`, startup `153 ms`)
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___


## What I built and how to run it

Stockroom's durable `GenerateSalesReportWorkflow` exposed through the standard **MCP Tasks extension (`@modelcontextprotocol/server/ext/tasks`)** while keeping `start_sales_report` and `get_report_status` as fallbacks for clients without Tasks support:

- **Migration `010_tasks.sql`** ([`db/migrations/010_tasks.sql`](db/migrations/010_tasks.sql)): extends `sales_reports` with `months`, `ttl_ms`, `poll_interval_ms`, and `input_required` / `cancelled` statuses under `FORCE ROW LEVEL SECURITY`.
- **`WorkflowTaskStore` ([`src/task-store.ts`](src/task-store.ts)):** implements `TaskStore` (`create`, `get`, `update`, `cancel`) backed by `GENERATE_SALES_REPORT` and Neon (`forTenant()`).
  - Binds each task to `${orgId}:${userId}` principal — cross-company `tasks/get` or `tasks/cancel` returns `undefined` / `false` (no existence leak).
  - `cancel` terminates the Workflow instance and marks the row `cancelled`.
  - Reports with `months > 12` move to `input_required` with an `elicitation/create` confirmation schema, resume via `tasks/update` (re-checking that the same active company member answered), and cancel cleanly if membership was revoked.
- **`TaskStatus` widget ([`widgets/task-status/App.tsx`](widgets/task-status/App.tsx)):** MCP Apps React widget (`ui://stockroom/task-status.html`) showing task/Workflow status, step progress, refresh button, and top products summary.

### Verification summary

- Cloudflare account: `shakirhussain1.workers.dev` (D1 `learn-mcp-step-14-auth` `ec819425-e6f1-4751-9698-0cfa208790fb`, KV `learn-mcp-step-14-settings` `39b800621cf840c18d63414b414f0931`, DO `UserState`, Workflow `learn-mcp-step-14-sales-report`)
- Neon migrations `001`–`010`: applied on `ep-nameless-bonus-brp8wn5f-pooler`
- `npm run db:verify-rls`: **PASS** (`rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fail-closed, cross-tenant `INSERT` blocked)
- `npm run typecheck`: `0` errors
- `npm test`: `22/22` passed (7 test files, including `tests/tasks.test.ts` 3/3 and `tests/widgets.test.ts` 4/4)
- `npm run build`: passed (`4` widget HTMLs + `900` Worker modules)
- `work-checker rules`: `0` exceptions
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`

## Client tests

Tested the live server (`https://learn-mcp-step-14.shakirhussain1.workers.dev/mcp`) in both **Claude** (light theme) and **ChatGPT** (dark theme):

### Claude
- `claude-mcp.png` — Custom connector `step-14-tasks` connected on `shakirhussain1.workers.dev` (Interactive tools: `generate_sales_report`, `get_report_status`, `get_sales_summary`, `list_orders`, `open_order_form`, `start_sales_report`; Write/delete tools include `approve_report`).
- `claude.png` — *"Generate a 2026 sales report and show me the TaskStatus widget."* → started Workflow run `cf_643c3446af66ecceb0ad687bd30e34521e7bdd16c8791d3d2a4280f0c1c8488a` and rendered the **Sales Report Task (`TaskStatus`)** widget (`Running`, step `reading_orders`).
- `claude1.png` — *"Generate an 18-month sales report for 2026."* → moved the task to **`Input_required`** (`awaiting_large_report_confirmation`) on `cf_16fab8aa08c208d5f88d7edc357a7c4a7aa1e64da563714b64eb91e3f42b2ff48` and asked the user to confirm before running >12 months.
- `claude2.png` — *"Approve the 2026 sales report and refresh its status."* → refreshed `TaskStatus` widget showing **`Waiting_approval`**, `Total Orders: 0 · Total Revenue: PKR 0` (the new org on the step-14 branch had not been seeded yet).

### ChatGPT
- `chatgpt-mcp.png` — `step-14-tasks` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` — *"Generate a 2026 sales report and show me the TaskStatus widget."* → rendered **Sales Report Task** widget in dark theme (`Waiting_approval`, run `cf_3c0fb22bd3ec91313d23c352e90c91185f0f07b84e692afb5c9b0a49a40023b0`).
- `chatgpt1.png` — *"Generate an 18-month sales report for 2026."* → rendered **`Input_required`** (`awaiting_large_report_confirmation`) in dark theme on `cf_4a52620fa7f5e929298d308384cb2092c294d73116b7c4149d7309ecd55736269` with confirmation prompt.
- `chatgpt2.png` — *"Approve the 2026 sales report and refresh its status."* → sent approval event (`approved: true`) to `cf_3c0fb22bd3ec91313d23c352e90c91185f0f07b84e692afb5c9b0a49a40023b0` and showed the **Sales Report Task** widget.

## Reflection

- What I learned: I learned how `@modelcontextprotocol/server/ext/tasks` (`TasksExtension`, `TaskStore`, `declaresTasksExtension`) puts a standard MCP protocol face (`tasks/get`, `tasks/update`, `tasks/cancel`, `input_required`) on top of a durable Cloudflare Workflow while keeping plain fallback tools for clients without Tasks support.
- What was hard, and how I got past it: Binding `TasksExtension` cleanly to per-tenant Neon rows required mapping `${orgId}:${userId}` principals into `WorkflowTaskStore` so cross-company lookups fail closed without leaking whether a task ID exists, and handling `>12` month confirmations inside `GenerateSalesReportWorkflow` with `step.waitForEvent`.
- What I will learn next on my own: In Step 15 I will add the MCP Events extension (`@modelcontextprotocol/server/ext/events`) for proactive notifications.
