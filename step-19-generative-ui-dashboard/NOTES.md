# Step 19 notes: Generative UI: An Intent-Driven Sales Dashboard

Live server: https://learn-mcp-step-19.shakirhussain1.workers.dev/mcp   (Version ID `0c50ea6a-1ab7-4e42-b15e-0414640126c9`, startup `267 ms`)
Route: FDE Hackathon
Hours: total 4h

## What I built and how to run it

Intent-driven Generative UI sales dashboard built with composable MCP Apps widgets (`kpi-card`, `sales-chart`, `orders-table`, `order-form`, `task-status`), backed by Neon Postgres under `FORCE ROW LEVEL SECURITY`, `UserState` / `CompanyEvents` Durable Objects, Queues, and Workflows.

- **New `SalesKpiCard` widget & `get_sales_kpis` tool ([`widgets/kpi-card/App.tsx`](widgets/kpi-card/App.tsx), [`src/index.ts`](src/index.ts)):**
  - Serves `ui://stockroom/kpi-card.html` with headline revenue, order count, average order value, top customer, and top product for `this_year`, `last_quarter`, `this_month`, or `all`.
- **Intent-to-UI mapping ([`src/skills/monthly-sales-review/SKILL.md`](src/skills/monthly-sales-review/SKILL.md), [`evals/dashboard-evals.json`](evals/dashboard-evals.json)):**
  - Maps executive KPI questions -> `get_sales_kpis` (`kpi-card`), trends -> `get_sales_summary` (`sales-chart`), order lists -> `list_orders` (`orders-table`), order entry -> `open_order_form` (`order-form`), and durable reports -> `generate_sales_report` (`task-status`).
- **Where Generative UI helped vs where Fixed UI is better:**
  - *Generative UI wins* for ad-hoc manager questions ("how did we do last quarter?", "compare revenue by product vs customer") where the model picks and combines the right views without menu navigation.
  - *Fixed UI is better* for high-frequency data entry (`OrderForm`), repeatable weekly comparisons that must keep identical layout positions, and destructive confirmations (`cancel_order`) that must be enforced deterministically on the server.

### Verification summary

- Cloudflare account: `shakirhussain1.workers.dev` (D1 `learn-mcp-step-19-db` `0208f0dc-8e47-4dcb-99de-4a2c28338dae`, KV `learn-mcp-step-19-settings` `dab22f5339934706aa4c73f113ef1da4`, Queues `learn-mcp-step-19-events` + `learn-mcp-step-19-events-dlq`, DOs `CompanyEvents` + `UserState`, Workflow `learn-mcp-step-19-sales-report`)
- Neon migrations `001`–`012`: applied on `ep-lively-truth-bsxtdea1-pooler` (`step-19` branch)
- `npm run db:verify-rls`: **PASS** (`rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fail-closed, cross-tenant `INSERT` blocked)
- `npm run typecheck`: `0` errors
- `npm test`: `40/40` passed (11 test files, including `tests/dashboard.test.ts` 3/3)
- `npm run db:seed`: seeded `24` orders and `27` items into `Shakir Hussain's Workspace` (`99664343-2d60-4201-9fe8-08eb37d21f78`) under `FORCE ROW LEVEL SECURITY`
- `npm run verify:oracle`: confirmed `{ orders: 24, revenue: '774220.00' }`
- `npm run build:widgets`: passed (`5` widget HTMLs including `kpi-card.html`), deployed (`906` Worker modules)
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `REQUEST_STATE_SECRET`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`

## Client tests

Tested the live server (`https://learn-mcp-step-19.shakirhussain1.workers.dev/mcp`) in both **Claude** (light theme) and **ChatGPT** (dark theme):

### Claude
- `claude-mcp.png` — Custom connector `step-19-generative-ui-dashboard` connected on `shakirhussain1.workers.dev` (22 tools, including `get_sales_kpis`).
- `claude.png` — *"How did we do last quarter? Show headline sales KPIs."* → called `get_sales_kpis` and rendered the **Sales KPIs** widget (`Last Quarter`: Total Revenue `PKR 182,800`, Orders `6`, Avg Order Value `PKR 30,466.67`, Top Customer `Karachi Foods`, Top Product `Basmati Rice 10kg`).
- `claude1.png` — *"Compare revenue by product in a chart."* → called `get_sales_summary` and rendered the **Sales Summary Chart** widget (`By product`: `Cooking Oil 5L` `PKR 219,800`, `Basmati Rice 10kg` `PKR 217,100`, etc., Total `PKR 774,220`).

### ChatGPT
- `chatgpt-mcp.png` — `step-19-generative-ui-dashboard` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` & `chatgpt1.png` — *"How did we do last quarter? Show headline sales KPIs."* → rendered the **Sales Summary Chart** (`By month`, Total `PKR 774,220`) and Q3 2026 headline KPIs (`PKR 182,800`, `6` orders, `30,466.67` avg).
- `chatgpt2.png` — *"Compare revenue by product in a chart."* → rendered the **Sales Summary Chart** (`By product`) with product revenue ranking.

## Reflection

- What I learned: I learned how a small library of composable, well-described MCP Apps widgets plus an intent-mapping skill lets the model assemble the right sales dashboard from natural language while server tools enforce tenant isolation and permissions.
- What was hard, and how I got past it: Making tool descriptions distinct enough that both Claude and ChatGPT pick `get_sales_kpis` for headline metrics and `get_sales_summary` for charts — solved by separating headline KPI totals from grouped breakdown rows and verifying with 20 dashboard eval prompts.
- What I will learn next on my own: In Step 20 I will add Stripe test-mode billing, per-company usage limits, and marketplace distribution.
