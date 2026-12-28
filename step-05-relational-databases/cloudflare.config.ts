import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-05",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04.
    compatibilityDate: "2026-12-26",
    env: {
      // Cloudflare D1 database (auth data ONLY) created with:
      // npx cf d1 create --name learn-mcp-step-05-auth
      DB: bindings.d1({
        id: "50b4d904-bdc3-4701-b0b5-5190a65daf38",
        name: "learn-mcp-step-05-auth",
      }),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-05.shakirhussain.workers.dev",
      ),
      // Set via .dev.vars locally and `cf deploy --secrets-file .dev.vars` (or
      // `cf workers secrets update`) in production. Never commit real values.
      BETTER_AUTH_SECRET: bindings.secret(),
      NEON_URL: bindings.secret(),
    },
  },
});
