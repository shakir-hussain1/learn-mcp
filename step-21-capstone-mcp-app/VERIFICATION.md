# Verification Evidence Package (`step-21-capstone-mcp-app`)

| Level | What Ran | Result | Evidence |
| --- | --- | --- | --- |
| **1. Static & Build** | `npm run build:widgets`, `npm run typecheck` (`cf workers types && tsc`), `npm run build` | **Pass** (0 TypeScript errors, 4 widgets + 897 Worker modules built) | `cloudflare.config.ts`, `src/widgets/dist/*.html` |
| **2. Automated Tests & RLS** | `npm test` (Vitest in Workers runtime), `npm run db:verify-rls` | **Pass** (`5/5` tests passed; `NOBYPASSRLS`, `FORCE ROW LEVEL SECURITY`, no-`TRUNCATE`, cross-tenant isolation verified) | `tests/inventory.test.ts`, `scripts/verify-rls.mjs` |
| **3. Live Clients** | Live `claude.ai` and ChatGPT pass against `https://learn-mcp-step-21.shakirhussain1.workers.dev/mcp` (`StockTable`, `ReorderForm`, `PoCard`, `InventoryKpis`, PO draft, CSV import, sealed `cancel_purchase_order`) | **Pass** (screenshots saved) | `claude.png`, `claude-mcp.png`, `claode1.png`, `claude2.png`–`claude7.png`, `chatgpt.png`, `chatgpt-mcp.png`, `chatgpt1.png`–`chatgpt11.png` |
| **4. Business Oracle** | `npm run verify:oracle` against Neon `step-21` branch (`demo-org`) | **Pass** (`{ total_skus: 6, low_stock_skus: 3, stock_value: '271790.00' }`) | `scripts/verify-oracle.mjs` |
