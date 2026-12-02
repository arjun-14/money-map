import { defineConfig } from "@playwright/test";

import { PLAYED_YEAR } from "./e2e/year";

// These read a played year, so they share the browser the setup project leaves behind.
const ledgerScreens = /(metrics|playground|where-money-goes)\.e2e\.ts/;

// Expects `make dev` (API, webhook listener, web) to be running.
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  retries: 0,
  reporter: [["list"]],
  outputDir: "./e2e/results",
  use: {
    baseURL: process.env.WEB_URL ?? "http://localhost:3000",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "setup", testMatch: "**/*.setup.ts" },
    { name: "app", testMatch: "**/*.e2e.ts", testIgnore: ledgerScreens },
    { name: "played-year", testMatch: ledgerScreens, dependencies: ["setup"], use: { storageState: PLAYED_YEAR } },
  ],
});
