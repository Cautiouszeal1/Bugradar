import { defineConfig, devices } from "@playwright/test";

// End-to-end tests against a running BugRadar (web app + Supabase + worker).
// See docs/TESTING.md. Nothing here runs against third-party websites.
export default defineConfig({
  testDir: ".",
  timeout: 300_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
});
