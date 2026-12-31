# Architecture & Enforcement Boundaries (`step-17-testing-and-observability`)

Because coding agents author most changes, these structural boundaries are enforced automatically in CI by `scripts/check-architecture.sh`:

1. **Database & Tenant Transaction Boundary (`Rule 1`):**
   - Only `src/db.ts` (and offline `scripts/*.mjs`) may import `"pg"` or call `set_config('app.tenant_id', ...)`.
   - Tools, resources, Workflows, and queue consumers must always use `forTenant(env, ctx, ...)`.
2. **Tenant Naming Boundary (`Rule 2`):**
   - KV keys and Durable Object names may only be constructed inside `src/tenant.ts` (`tenantKey`, `tenantObjectName`).
   - Direct `idFromName(...)` calls outside `src/tenant.ts`, `src/user-state.ts`, and `src/events.ts` are forbidden.
3. **No Tenant IDs in Tool Input Schemas (`Rule 3`):**
   - Tool input schemas in `src/schemas.ts` must never accept `orgId` or `userId` from the model/client; identity comes strictly from verified OAuth claims + D1 membership.
4. **Widget Isolation (`Rule 4`):**
   - Files in `widgets/` must never import from `src/` server modules or use `dangerouslySetInnerHTML`.
5. **Secret Hygiene (`Rule 5`):**
   - No `NEON_OWNER_URL` references inside `src/` runtime Worker code (owner URL is restricted to `scripts/`).
