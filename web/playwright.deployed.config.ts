import { defineConfig } from "@playwright/test";

// One visitor's journey on the public link: `npm run walk`. Set WEB_URL=http://localhost:3000 to walk `make dev`.
const web = process.env.WEB_URL ?? "https://money-map-two-zeta.vercel.app";
// The free Render API sleeps when idle. The web app forwards this, so one address wakes both.
process.env.API_HEALTH_URL ??= `${web}/api/health`;

export default defineConfig({
  testDir: "./e2e/deployed",
  testMatch: "**/*.walk.ts",
  timeout: 25 * 60_000,
  retries: 0,
  reporter: [["list"]],
  outputDir: "./e2e/results/deployed",
  use: { baseURL: web, screenshot: "only-on-failure", trace: "retain-on-failure" },
});
