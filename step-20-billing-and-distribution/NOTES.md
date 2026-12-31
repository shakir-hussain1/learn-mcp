# Step 20 notes: Billing and Distribution

Live server: https://learn-mcp-step-20.shakirhussain1.workers.dev/mcp   (Version ID `94b21467-5555-4cb6-8b1f-497e015bab71`, startup `137 ms`)
Route: FDE Hackathon
Hours: total 8h

## What I built and how to run it

Added multi-tenant Stripe test-mode billing (`Free`, `Pro`, `Team`), atomic per-company monthly usage metering in the `CompanyBilling` Durable Object (`org:<orgId>`), signed `/webhooks/stripe` handling, `get_my_plan` + `PlanUsage` widget, `upgrade_plan`, and directory submission materials in [`DISTRIBUTION.md`](DISTRIBUTION.md).

- **Plans & atomic metering ([`src/billing.ts`](src/billing.ts), [`db/migrations/013_billing.sql`](db/migrations/013_billing.sql)):**
  - `Free` (30 calls/mo), `Pro` (\$29/mo, 500 calls/mo), and `Team` (\$99/mo, 5,000 calls/mo).
  - Every `/mcp` request meters usage in `CompanyBilling` DO (`org:<orgId>`) before running tools so concurrent calls cannot race past the limit.
- **Stripe Checkout & Webhook security:**
  - `upgrade_plan` (owner/admin only) creates a `sk_test_...` Checkout session and records `session_id -> org_id` in `stripe_checkout_sessions`.
  - `/webhooks/stripe` verifies the `stripe-signature` HMAC-SHA256 on raw request bytes, deduplicates `event.id` in `stripe_webhook_events`, ignores stale events (`event.created < plan_updated_at_epoch`), and resolves `org_id` strictly via `lookup_checkout_session_org(session_id)` (never trusting `metadata`).
- **Directory listing ([`DISTRIBUTION.md`](DISTRIBUTION.md)):**
  - Includes Claude & ChatGPT directory checklists, privacy policy, terms draft, reviewer account plan, and `CLIENT_LISTING_MODE=chatgpt_directory` to hide upgrade/plan promotions in ChatGPT listings.

### Verification summary

- Cloudflare account: `shakirhussain1.workers.dev` (D1 `learn-mcp-step-20-auth` `a8f55cce-ca11-43c5-b784-1d7f621d8fb5`, KV `learn-mcp-step-20-settings` `ecb8ce0d9a5048f0b25187ef9f67cad7`, Queues `learn-mcp-step-20-events` + `learn-mcp-step-20-events-dlq`, DOs `CompanyBilling`, `CompanyEvents`, `UserState`, Workflow `learn-mcp-step-20-sales-report`)
- Neon migrations `001`–`013`: applied on `ep-lucky-boat-bsafs855-pooler` (`step-20` branch)
- `npm run db:verify-rls`: **PASS** (`rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fail-closed, cross-tenant `INSERT` blocked)
- `npm run typecheck`: `0` errors
- `npm test`: `46/46` passed (12 test files, including `tests/billing.test.ts` 6/6)
- `npm run db:seed`: seeded `24` orders and `27` items into `Shakir Hussain's Workspace` (`f6a7b875-288a-4074-99ec-9df1f0eb9202`) under `FORCE ROW LEVEL SECURITY`
- `npm run build:widgets`: passed (`6` widget HTMLs including `plan-usage.html`), deployed (`908` Worker modules)
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `REQUEST_STATE_SECRET`, `NEON_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (`NEON_OWNER_URL` not uploaded)
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`, unsigned `POST /webhooks/stripe` → `400`

## Client tests

Tested the live server (`https://learn-mcp-step-20.shakirhussain1.workers.dev/mcp`) in both **Claude** (light theme) and **ChatGPT** (dark theme):

### Claude
- `claude-mcp.png` — Custom connector `step-20-billing-and-distribution` connected on `shakirhussain1.workers.dev` (24 tools, including `get_my_plan` and `upgrade_plan`).
- `claude.png` — *"Check my current plan and monthly usage using get_my_plan."* → rendered **Plan & Monthly Usage** widget (`Shakir Hussain's Workspace · 2026-12`, `Free (Active)`, `21 / 30` calls used, `9` remaining).
- `claude1.png` — *"Upgrade my company plan to pro using upgrade_plan."* → created test-mode Stripe Checkout session for Pro (`$29/mo`) and returned the external Stripe Checkout link outside the chat.

### ChatGPT
- `chatgpt-mcp.png` — `step-20-billing-and-distribution` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` & `chatgpt1.png` — *"Check my current plan and monthly usage using get_my_plan."* → rendered **Plan & Monthly Usage** widget (`Free (Active)`, `24 / 30` calls used, `6` remaining).
- `chatgpt2.png` — *"Upgrade my company plan to pro using upgrade_plan."* → created test-mode Stripe Checkout session (`cs_test_345a5b74dc374fa093551128e1c5bcb4`) with an external **Proceed to Stripe Checkout** link outside ChatGPT.

## Reflection

- What I learned: I learned how to enforce SaaS plan limits atomically per company in a Durable Object, keep Stripe Checkout outside the chat, and bind webhooks strictly to server-recorded session IDs rather than mutable metadata.
- What was hard, and how I got past it: Handling Stripe webhooks without a signed-in user while `FORCE ROW LEVEL SECURITY` protects `stripe_checkout_sessions` — solved with a narrow `SECURITY DEFINER` lookup function (`lookup_checkout_session_org`) plus event ID deduplication and timestamp ordering.
- What I will learn next on my own: In Step 21 I will apply the full Agent Factory Stack to design and ship the capstone MCP App.
