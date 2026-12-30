# Production Deployment Plan (`step-18-deploy-and-test`)

## 1. Environments (`cloudflare.config.ts` `--mode`)
| Mode | Worker Name | D1 Auth DB | KV Namespace | Neon Branch | Auth Base URL |
| --- | --- | --- | --- | --- | --- |
| `development` | `learn-mcp-step-18-dev` | Local Miniflare | Local Miniflare | `step-18-dev` | `http://localhost:8787` |
| `staging` | `learn-mcp-step-18-staging` | `learn-mcp-step-18-staging-auth` | `learn-mcp-step-18-staging-settings` | `step-18-staging` | `https://learn-mcp-step-18-staging.shakirhussain1.workers.dev` |
| `production` | `learn-mcp-step-18` | `learn-mcp-step-18-auth` | `learn-mcp-step-18-settings` | `step-18` | `https://learn-mcp-step-18.shakirhussain1.workers.dev` (or custom domain) |

## 2. Custom Domain
- When a Cloudflare DNS zone is attached, uncomment `domains: envMode === "production" ? ["mcp.yourdomain.com"] : undefined` in `cloudflare.config.ts` and update `BETTER_AUTH_URL` to match so `cf deploy` attaches the route and OAuth `aud`/`iss` match.

## 3. Bindings per Environment
- **Durable Objects:** `UserState` (SQLite) and `CompanyEvents` (SQLite) bound to the mode's `workerName`.
- **Queues:** `${workerName}-events` with DLQ `${workerName}-events-dlq`.
- **Workflow:** `GenerateSalesReportWorkflow` (`${workerName}-sales-report`).
- **Workers AI:** `AI` binding for `@cf/baai/bge-m3`.

## 4. Secrets per Environment
- `BETTER_AUTH_SECRET` (distinct 32+ byte random key per environment)
- `REQUEST_STATE_SECRET` (distinct 32+ byte HMAC key per environment)
- `NEON_URL` (`app_connector`, `NOBYPASSRLS`, pointing to the environment's own Neon branch)
- `NEON_OWNER_URL` stays local / CI migration-only and is **never** uploaded to Workers.

## 5. CI/CD & Release Gate
1. Push / PR runs `scripts/check-architecture.sh`, `npm run typecheck`, and `npm test`.
2. Merge to `main` builds (`cf build --mode staging`) and deploys (`cf deploy --prebuilt --mode staging`), then runs `npm run evals` and `npm run verify:oracle` against staging.
3. Production (`cf build --mode production` -> `cf deploy --prebuilt --mode production`) requires manual GitHub Environment approval and `REVIEW.md` sign-off.
