# Directory Distribution & Submission Package (`step-20-billing-and-distribution`)

## 1. Directory Checklist (Claude Connectors Directory & ChatGPT Plugin Directory)
- [x] **Transport & Auth:** Remote Streamable HTTP `/mcp` with OAuth 2.1 (`Better Auth` + `/.well-known/oauth-protected-resource/mcp`), `aud` and `iss` validation.
- [x] **Tool Annotations:** Every tool declares `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint`.
- [x] **Safety & Confirmations:** Destructive `cancel_order` requires sealed two-step confirmation; `upgrade_plan` creates Stripe Checkout outside the chat (no card fields in chat or widgets).
- [x] **ChatGPT Policy Compliance (OpenAI Guidelines 5.1):** Setting `CLIENT_LISTING_MODE=chatgpt_directory` keeps usage limits enforced while removing plan names, upgrade prompts, and checkout links.
- [x] **Multi-Tenant Isolation:** Every Neon table has `FORCE ROW LEVEL SECURITY` (`org_id = current_setting('app.tenant_id', true)`) and per-company Durable Objects (`org:<orgId>`).
- [ ] **Production URL & Reviewer Account:** Live `/mcp` URL + dedicated reviewer test account (`reviewer@stockroom.example` seeded with 24 demo orders).
- [ ] **Screenshots:** `claude.png` & `chatgpt.png` showing limit enforcement + `get_my_plan` widget.

## 2. Privacy Policy Draft
- **Data Collected:** Authenticated user email, organization membership, and sales records entered by the user's company.
- **Data Isolation:** Business rows are isolated per company using PostgreSQL Row-Level Security and tenant-scoped Cloudflare Durable Objects.
- **Credentials & Payments:** Payment details are handled exclusively by Stripe on Stripe-hosted Checkout pages; Stockroom never stores card numbers.
- **Retention & Deletion:** Companies can request deletion of organization data and OAuth tokens at any time.

## 3. Terms of Service Draft
- Service is provided per organization under Free (30 calls/mo), Pro (\$29/mo, 500 calls/mo), or Team (\$99/mo, 5,000 calls/mo) plans.
- Automated abuse or attempts to bypass tenant isolation or rate limits result in immediate revocation.

## 4. Reviewer Test Account Plan
- **Server URL:** `https://learn-mcp-step-20.shakirhussain1.workers.dev/mcp`
- **Reviewer Account:** Dedicated demo organization seeded via `npm run db:seed -- <reviewer-org-id>` with 24 orders, 7 products, and policy documents (`discounts.md`, `returns.md`).
