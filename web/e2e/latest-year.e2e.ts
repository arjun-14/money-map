import { expect, test, type Page } from "@playwright/test";

import { addCustomer, createExampleApp, payFirstDollar, payWithTestCard, playYear } from "./helpers";

// Two years played back to back on one app, against the real sandbox: only the second shows anywhere.
// Refreshing runs `dbt build`, tests included, so an ok answer means the models held up after that year.

// A click that finds nothing fails in seconds, not when the whole test runs out of time.
test.use({ actionTimeout: 30_000 });

/** Once someone has paid, both plan buttons read "Pay again"; monthly comes first. */
async function payAgain(page: Page, name: string) {
  await page.goto("/pricing");
  await page.getByRole("button", { name: "Pay again (new test customer)" }).first().click();
  await payWithTestCard(page, name);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`${name} just subscribed`, { timeout: 30_000 });
}

async function refresh(page: Page) {
  const res = await page.request.post("/api/ingest", { timeout: 180_000 });
  expect(res.ok(), await res.text()).toBe(true);
}

async function chargesShown(page: Page): Promise<number> {
  const { months } = await (await page.request.get("/api/flow/months")).json();
  let count = 0;
  for (const month of months as string[]) count += (await (await page.request.get(`/api/flow?month=${month}`)).json()).counts.charges;
  return count;
}

async function everyPageIsEmpty(page: Page) {
  for (const [path, id] of [["/where-money-goes", "no-flow"], ["/metrics", "no-metrics"]]) {
    await page.goto(path);
    await expect(page.getByTestId(id)).toContainText("Play the time machine first");
  }
}

async function playWith(page: Page, added: string) {
  await page.goto("/time-machine");
  await addCustomer(page, added, "Monthly", 5);
  await playYear(page);
  await refresh(page);
}

async function onlyThisYear(page: Page, payer: string, added: string) {
  // The first customer pays in all 12 periods, the one who joins in period 5 (counting from 0) in 7.
  expect(await chargesShown(page)).toBe(12 + 7);
  await page.goto("/where-money-goes");
  await expect(page.getByTestId("sankey")).toBeVisible();
  await page.goto("/metrics");
  await expect(page.getByTestId("mrr-chart")).toBeVisible();
  const metrics = await (await page.request.get("/api/metrics")).json();
  expect(metrics.customers).toBe(2);
  expect((metrics.months as { charged: number }[]).reduce((sum, m) => sum + m.charged, 0)).toBe(171_00); // 19 charges of $9
  // No money screen lists customers by name, so who is in the year is read from the year itself.
  const { lanes } = await (await page.request.get("/api/time-machine/runs/latest")).json();
  expect((lanes as { name: string }[]).map((l) => l.name).sort()).toEqual([payer, added].sort());
}

test("after a second year, every page shows only that year", async ({ page }) => {
  test.setTimeout(20 * 60_000);
  await createExampleApp(page);

  await payFirstDollar(page, "Alba Owner");
  await everyPageIsEmpty(page); // paid, nothing played
  await playWith(page, "Alpha Diner");
  await onlyThisYear(page, "Alba Owner", "Alpha Diner");

  await payAgain(page, "Bruno Owner");
  await everyPageIsEmpty(page); // at once, with nothing read from Stripe again
  await playWith(page, "Bravo Cafe");
  await onlyThisYear(page, "Bruno Owner", "Bravo Cafe");
});
