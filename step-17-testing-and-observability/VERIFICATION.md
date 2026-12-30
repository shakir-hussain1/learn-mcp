# Verification Evidence Package (`step-17-testing-and-observability`)

| Level | What Ran | Result | Evidence |
| --- | --- | --- | --- |
| **1. Static & Architecture** | `npm run typecheck`, `scripts/check-architecture.sh` | **PASS** (`0` TS errors, all 5 boundary rules passed) | `ARCHITECTURE.md`, `scripts/check-architecture.sh` |
| **2. Automated Tests** | `npm test` (Vitest in Cloudflare Workers runtime), `npm run db:verify-rls` | **PASS** (`37/37` tests across 10 files; RLS matrix **PASS**) | `tests/*.test.ts`, `tests/tenancy/retrieval.test.ts` |
| **3. Browser & Clients** | Live `claude.ai` and ChatGPT manual pass with widgets (`orders-table`, `sales-chart`) | **PASS** (both rendered `OrdersTable` and `SalesChart` with `PKR 774,220`) | `claude.png`, `claude1.png`, `chatgpt.png`, `chatgpt2.png` |
| **4. Business Oracle** | `verification/oracle.md` + `npm run verify:oracle` | **PASS** (`fd1a3df1-c4f1-4c55-ae55-99fbafbca5a9`: `24` orders, `774220.00` PKR matches `SalesChart` widget total) | `verification/oracle.md` |

## What This Does Not Prove
- Automated `evals` choice-only pass tests tool selection in isolation and requires `ANTHROPIC_API_KEY` for live model calls; widget rendering inside third-party chat hosts still requires the manual browser pass in Level 3.
