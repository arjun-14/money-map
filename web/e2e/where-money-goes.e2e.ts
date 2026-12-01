import { execFileSync } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

// Real sandbox. The expected numbers come from `stripe balance_transactions list`, not from the app.
test.setTimeout(3 * 60_000);

type Txn = { id: string; type: string; reporting_category: string; amount: number; fee: number; net: number; created: number };

function stripeList<T>(...args: string[]): T[] {
  const rows: T[] = [];
  let after: string | undefined;
  for (;;) {
    const page = JSON.parse(
      execFileSync("stripe", [...args, "--limit", "100", ...(after ? ["--starting-after", after] : [])], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
    rows.push(...page.data);
    if (!page.has_more) return rows;
    after = page.data[page.data.length - 1].id;
  }
}

/**
 * The sandbox has one ledger for everyone. Visitors' apps (created on /create) have their own screens, so the
 * SafePlate screen must not count their charges. A visitor's test clocks carry their session in the name:
 * "Money Map run <id>@mm_… <lane>" and "Money Map upgrade <id> mm_…". Found from Stripe, not from the app.
 */
function visitorBalanceTransactionIds(): Set<string> {
  const clocks = stripeList<{ id: string; name: string }>("test_helpers", "test_clocks", "list").filter(
    (c) => /@mm_/.test(c.name ?? "") || /^Money Map upgrade \S+ mm_/.test(c.name ?? ""),
  );
  const ids = new Set<string>();
  for (const clock of clocks) {
    for (const customer of stripeList<{ id: string }>("customers", "list", "--test-clock", clock.id)) {
      for (const charge of stripeList<{ balance_transaction: string | null }>("charges", "list", "--customer", customer.id)) {
        if (charge.balance_transaction) ids.add(charge.balance_transaction);
      }
    }
  }
  return ids;
}

function stripeBalanceTransactions(): Txn[] {
  const visitors = visitorBalanceTransactionIds();
  return stripeList<Txn>("balance_transactions", "list").filter((t) => !visitors.has(t.id));
}

const monthOf = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 7);
const sum = (rows: Txn[], pick: (t: Txn) => number) => rows.reduce((total, t) => total + pick(t), 0);

function usd(cents: number): string {
  const text = (Math.abs(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  return cents < 0 ? `−${text}` : text;
}

test.beforeAll(async ({ request }) => {
  const api = process.env.API_HEALTH_URL;
  if (api) await request.get(api, { timeout: 120_000 });
});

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
  const mine = stripeBalanceTransactions().filter((t) => monthOf(t.created) === month);
  const rows = mine.filter((t) => t.reporting_category !== "payout");
  const expected = {
    charges: { amount: sum(mine.filter((t) => t.reporting_category === "charge"), (t) => t.amount), count: mine.filter((t) => t.reporting_category === "charge").length },
    fees: { amount: -sum(rows, (t) => t.fee), count: rows.filter((t) => t.fee !== 0).length },
    refunds: { amount: sum(rows.filter((t) => t.reporting_category === "refund"), (t) => t.amount), count: rows.filter((t) => t.reporting_category === "refund").length },
    disputes: { amount: sum(rows.filter((t) => t.reporting_category === "dispute"), (t) => t.amount), count: rows.filter((t) => t.reporting_category === "dispute").length },
    // A payout is the balance transaction that takes money out to the bank, shown as a positive amount.
    payouts: { amount: -sum(mine.filter((t) => t.reporting_category === "payout"), (t) => t.net), count: mine.filter((t) => t.reporting_category === "payout").length },
  };
  const net = sum(rows, (t) => t.net);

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

  // The steps add up to what Stripe says the month's balance moved by.
  expect(expected.charges.amount + expected.fees.amount + expected.refunds.amount + expected.disputes.amount).toBe(net);
  await expect(page.getByText("do not add up")).toHaveCount(0); // the screen only warns when its own totals disagree

  // What is still in the balance is what was kept, less what was paid out.
  if (expected.payouts.count > 0) {
    await expect(page.getByTestId("headline")).toContainText(`${usd(expected.payouts.amount)} reached your bank`);
  }
  const balance = page.locator('[data-testid="step"][data-step="balance"]');
  if (net - expected.payouts.amount !== 0) {
    await expect(balance.getByTestId("step-amount")).toHaveText(usd(net - expected.payouts.amount));
  }
});

test("the money flow chart and the month picker work, in light and dark mode", async ({ page }) => {
  await page.goto("/where-money-goes");
  await expect(page.getByTestId("sankey")).toBeVisible();
  await expect(page.getByRole("link", { name: "Where money goes" })).toHaveAttribute("aria-current", "page");

  // Another month shows its own numbers, and an unknown one is not offered.
  const options = await page.getByLabel("Month").locator("option").allTextContents();
  if (options.length > 1) {
    const before = await page.getByTestId("headline").textContent();
    await page.getByLabel("Month").selectOption({ index: 1 });
    await expect(page.getByTestId("headline")).not.toHaveText(before ?? "");
  }

  await page.getByRole("button", { name: "Toggle light and dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByTestId("sankey")).toBeVisible();
  await page.screenshot({ path: "e2e/results/where-money-goes-dark.png", fullPage: true });
});

test("when the API cannot be read, the page says so and offers a retry instead of claiming no money moved", async ({ page }) => {
  await page.route("**/api/flow/months", (route) => route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"Not Found"}' }));
  await page.goto("/where-money-goes");

  const message = page.locator("p[role=alert]"); // Next adds its own alert for route changes
  await expect(message).toHaveText("Not Found");
  await expect(page.getByText("No money has moved yet")).toHaveCount(0);

  await page.unroute("**/api/flow/months");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("sankey")).toBeVisible();
  await expect(message).toHaveCount(0);
});
