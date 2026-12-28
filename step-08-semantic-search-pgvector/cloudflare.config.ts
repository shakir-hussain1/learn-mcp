import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-08",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-27",
    env: {
      // Cloudflare D1 database (auth data ONLY).
      DB: bindings.d1({
        id: "d56e3d8e-d478-4330-be51-731e22480475",
        name: "learn-mcp-step-08-auth",
      }),
      // Workers KV namespace used strictly for tenant-scoped caches.
      SETTINGS_CACHE: bindings.kv({
        id: "a10f4980a9b44f9ba1b3be1b2f106c53",
      }),
      // Cloudflare Workers AI binding for @cf/baai/bge-m3 (1,024-dim embeddings).
      AI: bindings.ai(),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-08.shakirhussain.workers.dev",
      ),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Least-privilege shared-tier connector URL (app_connector, NOBYPASSRLS).
      NEON_URL: bindings.secret(),
    },
  },
});
