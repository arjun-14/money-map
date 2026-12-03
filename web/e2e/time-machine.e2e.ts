import { expect, test, type Page } from "@playwright/test";

import {
  addCustomer, addedTo, createExampleApp, daysOf, firstClocksOf, onClock, payFirstDollar, playYear, sessionOf, stripeList,
  usd, wakeApi,
} from "./helpers";

// Real sandbox: a year is 11 real advances of every customer's test clock, so allow minutes. The rules behind
// the screen (events, resuming) are covered by pytest and vitest; these check what only Stripe can show.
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

test("a monthly first customer: nothing before paying, then 12 invoices on their day, then an offer to start afresh", async ({ page, context }) => {
  await createExampleApp(page);
  await page.goto("/time-machine");
  await expect(page.getByTestId("no-first-customer")).toContainText("Pay your first dollar first");
  await expect(page.getByTestId("no-first-customer").getByRole("link", { name: "Your first dollar" })).toHaveAttribute("href", "/pricing");

  await payFirstDollar(page, "Mona Month");
  await page.goto("/time-machine");
  await expect(cells(page)).toHaveCount(12);
  await expect(page.getByRole("main")).not.toContainText(/upgrades|seats/i); // the tray promises nothing more
  await expect(cells(page).first()).toHaveAttribute("aria-label", /^Mona Month, \w{3}: paid at checkout$/);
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
  await page.getByRole("button", { name: "Start a fresh year" }).click();
  await expect(page.getByRole("heading", { name: "You will need to subscribe again" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to subscribe" })).toHaveAttribute("href", "/pricing");
  await expect(page.getByRole("main")).not.toContainText("What Stripe is doing");
  await page.reload();
  await expect(page.getByTestId("sandbox-date")).toHaveText(date!);
  expect(stripeYear(await sessionOf(context)).clock.frozen_time).toBe(after.clock.frozen_time);

  await page.getByRole("button", { name: "Toggle light and dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.screenshot({ path: "e2e/results/time-machine-dark.png", fullPage: true });
});

test("a yearly first customer: a card cannot fail, leaving can be placed, and only the checkout invoice is made", async ({ page, context }) => {
  await createExampleApp(page);
  await payFirstDollar(page, "Yara Year", "yearly");
  await page.goto("/time-machine");

  await page.getByRole("button", { name: /^Card fails/ }).click();
  await cells(page).nth(3).hover();
  await expect(page.getByTestId("tip-3")).toHaveCSS("opacity", "1");
  await cells(page).nth(3).click({ force: true }); // aria-disabled: a finger can still tap it
  await expect(page.getByTestId("banner")).toContainText("Yearly customers pay once up front");
  await page.getByRole("button", { name: /^Leaves/ }).click();
  await cells(page).nth(10).click();
  await expect(page.getByText("Yara Year leaves: cancel the Subscription")).toBeVisible();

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
  await page.getByRole("button", { name: /^Fails, then recovers/ }).click();
  await cells(page).nth(3).click();
  await page.getByRole("button", { name: /^Card fails/ }).click();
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
        lanes: [{ name: "Priya", interval: "month", join_period: 0, events: [{ month: 8, type: "leave" }], months: [month(0), month(1)] }],
      },
    }),
  );
  await page.goto("/time-machine");

  await expect(page.getByRole("alert").filter({ hasText: "stopped early" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Resume the year" })).toBeEnabled();
  await expect(page.getByTestId("sandbox-date")).toHaveText("Jan 2027");
  await expect(page.getByRole("button", { name: /^Leaves/ })).toBeDisabled();
  await expect(cells(page).nth(8)).toHaveAttribute("aria-label", "Priya, Aug: Leaves");
  await expect(page.getByRole("form", { name: "Add a customer" })).toHaveCount(0); // a started year cannot change
});

test("building a year: customers are added and removed, join in a chosen month, and are still there after leaving the page", async ({ page }) => {
  await createExampleApp(page);
  const periods = Array.from({ length: 12 }, (_, m) => Date.UTC(2026, 11 + m, 14, 12) / 1000);
  await page.route("**/api/time-machine/first-customer", (route) =>
    route.fulfill({ json: { name: "Priya", interval: "month", amount: 900, fee: 56, net: 844, currency: "usd", periods } }),
  );
  await page.goto("/time-machine");
  const count = page.getByTestId("customer-count");
  await expect(count).toHaveText("· 1 of 10");
  await expect(page.getByTestId("period-heads")).toHaveText("DecJanFebMarAprMayJunJulAugSepOctNov");
  await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
  const form = page.getByRole("form", { name: "Add a customer" });
  await expect(form.getByLabel("Joins in").locator("option")).toHaveText([
    "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov",
  ]);

  await expect(form.getByLabel("Joins in")).toHaveValue("0"); // the checkout month unless another is picked

  await addCustomer(page, "Marco", "Yearly", 3);
  await addCustomer(page, "Lena", "Monthly", 7);
  await expect(count).toHaveText("· 3 of 10");
  await expect(page.getByTestId("lane-row").nth(1)).toContainText("Yearly $90 · joins Mar");
  await expect(daysOf(page, "Lena").nth(6)).toHaveAttribute("aria-label", "Lena, Jun: not a customer yet");
  await page.getByRole("button", { name: /^Leaves/ }).click();
  await expect(daysOf(page, "Lena").nth(7)).toBeDisabled(); // the joining day itself
  await daysOf(page, "Lena").nth(9).click();
  await expect(daysOf(page, "Lena").nth(9)).toHaveAttribute("aria-label", "Lena, Sep: Leaves");
  await expect(page.getByText("Marco joins: create their yearly Subscription")).toBeVisible();

  await page.goto("/pricing");
  await page.goto("/time-machine");
  await expect(count).toHaveText("· 3 of 10");
  await page.getByRole("button", { name: "Remove Marco" }).click();
  await expect(count).toHaveText("· 2 of 10");
  await expect(daysOf(page, "Lena").nth(9)).toHaveAttribute("aria-label", "Lena, Sep: Leaves"); // her event stayed with her

  await form.getByLabel("Name").fill("priya");
  await expect(form.getByRole("button", { name: "+ Add customer" })).toBeDisabled();
  await expect(page.getByTestId("add-hint")).toHaveText("Another customer already has that name.");
  for (let i = 0; i < 8; i++) await addCustomer(page, `Extra ${i}`, "Monthly", 1);
  await expect(count).toHaveText("· 10 of 10");
  await expect(form.getByRole("button", { name: "+ Add customer" })).toBeDisabled();
  await expect(page.getByTestId("add-hint")).toContainText("Up to 10 customers");
  await page.screenshot({ path: "e2e/results/time-machine-ten.png", fullPage: true });
});

test("ten customers play a full year: each billed from the day they join, and nobody after they leave", async ({ page, context }) => {
  test.setTimeout(20 * 60_000);
  await createExampleApp(page);
  await payFirstDollar(page, "Priya Ten");
  await page.goto("/time-machine");
  // [name, plan, billing day they join, counted from the checkout one (0)]
  const added = [
    ["Marco", "Monthly", 4], ["Lena", "Monthly", 1], ["Sam", "Yearly", 3], ["Ana", "Monthly", 2], ["Ben", "Monthly", 1],
    ["Chen", "Yearly", 6], ["Dev", "Monthly", 8], ["Eli", "Monthly", 11], ["Fatima", "Monthly", 5],
  ] as const;
  for (const [name, plan, join] of added) await addCustomer(page, name, plan, join);
  await page.getByRole("button", { name: /^Leaves/ }).click();
  await daysOf(page, "Lena").nth(7).click(); // the 8th billing day
  await page.getByRole("button", { name: /^Fails, then recovers/ }).click();
  await daysOf(page, "Ana").nth(5).click();
  await page.getByRole("button", { name: /^Card fails/ }).click();
  await daysOf(page, "Ben").nth(6).click();

  const began = Date.now();
  await playYear(page, 18 * 60_000);
  console.log(`Ten customers played a year in ${Math.round((Date.now() - began) / 1000)} seconds`);
  await page.screenshot({ path: "e2e/results/time-machine-ten-played.png", fullPage: true });

  const session = await sessionOf(context);
  const first = stripeYear(session);
  const days = first.invoices.map((i) => i.created); // the twelve billing days, as Stripe billed the first customer
  expect(days).toHaveLength(12);
  const others = addedTo(session);
  expect(others.map((c) => c.name).sort()).toEqual(added.map(([name]) => name).sort());
  const billedDays = (name: string) => others.find((c) => c.name === name)!.invoices.map((i) => days.indexOf(i.created));
  const from = (start: number, end = 11) => Array.from({ length: end - start + 1 }, (_, i) => start + i);
  expect(billedDays("Marco")).toEqual(from(4)); // nothing before the 5th billing day, the first invoice on it
  expect(billedDays("Lena")).toEqual(from(1, 7)); // nothing after the 8th, when they left
  expect(billedDays("Sam")).toEqual([3]);
  expect(billedDays("Chen")).toEqual([6]);
  expect(billedDays("Eli")).toEqual([11]);
  expect(billedDays("Ben")).toEqual(from(1, 6)); // the declined renewal is the last
  expect(billedDays("Ana")).toEqual(from(2));
  for (const customer of others) expect(customer.subscriptions).toHaveLength(1);
  await expect(daysOf(page, "Ana").nth(5)).toHaveAttribute("aria-label", /paid after a retry/);

  const charges = [
    ...first.charges,
    ...others.flatMap((c) => stripeList<Charge>("charges", "list", "--customer", c.id, "--expand", "data.balance_transaction"))
      .filter((c) => c.status === "succeeded"),
  ];
  await expectTotalsToMatch(page, charges);
  await expect(page.getByTestId("total-active")).toHaveText("8"); // all ten but Lena and Ben
});

test("two browsers building different years never see each other's customers", async ({ browser }) => {
  const built = await Promise.all(
    ([["Alba Owner", "Marco", 0], ["Bruno Owner", "Zadie", 9]] as const).map(async ([owner, added, join]) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await createExampleApp(page);
      await payFirstDollar(page, owner);
      await page.goto("/time-machine");
      await addCustomer(page, added, "Monthly", join);
      return { owner, added, join, context, page };
    }),
  );

  await Promise.all(built.map(({ page }) => playYear(page, 9 * 60_000)));

  for (const [i, { owner, added, join, context, page }] of built.entries()) {
    const other = built[1 - i];
    await page.reload();
    await expect(page.getByTestId("lane-row")).toHaveCount(2);
    await expect(page.locator("body")).not.toContainText(other.added);
    await expect(page.locator("body")).not.toContainText(other.owner);
    const [theirs, ...extra] = addedTo(await sessionOf(context));
    expect([theirs.name, ...extra]).toEqual([added]);
    expect(theirs.invoices).toHaveLength(12 - join); // from the month they joined, the checkout one included
    expect(theirs.invoices.every((invoice) => invoice.status === "paid")).toBe(true);
    expect((await page.request.post("/api/ingest", { timeout: 120_000 })).ok()).toBe(true);
    const { customers } = await (await page.request.get("/api/playground")).json();
    expect(customers.map((c: { name: string }) => c.name).sort()).toEqual([added, owner].sort());
  }
  await Promise.all(built.map(({ context }) => context.close()));
});
