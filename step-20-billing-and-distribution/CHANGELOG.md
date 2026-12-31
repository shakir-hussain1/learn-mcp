# Changelog (`step-18-deploy-and-test`)

## [1.0.0] - 2026-12-30
- Added `--mode` environment separation (`development`, `staging`, `production`) in `cloudflare.config.ts`.
- Added GitHub Actions CI/CD workflow (`.github/workflows/step-18-cd.yml`) with staging eval gate and manual production approval using `cf build` + `cf deploy --prebuilt`.
- Added `plan.md`, `REVIEW.md`, `TEST-PLAN.md`, and `RELEASE-CHECKLIST.md` with one-step `cf rollback` procedure.
