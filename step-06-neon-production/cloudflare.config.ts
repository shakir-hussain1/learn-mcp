import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-06",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-26",
    env: {
      // Cloudflare D1 database (auth data ONLY) created with:
      // npx cf d1 create --name learn-mcp-step-06-auth
      DB: bindings.d1({
        id: "8941cd1e-4a5f-4e14-a80d-98a70b2b4582",
        name: "learn-mcp-step-06-auth",
      }),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-06.shakirhussain.workers.dev",
      ),
      // Set via .dev.vars locally and `cf deploy --secrets-file .dev.vars`
      // (or `cf workers secrets update`) in production. Never commit real values.
      BETTER_AUTH_SECRET: bindings.secret(),
      // Least-privilege connector role URL (app_connector, NOBYPASSRLS).
      // Once you create the Hyperdrive config (with query caching disabled),
      // uncomment HYPERDRIVE below and pass its ID:
      // HYPERDRIVE: bindings.hyperdrive({ id: "REPLACE_WITH_HYPERDRIVE_ID" }),
      NEON_URL: bindings.secret(),
    },
  },
});
