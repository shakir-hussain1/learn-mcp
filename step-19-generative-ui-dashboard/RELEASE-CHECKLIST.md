# Release & Rollback Checklist (`step-18-deploy-and-test`)

## Pre-Release Gate (Staging)
1. [ ] All CI checks pass (`scripts/check-architecture.sh`, `npm run typecheck`, `npm test`).
2. [ ] Staging deployed (`npm run deploy:staging`) and `npm run db:verify-rls` passes on staging branch.
3. [ ] `npm run evals` passes against staging with no drop in pass rate.
4. [ ] `npm run verify:oracle` and `TEST-PLAN.md` browser check rerun on staging; `VERIFICATION.md` updated for the release commit.
5. [ ] `REVIEW.md` checklist completed with 0 unresolved **Blocking** findings; `CHANGELOG.md` updated.

## Production Deploy & Gradual Rollout
1. Build once: `npm run build:production` (`cf build --mode production`).
2. Deploy prebuilt bundle: `npx cf deploy --prebuilt --mode production --secrets-file <prod-secrets>`.
3. Smoke-check live `/mcp`: confirm `GET /login` -> `200`, `POST /mcp` (unauth) -> `401`, and run one read call (`list_orders`) in Claude & ChatGPT.

## Post-Release Monitoring
- Tail live structured logs: `npx cf observability tail --worker learn-mcp-step-18`
- Query telemetry & error rates: `npx cf o11y telemetry query --worker learn-mcp-step-18`

## Rollback Procedure (One-Step)
1. List deployed versions: `npx cf versions list --worker learn-mcp-step-18`
2. Roll back immediately to previous healthy version ID:
   ```powershell
   npx cf rollback --worker learn-mcp-step-18 --version-id <PREVIOUS_VERSION_ID>
   ```
3. Verify `list_orders` succeeds and error rate returns to baseline, then record the incident in `NOTES.md`.
