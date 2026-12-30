import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-19",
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
        name: "learn-mcp-step-19-sales-report",
      }),
    },
    triggers: [
      triggers.queue({
        name: "learn-mcp-step-19-events",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 3,
        deadLetterQueue: "learn-mcp-step-19-events-dlq",
      }),
      triggers.queue({
        name: "learn-mcp-step-19-events-dlq",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 1,
      }),
    ],
    env: {
      DB: bindings.d1({
        id: "0208f0dc-8e47-4dcb-99de-4a2c28338dae",
        name: "learn-mcp-step-19-db",
      }),
      SETTINGS_CACHE: bindings.kv({
        id: "dab22f5339934706aa4c73f113ef1da4",
      }),
      USER_STATE: bindings.durableObject({
        worker: "learn-mcp-step-19",
        exportName: "UserState",
      }),
      COMPANY_EVENTS: bindings.durableObject({
        worker: "learn-mcp-step-19",
        exportName: "CompanyEvents",
      }),
      EVENT_QUEUE: bindings.queue({
        name: "learn-mcp-step-19-events",
      }),
      GENERATE_SALES_REPORT: bindings.workflow({
        name: "learn-mcp-step-19-sales-report",
        worker: "learn-mcp-step-19",
        exportName: "GenerateSalesReportWorkflow",
      }),
      AI: bindings.ai(),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-19.shakirhussain1.workers.dev",
      ),
      SALES_THRESHOLD_PKR: bindings.text("50000"),
      BETTER_AUTH_SECRET: bindings.secret(),
      NEON_URL: bindings.secret(),
      REQUEST_STATE_SECRET: bindings.secret(),
    },
  },
});
