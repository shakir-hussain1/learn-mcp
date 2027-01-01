import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  ssr: {
    noExternal: ["pg"],
  },
  test: {
    testTimeout: 20000,
    hookTimeout: 20000,
  },
  plugins: [
    cloudflareTest({
      config: true,
      remoteBindings: false,
      miniflare: {
        bindings: {
          BETTER_AUTH_SECRET: "test-only-secret-not-used-in-production-123456",
          BETTER_AUTH_URL: "https://learn-mcp-step-14.shakirhussain1.workers.dev",
          NEON_URL: "postgresql://test:test@localhost:5432/test?sslmode=disable",
          EMBED_MODE: "test",
        },
      },
    }),
  ],
});
