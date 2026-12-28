# Step 04 notes: Adding Authorization with Better Auth and D1

Live server: https://learn-mcp-step-04.shakirhussain.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___
Defence video: <add your recording link here>

## What I built and how to run it

The Stockroom notes server (`learn-mcp-step-04`) protected by **OAuth 2.1 with Better Auth 1.7.32** and **Cloudflare D1** (auth data only), while keeping notes in **Workers KV** scoped per company and per user:

- **D1 auth database (`DB`):** `learn-mcp-step-04-auth` (UUID `ef9e4186-af63-47d2-819f-d076d8075f90`), 15 Better Auth tables in [`migrations/0001_better_auth.sql`](migrations/0001_better_auth.sql) (generated via `scripts/gen-schema.mjs` and applied to both local and remote D1).
- **Workers KV (`NOTES`):** `learn-mcp-step-04-notes` (ID `e37d3f656e8c4b118ab5daf449c5468c`). Every key is prefixed with **`org:<orgId>:user:<userId>:note:<noteId>`** using the verified identity from the token — never from tool input.
- **Better Auth plugins** in [`src/auth.ts`](src/auth.ts):
  - `organization()`: companies (tenants), members, and roles (`member` / `admin`). A personal workspace is created automatically on first sign-up with role `admin`.
  - `jwt()`: issues signing keys and exposes `/jwks` for bearer token verification.
  - `mcp()` (`@better-auth/mcp`): acts as the single OAuth 2.1 authorization server (no separate `oauthProvider()`), serves RFC 9728 protected-resource metadata, binds issued tokens to `https://learn-mcp-step-04.shakirhussain.workers.dev/mcp`, embeds `org_id` in custom access token claims, and keeps Dynamic Client Registration enabled as a fallback.
  - `cimd()` (`@better-auth/cimd`): supports Client ID Metadata Documents (`metadataProfile: "mcp-2026-07-28"`) using our hardened [`safeFetchClientMetadata`](src/cimd-fetch.ts) fetcher.
- **Protected `/mcp` endpoint** in [`src/index.ts`](src/index.ts): wrapped in `requireMcpAuth(auth, ...)`, which returns HTTP `401` with `WWW-Authenticate` when a token is missing/invalid, verifies signature/issuer/audience/expiry, resolves the caller's **current role** from D1 on every request, and passes caller identity via `AsyncLocalStorage` ([`src/auth-context.ts`](src/auth-context.ts)).
- **Admin-only tool:** `list_company_members` checks `caller.role === "admin" || caller.role === "owner"` on every call and returns a clear `403` error for regular members.
- **Browser sign-in & consent UI:** minimal `/login` and `/consent` pages in [`src/auth-pages.ts`](src/auth-pages.ts).

### Commands (run inside `step-04-auth/`)

```bash
npm run typecheck  # cf workers types && tsc
npm test           # vitest run in Workers runtime (auth, isolation, CIMD, roles)
npm run dev        # local server at http://localhost:8787/mcp
npm run build      # bundle with cf build
npx cf workers secrets update BETTER_AUTH_SECRET   # run in your own terminal
npm run deploy     # deploy live Worker to *.workers.dev
```

## Security review

- **No secrets committed:** `.dev.vars.example` holds placeholders only; `BETTER_AUTH_SECRET` is declared with `bindings.secret()` in `cloudflare.config.ts` and must be set by the learner in their own terminal (`npx cf workers secrets update BETTER_AUTH_SECRET`).
- **Tenant & user isolation:** no tool input accepts `orgId` or `userId`. KV keys always use `org:${caller.orgId}:user:${caller.userId}:note:${id}`, so users cannot list, read, or delete another user's or company's notes.
- **Per-request role check:** `lookupMembership()` reads the user's current role from D1 on every `/mcp` call, so a demoted admin loses access immediately rather than waiting for token expiry.
- **Hardened CIMD fetcher:** [`src/cimd-fetch.ts`](src/cimd-fetch.ts) enforces HTTPS, uses `redirect: "manual"`, refuses HTTP redirects (`301`, `302`, `303`, `307`, `308`), and lets `304 Not Modified` pass through for `If-None-Match` cache revalidation.
- **Client registration:** ChatGPT (`https://chatgpt.com/oauth/client.json`) and Claude support Client ID Metadata Documents (CIMD) as preferred by MCP 2026-07-28; Dynamic Client Registration stays enabled only as a fallback.

## Enterprise-Managed Authorization vs. SSO (optional step notes)

