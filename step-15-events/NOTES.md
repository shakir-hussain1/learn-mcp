# Step 15 notes: Events

Live server: https://learn-mcp-step-15.shakirhussain1.workers.dev/mcp   (Version ID `f662d7b9-8764-4df8-9546-507d961c3c81`, startup `113 ms`)
Route: FDE Hackathon
Hours: total 4h   (estimate — adjust later if needed)

## What I built and how to run it

Two MCP Events (`order.created` and `sales.threshold_reached`) using `@modelcontextprotocol/server/ext/events` (`EventsExtension`), backed by a Neon transactional outbox, a Cloudflare Queue (`learn-mcp-step-15-events`), and a per-company `CompanyEvents` Durable Object, plus the `list_recent_events` fallback tool.

- **Migration `011_events.sql`** ([`db/migrations/011_events.sql`](db/migrations/011_events.sql)): creates `event_outbox` and `event_subscriptions` with `org_id`, `FORCE ROW LEVEL SECURITY`, and least-privilege `app_connector` grants (no `TRUNCATE`).
- **Transactional Outbox + Queue ([`src/events.ts`](src/events.ts), [`src/index.ts`](src/index.ts)):**
  - `insertOrderInNeon` writes `order.created` (and `sales.threshold_reached` if monthly sales cross the company's threshold) into `event_outbox` inside the same `forTenant()` transaction as the order, then publishes to `EVENT_QUEUE` after commit.
  - A rolled-back order emits nothing; a failed queue send leaves the row `pending` in `event_outbox`.
- **Durable Object trade-off (`CompanyEvents` vs `UserState`):**
  - Chose one `CompanyEvents` Durable Object per company (`org:<orgId>`) rather than storing subscriptions/threshold state in each user's `UserState` DO.
  - *Trade-off:* A company-wide event like `sales.threshold_reached` fans out from one place and shares one atomic monthly threshold-notified flag, instead of querying every user's `UserState` DO. The trade-off is that one company's event state sits in a single DO, which fits Stockroom's company sizes well.
- **Tenant isolation & SSRF protection:**
  - Every queue message carries the Step 7 `TenantEnvelope` (`orgId`, `userId`, `requestId`), and `processEventQueueMessage` re-checks D1 membership before delivering.
  - `EventsExtension` `match` verifies `ctx.principal?.startsWith(`${orgId}:`)`.
  - `safeWebhookSender` enforces `https://`, blocks localhost/private/link-local/metadata IPs, and uses `redirect: "manual"` so redirects cannot reach internal addresses.
- **Fallback & Tasks/Widgets flow:**
  - `list_recent_events` returns recent company events from `event_outbox` and suggests calling `generate_sales_report` (Task) or `get_sales_summary` (SalesChart widget) when `sales.threshold_reached` arrives.
  - `set_sales_threshold` (admin/owner only) sets the monthly PKR threshold to test `sales.threshold_reached`.

## Client support status (December 2026)

Per the [MCP extensions client support matrix](https://modelcontextprotocol.io/extensions/client-matrix):
- **claude.ai / Claude Desktop:** No native `io.modelcontextprotocol/events` support yet — verified via `list_recent_events` fallback tool.
- **Claude Code:** Poll & push support (public beta).
- **ChatGPT:** Webhook-only support (and `list_recent_events` fallback).

### Verification summary

- Cloudflare account: `shakirhussain1.workers.dev` (D1 `learn-mcp-step-15-auth` `bb2b6c7f-0d11-4be7-8659-984c47edfad3`, KV `learn-mcp-step-15-settings` `3b0c70f8ef504de099825acc6ea7b688`, Queues `learn-mcp-step-15-events` + `learn-mcp-step-15-events-dlq`, DOs `CompanyEvents` + `UserState`, Workflow `learn-mcp-step-15-sales-report`)
- Neon migrations `001`–`011`: applied on `ep-blue-math-brbbf16q-pooler` (`step-15` branch)
- `npm run db:seed`: seeded 24 orders and 27 items into `Shakir Hussain's Workspace` (`84631409-033c-4444-b884-62e238527964`) under `FORCE ROW LEVEL SECURITY`
- `npm run db:verify-rls`: **PASS** (`rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fail-closed, cross-tenant `INSERT` blocked)
- `npm run typecheck`: `0` errors
- `npm test`: `28/28` passed (8 test files, including `tests/events.test.ts` 6/6)
- `npm run build`: passed (`4` widget HTMLs + `903` Worker modules)
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`

## Client tests

Tested the live server (`https://learn-mcp-step-15.shakirhussain1.workers.dev/mcp`) in both **Claude** (light theme) and **ChatGPT** (dark theme):

### Claude
- `claude-mcp.png` — Custom connector `step-15-events` connected on `shakirhussain1.workers.dev` (exposing `list_recent_events`, `set_sales_threshold`, `create_order`, `open_order_form`, `generate_sales_report`, etc.).
- `claude.png` — *"Set my company's monthly sales threshold to 1000 PKR using set_sales_threshold."* → updated `Shakir Hussain's Workspace` monthly threshold to **PKR 1,000**.
- `claude1.png` — *"Open the order form and create an order for CUST-01 with 2 units of PROD-01."* → rendered **Create Sales Order** widget and created **`ORD-2E7D5D54`** (PKR 4,800).
- `claude2.png` — *"Call list_recent_events to show the order.created and sales.threshold_reached events, and follow the suggested next action."* → listed both **`order.created`** (`ORD-2E7D5D54`, Karachi Foods, PKR 4,800) and **`sales.threshold_reached`** (December 2026 total PKR 74,800 vs target PKR 1,000), and followed the suggested next action by opening the **Sales Summary Chart** widget (Total PKR 779,020).

### ChatGPT
- `chatgpt-mcp.png` — `step-15-events` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` — *"Set my company's monthly sales threshold to 1000 PKR using set_sales_threshold."* → confirmed `Shakir Hussain's Workspace` threshold updated to **PKR 1,000.00**.
- `chatgpt1.png` & `chatgpt2.png` — *"Open the order form and create an order for CUST-01 with 2 units of PROD-01."* → rendered **Create Sales Order** widget and created **`ORD-CE5F9881`** for **Karachi Foods** (`CUST-01`, 2 × `PROD-01`, PKR 4,800.00).
- `chatgpt3.png` — *"Call list_recent_events to show the order.created and sales.threshold_reached events, and follow the suggested next action."* → showed 3 **`Published`** events (`order.created` for `ORD-CE5F9881` and `ORD-2E7D5D54`, plus `sales.threshold_reached` for monthly sales PKR 74,800) and followed the suggested next action by starting the **Sales Report Task** workflow (`cf_cb34dcceff947cd371eecf8e6fa53c95926da3ffa1f3454bfea3adk2a67befea6`).

## Reflection

- What I learned: I learned how the MCP Events extension (`io.modelcontextprotocol/events`) pairs with the transactional outbox pattern and Cloudflare Queues so event delivery is reliable, deduplicated by `eventId`, and never blocks tool calls.
- What was hard, and how I got past it: Ensuring `sales.threshold_reached` fires atomically once when monthly sales cross the threshold and preventing SSRF via webhook redirects — solved with per-company state in `CompanyEvents` DO and `redirect: "manual"` + IP/host checks at send time.
- What I will learn next on my own: In Step 16 I will harden the MCP server's security controls and run adversarial tests.
