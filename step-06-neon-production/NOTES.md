# Step 06 notes: Production Data Tools on Neon: Hyperdrive, Writes and Row-Level Security

Live server: https://learn-mcp-step-06.shakirhussain.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

Production-ready version of the Stockroom sales MCP server (`learn-mcp-step-06`) keeping **Better Auth OAuth in Cloudflare D1** (`learn-mcp-step-06-auth`, UUID `8941cd1e-4a5f-4e14-a80d-98a70b2b4582`) and hardening **Neon Postgres** data access with:

- **Forced Row-Level Security (RLS) & least-privilege role** ([`db/migrations/004_rls_and_role.sql`](db/migrations/004_rls_and_role.sql)):
  - Creates `app_connector` in SQL with **`NOBYPASSRLS`**, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT` (never via Neon Console, which grants `neon_superuser` / `BYPASSRLS`).
  - Revokes `TRUNCATE` from `PUBLIC` and `app_connector` (RLS does not apply to `TRUNCATE`).
  - Enables **and** forces RLS (`ENABLE` + `FORCE ROW LEVEL SECURITY`) on `categories`, `customers`, `products`, `orders`, `order_items`, and `staging.flat_sales`.
  - Applies fail-closed policies `FOR ALL` with `USING (org_id = current_setting('app.tenant_id', true))` and the same `WITH CHECK`.
- **Single tenant transaction helper** (`forTenant` in [`src/db.ts`](src/db.ts)): opens a transaction, runs `SELECT set_config('app.tenant_id', $1, true)` from the verified OAuth token only, runs the tool's queries, and commits/rolls back so pooled Hyperdrive connections never carry tenant state to the next request.
- **Production MCP tools** ([`src/index.ts`](src/index.ts)):
  - `list_orders`: filters (`startDate`, `endDate`, `customerId`, `productId`) + cursor pagination (`limit` 1–50).
  - `get_sales_summary`: totals grouped by `month`, `product`, or `customer` (reuses `BUSINESS_QUERY_MAP`).
  - `create_order`: strict Zod 4 validation, inserts `orders` + `order_items` atomically inside one `forTenant` transaction, copies current `products.catalog_price` into `order_items.unit_price`, returns identical `"not found"` errors whether a row is missing or belongs to another company, and never leaks raw DB errors.
  - Keeps `describe_schema`, `answer_business_question`, and `compare_designs`, all running through `forTenant`.
- **Hyperdrive-ready config:** `getDbConnectionString()` uses `env.HYPERDRIVE.connectionString` when bound, with query caching **disabled** (`"caching": { "disabled": true }` in git-ignored `hyperdrive.json`) because Hyperdrive caches by SQL text and does not key on `app.tenant_id`.

### Commands (run inside `step-06-neon-production/`)

```bash
npm run typecheck          # cf workers types && tsc
npm test                   # vitest run (RLS migration audit, query audit, Zod schemas)
npm run build              # cf build
npm run db:migrate         # applies 001..004 using NEON_OWNER_URL
npm run db:seed -- <orgId> # copies demo-org data into your org_id under FORCE RLS
npm run db:verify-rls      # live matrix test as app_connector (NOBYPASSRLS, no TRUNCATE, fail-closed)
```

## Which check catches which planted bug

| Planted bug | Caught by | Why |
| --- | --- | --- |
| Policy with `WITH CHECK (true)` | Live data matrix (`npm run db:verify-rls`) + migration test (`tests/rls-matrix.test.ts`) | Cross-tenant `INSERT` succeeds when `WITH CHECK` is `true`, failing the matrix probe. |
| Query executed outside `forTenant()` | Fail-closed check in `npm run db:verify-rls` | With no `app.tenant_id` set, `current_setting('app.tenant_id', true)` is `NULL`, returning `0` rows. |
| Tool query missing `WHERE org_id = $1` | Static query audit (`tests/rls-matrix.test.ts`) | The live data matrix alone **cannot** catch this because RLS still hides other companies' rows; checking the SQL itself guarantees defense in depth. |

## Verification results

- D1 migration `0001_better_auth.sql`: applied cleanly (`✅`) to both local and remote `learn-mcp-step-06-auth`.
- Neon Postgres migrations `001`–`004`: applied cleanly (`npm run db:migrate`).
- Live RLS verification (`npm run db:verify-rls`): **PASS** — `app_connector` has `rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fails closed (`0` rows without tenant), and blocks cross-tenant `INSERT` via `WITH CHECK`.
- `npm run typecheck` (`0` errors), `npm test` (`4/4`), `npm run build` (`884 modules`), and `work-checker rules` (`0` exceptions) all passed.
- Live deploy (`npx cf deploy --prebuilt --secrets-file ...`): passed — `https://learn-mcp-step-06.shakirhussain.workers.dev/mcp` (Worker startup `100 ms`, least-privilege `NEON_URL` only — `NEON_OWNER_URL` not uploaded, Version ID `cc4c899c-5bd5-49f4-8bc0-542267631f6b`).
- Live HTTPS probe (`curl`): `GET /` → `404`; `GET /login` → `200`; `GET /.well-known/oauth-protected-resource/mcp` → `200`; unauthenticated `POST /mcp` → `401 Unauthorized` with `WWW-Authenticate: Bearer resource_metadata=...`.
- Seeded 24 orders and 27 items into `Shakir Hussain's Workspace` (`0b9ae0e1-3e60-4b66-895d-3bf88c72a42a`) under `FORCE ROW LEVEL SECURITY`.

