# Release Review Rules (`REVIEW.md`)

Every production release must be reviewed against these rules before approval. Findings are marked **Blocking**, **Important**, or **Minor**. No release ships with an unresolved **Blocking** finding.

1. **Plan Adherence (Blocking):** Changes match `plan.md` with no unapproved scope expansion or shared resources across staging and production.
2. **Tenant Isolation, Permissions & Secrets (Blocking):**
   - `resolveTenantContext` resolves `orgId` from verified token + D1 on every call.
   - `npm run db:verify-rls` passes (`NOBYPASSRLS`, no `TRUNCATE`, fail-closed).
   - No secrets in git, logs, or tool outputs; `NEON_OWNER_URL` is not uploaded to Workers.
3. **Architecture Rules (Blocking):** `scripts/check-architecture.sh` passes with 0 violations (`src/db.ts` transaction boundary, no `orgId`/`userId` in tool input schemas, isolated `widgets/`).
4. **Tool Schemas, Descriptions & Annotations (Important):**
   - Zod 4 input/output schemas validate lengths, ranges, and formats.
   - `readOnlyHint` / `destructiveHint` / `idempotentHint` annotations match tool behavior (`cancel_order` requires sealed confirmation).
5. **Verification Evidence (Blocking):** `VERIFICATION.md` matches the commit being released, with `npm test`, `npm run verify:oracle`, and cross-client checks (`TEST-PLAN.md`) passing.
