import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-12",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-28",
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
    },
    triggers: [
      triggers.queue({
        name: "learn-mcp-step-12-order-imports",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 3,
        deadLetterQueue: "learn-mcp-step-12-order-imports-dlq",
      }),
      triggers.queue({
        name: "learn-mcp-step-12-order-imports-dlq",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 1,
      }),
    ],
    env: {
      // Cloudflare D1 database (auth data ONLY).
      DB: bindings.d1({
        id: "68b299b7-a3d0-4d0f-8a7d-c21701bf20f4",
        name: "learn-mcp-step-12-auth",
      }),
      // Workers KV namespace used strictly for tenant-scoped caches.
      SETTINGS_CACHE: bindings.kv({
        id: "e5aacc22badf40d3b371f7b605ca2b26",
      }),
      // Per-user strongly consistent draft order & write rate-limit state.
      USER_STATE: bindings.durableObject({
        worker: "learn-mcp-step-12",
        exportName: "UserState",
      }),
      // Background bulk order import queue.
      ORDER_IMPORTS: bindings.queue({
        name: "learn-mcp-step-12-order-imports",
      }),
      // Cloudflare Workers AI binding for @cf/baai/bge-m3 (1,024-dim embeddings).
      AI: bindings.ai(),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-12.shakirhussain.workers.dev",
      ),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Least-privilege shared-tier connector URL (app_connector, NOBYPASSRLS).
      NEON_URL: bindings.secret(),
    },
  },
});
