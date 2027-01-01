import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-21",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-31",
    observability: {
      enabled: true,
    },
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
    },
    triggers: [
      triggers.queue({
        name: "learn-mcp-step-21-stock-imports",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 3,
        deadLetterQueue: "learn-mcp-step-21-stock-imports-dlq",
      }),
      triggers.queue({
        name: "learn-mcp-step-21-stock-imports-dlq",
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 1,
      }),
    ],
    env: {
      // Cloudflare D1 database (auth data ONLY) for Stockroom Inventory.
      DB: bindings.d1({
        id: "66b37320-9ecb-45ed-b101-b97a015d487f",
        name: "learn-mcp-step-21-auth",
      }),
      // Per-user strongly consistent PO draft & write rate-limit state.
      USER_STATE: bindings.durableObject({
        worker: "learn-mcp-step-21",
        exportName: "UserState",
      }),
      // Background bulk stock CSV import queue.
      STOCK_IMPORTS: bindings.queue({
        name: "learn-mcp-step-21-stock-imports",
      }),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-21.shakirhussain1.workers.dev",
      ),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Least-privilege shared-tier connector URL (app_connector, NOBYPASSRLS).
      NEON_URL: bindings.secret(),
      // 32+ byte HMAC key used to seal stateless confirmation requestState / tokens.
      REQUEST_STATE_SECRET: bindings.secret(),
    },
  },
});
