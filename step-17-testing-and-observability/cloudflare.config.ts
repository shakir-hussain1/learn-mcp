import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-17",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-30",
    observability: {
      enabled: true,
    },
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
      CompanyEvents: exports.durableObject({ storage: "sqlite" }),
      GenerateSalesReportWorkflow: exports.workflow({
        name: "learn-mcp-step-17-sales-report",
      }),
    },
    triggers: [
      triggers.queue({
        name: "learn-mcp-step-17-events",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 3,
        deadLetterQueue: "learn-mcp-step-17-events-dlq",
      }),
      triggers.queue({
        name: "learn-mcp-step-17-events-dlq",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 1,
      }),
    ],
    env: {
      // Cloudflare D1 database (auth data ONLY) for step 17.
      DB: bindings.d1({
        id: "6030f85b-ebb1-44e7-bf73-5879a169782a",
        name: "learn-mcp-step-17-auth",
      }),
      // Workers KV namespace used strictly for tenant-scoped caches.
      SETTINGS_CACHE: bindings.kv({
        id: "ca8f3ac029204832aba44f36ab567b95",
      }),
      // Per-user strongly consistent draft order & rate-limit state.
      USER_STATE: bindings.durableObject({
        worker: "learn-mcp-step-17",
        exportName: "UserState",
      }),
      // Per-company event subscriptions, deduplication & monthly threshold state.
      COMPANY_EVENTS: bindings.durableObject({
        worker: "learn-mcp-step-17",
        exportName: "CompanyEvents",
      }),
      // Transactional outbox -> Queue for non-blocking event delivery.
      EVENT_QUEUE: bindings.queue({
        name: "learn-mcp-step-17-events",
      }),
      // Durable year-end sales report Workflow (engine behind MCP Tasks).
      GENERATE_SALES_REPORT: bindings.workflow({
        name: "learn-mcp-step-17-sales-report",
        worker: "learn-mcp-step-17",
        exportName: "GenerateSalesReportWorkflow",
      }),
      // Cloudflare Workers AI binding for @cf/baai/bge-m3 (1,024-dim embeddings).
      AI: bindings.ai(),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-17.shakirhussain1.workers.dev",
      ),
      // Default monthly sales threshold in PKR for sales.threshold_reached events.
      SALES_THRESHOLD_PKR: bindings.text("50000"),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Least-privilege shared-tier connector URL (app_connector, NOBYPASSRLS).
      NEON_URL: bindings.secret(),
      // 32+ byte HMAC key used to seal stateless confirmation requestState / tokens.
      REQUEST_STATE_SECRET: bindings.secret(),
    },
  },
});
