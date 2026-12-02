import { expect, test as setup } from "@playwright/test";

import { createExampleApp, payFirstDollar, playYear, wakeApi } from "./helpers";
import { PLAYED_YEAR } from "./year";

// Founder metrics, Where money goes and the playground all read a played year. One is played here for all of them.
setup("an example app with one plain year played and read from Stripe", async ({ page, request }) => {
  setup.setTimeout(10 * 60_000);
  await wakeApi(request);
  await createExampleApp(page);
  await payFirstDollar(page, "Priya Test");
  await page.goto("/time-machine");
  await playYear(page);
  expect((await page.request.post("/api/ingest", { timeout: 120_000 })).ok()).toBe(true);
  await page.context().storageState({ path: PLAYED_YEAR });
});
