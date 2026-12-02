import { expect, test, type Page } from "@playwright/test";

import { createExampleApp, firstClocksOf, onClock, payFirstDollar, playYear, sessionOf, stripeList, usd, wakeApi } from "./helpers";

// Real sandbox: a year is 11 real advances of the first customer's test clock, so allow minutes. The rules behind
// the screen (events, resuming, replaying) are covered by pytest and vitest; these check what only Stripe can show.
test.setTimeout(10 * 60_000);

test.beforeAll(async ({ request }) => wakeApi(request));

const cells = (page: Page) => page.getByRole("group", { name: /, 12 billing periods$/ }).getByRole("button");

type Charge = { status: string; amount: number; balance_transaction: { fee: number; net: number } };

/** What Stripe holds for this visitor's paying customer: their clock, invoices and successful charges. */
function stripeYear(session: string) {
  const [clock, ...others] = firstClocksOf(session);
  expect(others).toEqual([]);
  const { customers, subscriptions, invoices } = onClock(clock.id);
  const charges = stripeList<Charge>("charges", "list", "--customer", customers[0].id, "--expand", "data.balance_transaction")
    .filter((c) => c.status === "succeeded");
  return { clock, customers, subscriptions, invoices: invoices.sort((a, b) => a.created - b.created), charges };
}

async function expectTotalsToMatch(page: Page, charges: Charge[]) {
  const charged = charges.reduce((s, c) => s + c.amount, 0);
  const fees = charges.reduce((s, c) => s + c.balance_transaction.fee, 0);
  await expect(page.getByTestId("total-charged")).toHaveText(usd(charged));
  await expect(page.getByTestId("total-fees")).toHaveText(fees ? usd(-fees) : "−$0.00");
  await expect(page.getByTestId("total-keep")).toHaveText(usd(charged - fees));
}

const dayOf = (unix: number) => new Date(unix * 1000).getUTCDate();

