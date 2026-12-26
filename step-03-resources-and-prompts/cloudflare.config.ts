import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "learn-mcp-step-03",
    entrypoint,
    // Today's date in UTC (Karachi is ahead of UTC, so always use UTC).
    // Node.js compatibility is enabled by default for dates from 2026-08-04,
    // so no extra compatibility flag is needed.
    compatibilityDate: "2026-12-25",
    env: {
      // Workers KV namespace created with:
      // npx cf kv namespaces create --title learn-mcp-step-03-notes
      NOTES: bindings.kv({
        id: "74d27703369b42e282264d3c5fed28b5",
      }),
    },
  },
});