## Cross-client verification

- **Claude Desktop** (`claude-mcp.png`, `claude.png`, `claude1.png`, `claude2.png`):
  - `claude.png`: `list_orders` returned orders 1–5 (`ORD-1024` to `ORD-1020`) and paged to orders 6–10 (`ORD-1019` to `ORD-1015`) using the cursor.
  - `claude1.png`: `get_sales_summary` (`groupBy: "product"`) returned 7 products totaling `394` units and `774,220` revenue.
  - `claude2.png`: `create_order` created **`ORD-C0439C64`** for `CUST-01` (Karachi Foods) — `3` × `PROD-01` (Cooking Oil 5L) at catalog price `2,400.00` = `7,200.00`.
- **ChatGPT Plugins** (`chatgpt-mcp.png`, `chatgpt.png`, `chatgpt1.png`, `chatgpt2.png`):
  - `chatgpt.png`: `@learn-mcp-step-06` `list_orders` immediately showed **`ORD-C0439C64`** (created in Claude) at the top of page 1, and paged to orders 6–10.
  - `chatgpt1.png`: `get_sales_summary` (`groupBy: "product"`) reflected the live write (`Cooking Oil 5L` up from `93` to `96` units; total `397` units, `781,420.00`).
  - `chatgpt2.png`: `create_order` atomically created **`ORD-C85C0D81`** for `CUST-01` — `3` × `PROD-01` at `2,400.00` = `7,200.00`.

## Reflection

- What I learned: I hardened the Neon-backed sales server with forced Row-Level Security on every business table, a SQL-created `app_connector` role with `NOBYPASSRLS` and no `TRUNCATE`, a single `forTenant()` transaction helper using `set_config('app.tenant_id', $1, true)`, paginated `list_orders`, summarized `get_sales_summary`, and a transactional `create_order` tool. I also learned why Hyperdrive query caching must be disabled for tenant-scoped queries and why a query audit is needed alongside a live RLS matrix.
- What was hard, and how I got past it: Making migrations and seed scripts work cleanly under `FORCE ROW LEVEL SECURITY` required setting `app.tenant_id` explicitly inside those scripts as well as in the Worker's `forTenant()` helper. Splitting `NEON_OWNER_URL` (migrations/seeds) from `NEON_URL` (`app_connector`) keeps DDL privileges completely out of the deployed Worker.
- What I will learn next on my own: In Step 07 I will build full multi-tenant architecture with a single tenant context helper, support for both shared RLS and dedicated enterprise Neon databases, and automated cross-tenant tests.
