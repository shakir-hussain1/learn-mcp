import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-20",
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
      CompanyBilling: exports.durableObject({ storage: "sqlite" }),
      GenerateSalesReportWorkflow: exports.workflow({
        name: "learn-mcp-step-20-sales-report",
      }),
    },
    triggers: [
      triggers.queue({
        name: "learn-mcp-step-20-events",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 3,
        deadLetterQueue: "learn-mcp-step-20-events-dlq",
      }),
      triggers.queue({
        name: "learn-mcp-step-20-events-dlq",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 1,
      }),
    ],
    env: {
      DB: bindings.d1({
        id: "a8f55cce-ca11-43c5-b784-1d7f621d8fb5",
        name: "learn-mcp-step-20-auth",
      }),
      SETTINGS_CACHE: bindings.kv({
        id: "ecb8ce0d9a5048f0b25187ef9f67cad7",
      }),
      USER_STATE: bindings.durableObject({
        worker: "learn-mcp-step-20",
        exportName: "UserState",
      }),
      COMPANY_EVENTS: bindings.durableObject({
        worker: "learn-mcp-step-20",
        exportName: "CompanyEvents",
      }),
      COMPANY_BILLING: bindings.durableObject({
        worker: "learn-mcp-step-20",
        exportName: "CompanyBilling",
      }),
      EVENT_QUEUE: bindings.queue({
        name: "learn-mcp-step-20-events",
      }),
      GENERATE_SALES_REPORT: bindings.workflow({
        name: "learn-mcp-step-20-sales-report",
        worker: "learn-mcp-step-20",
        exportName: "GenerateSalesReportWorkflow",
      }),
      AI: bindings.ai(),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-20.shakirhussain1.workers.dev",
      ),
      SALES_THRESHOLD_PKR: bindings.text("50000"),
      // Set to "chatgpt_directory" for OpenAI Plugin Directory listing (hides plans/upgrade links).
      CLIENT_LISTING_MODE: bindings.text("standard"),
      BETTER_AUTH_SECRET: bindings.secret(),
      NEON_URL: bindings.secret(),
      REQUEST_STATE_SECRET: bindings.secret(),
      STRIPE_SECRET_KEY: bindings.secret(),
      STRIPE_WEBHOOK_SECRET: bindings.secret(),
    },
  },
});
