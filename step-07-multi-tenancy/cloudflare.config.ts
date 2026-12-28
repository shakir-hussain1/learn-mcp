import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-07",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-26",
    env: {
      // Cloudflare D1 database (auth data ONLY).
      DB: bindings.d1({
        id: "46be2181-e7d1-4d86-86a0-6e4ef8a5e6c5",
        name: "learn-mcp-step-07-auth",
      }),
      // Workers KV namespace used strictly for tenant-scoped caches (org:<orgId>:settings).
      SETTINGS_CACHE: bindings.kv({
        id: "94b7e90342a34ec09dae0f9ed4d954ed",
      }),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-07.shakirhussain.workers.dev",
      ),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Least-privilege shared-tier connector URL (app_connector, NOBYPASSRLS).
      // Optional enterprise-tier dedicated DB URL or Hyperdrive binding can be
      // added when onboarding an enterprise tenant.
      NEON_URL: bindings.secret(),
    },
  },
});
