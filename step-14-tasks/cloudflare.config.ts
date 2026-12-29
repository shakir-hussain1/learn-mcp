import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-14",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-29",
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
      GenerateSalesReportWorkflow: exports.workflow({
        name: "learn-mcp-step-14-sales-report",
      }),
    },
    env: {
      // Cloudflare D1 database (auth data ONLY) on new Cloudflare account.
      DB: bindings.d1({
        id: "ec819425-e6f1-4751-9698-0cfa208790fb",
        name: "learn-mcp-step-14-auth",
      }),
      // Workers KV namespace used strictly for tenant-scoped caches.
      SETTINGS_CACHE: bindings.kv({
        id: "39b800621cf840c18d63414b414f0931",
      }),
      // Per-user strongly consistent draft order & write rate-limit state.
      USER_STATE: bindings.durableObject({
        worker: "learn-mcp-step-14",
        exportName: "UserState",
      }),
      // Durable year-end sales report Workflow (engine behind MCP Tasks).
      GENERATE_SALES_REPORT: bindings.workflow({
        name: "learn-mcp-step-14-sales-report",
        worker: "learn-mcp-step-14",
        exportName: "GenerateSalesReportWorkflow",
      }),
      // Cloudflare Workers AI binding for @cf/baai/bge-m3 (1,024-dim embeddings).
      AI: bindings.ai(),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-14.shakirhussain1.workers.dev",
      ),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Least-privilege shared-tier connector URL (app_connector, NOBYPASSRLS).
      NEON_URL: bindings.secret(),
    },
  },
});