test("a monthly first customer: nothing before paying, then 12 invoices on their day, and a replay that moves nothing", async ({ page, context }) => {
  await createExampleApp(page);
  await page.goto("/time-machine");
  await expect(page.getByTestId("no-first-customer")).toContainText("Pay your first dollar first");
  await expect(page.getByTestId("no-first-customer").getByRole("link", { name: "Your first dollar" })).toHaveAttribute("href", "/pricing");

  await payFirstDollar(page, "Mona Month");
  await page.goto("/time-machine");
  await expect(cells(page)).toHaveCount(12);
  await expect(cells(page).first()).toHaveAttribute("aria-label", /^Mona Month, \w{3} \d+: paid at checkout$/);
  await expect(page.getByTestId("lane-summary")).toHaveText("Not played yet");
  await expect(page.getByTestId("total-charged")).toHaveText("$9.00");
  const before = stripeYear(await sessionOf(context));
  expect(before.invoices).toHaveLength(1);

  await playYear(page);

  await expect(page.getByTestId("lane-summary")).toHaveText("12 invoices");
  const after = stripeYear(await sessionOf(context));
  // No second charge for the first period, no second subscription, and every renewal on the checkout day.
  expect(after.subscriptions).toHaveLength(1);
  expect(after.invoices).toHaveLength(12);
  expect(after.invoices[0].id).toBe(before.invoices[0].id);
  const anchor = dayOf(after.invoices[0].created);
  for (const invoice of after.invoices) {
    const monthLength = new Date(Date.UTC(new Date(invoice.created * 1000).getUTCFullYear(), new Date(invoice.created * 1000).getUTCMonth() + 1, 0)).getUTCDate();
    expect(dayOf(invoice.created)).toBe(Math.min(anchor, monthLength));
  }
  await expectTotalsToMatch(page, after.charges);
  await page.screenshot({ path: "e2e/results/time-machine-played.png", fullPage: true });

  const date = await page.getByTestId("sandbox-date").textContent();
  await page.getByRole("button", { name: "Play again" }).click();
  await expect(page.getByTestId("sandbox-date")).not.toHaveText(date!); // replaying from the checkout day
  await expect(page.getByTestId("sandbox-date")).toHaveText(date!, { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId("sandbox-date")).toHaveText(date!);
  expect(stripeYear(await sessionOf(context)).clock.frozen_time).toBe(after.clock.frozen_time);

  await page.getByRole("button", { name: "Toggle light and dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.screenshot({ path: "e2e/results/time-machine-dark.png", fullPage: true });
});

test("a yearly first customer: a card cannot fail, cancel can be placed, and only the checkout invoice is made", async ({ page, context }) => {
  await createExampleApp(page);
  await payFirstDollar(page, "Yara Year", "yearly");
  await page.goto("/time-machine");

  await page.getByRole("button", { name: /^Card fails(?!, then)/ }).click();
  await cells(page).nth(3).hover();
  await expect(page.getByTestId("tip-3")).toHaveCSS("opacity", "1");
  await cells(page).nth(3).click({ force: true }); // aria-disabled: a finger can still tap it
  await expect(page.getByTestId("banner")).toContainText("Yearly customers pay once up front");
  await page.getByRole("button", { name: /^Cancel/ }).click();
  await cells(page).nth(10).click();
  await expect(page.getByText("Yara Year: cancel the Subscription")).toBeVisible();

  await playYear(page);

  await expect(page.getByTestId("lane-summary")).toHaveText("1 invoice");
  await expect(cells(page).nth(3)).toHaveAttribute("aria-label", /covered by a yearly payment/);
  await expect(cells(page).nth(11)).toHaveAttribute("aria-label", /subscription cancelled/);
  const year = stripeYear(await sessionOf(context));
  expect(year.invoices).toHaveLength(1);
  await expectTotalsToMatch(page, year.charges);
});

test("a card that recovers is paid by Stripe's retry, and one that fails ends the subscription", async ({ page }) => {
  await createExampleApp(page);
  await payFirstDollar(page, "Cara Card");
  await page.goto("/time-machine");
  await page.getByRole("button", { name: /^Card fails, then recovers/ }).click();
  await cells(page).nth(3).click();
  await page.getByRole("button", { name: /^Card fails(?!, then)/ }).click();
  await cells(page).nth(8).click();

  await playYear(page);

  await expect(cells(page).nth(3)).toHaveAttribute("aria-label", /paid after a retry/);
  await expect(cells(page).nth(4)).toHaveAttribute("aria-label", /: paid$/);
  await expect(cells(page).nth(8)).toHaveAttribute("aria-label", /payment failed/);
  await expect(cells(page).nth(9)).toHaveAttribute("aria-label", /subscription cancelled/);
  await expect(page.getByTestId("total-charged")).toHaveText("$72.00"); // 8 x $9: checkout to the eighth billing day
});

test("a year that stopped early keeps its events and offers to carry on", async ({ page }) => {
  await createExampleApp(page);
  const periods = Array.from({ length: 12 }, (_, m) => Date.UTC(2026, 11 + m, 14, 12) / 1000);
  const month = (m: number) => ({ month: m, status: "paid", amount: 900, fee: 56, net: 844, currency: "usd", attempts: 1 });
  await page.route("**/api/time-machine/first-customer", (route) =>
    route.fulfill({ json: { name: "Priya", interval: "month", amount: 900, fee: 56, net: 844, currency: "usd", periods } }),
  );
  await page.route("**/api/time-machine/runs/latest", (route) =>
    route.fulfill({
      json: {
        run_id: "saved01", status: "failed", error: "Stripe is down", periods,
        lanes: [{ name: "Priya", interval: "month", events: [{ month: 8, type: "cancel" }], months: [month(0), month(1)] }],
      },
    }),
  );
  await page.goto("/time-machine");

  await expect(page.getByRole("alert").filter({ hasText: "stopped early" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Resume the year" })).toBeEnabled();
  await expect(page.getByTestId("sandbox-date")).toHaveText("Jan 14, 2027");
  await expect(page.getByRole("button", { name: /^Cancel/ })).toBeDisabled();
  await expect(cells(page).nth(8)).toHaveAttribute("aria-label", "Priya, Aug 14: Cancel");
});
