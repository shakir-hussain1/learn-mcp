# Verification Evidence Package (`step-18-deploy-and-test`)

| Level | What Ran | Result | Evidence |
| --- | --- | --- | --- |
| **1. Static & Architecture** | `npm run typecheck`, `scripts/check-architecture.sh` | **PASS** (`0` TS errors, all 5 boundary rules passed) | `ARCHITECTURE.md`, `scripts/check-architecture.sh` |
| **2. Automated Tests** | `npm test` (Vitest in Cloudflare Workers runtime), `npm run db:verify-rls` | **PASS** (`37/37` tests across 10 files; RLS matrix **PASS**) | `tests/*.test.ts`, `tests/tenancy/retrieval.test.ts` |
| **3. Browser & Clients** | Live `claude.ai` and ChatGPT cross-client pass against `learn-mcp-step-18` (`TEST-PLAN.md`) | **PASS** (both rendered `OrdersTable` + `SalesChart` with `PKR 774,220`, and enforced `cancel_order` confirmation) | `claude.png`, `claude1.png`, `claude2.png`, `chatgpt.png`, `chatgpt1.png`, `chatgpt2.png` |
| **4. Business Oracle** | `verification/oracle.md` + `npm run verify:oracle` | **PASS** (`3b8439c4-317e-47e6-b293-d2e86b300c1b`: `24` orders, `774220.00` PKR) | `verification/oracle.md` |

## What This Does Not Prove
- Automated `evals` choice-only pass tests tool selection in isolation and requires `ANTHROPIC_API_KEY` for live model calls; widget rendering inside third-party chat hosts still requires the manual browser pass in Level 3.
