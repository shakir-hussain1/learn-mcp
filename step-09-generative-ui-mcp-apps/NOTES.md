# Step 09 notes: Generative UI with MCP Apps

Live server: https://learn-mcp-step-09.shakirhussain.workers.dev/mcp   (Version ID `51b3bb7f-f0ca-4404-b7f4-099dfe8ec09f`, startup `161 ms`)
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

Stockroom's multi-tenant MCP server (`learn-mcp-step-09`) extended with **three interactive React widgets** using the standard **`@modelcontextprotocol/ext-apps`** API only (no client-specific `window.openai` calls), bundled into self-contained single-file HTML resources via Vite + `vite-plugin-singlefile` and served as `ui://` resources (`text/html;profile=mcp-app`):

- **Widget build ([`scripts/build-widgets.mjs`](scripts/build-widgets.mjs)):** compiles `widgets/orders-table`, `widgets/sales-chart`, and `widgets/order-form` into `src/widgets/dist/*.html` before `cf build` / `cf deploy`.
- **Shared host integration ([`widgets/shared/useMcpApp.ts`](widgets/shared/useMcpApp.ts), [`widgets/shared/styles.css`](widgets/shared/styles.css)):** uses `new App(..., { autoResize: true })`, reads `ontoolresult` (`structuredContent` or JSON text fallback), honors `hostContext.theme`, CSS host variables, and `safeAreaInsets` with dark/light fallbacks.
- **Widgets & tools ([`src/index.ts`](src/index.ts)):**
  - `list_orders` → `ui://stockroom/orders-table.html` (searchable orders table with cursor pagination via `app.callServerTool("list_orders", ...)`).
  - `get_sales_summary` → `ui://stockroom/sales-chart.html` (bar chart with `By month` / `By product` / `By customer` switching via `app.callServerTool("get_sales_summary", ...)`).
  - `open_order_form` → `ui://stockroom/order-form.html` (pre-loaded customer & product dropdowns; submits `create_order` via `app.callServerTool` inside `forTenant()` and calls `app.updateModelContext(...)`).

### Verification summary

- `npm run typecheck`: `0` errors
- `npm test`: `7/7` passed (`tests/widgets.test.ts` 3/3 + `tests/tenancy/retrieval.test.ts` 4/4)
- `npm run build`: passed (`3` self-contained widget HTML bundles + `888` Worker modules)
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`
- Live org seeded (`ddc88de4-5eb7-406b-98eb-d1094fb4be27`): 24 orders, 27 items under `FORCE ROW LEVEL SECURITY`
- `work-checker rules`: `0` exceptions

## Client portability notes

- Built strictly with `@modelcontextprotocol/ext-apps` (`App`, `ontoolresult`, `callServerTool`, `updateModelContext`, `onhostcontextchanged`), with no external CDN scripts and no `window.openai` calls.
- Every tool returns both a concise text summary (`content`) and `structuredContent` so non-UI clients still get a complete answer.

## Client tests

Tested the live server (`https://learn-mcp-step-09.shakirhussain.workers.dev/mcp`) in both **Claude** (light theme) and **ChatGPT** (dark theme):

### Claude
- `claude-mcp.png` — Custom connector `step-09-generative-ui-mcp-apps` connected (Interactive tools: `get_sales_summary`, `list_orders`, `open_order_form`; Read-only tools: `find_products`, `list_my_companies`, `search_sales_policy`; Write/delete tools: `add_policy_document`, `create_order`).
- `claude.png` — `list_orders` rendered **Company Orders** widget (10 of 10 loaded, `ORD-1024`..`ORD-1015`, search filter + `Load next page` button).
- `claude1.png` — `get_sales_summary` rendered **Sales Summary Chart** widget (`2026-01`..`2026-12`, Total: `PKR 774,220`, `By month` / `By product` / `By customer` buttons).
- `claude2.png` — `open_order_form` rendered **Create Sales Order** form (`Islamabad Grocers (CUST-03)`, `Cooking Oil 5L — PKR 2,400`, `Estimated total: PKR 2,400`, `Create order`).

### ChatGPT
- `chatgpt-mcp.png` — `step-09-generative-ui-mcp-apps` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` — `list_orders` rendered **Company Orders** widget in dark theme (`ORD-1024`..`ORD-1015`, filter input, `Load next page`).
- `chatgpt1.png` — `get_sales_summary` rendered **Sales Summary Chart** widget in dark theme (`Total: PKR 774,220`, `By month` / `By product` / `By customer`).
- `chatgpt2.png` — `open_order_form` rendered **Create Sales Order** widget in dark theme (5 customers, 7 products, `Create order`).

## Reflection

- What I learned: I learned how MCP Apps separate the data tool (`_meta.ui.resourceUri`) from the `ui://` HTML resource (`text/html;profile=mcp-app`), and how `App` in `@modelcontextprotocol/ext-apps` lets React widgets receive `ontoolresult`, adapt to host theming, and call server tools (`callServerTool`) safely as the signed-in tenant.
- What was hard, and how I got past it: `@vitejs/plugin-react` v4 conflicted with `vite` 8's peer dependency and TypeScript flagged side-effect CSS imports; upgrading to `@vitejs/plugin-react` v6 and declaring `*.css` in `src/raw.d.ts` resolved both cleanly so `vite-plugin-singlefile` could inline React into each widget bundle.
- What I will learn next on my own: In Step 10 I will package and serve domain Skills over MCP (both a shared skill and per-company skills).
