import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 20000,
    hookTimeout: 20000,
  },
  plugins: [
    cloudflareTest({
      config: true,
      miniflare: {
        bindings: {
          BETTER_AUTH_SECRET: "test-only-secret-not-used-in-production-123456",
          BETTER_AUTH_URL: "https://learn-mcp-step-04.shakirhussain.workers.dev",
        },
      },
    }),
  ],
});
