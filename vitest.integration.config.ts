import { defineConfig } from "vitest/config";

// Integration tests drive a real Chromium against the local fixture site.
// One file at a time keeps memory use low on an 8 GB machine.
export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 180_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