- **SSO (`@better-auth/sso`):** proves *who* the person is using their company's OIDC or SAML identity provider during browser sign-in. Each employee still connects through the OAuth consent flow, and our server still enforces company membership and tool roles.
- **Enterprise-Managed Authorization (EMA):** designed for cases where an IT admin authorizes the connector once for the whole company without every employee clicking consent. The identity provider issues an **ID-JAG** that our auth server would verify against the IdP's published JWKS keys, issuer, audience, and expiry, map its `sub` (and `email` for existing accounts) to a local user and organization, and exchange for our own audience-bound access token.
- Better Auth's core `mcp()` plugin covers OAuth 2.1 + CIMD + DCR today; full ID-JAG exchange is documented here as a future extension rather than custom-rolled crypto.

## Verification results

- `npm run typecheck`: passed (`0` errors).
- `npm test`: passed (`6/6`: unauthenticated `401` + `WWW-Authenticate`, `404` route, `/login` + `/consent` pages, cross-user & cross-org KV isolation, CIMD redirect block `301/302/303/307/308` + `304` allow + HTTPS check, and D1 admin vs member role lookup).
- `npm run build`: passed (`cf build` with Vite plugin).
- `work-checker rules`: passed (`0` exceptions, including `No tool input takes a company or user ID`).
- D1 migration `0001_better_auth.sql` (15 tables): applied with `✅` to both **local** and **remote** D1 (`ef9e4186-af63-47d2-819f-d076d8075f90`).
- Live deploy (`npx cf deploy --secrets-file .dev.vars`): passed — `https://learn-mcp-step-04.shakirhussain.workers.dev/mcp` (final Version ID `a8008718-5fa7-45c2-ad88-300b6a260ed6`).
- Live debugging fixes applied:
  1. `/consent` page (`src/auth-pages.ts`): Better Auth 1.7.32 returns `{ redirect: true, url }` from `/api/auth/oauth2/consent` rather than `redirectURI`, so updated redirect handling to `data.url || data.redirectURI`.
  2. `requireMcpAuth` (`src/index.ts`): set `issuer: `${baseUrl}/api/auth`` to match the `issuer` claim Better Auth publishes in `/.well-known/oauth-authorization-server/api/auth` and embeds in issued JWT access tokens (previously `baseUrl` caused valid tokens to be rejected with `401`).
- Live HTTPS probe (`curl`): `GET /` → `404`; `GET /login` → `200`; `GET /.well-known/oauth-protected-resource` → `200`; unauthenticated `POST /mcp` → `401 Unauthorized` with `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-04.shakirhussain.workers.dev/.well-known/oauth-protected-resource/mcp"`.

## Cross-client verification

- **Claude Desktop** (`claude-mcp.png`, `claude.png`): connected via OAuth (`Sign-in required`) to `https://learn-mcp-step-04.shakirhussain.workers.dev/mcp`, signed in and approved access, and saved/verified account notes under the authenticated workspace.
- **ChatGPT Plugins** (`chatgpt-mcp.png`, `chatgpt.png`, `chatgpt1.png`, `chatgpt2.png`): connected via OAuth to the same live `/mcp` URL. Calling `@learn-mcp-step-04 Show me my pricing notes.` fetched the exact Karachi Foods note created in Claude (`80709c75-e6a8-4a5d-8ff0-0f26c72ab4b7`), and `@learn-mcp-step-04 List the members of my company.` returned `Shakir Hussain's Workspace` with role `Admin` verified from D1.

## Reflection

- What I learned: I secured the Stockroom MCP server with OAuth 2.1 using Better Auth (`mcp()`, `cimd()`, `jwt()`, `organization()`) and Cloudflare D1, isolating every user's Workers KV notes under `org:<orgId>:user:<userId>:note:<noteId>`. I learned how `requireMcpAuth` returns RFC 9728 `401` challenges, why roles must be checked fresh in D1 on every request, why CIMD fetchers must block redirects while allowing `304`, and how SSO differs from Enterprise-Managed Authorization.
- What was hard, and how I got past it: Wiring Better Auth 1.7.32 inside Cloudflare Workers required checking the exact `@better-auth/mcp` and `@better-auth/cimd` type definitions, generating the 15-table D1 migration directly from `getAuthTables()`, and increasing Vitest's timeout for cold-starting the full auth bundle inside `workerd`. I also kept `BETTER_AUTH_SECRET` strictly outside chat and committed code via `.dev.vars.example` and `bindings.secret()`.
- What I will learn next on my own: In Step 05 I will connect the server to Neon serverless Postgres for relational business data and normal forms (1NF to 3NF) while keeping D1 strictly for auth data.
