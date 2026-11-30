import { defineConfig } from "@playwright/test";

// Expects `make dev` (API, webhook listener, web) to be running.
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 90_000,
  retries: 0,
  reporter: [["list"]],
  outputDir: "./e2e/results",
  use: {
    baseURL: process.env.WEB_URL ?? "http://localhost:3000",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
