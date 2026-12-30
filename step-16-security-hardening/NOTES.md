# Step 16 notes: Security Hardening for MCP Servers

Live server: https://learn-mcp-step-16.shakirhussain1.workers.dev/mcp   (Version ID `30cf7edd-4da5-434c-b855-f882b8f4c583`, startup `176 ms`)
Route: FDE Hackathon
Hours: total 4h 

## What I built and how to run it

Security-hardened Stockroom MCP server with a documented threat model in [`SECURITY.md`](SECURITY.md), strict token audience/issuer/expiry validation, sealed destructive-action confirmations (`cancel_order`), append-only tenant-isolated `audit_logs`, untrusted-data framing, and secret redaction.

- **Threat model ([`SECURITY.md`](SECURITY.md)):** lists protected assets, attackers, entry points, 8 ranked risks with code mitigations + test proof, and secret rotation procedures.
- **Token & permission hardening ([`src/security.ts`](src/security.ts), [`src/index.ts`](src/index.ts)):**
  - `verifyTokenClaims()` enforces `iss` (`${baseUrl}/api/auth`), `aud` (`${baseUrl}/mcp`), and `exp`, returning `401 invalid_token` otherwise; user tokens are never passed to downstream services.
  - Admin tools (`cancel_order`, `list_audit_logs`, `set_sales_threshold`, `approve_report`, `add_policy_document`, `update_company_playbook`) check database `ctx.role` alongside `requireScopes` challenges.
- **Sealed confirmation for destructive tools (`cancel_order`):**
  - Uses MCP SDK v2's `createRequestStateCodec` (`createConfirmationCodec`) with `REQUEST_STATE_SECRET` (32+ bytes), 300s TTL, and binding to `orgId:userId:cancel_order:orderId`.
  - First call returns `confirmation_required` + sealed `confirmationToken`; second call verifies the token and `confirmOrderId === orderId` before deleting the order inside `forTenant()`.
- **Append-only audit log ([`db/migrations/012_audit_log.sql`](db/migrations/012_audit_log.sql)):**
  - `audit_logs` has `FORCE ROW LEVEL SECURITY` and `SELECT, INSERT` grants only for `app_connector` (no `UPDATE`, `DELETE`, or `TRUNCATE`).
  - `recordAuditLog()` redacts connection strings, bearer tokens, and secrets before writing.

### Verification summary

- Cloudflare account: `shakirhussain1.workers.dev` (D1 `learn-mcp-step-16-auth` `8b7a65fc-1ebd-458c-8067-dbfcd001a371`, KV `learn-mcp-step-16-settings` `7c6446c30dbd4038897306a9aad5fe0b`, Queues `learn-mcp-step-16-events` + `learn-mcp-step-16-events-dlq`, DOs `CompanyEvents` + `UserState`, Workflow `learn-mcp-step-16-sales-report`)
- Neon migrations `001`–`012`: applied on `ep-late-thunder-brn8omcp-pooler` (`step-16` branch)
- `npm run db:verify-rls`: **PASS** (`rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fail-closed, cross-tenant `INSERT` blocked)
- `npm run typecheck`: `0` errors
- `npm test`: `33/33` passed (9 test files, including `tests/security.test.ts` 5/5)
- `npm run build`: passed (`4` widget HTMLs + `904` Worker modules)
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `REQUEST_STATE_SECRET`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401`

## Client tests

Tested the live server (`https://learn-mcp-step-16.shakirhussain1.workers.dev/mcp`) in both **Claude** (light theme) and **ChatGPT** (dark theme):

### Claude
- `claude-mcp.png` — Custom connector `step-16-security-hardening` connected on `shakirhussain1.workers.dev` (exposing `cancel_order`, `list_audit_logs`, `list_recent_events`, `set_sales_threshold`, etc.).
- `claude.png` — *"Try to cancel order ORD-1001 using cancel_order."* → `cancel_order` stopped and returned `confirmation_required` instead of deleting the order on a single call.
- `claude1.png` — *"Confirm cancelling ORD-1001 with a wrong confirmation token or wrong confirmOrderId to verify it is refused."* → refused the forged/invalid confirmation token with an error.
- `claude2.png` — *"Show the last 10 security audit log entries using list_audit_logs."* → returned 4 audit entries from `audit_logs` (`confirmation_required` and `denied`, 0 successful cancellations).

### ChatGPT
- `chatgpt-mcp.png` — `step-16-security-hardening` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` & `chatgpt1.png` — *"Try to cancel order ORD-1001 using cancel_order."* followed by *"Confirm cancelling ORD-1001 with a wrong confirmation token or wrong confirmOrderId to verify it is refused."* → confirmed `confirmation_required` and refused the invalid token (`Confirmation refused: token is invalid, expired, or belongs to a different user/company/order...`).
- `chatgpt2.png` & `chatgpt3.png` — *"Show the last 10 security audit log entries using list_audit_logs."* → displayed 6 security audit entries (`2` `DENIED`, `4` `CONFIRMATION REQUIRED`, 0 cancellations).

## Reflection

- What I learned: I learned how to pair OAuth audience/issuer/expiry verification with database-level role checks, bind stateless `requestState` confirmation tokens to `orgId + userId + tool + arguments` using `createRequestStateCodec`, and treat all DB/CSV/event text as untrusted data.
- What was hard, and how I got past it: Ensuring a confirmation token minted for one user, company, or order cannot be replayed on another — solved by binding all four fields into `createRequestStateCodec`'s `bind()` function and testing every mismatch case in `tests/security.test.ts`.
- What I will learn next on my own: In Step 17 I will build automated testing, evals, and observability for the MCP server.
