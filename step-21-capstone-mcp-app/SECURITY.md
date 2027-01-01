# Security Threat Model & Hardening (`step-21-capstone-mcp-app` — Stockroom Inventory)

## 1. Assets to Protect
- **Multi-tenant business data in Neon Postgres:** suppliers, products, stock movements, purchase orders, purchase order items, stock imports, stock import failures, company playbooks, and audit logs (`org_id` + `FORCE ROW LEVEL SECURITY`).
- **Authentication & session data in Cloudflare D1:** users, OAuth clients, Better Auth sessions, and organization memberships.
- **Per-user Durable Object state:** `UserState` PO drafts (`poDraft`) and per-user write rate limits (`writeTimestamps`).
- **Credentials & signing keys:** `BETTER_AUTH_SECRET`, `REQUEST_STATE_SECRET`, `NEON_URL` (`app_connector`), `NEON_OWNER_URL` (local migration-only).

## 2. Attackers & Entry Points
- **Attackers:** External unauthenticated callers, authenticated users from Company B probing Company A, demoted/removed members with still-valid JWTs, and malicious or compromised CSV/supplier/product text attempting indirect prompt injection.
- **Entry Points:** `POST /mcp`, `/api/auth/*`, MCP tools/resources/prompts, `widgets/*` (React MCP Apps), and `STOCK_IMPORTS` Queue consumer (`processImportMessage`).

## 3. Ranked Risks, Mitigations & Proof

| Rank | Risk | Mitigation in Code | Proof (Test) |
| --- | --- | --- | --- |
| 1 | **Cross-tenant data or state leak** (guessed IDs, shared caches, DO names) | `resolveTenantContext` resolves `orgId` from verified token + D1 on every request; `forTenant()` sets `app.tenant_id` per transaction under `FORCE ROW LEVEL SECURITY`; DO names use `tenantObjectName` (`org:<orgId>:user:<userId>`). | `tests/inventory.test.ts` + `scripts/verify-rls.mjs` |
| 2 | **Token issued for another server or expired** (`aud` / `iss` / `exp` bypass) | `verifyTokenClaims()` in `src/security.ts` checks `iss === ${baseUrl}/api/auth`, `aud` includes `${baseUrl}/mcp`, and `exp > now` on every `/mcp` call (`401 invalid_token`). User tokens are never passed to downstream services. | `tests/inventory.test.ts` ("verifies token claims (iss, aud, exp) and rejects invalid tokens") |
| 3 | **Destructive tool execution without confirmation or replayed confirmation** (`cancel_purchase_order`) | Admin/owner role check + `createConfirmationCodec` with 32+ byte `REQUEST_STATE_SECRET`, 300s TTL, and binding to `orgId:userId:toolName:poNumber`, plus typed `confirmPoNumber === poNumber`. | `tests/inventory.test.ts` ("validates HMAC confirmation tokens scoped to org, user, and action") |
| 4 | **Indirect prompt injection via outsider text** (CSV imports, supplier/product names, widgets) | Strict Zod schemas, `wrapUntrustedText()` data framing, deterministic server-side role/confirmation checks, and React JSX auto-escaping (no `dangerouslySetInnerHTML` in `widgets/`). | `tests/inventory.test.ts` ("wraps untrusted text without altering it and redacts secrets") |
| 5 | **Stale authority in background jobs** (user removed/demoted after queuing CSV import) | `processImportMessage` in `src/imports.ts` re-checks `resolveTenantContext(env.DB, ...)` and `assertRole(tenant, ["admin", "owner"])` right before applying stock counts. | `src/imports.ts` + `tests/inventory.test.ts` |
| 6 | **Secret exposure in logs, errors, or git** | `redactSecrets()` scrubs `Bearer`, `postgresql://`, `npg_`, `sk_`, and env secrets before logging or writing `audit_logs`; `.gitignore` excludes `.dev.vars`. | `tests/inventory.test.ts` ("wraps untrusted text without altering it and redacts secrets") |
| 7 | **Abuse & missing audit trail** | `enforceWriteRateLimit` (20/min/user in `UserState` DO) + append-only `audit_logs` (`002_rls_and_role.sql`: `SELECT, INSERT` only for `app_connector`, `FORCE RLS`). | `db/migrations/002_rls_and_role.sql` + `scripts/verify-rls.mjs` |

## 4. Secret Rotation Procedure
1. **`REQUEST_STATE_SECRET`:** Generate a new 32-byte random base64 secret, upload via `cf deploy --secrets-file ...` (or `cf workers secrets update`), and deploy immediately if leaked (inflight confirmations will safely re-prompt).
2. **`BETTER_AUTH_SECRET`:** Rotate in Cloudflare secrets and `.dev.vars`; existing sessions expire and users re-authenticate cleanly.
3. **`NEON_URL` (`app_connector`):** Run `ALTER ROLE app_connector WITH PASSWORD '<new>';` in Neon SQL Editor, update `.dev.vars` and Worker secret, and redeploy.
4. **`NEON_OWNER_URL`:** Rotate in Neon Console (local `.dev.vars` only — never uploaded to Cloudflare Workers).
