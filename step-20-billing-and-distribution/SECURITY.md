# Security Threat Model & Hardening (`step-16-security-hardening`)

## 1. Assets to Protect
- **Multi-tenant business data in Neon Postgres:** customers, products, orders, sales reports, policies, event outbox, and audit logs (`org_id` + `FORCE ROW LEVEL SECURITY`).
- **Authentication & session data in Cloudflare D1:** users, OAuth clients, Better Auth sessions, and organization memberships.
- **Per-user & per-company Durable Object state:** `UserState` drafts/rate limits and `CompanyEvents` thresholds/deduplication.
- **Credentials & signing keys:** `BETTER_AUTH_SECRET`, `REQUEST_STATE_SECRET`, `NEON_URL` (`app_connector`), `NEON_OWNER_URL` (local migration-only).

## 2. Attackers & Entry Points
- **Attackers:** External unauthenticated callers, authenticated users from Company B probing Company A, demoted/removed members with still-valid JWTs, malicious or compromised CSV/product/customer text attempting indirect prompt injection, and compromised webhook endpoints attempting SSRF.
- **Entry Points:** `POST /mcp`, `/api/auth/*`, MCP tools/resources/prompts, `widgets/*` (React MCP Apps), `EVENT_QUEUE` consumer, `GenerateSalesReportWorkflow`, and `safeWebhookSender`.

## 3. Ranked Risks, Mitigations & Proof

| Rank | Risk | Mitigation in Code | Proof (Test) |
| --- | --- | --- | --- |
| 1 | **Cross-tenant data or state leak** (guessed IDs, shared caches, DO names) | `resolveTenantContext` resolves `orgId` from verified token + D1 on every request; `forTenant()` sets `app.tenant_id` per transaction under `FORCE ROW LEVEL SECURITY`; KV & DO names use `tenantKey` / `tenantObjectName` (`org:<orgId>:...`). | `tests/security.test.ts`, `tests/events.test.ts`, `tests/user-state.test.ts`, `tests/tenancy/retrieval.test.ts` |
| 2 | **Token issued for another server or expired** (`aud` / `iss` / `exp` bypass) | `verifyTokenClaims()` in `src/security.ts` checks `iss === ${baseUrl}/api/auth`, `aud` includes `${baseUrl}/mcp`, and `exp > now` on every `/mcp` call (`401 invalid_token`). User tokens are never passed to downstream services. | `tests/security.test.ts` ("refuses tokens with wrong audience, wrong issuer, or expired exp") |
| 3 | **Destructive tool execution without confirmation or replayed confirmation** (`cancel_order`) | Admin/owner role check + `createRequestStateCodec` (`createConfirmationCodec`) with 32+ byte `REQUEST_STATE_SECRET`, 300s TTL, and binding to `orgId:userId:toolName:orderId`, plus typed `confirmOrderId === orderId`. | `tests/security.test.ts` ("refuses missing, tampered, expired, cross-user, cross-company, and wrong-order confirmations") |
| 4 | **Indirect prompt injection via outsider text** (CSV imports, customer/product names, events, widgets) | Strict Zod schemas, `wrapUntrustedText()` data framing, deterministic server-side role/confirmation checks (no instruction in text can trigger a write), and React JSX auto-escaping (no `dangerouslySetInnerHTML` in `widgets/`). | `tests/security.test.ts` ("treats injected instructions in imported customer/product text as data and escapes widget output") |
| 5 | **Stale authority in background jobs** (user removed/demoted after queuing job) | `processEventQueueMessage`, `processImportMessage`, `GenerateSalesReportWorkflow`, and `WorkflowTaskStore.update` re-check `resolveTenantContext(env.DB, ...)` right before acting. | `tests/events.test.ts` ("refuses delivery when the user is no longer a member"), `tests/security.test.ts` |
| 6 | **SSRF via event webhook URLs & redirects** | `validateWebhookUrl` requires `https://` and blocks localhost/private/link-local/metadata IPs; `safeWebhookSender` re-checks at send time and sets `redirect: "manual"`. | `tests/events.test.ts` ("blocks non-HTTPS, localhost, and private/metadata IP webhook URLs") |
| 7 | **Secret exposure in logs, errors, or git** | `redactSecrets()` scrubs `Bearer`, `postgresql://`, `npg_`, `sk_`, and env secrets before logging or writing `audit_logs`; `.gitignore` excludes `.dev.vars`. | `tests/security.test.ts` ("redacts connection strings, bearer tokens, and secret keys") |
| 8 | **Abuse & missing audit trail** | `enforceWriteRateLimit` (20/min/user in `UserState` DO) + append-only `audit_logs` (`012_audit_log.sql`: `SELECT, INSERT` only for `app_connector`, `FORCE RLS`). | `tests/security.test.ts` ("enforces append-only FORCE RLS on audit_logs") |

## 4. Secret Rotation Procedure
1. **`REQUEST_STATE_SECRET`:** Generate a new 32-byte random base64 secret, upload via `cf deploy --secrets-file ...` (or `cf workers secrets update`), and deploy immediately if leaked (inflight confirmations will safely re-prompt).
2. **`BETTER_AUTH_SECRET`:** Rotate in Cloudflare secrets and `.dev.vars`; existing sessions expire and users re-authenticate cleanly.
3. **`NEON_URL` (`app_connector`):** Run `ALTER ROLE app_connector WITH PASSWORD '<new>';` in Neon SQL Editor, update `.dev.vars` and Worker secret, and redeploy.
4. **`NEON_OWNER_URL`:** Rotate in Neon Console (local `.dev.vars` only — never uploaded to Cloudflare Workers).
