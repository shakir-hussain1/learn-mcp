# Multi-Tenancy Decision Record (`TENANCY.md`)

## 1. Isolation models compared

| Criterion | Shared schema + RLS (Pool) | Schema per tenant (Bridge) | Database / Neon project per tenant (Silo) |
| --- | --- | --- | --- |
| **Isolation strength** | Strong logical isolation via `ENABLE` + `FORCE ROW LEVEL SECURITY`, composite `org_id` keys, and `NOBYPASSRLS` | Stronger namespace separation, still shares one DB engine and catalog | Strongest physical isolation (separate DB/credentials/backups) |
| **Cost** | Lowest — one Neon database for all small/mid tenants | Medium — grows with catalog & memory pressure | Highest — one DB/Hyperdrive config per enterprise tenant |
| **Migrations** | Apply once to shared DB | Runs N times (one per schema); high drift risk at scale | Automated via `scripts/migrate-all.mjs` across configured DBs |
| **Noisy neighbours** | Managed via per-company limits & pagination | Shared CPU/IO | Fully isolated compute/storage |
| **Backups & compliance** | Shared backups (logical restore per tenant) | Harder per-schema restores | Simple per-tenant backups, retention, and deletion |

## 2. Decision for Stockroom

- **Default (`shared` tier):** shared tables on Neon with `FORCE ROW LEVEL SECURITY`, composite `org_id` primary/foreign keys, `app_connector` (`NOBYPASSRLS`, no `TRUNCATE`), and `forTenant()` setting `set_config('app.tenant_id', $1, true)` inside every transaction.
- **Enterprise (`enterprise` tier):** dedicated Neon database routed through the same `forTenant()` router in [`src/db.ts`](src/db.ts) using `ENTERPRISE_HYPERDRIVE` / `ENTERPRISE_DB_URL`. Tool code never inspects the tier.
- **Migration parity:** [`scripts/migrate-all.mjs`](scripts/migrate-all.mjs) applies the exact same numbered SQL files (`001`–`005`) to every configured database target.

## 3. Where company data is touched (and how it is scoped)

| Surface | Store | Scoping mechanism |
| --- | --- | --- |
| Auth & membership | Cloudflare D1 (`DB`) | `resolveTenantContext()` checks `member` + role on every request; removed member returns `403` immediately. |
| Sales & settings | Neon Postgres | Routed through `forTenant(env, ctx, fn)` with `set_config('app.tenant_id', $1, true)` + `FORCE RLS` + explicit `WHERE org_id = $1`. |
| Settings cache | Workers KV (`SETTINGS_CACHE`) | Keyed via `tenantKey(ctx, "settings")` → `org:<orgId>:settings`; invalidated on update. |
| Future DOs (step 11+) | Durable Objects | Named via `tenantObjectName(ctx, "user" | "org")` → `org:<orgId>:user:<userId>`. |
| Future async (steps 12–15) | Queues / Workflows / Events | Carries `TenantEnvelope` (`{ orgId, userId, requestId }`). |

## 4. Known limit: invitations without email delivery

`invite_member` writes pending invitations directly into the D1 `invitation` table. Because this bootcamp server does not configure an outbound email provider, no email is sent; an invitation should only be accepted by a signed-in user whose verified email matches the invited address.

## 5. Cross-tenant test suite results

[`tests/tenancy/isolation.test.ts`](tests/tenancy/isolation.test.ts) verifies:
- `tenantKey()`, `tenantObjectName()`, and `createTenantEnvelope()` always carry verified tenant IDs.
- Shared vs. enterprise routing chooses the correct database URL behind one router.
- Cross-company token requests (`u-alice` requesting `org-b`) are denied (`null` → HTTP `403`).
- Role demotion (`admin` → `member`) and member removal take effect on the very next call.
- `FORCE ROW LEVEL SECURITY` with `USING` and `WITH CHECK` is enforced on `tenants`, `company_settings`, and all sales tables.
