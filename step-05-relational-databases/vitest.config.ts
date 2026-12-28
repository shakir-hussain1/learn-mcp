import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  ssr: {
    noExternal: ["pg"],
  },
  test: {
    testTimeout: 20000,
    hookTimeout: 20000,
    server: {
      deps: {
        inline: ["pg"],
      },
    },
  },
  plugins: [
    cloudflareTest({
      config: true,
      miniflare: {
        bindings: {
          BETTER_AUTH_SECRET: "test-only-secret-not-used-in-production-123456",
          BETTER_AUTH_URL: "https://learn-mcp-step-05.shakirhussain.workers.dev",
          NEON_URL: "postgresql://test:test@localhost:5432/test?sslmode=disable",
        },
      },
    }),
  ],
});
