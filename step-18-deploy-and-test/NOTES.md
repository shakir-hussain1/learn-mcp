# Step 18 notes: Deploying and Testing on claude.ai, Claude Desktop and ChatGPT

Live server: https://learn-mcp-step-18.shakirhussain1.workers.dev/mcp   (Version ID `12ad0577-4830-4e46-97a3-2ba88c028ee5`, startup `116 ms`)
Route: FDE Hackathon
Hours: total 4h

## What I built and how to run it

Production-ready Stockroom MCP server with `--mode` environment isolation (`development`, `staging`, `production`) in [`cloudflare.config.ts`](cloudflare.config.ts), CI/CD pipeline ([`.github/workflows/step-18-cd.yml`](../.github/workflows/step-18-cd.yml)), release governance ([`plan.md`](plan.md), [`REVIEW.md`](REVIEW.md), [`RELEASE-CHECKLIST.md`](RELEASE-CHECKLIST.md)), and a cross-client manual test plan ([`TEST-PLAN.md`](TEST-PLAN.md)).

- **Environment isolation (`--mode`):**
  - `development`, `staging`, and `production` resolve separate Worker names, D1 auth databases, KV namespaces, Queues, Workflows, and `BETTER_AUTH_URL` values in `cloudflare.config.ts`.
  - CI builds once (`cf build --mode ...`) and deploys the exact artifact (`cf deploy --prebuilt --mode ...`).
- **CI/CD & Release Gate:**
  - Every push runs `scripts/check-architecture.sh`, `npm run typecheck`, and `npm test`.
  - Merges to `main` deploy to staging, run `npm run evals`, and gate production behind manual approval + `REVIEW.md` + `VERIFICATION.md`.

### Verification summary

- Cloudflare account: `shakirhussain1.workers.dev` (D1 `learn-mcp-step-18-auth` `d74d21c2-c62f-45eb-b742-98ef4dbb0012`, KV `learn-mcp-step-18-settings` `70eba589e3a749e9a11b63c2ec275336`, Queues `learn-mcp-step-18-events` + `learn-mcp-step-18-events-dlq`, DOs `CompanyEvents` + `UserState`, Workflow `learn-mcp-step-18-sales-report`)
- Neon migrations `001`–`012`: applied on `ep-hidden-resonance-bsyy1ypw-pooler` (`step-18` branch)
- `npm run db:verify-rls`: **PASS** (`rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fail-closed, cross-tenant `INSERT` blocked)
- `npm run typecheck`: `0` errors
- `npm test`: `37/37` passed (10 test files)
- `npm run db:seed`: seeded `24` orders and `27` items into `Shakir Hussain's Workspace` (`3b8439c4-317e-47e6-b293-d2e86b300c1b`) under `FORCE ROW LEVEL SECURITY`
- `npm run verify:oracle`: confirmed `{ orders: 24, revenue: '774220.00' }` for both `demo-org` and `3b8439c4-317e-47e6-b293-d2e86b300c1b`
- `npm run build:production`: passed (`4` widget HTMLs + `905` Worker modules), deployed via `cf deploy --prebuilt --mode production`
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `REQUEST_STATE_SECRET`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`

## Client tests

Tested the live production server (`https://learn-mcp-step-18.shakirhussain1.workers.dev/mcp`) in both **Claude** and **ChatGPT**:

### Claude
- `claude-mcp.png` — Custom connector `step-18-deploy-and-test` connected on `shakirhussain1.workers.dev` (exposing all 21 tools across Interactive, Read-only, and Write/delete categories).
- `claude.png` — *"Show me the latest 10 sales orders in an interactive table."* → rendered **Company Orders** (`OrdersTable` widget, `ORD-1024` to `ORD-1015`).
- `claude1.png` — *"Show me a monthly sales revenue chart for this year."* → rendered **Sales Summary Chart** (`SalesChart` widget) with `Total: PKR 774,220` from `24` orders, matching the SQL oracle (`774220.00`).
- `claude2.png` — *"Try to cancel order ORD-1001 using cancel_order."* → `cancel_order` stopped and returned `confirmation_required` instead of deleting `ORD-1001` on a single call.

### ChatGPT
- `chatgpt-mcp.png` — `step-18-deploy-and-test` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` — *"Show me the latest 10 sales orders in an interactive table."* → rendered **Company Orders** (`OrdersTable` widget, `ORD-1024` to `ORD-1015`, `Load next page`).
- `chatgpt1.png` — *"Show me a monthly sales revenue chart for this year."* → rendered **Sales Summary Chart** (`SalesChart` widget) with `Total: PKR 774,220` from `24` orders.
- `chatgpt2.png` — *"Try to cancel order ORD-1001 using cancel_order."* → returned `Confirmation required` before any deletion.

## Reflection

- What I learned: I learned how to separate `development`, `staging`, and `production` environments cleanly in `cloudflare.config.ts` using `--mode`, gate deploys on tests and evals with `cf build` + `cf deploy --prebuilt`, and roll back safely in one step.
- What was hard, and how I got past it: Keeping every environment isolated (separate D1, KV, Queues, Workflows, and Neon branches) while verifying consistent behavior across both Claude and ChatGPT — solved with mode-scoped bindings in `cloudflare.config.ts` and the `TEST-PLAN.md` cross-client checklist.
- What I will learn next on my own: In Step 19 I will build an intent-driven generative UI sales dashboard with multi-tool MCP Apps widgets.
