import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-04",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04,
    // so no extra compatibility flag is needed.
    compatibilityDate: "2026-12-26",
    env: {
      // Workers KV namespace created with:
      // npx cf kv namespaces create --title learn-mcp-step-04-notes
      NOTES: bindings.kv({
        id: "e37d3f656e8c4b118ab5daf449c5468c",
      }),
      // Cloudflare D1 database (auth data ONLY) created with:
      // npx cf d1 create --name learn-mcp-step-04-auth
      DB: bindings.d1({
        id: "ef9e4186-af63-47d2-819f-d076d8075f90",
        name: "learn-mcp-step-04-auth",
      }),
      BETTER_AUTH_URL: bindings.text(
        "https://learn-mcp-step-04.shakirhussain.workers.dev",
      ),
      // Set in your own terminal before deploying:
      // npx cf workers secrets update BETTER_AUTH_SECRET
      BETTER_AUTH_SECRET: bindings.secret(),
    },
  },
});
