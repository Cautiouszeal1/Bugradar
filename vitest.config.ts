import { defineConfig } from "vitest/config";

// Unit tests: fast, no browser, no network, no database.
export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
  },
});
