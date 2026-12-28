# Step 11 notes: Per-User State with Durable Objects

Live server: https://learn-mcp-step-11.shakirhussain.workers.dev/mcp   (Version ID `ffdf496a-5413-4339-9230-b12a124e457e`, startup `319 ms`)
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

Stockroom's multi-tenant MCP server (`learn-mcp-step-11`) extended with a SQLite-backed **`UserState` Durable Object** ([`src/user-state.ts`](src/user-state.ts)) while keeping `/mcp` stateless via `createMcpHandler`:

- **Durable Object & routing:** `UserState` is exported from [`src/index.ts`](src/index.ts) and declared in [`cloudflare.config.ts`](cloudflare.config.ts) with `exports.durableObject({ storage: "sqlite" })` and `USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-11", exportName: "UserState" })`. Every call routes via `tenantObjectName(ctx, "user")` (`org:<orgId>:user:<userId>`) from the verified OAuth context — never from tool input.
- **Draft order tools:**
  - `add_to_draft`: adds or increments line items in `UserState` storage and schedules a 24-hour cleanup alarm.
  - `view_draft`: reads the caller's current draft order.
  - `clear_draft`: discards the draft and deletes the alarm.
  - `submit_draft`: validates the draft, saves the order to Neon inside `forTenant()`, and clears the draft only after the Neon transaction commits.
- **Per-user write rate limit:** `enforceWriteRateLimit()` runs at the start of every write tool (`add_policy_document`, `update_company_playbook`, `create_order`, `add_to_draft`, `clear_draft`, `submit_draft`), enforcing **20 write calls per user per minute** and returning a recoverable error telling the model how many seconds to wait.
- **24-hour alarm:** `UserState.alarm()` clears stale drafts untouched for 24 hours with zero requests required while idle.

### Verification summary

- Durable Object namespace (`npx cf durable-objects namespaces list`): `learn-mcp-step-11_UserState` (`37c8af7edcb146d2b5a867147d657d8c`, `use_sqlite: true`)
- `npm run typecheck`: `0` errors
- `npm test`: `12/12` passed (`tests/user-state.test.ts` 2/2: cross-company same-user isolation + 20-call concurrent `Promise.all` rate limit, plus `tests/skills.test.ts` 3/3, `tests/widgets.test.ts` 3/3, `tests/tenancy/retrieval.test.ts` 4/4)
- `npm run build`: passed (`3` widget HTML bundles + `895` Worker modules)
- `work-checker rules`: `0` exceptions
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`
- Live org seeded (`26967096-b820-4e52-befb-ba13bca4b76f`): 24 orders, 27 items under `FORCE ROW LEVEL SECURITY`

## Client tests

Tested the live server (`https://learn-mcp-step-11.shakirhussain.workers.dev/mcp`) in both **Claude** and **ChatGPT**:

### Claude
- `claude-mcp.png` — Custom connector `step-11-durable-objects` connected (`add_to_draft`, `clear_draft`, `submit_draft`, `view_draft`).
- `claude.png` — Multi-turn draft building: *"Start a draft order for CUST-01 with 2 of PROD-01."* then *"Add 3 of PROD-02 to my draft order and show me the draft."* → `UserState` preserved both items (`PROD-01: 2`, `PROD-02: 3`).
- `claude1.png` — *"Submit my draft order."* → saved **`ORD-96F2B3E5`** (`PKR 16,200.00`) to Neon and cleared the draft. Sequential 22-call rate-limit test spanned >60s across turns so the 1-minute window refilled (matching README guidance; truly concurrent 20/min enforcement is proven in `tests/user-state.test.ts`).

### ChatGPT
- `chatgpt-mcp.png` — `step-11-durable-objects` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` & `chatgpt1.png` — Multi-turn draft preserved across calls (`CUST-01`: `PROD-01` + `PROD-02`).
- `chatgpt2.png` — *"Submit my draft order."* → saved **`ORD-54075830`** (`PKR 69,000.00`) to Neon and cleared the draft.
- `chatgpt3.png` — Live rate limit triggered: `Rate limit exceeded (20/20 write-tool calls per minute). Do not retry immediately — wait 15 second(s) before trying again.`

## Reflection

- What I learned: I learned how SQLite-backed Cloudflare Durable Objects (`UserState`) provide strongly consistent per-user state (`org:<orgId>:user:<userId>`) for multi-turn draft orders, exact 20/min write rate limiting under concurrent calls, and 24-hour alarm cleanup while keeping `/mcp` completely stateless.
- What was hard, and how I got past it: Loading `UserState` inside `@cloudflare/vitest-plugin` triggered `src/db.ts`'s top-level `pg` import (`require('./client')` failure in the Workers test runtime); switching `pg` to a lazy `await import("pg")` inside `forTenant()` kept `pg` isolated to Neon calls and let all 12 Workers-runtime tests pass.
- What I will learn next on my own: In Step 12 I will move bulk order imports to Cloudflare Queues so long-running CSV imports run reliably in the background.
