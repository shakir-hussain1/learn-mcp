import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

type DeployMode = "development" | "staging" | "production";

function resolveMode(rawMode?: string): DeployMode {
  if (rawMode === "staging") return "staging";
  if (rawMode === "development" || rawMode === "test") return "development";
  return "production";
}

export default defineConfig(({ mode }) => {
  const envMode = resolveMode(mode);

  const workerName =
    envMode === "staging"
      ? "learn-mcp-step-18-staging"
      : envMode === "development"
        ? "learn-mcp-step-18-dev"
        : "learn-mcp-step-18";

  const authBaseUrl =
    envMode === "staging"
      ? "https://learn-mcp-step-18-staging.shakirhussain1.workers.dev"
      : envMode === "development"
        ? "http://localhost:8787"
        : "https://learn-mcp-step-18.shakirhussain1.workers.dev";

  const d1Config =
    envMode === "staging"
      ? { id: "d74d21c2-c62f-45eb-b742-98ef4dbb0012", name: "learn-mcp-step-18-staging-auth" }
      : { id: "d74d21c2-c62f-45eb-b742-98ef4dbb0012", name: "learn-mcp-step-18-auth" };

  const kvId =
    envMode === "staging"
      ? "70eba589e3a749e9a11b63c2ec275336"
      : "70eba589e3a749e9a11b63c2ec275336";

  const eventQueueName = `${workerName}-events`;
  const eventDlqName = `${workerName}-events-dlq`;
  const workflowName = `${workerName}-sales-report`;

  return {
    worker: {
      name: workerName,
      entrypoint,
      // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
      // Node.js compatibility is enabled by default for dates from 2026-08-04.
      compatibilityDate: "2026-12-30",
      observability: {
        enabled: true,
      },
      // Optional custom domain when a Cloudflare zone is attached:
      // domains: envMode === "production" ? ["mcp.yourdomain.com"] : undefined,
      exports: {
        UserState: exports.durableObject({ storage: "sqlite" }),
        CompanyEvents: exports.durableObject({ storage: "sqlite" }),
        GenerateSalesReportWorkflow: exports.workflow({
          name: workflowName,
        }),
      },
      triggers: [
        triggers.queue({
          name: eventQueueName,
          maxBatchSize: 10,
          maxBatchTimeout: 5,
          maxRetries: 3,
          deadLetterQueue: eventDlqName,
        }),
        triggers.queue({
          name: eventDlqName,
          maxBatchSize: 10,
          maxBatchTimeout: 5,
          maxRetries: 1,
        }),
      ],
      env: {
        // Cloudflare D1 database (auth data ONLY) isolated per environment.
        DB: bindings.d1(d1Config),
        // Workers KV namespace used strictly for tenant-scoped caches.
        SETTINGS_CACHE: bindings.kv({ id: kvId }),
        // Per-user strongly consistent draft order & rate-limit state.
        USER_STATE: bindings.durableObject({
          worker: workerName,
          exportName: "UserState",
        }),
        // Per-company event subscriptions, deduplication & monthly threshold state.
        COMPANY_EVENTS: bindings.durableObject({
          worker: workerName,
          exportName: "CompanyEvents",
        }),
        // Transactional outbox -> Queue for non-blocking event delivery.
        EVENT_QUEUE: bindings.queue({
          name: eventQueueName,
        }),
        // Durable year-end sales report Workflow (engine behind MCP Tasks).
        GENERATE_SALES_REPORT: bindings.workflow({
          name: workflowName,
          worker: workerName,
          exportName: "GenerateSalesReportWorkflow",
        }),
        // Cloudflare Workers AI binding for @cf/baai/bge-m3 (1,024-dim embeddings).
        AI: bindings.ai(),
        BETTER_AUTH_URL: bindings.text(authBaseUrl),
        // Default monthly sales threshold in PKR for sales.threshold_reached events.
        SALES_THRESHOLD_PKR: bindings.text("50000"),
        BETTER_AUTH_SECRET: bindings.secret(),
        // Least-privilege shared-tier connector URL (app_connector, NOBYPASSRLS).
        NEON_URL: bindings.secret(),
        // 32+ byte HMAC key used to seal stateless confirmation requestState / tokens.
        REQUEST_STATE_SECRET: bindings.secret(),
      },
    },
  };
});
