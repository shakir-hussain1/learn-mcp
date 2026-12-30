# Step 17 notes: Testing, Evals and Observability

Live server: https://learn-mcp-step-17.shakirhussain1.workers.dev/mcp   (Version ID `0579f411-5258-4120-97b0-3a86fb541550`, startup `127 ms`)
Route: FDE Hackathon
Hours: total 4h

## What I built and how to run it

Added Workers-runtime tests, structured observability (`emitToolLog`, `withSpan`), a 30-prompt eval suite (`evals/prompts.json`, `scripts/run-evals.mjs`), enforced architecture boundaries (`ARCHITECTURE.md`, `scripts/check-architecture.sh`), CI workflow (`.github/workflows/step-17-ci.yml`), and a 4-level verification package (`VERIFICATION.md`, `verification/oracle.md`).

- **Structured logs & custom spans ([`src/observability.ts`](src/observability.ts), [`OBSERVABILITY.md`](OBSERVABILITY.md)):**
  - `emitToolLog()` logs JSON (`mcp_tool_call`, `traceId`, `tool`, `orgId`, `userId`, `durationMs`, `outcome`, redacted `errorType`) without secrets or PII.
  - `withSpan()` wraps `forTenant()` Neon transactions in `neon.forTenant` trace spans; `cloudflare.config.ts` enables Workers `observability` (`head_sampling_rate: 1`).
- **30-prompt eval set ([`evals/prompts.json`](evals/prompts.json), [`scripts/run-evals.mjs`](scripts/run-evals.mjs)):**
  - Covers read/write tools and all 4 MCP App widgets (`orders-table`, `sales-chart`, `order-form`, `task-status`).
  - `npm run evals` runs a choice-only pass against `tools/list` + Claude API `tool_use` without executing writes.
- **Architecture boundaries ([`ARCHITECTURE.md`](ARCHITECTURE.md), [`scripts/check-architecture.sh`](scripts/check-architecture.sh)):**
  - Enforces that only `src/db.ts` imports `pg` / calls `set_config`, no `orgId`/`userId` appears in `src/schemas.ts`, `widgets/` never imports `src/` or uses `dangerouslySetInnerHTML`, and `src/` never references `NEON_OWNER_URL`.
- **Verification & CI ([`VERIFICATION.md`](VERIFICATION.md), [`verification/oracle.md`](verification/oracle.md), [`.github/workflows/step-17-ci.yml`](../.github/workflows/step-17-ci.yml)):**
  - 4-level evidence table + SQL oracle script (`npm run verify:oracle`).

### Verification summary

- Cloudflare account: `shakirhussain1.workers.dev` (D1 `learn-mcp-step-17-auth` `6030f85b-ebb1-44e7-bf73-5879a169782a`, KV `learn-mcp-step-17-settings` `ca8f3ac029204832aba44f36ab567b95`, Queues `learn-mcp-step-17-events` + `learn-mcp-step-17-events-dlq`, DOs `CompanyEvents` + `UserState`, Workflow `learn-mcp-step-17-sales-report`)
- Neon migrations `001`–`012`: applied on `ep-spring-surf-bsdc3kar-pooler` (`step-17` branch on new Neon account)
- `npm run db:verify-rls`: **PASS** (`rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fail-closed, cross-tenant `INSERT` blocked)
- `scripts/check-architecture.sh`: **PASS**
- `npm run typecheck`: `0` errors
- `npm test`: `37/37` passed (10 test files, including `tests/observability-and-mcp.test.ts` 4/4)
- `npm run evals`: `30` prompts validated (`evals/prompts.json`)
- `npm run db:seed`: seeded `24` orders and `27` items into `Shakir Hussain's Workspace` (`fd1a3df1-c4f1-4c55-ae55-99fbafbca5a9`) under `FORCE ROW LEVEL SECURITY`
- `npm run verify:oracle`: confirmed `{ orders: 24, revenue: '774220.00' }` for both `demo-org` and `fd1a3df1-c4f1-4c55-ae55-99fbafbca5a9`
- `npm run build`: passed (`4` widget HTMLs + `905` Worker modules)
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `REQUEST_STATE_SECRET`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`

## Client tests

Tested the live server (`https://learn-mcp-step-17.shakirhussain1.workers.dev/mcp`) in both **Claude** (light theme) and **ChatGPT** (dark theme):

### Claude
- `claude-mcp.png` — Custom connector `step-17-testing-and-observability` connected on `shakirhussain1.workers.dev`.
- `claude.png` — *"Show me the latest 10 sales orders in an interactive table."* → rendered **Company Orders** (`OrdersTable` widget, `ORD-1024` to `ORD-1015`).
- `claude1.png` — *"Show me a monthly sales revenue chart for this year."* → rendered **Sales Summary Chart** (`SalesChart` widget) with `Total: PKR 774,220` from `24` orders, matching the SQL oracle (`774220.00`).

### ChatGPT
- `chatgpt-mcp.png` — `step-17-testing-and-observability` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` & `chatgpt1.png` — *"Show me the latest 10 sales orders in an interactive table."* → rendered **Company Orders** (`OrdersTable` widget, `ORD-1024` to `ORD-1015`, `Load next page`).
- `chatgpt2.png`, `chatgpt3.png`, `chatgpt4.png` — *"Show me a monthly sales revenue chart for this year."* → rendered **Sales Summary Chart** (`SalesChart` widget) with `Total: PKR 774,220` matching the SQL oracle (`24` orders).

## Reflection

- What I learned: I learned how unit/integration tests in the Workers runtime, 30-prompt tool-selection evals, structured JSON logs/spans, and automated architecture boundary checks each catch a different class of regression before it reaches users.
- What was hard, and how I got past it: Keeping observability informative without leaking connection strings or PII — solved by routing all error strings through `redactSecrets()` inside `createStructuredToolLog()` and enforcing `src/db.ts` + `src/schemas.ts` boundaries via `scripts/check-architecture.sh`.
- What I will learn next on my own: In Step 18 I will run a full end-to-end deploy and cross-client test pass with clean production hygiene.
