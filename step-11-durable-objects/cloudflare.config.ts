import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-11",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-28",
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      // Cloudflare D1 database (auth data ONLY).
      DB: bindings.d1({
        id: "8b9b84db-ac7e-4538-82cf-267f5731118f",
        name: "learn-mcp-step-11-auth",
      }),
      // Workers KV namespace used strictly for tenant-scoped caches.
      SETTINGS_CACHE: bindings.kv({
        id: "e8bcc9c3f4a14199b789a5153d586996",
      }),
      // Per-user strongly consistent draft order & write rate-limit state.
      USER_STATE: bindings.durableObject({
        worker: "learn-mcp-step-11",
        exportName: "UserState",
      }),
      // Cloudflare Workers AI binding for @cf/baai/bge-m3 (1,024-dim embeddings).
      AI: bindings.ai(),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-11.shakirhussain.workers.dev",
      ),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Least-privilege shared-tier connector URL (app_connector, NOBYPASSRLS).
      NEON_URL: bindings.secret(),
    },
  },
});
