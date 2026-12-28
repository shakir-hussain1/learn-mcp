import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-10",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-28",
    env: {
      // Cloudflare D1 database (auth data ONLY).
      DB: bindings.d1({
        id: "b912275b-c355-4704-a4eb-78365a0c8b22",
        name: "learn-mcp-step-10-auth",
      }),
      // Workers KV namespace used strictly for tenant-scoped caches.
      SETTINGS_CACHE: bindings.kv({
        id: "992ae563a81f47a5966d979b10873e51",
      }),
      // Cloudflare Workers AI binding for @cf/baai/bge-m3 (1,024-dim embeddings).
      AI: bindings.ai(),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-10.shakirhussain.workers.dev",
      ),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Least-privilege shared-tier connector URL (app_connector, NOBYPASSRLS).
      NEON_URL: bindings.secret(),
    },
  },
});
