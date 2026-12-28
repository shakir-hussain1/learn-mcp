# Step 07 notes: Multi-Tenant MCP Servers and Databases

Live server: https://learn-mcp-step-07.shakirhussain.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

Stockroom's MCP server (`learn-mcp-step-07`) upgraded to **full multi-tenant architecture** with D1 auth (`learn-mcp-step-07-auth`, UUID `46be2181-e7d1-4d86-86a0-6e4ef8a5e6c5`), KV settings cache (`SETTINGS_CACHE`, ID `94b7e90342a34ec09dae0f9ed4d954ed`), and Neon Postgres (`FORCE RLS` + tenant router):

- **Tenant module ([`src/tenant.ts`](src/tenant.ts)):** resolves `{ orgId, orgName, userId, email, role, tier, dbBinding }` once per request from the verified token + live D1 membership check. Removed members and demoted admins lose access on their very next call. Exports `tenantKey()`, `tenantObjectName()`, and `TenantEnvelope`.
- **Tenant router ([`src/db.ts`](src/db.ts)):** routes `shared` tenants to the shared Neon database (`FORCE RLS`) and `enterprise` tenants to their dedicated Neon database (`ENTERPRISE_HYPERDRIVE` / `ENTERPRISE_DB_URL`). Only `src/db.ts` imports `pg`.
- **Migration 005 ([`db/migrations/005_tenants_and_settings.sql`](db/migrations/005_tenants_and_settings.sql)):** adds `tenants` and `company_settings` tables with `FORCE ROW LEVEL SECURITY` and no `TRUNCATE` for `app_connector`.
- **Multi-database migration runner ([`scripts/migrate-all.mjs`](scripts/migrate-all.mjs)):** applies numbered migrations across both shared and optional dedicated enterprise databases in one command.
- **New company tools (11 tools total, zero tools accept `org_id` or `user_id`):**
  - `list_my_companies` (tells user to reconnect to switch companies)
  - `get_company_settings` (KV-cached under `org:<orgId>:settings`, falls back to Neon)
  - `update_company_settings` (admin only, `403` for members, invalidates KV cache)
  - `invite_member` (admin only, writes pending invitation in D1; no email sent)
  - `remove_member` (admin only, deletes D1 membership so access stops on next call)
- **Decision record:** [`TENANCY.md`](TENANCY.md) compares pool/bridge/silo models and documents every tenant boundary.

### Commands (run inside `step-07-multi-tenancy/`)

```bash
npm run typecheck          # cf workers types && tsc
npm test                   # vitest run (tests/tenancy/isolation.test.ts)
npm run build              # cf build
npm run db:migrate         # runs migrate-all.mjs across all configured tenant DBs
npm run db:seed -- <orgId> # seeds demo sales data into target org_id
npm run db:verify-rls      # live RLS matrix as app_connector
```

## Verification results

- D1 migration `0001_better_auth.sql`: applied cleanly (`✅`) to both local and remote `learn-mcp-step-07-auth`.
- Neon Postgres migrations `001`–`005`: applied cleanly (`npm run db:migrate`).
- Live RLS verification (`npm run db:verify-rls`): **PASS** — `app_connector` has `rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fails closed (`0` rows without tenant), and blocks cross-tenant `INSERT` via `WITH CHECK`.
- `npm run typecheck` (`0` errors), `npm test` (`5/5` in `tests/tenancy/isolation.test.ts`), `npm run build` (`884 modules`), and `work-checker rules` (`0` exceptions) all passed.
- Live deploy (`npx cf deploy --prebuilt --secrets-file ...`): passed — `https://learn-mcp-step-07.shakirhussain.workers.dev/mcp` (Worker startup `160 ms`, least-privilege `NEON_URL` only — `NEON_OWNER_URL` not uploaded, Version ID `f218f130-b32b-4cf3-a158-3a264c12b779`).
- Live HTTPS probe (`curl`): `GET /` → `404`; `GET /login` → `200`; `GET /.well-known/oauth-protected-resource/mcp` → `200`; unauthenticated `POST /mcp` → `401 Unauthorized` with `WWW-Authenticate: Bearer resource_metadata=...`.
- Seeded 24 orders and 27 items into `Shakir Hussain's Workspace` (`99204596-e8df-4248-8935-83bdb08d42f2`) under `FORCE ROW LEVEL SECURITY`.

## Cross-client verification

- **Claude Desktop** (`claude-mcp.png`, `claude.png`, `claude1.png`):
  - `claude.png`: `list_my_companies` returned `Shakir Hussain's Workspace` (`Admin`, `Active`); `get_company_settings` returned defaults (`PKR`, fiscal year `1 July`, threshold `50,000`).
  - `claude1.png`: `update_company_settings` updated currency to `USD` and threshold to `75,000` (cache invalidated); `invite_member` created a pending `member` invitation for `ali@example.com` (noting no email was sent).
- **ChatGPT Plugins** (`chatgpt-mcp.png`, `chatgpt.png`, `chatgpt1.png`, `chatgpt2.png`, `chatgpt3.png`):
  - `chatgpt.png`: `@learn-mcp-step-07` `list_my_companies` confirmed `Shakir Hussain's Workspace` (`Admin`, `Active`) and explained that switching companies requires reconnecting.
  - `chatgpt1.png`: `get_company_settings` immediately reflected the updated settings (`USD`, `75,000.00`, `07-01`) read fresh from **`Database`** after Claude invalidated the tenant KV cache.
  - `chatgpt2.png`: `update_company_settings` confirmed `USD` / `$75,000.00` with `Cache invalidation: Successful`.
  - `chatgpt3.png`: `invite_member` created a pending `member` invitation for `ali@example.com` (`f63ede38-c38d-4169-b7be-e252596c9616`, `Email not sent`).

## Reflection

- What I learned: I refactored the sales server around one tenant context module (`src/tenant.ts`) that resolves membership and role from D1 on every request, a single tenant router (`src/db.ts`) supporting both shared-tier RLS and enterprise dedicated databases, and reusable `tenantKey()`, `tenantObjectName()`, and `TenantEnvelope` helpers. I also added company settings cached in KV under `org:<orgId>:settings` and admin-only member management with immediate revocation.
- What was hard, and how I got past it: Making sure a token that names a company the user was removed from returns HTTP `403` immediately instead of silently falling back to another organization, and keeping the `pg` driver isolated strictly to `src/db.ts` so tool code never touches database routing or isolation tiers.
- What I will learn next on my own: In Step 08 I will add semantic search over company documents using pgvector on Neon and `bge-m3` embeddings on Workers AI, returning answers that cite sources or abstain below threshold.
