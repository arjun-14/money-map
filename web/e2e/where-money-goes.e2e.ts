import { expect, test, type Page } from "@playwright/test";

import { payersOf, sessionOf, stripeList, usd, wakeApi } from "./helpers";

// Real sandbox. The expected numbers come from this visitor's invoices and balance transactions (read with the
// Stripe CLI), not from the app. The setup project plays the year.
test.setTimeout(3 * 60_000);

type Invoice = { amount_paid: number; created: number };
type Charge = { status: string; amount: number; balance_transaction: { fee: number; net: number } };

const monthOf = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 7);

/**
 * One month of one visitor's money. An invoice is dated on the sandbox clock; its balance transaction is not. In a
 * plain year every charge of a customer is the same price, so each of their invoices costs the same fee.
 */
function stripeMonth(customers: string[], month: string) {
  const total = { charges: 0, fees: 0, count: 0 };
  for (const customer of customers) {
    const charges = stripeList<Charge>("charges", "list", "--customer", customer, "--expand", "data.balance_transaction")
      .filter((c) => c.status === "succeeded");
    const fees = new Set(charges.map((c) => c.balance_transaction.fee));
    expect(fees.size, "every charge of a customer has the same fee").toBe(1);
    for (const invoice of stripeList<Invoice>("invoices", "list", "--customer", customer)) {
      if (monthOf(invoice.created) !== month || invoice.amount_paid === 0) continue;
      total.charges += invoice.amount_paid;
      total.fees += [...fees][0];
      total.count += 1;
    }
  }
  return total;
}

test.beforeAll(async ({ request }) => wakeApi(request));

/** Clicks Refresh and waits until the API has re-read Stripe and the screen has loaded the new numbers. */
async function refresh(page: Page) {
  const ingested = page.waitForResponse((r) => r.url().includes("/api/ingest") && r.request().method() === "POST", { timeout: 120_000 });
  const reloaded = page.waitForResponse((r) => /\/api\/flow\?month=/.test(r.url()), { timeout: 120_000 });
  await page.getByRole("button", { name: "Refresh from Stripe" }).click();
  expect((await ingested).ok()).toBe(true);
  await reloaded;
  await expect(page.getByRole("button", { name: "Refresh from Stripe" })).toBeEnabled();
}

test("every step matches Stripe's balance transactions to the cent, and each one opens its transactions", async ({ page }) => {
  await page.goto("/where-money-goes");
  await expect(page.getByTestId("sankey")).toBeVisible(); // the first load is done; what follows is the refresh
  await refresh(page);

  const month = await page.getByLabel("Month").inputValue();
  const stripe = stripeMonth(payersOf(await sessionOf(page.context())), month);
  expect(stripe.count).toBeGreaterThan(0);
  const expected = {
    charges: { amount: stripe.charges, count: stripe.count },
    fees: { amount: -stripe.fees, count: stripe.count },
    // A plain year has no refunds or disputes, and a visitor's screen has no payouts: those belong to the account.
    refunds: { amount: 0, count: 0 },
    disputes: { amount: 0, count: 0 },
    payouts: { amount: 0, count: 0 },
  };
  const net = stripe.charges - stripe.fees;

  // The screen's own numbers.
  for (const [step, want] of Object.entries(expected)) {
    const row = page.locator(`[data-testid="step"][data-step="${step}"]`);
    if (want.count === 0) {
      await expect(row).toHaveCount(0); // a step with nothing in it is not shown
      continue;
    }
    await expect(row.getByTestId("step-amount")).toHaveText(usd(want.amount));

    // Clicking opens the transactions behind it, and they add up to the same amount.
    await row.getByRole("button", { name: /^View / }).click();
    const detail = row.getByTestId("step-detail");
    await expect(detail).toBeVisible();
    // Eight at a time: walk every page, and the rows seen add up to the step's amount.
    await expect(detail.getByTestId("step-total")).toHaveText(usd(want.amount));
    const cents: number[] = [];
    for (;;) {
      expect(await detail.getByTestId("transaction").count()).toBeLessThanOrEqual(8);
      const shown = await detail.getByTestId("transaction").locator("span.font-mono:last-child").allTextContents();
      cents.push(...shown.map((t) => Math.round(parseFloat(t.replace("−", "-").replace(/[$,]/g, "")) * 100)));
      const next = detail.getByRole("button", { name: "Next" });
      if ((await next.count()) === 0 || (await next.isDisabled())) break;
      await next.click();
    }
    expect(cents.length).toBe(want.count);
    expect(cents.reduce((a, b) => a + b, 0)).toBe(want.amount);
    await row.getByRole("button", { name: /^Hide / }).click();
    await expect(detail).toHaveCount(0);
  }

  await expect(page.getByText("do not add up")).toHaveCount(0); // the screen only warns when its own totals disagree
  // Nothing is paid out of a visitor's app, so all that was kept is still in the balance.
  await expect(page.locator('[data-testid="step"][data-step="balance"]').getByTestId("step-amount")).toHaveText(usd(net));
});

test("the money flow chart and the month picker work, in light and dark mode", async ({ page }) => {
  await page.goto("/where-money-goes");
  await expect(page.getByTestId("sankey")).toBeVisible();
  await expect(page.getByRole("link", { name: "Where money goes" })).toHaveAttribute("aria-current", "page");

  // Another month shows its own numbers, and an unknown one is not offered.
  const options = await page.getByLabel("Month").locator("option").allTextContents();
  if (options.length > 1) {
    // One monthly customer pays the same every month, so it is the month's name that tells them apart.
    await page.getByLabel("Month").selectOption({ index: options.length - 1 });
    await expect(page.getByText(`Where the money goes · ${options[options.length - 1].split(" ")[0]}`)).toBeVisible();
  }

  await page.getByRole("button", { name: "Toggle light and dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByTestId("sankey")).toBeVisible();
  await page.screenshot({ path: "e2e/results/where-money-goes-dark.png", fullPage: true });
});

test("before a year has been played the page says so and points to the time machine", async ({ page }) => {
  await page.route("**/api/flow/months", (route) => route.fulfill({ contentType: "application/json", body: '{"months":[]}' }));
  await page.goto("/where-money-goes");

  await expect(page.getByTestId("no-flow")).toContainText("Play the time machine first");
  await expect(page.getByTestId("no-flow").getByRole("link", { name: "time machine" })).toHaveAttribute("href", "/time-machine");
  await expect(page.getByTestId("sankey")).toHaveCount(0);
});

test("when the API cannot be read, the page says so and offers a retry instead of claiming no money moved", async ({ page }) => {
  await page.route("**/api/flow/months", (route) => route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"Not Found"}' }));
  await page.goto("/where-money-goes");

  const message = page.locator("p[role=alert]"); // Next adds its own alert for route changes
  await expect(message).toHaveText("Not Found");
  await expect(page.getByTestId("no-flow")).toHaveCount(0);

  await page.unroute("**/api/flow/months");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("sankey")).toBeVisible();
  await expect(message).toHaveCount(0);
});
