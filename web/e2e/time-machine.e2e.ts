import { expect, test, type Cookie, type Page } from "@playwright/test";

import { YEAR_DONE, createExampleApp, playYear, wakeApi } from "./helpers";

// A year is 11 real clock advances on 3 Stripe test clocks: allow minutes, not seconds.
test.setTimeout(8 * 60_000);

test.beforeAll(async ({ request }) => wakeApi(request));

/** The tests in this group share one example app. A visitor may play 3 years an hour, so there are two groups. */
function onOwnApp() {
  let cookies: Cookie[] = [];
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    await createExampleApp(await context.newPage());
    cookies = await context.cookies();
    await context.close();
  });
  test.beforeEach(async ({ context }) => context.addCookies(cookies));
}

const lane = (page: Page, name: string) => page.getByRole("group", { name: `${name}, 12 months` });

// A finished year as the API returns it, so the screen's states can be checked without a 5 minute Stripe run.
function savedRun(status: "done" | "failed") {
  const month = (m: number, s: string, amount = 0, fee = 0, attempts = 1) => ({
    month: m, status: s, amount, fee, net: amount - fee, currency: "usd", attempts: amount ? attempts : 0,
  });
  const priya = Array.from({ length: 12 }, (_, m) => (m <= 10 ? month(m, "paid", 900, 56) : month(m, "cancelled")));
  const marco = Array.from({ length: 12 }, (_, m) => (m === 0 ? month(m, "paid", 9000, 291) : month(m, "covered")));
  const lena = Array.from({ length: 12 }, (_, m) =>
    m < 8 ? month(m, "paid", 900, 56) : m === 8 ? { ...month(m, "failed", 900), attempts: 4 } : month(m, "cancelled"),
  );
  return {
    run_id: "saved01", status, error: status === "failed" ? "Stripe is down" : null,
    lanes: [
      { name: "Priya", interval: "month", events: [{ month: 10, type: "cancel" }], months: priya },
      { name: "Marco", interval: "year", events: [], months: marco },
      { name: "Lena", interval: "month", events: [{ month: 8, type: "fail" }], months: lena },
    ],
    totals: { charged: 26100, fees: 1355, refunds: 0, keep: 24745, currency: "usd" },
    by_customer: [
      { name: "Priya", plan: "month", charged: 9900, fees: 616, keep: 9284 },
      { name: "Marco", plan: "year", charged: 9000, fees: 291, keep: 8709 },
      { name: "Lena", plan: "month", charged: 7200, fees: 448, keep: 6752 },
    ],
  };
}

async function openWithSavedRun(page: Page, status: "done" | "failed" = "done") {
  await page.route("**/api/time-machine/runs/latest", (route) => route.fulfill({ json: savedRun(status) }));
  await page.goto("/time-machine");
  await expect(page.getByTestId("sandbox-date")).toHaveText(status === "done" ? "Nov 1, 2027" : "Nov 1, 2027");
}

test.describe("first app", () => {
  onOwnApp();

  test("a plain year: 12 invoices for a monthly customer, 1 for a yearly one, totals add up", async ({ page }) => {
    await page.goto("/time-machine");
    await page.getByRole("button", { name: "Clear events" }).click();
    await page.getByRole("group", { name: "Marco plan" }).getByRole("button", { name: /Yearly/ }).click();

    await playYear(page);

    await expect(page.getByTestId("lane-summary-Priya")).toContainText("12 invoices");
    await expect(page.getByTestId("lane-summary-Marco")).toContainText("1 invoice");
    // $9 x 12 twice + $90 once, less 56c x 24 and 291c in fees (2.9% + 30c).
    await expect(page.getByTestId("total-charged")).toHaveText("$306.00");
    await expect(page.getByTestId("total-fees")).toHaveText("−$16.35");
    await expect(page.getByTestId("total-keep")).toHaveText("$289.65");
    await expect(lane(page, "Marco").getByRole("button", { name: /Jan: covered/ })).toBeVisible();
  });

  test("a failing card and a cancellation play out on real clocks, and a reload replays them", async ({ page }) => {
    await page.goto("/time-machine");
    await page.getByRole("button", { name: "Clear events" }).click();

    // Click an event, then a month; click a placed event (nothing selected) to remove it.
    await page.getByRole("button", { name: /^Card fails(?!, then)/ }).click();
    await lane(page, "Lena").getByRole("button", { name: /Aug/ }).click();
    await lane(page, "Priya").getByRole("button", { name: /Mar/ }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await lane(page, "Priya").getByRole("button", { name: /Mar/ }).click();
    await expect(lane(page, "Priya").getByRole("button", { name: /Mar: Card fails/ })).toHaveCount(0);
    await page.getByRole("button", { name: /^Cancel/ }).click();
    await lane(page, "Priya").getByRole("button", { name: /Oct/ }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("Lena: the renewal is charged to a test card that declines")).toBeVisible();

    await playYear(page);

    await expect(lane(page, "Lena").getByRole("button", { name: /Aug: payment failed/ })).toBeVisible();
    await expect(lane(page, "Lena").getByRole("button", { name: /Sep: subscription cancelled/ })).toBeVisible();
    await expect(page.getByTestId("lane-summary-Lena")).toContainText("card declined");
    await expect(lane(page, "Priya").getByRole("button", { name: /Oct: paid/ })).toBeVisible();
    await expect(lane(page, "Priya").getByRole("button", { name: /Nov: subscription cancelled/ })).toBeVisible();
    // Lena pays Dec to Jul only: 8 x $9.
    await expect(page.getByTestId("customer-row-Lena")).toContainText("$72.00");

    await page.reload();
    await expect(page.getByTestId("sandbox-date")).toHaveText(YEAR_DONE);
    await expect(lane(page, "Lena").getByRole("button", { name: /Aug: payment failed/ })).toBeVisible();
  });
});

test.describe("second app", () => {
  onOwnApp();

  test("a card that fails and then recovers is paid after a retry on real clocks, and later months bill normally", async ({ page }) => {
    await page.goto("/time-machine");
    await page.getByRole("button", { name: "Clear events" }).click();
    await page.getByRole("group", { name: "Marco plan" }).getByRole("button", { name: /Yearly/ }).click();
    await page.getByRole("button", { name: /^Card fails, then recovers/ }).click();
    await lane(page, "Lena").getByRole("button", { name: /, Mar:/ }).click();
    await page.getByRole("button", { name: "Done" }).click();

    await playYear(page);

    await expect(lane(page, "Lena").getByRole("button", { name: /, Mar: paid after a retry/ })).toBeVisible();
    await expect(lane(page, "Lena").getByRole("button", { name: /, Apr: paid$/ })).toBeVisible();
    await expect(lane(page, "Lena").getByRole("button", { name: /, Nov: paid$/ })).toBeVisible();
    await expect(page.getByTestId("lane-summary-Lena")).toContainText("12 invoices");
    // Every month ends up paid, so the totals equal a plain year: $306.00 charged, $16.35 in fees.
    await expect(page.getByTestId("customer-row-Lena")).toContainText("$108.00");
    await expect(page.getByTestId("total-charged")).toHaveText("$306.00");
    await expect(page.getByTestId("total-fees")).toHaveText("−$16.35");
  });

  test("a second tab opened mid-run follows the same run instead of starting another", async ({ page, context }) => {
    await page.goto("/time-machine");
    await page.getByRole("button", { name: "Clear events" }).click();
    await page.getByRole("button", { name: /^Play the year$|^Play again$/ }).click();
    await expect(page.getByRole("button", { name: "Playing…" })).toBeVisible();

    const other = await context.newPage();
    await other.goto("/time-machine");

    await expect(other.getByRole("button", { name: "Playing…" })).toBeDisabled();
    await expect(other.getByTestId("sandbox-date")).toHaveText(YEAR_DONE, { timeout: 7 * 60_000 });
    await expect(page.getByTestId("sandbox-date")).toHaveText(YEAR_DONE);
  });

  test("Clear events resets the builder: no events, no results, sandbox date back to the start", async ({ page }) => {
    await page.goto("/time-machine");
    await expect(page.getByRole("button", { name: "Clear events" })).toBeEnabled();
    await page.getByRole("button", { name: "Clear events" }).click(); // the page restores the last run's events
    await page.getByRole("button", { name: /^Card fails(?!, then)/ }).click();
    await lane(page, "Lena").getByRole("button", { name: /, Aug:/ }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("Lena: the renewal is charged to a test card that declines")).toBeVisible();

    await page.getByRole("button", { name: "Clear events" }).click();

    await expect(page.getByText("Only regular renewals")).toBeVisible();
    await expect(lane(page, "Lena").getByRole("button", { name: /Aug: not played yet/ })).toBeVisible();
    await expect(page.getByTestId("sandbox-date")).toHaveText("Dec 1, 2026");
    await expect(page.getByTestId("total-charged")).toHaveText("$0.00");
    await expect(page.getByTestId("lane-summary-Priya")).toHaveText("Not played yet");
    await expect(page.getByRole("button", { name: "Play the year" })).toBeVisible();
  });

  test("Card fails cannot be placed on a yearly lane, and switching a lane to Yearly drops its failure", async ({ page }) => {
    await page.goto("/time-machine");
    await expect(page.getByRole("button", { name: "Clear events" })).toBeEnabled();
    await page.getByRole("button", { name: "Clear events" }).click();
    await page.getByRole("group", { name: "Marco plan" }).getByRole("button", { name: /Yearly/ }).click();

    await page.getByRole("button", { name: /^Card fails(?!, then)/ }).click();
    await lane(page, "Marco").getByRole("button", { name: /, Mar:/ }).click({ force: true }); // yearly: refused (aria-disabled)
    await lane(page, "Lena").getByRole("button", { name: /, Mar:/ }).click(); // monthly: placed
    await page.getByRole("button", { name: "Done" }).click();
    await expect(lane(page, "Marco").getByRole("button", { name: /, Mar: not played yet/ })).toBeVisible();
    await expect(lane(page, "Lena").getByRole("button", { name: /, Mar: Card fails/ })).toBeVisible();

    await page.getByRole("group", { name: "Lena plan" }).getByRole("button", { name: /Yearly/ }).click();

    await expect(lane(page, "Lena").getByRole("button", { name: /, Mar: not played yet/ })).toBeVisible();
    await expect(page.getByText("Only regular renewals")).toBeVisible();
  });

  test("the legend lists every state a year can produce, including a payment recovered by a retry", async ({ page }) => {
    await page.goto("/time-machine");
    await expect(page.getByText("Subscription cancelled")).toBeVisible();
    await expect(page.getByText("Paid after a retry")).toBeVisible();
  });

  test("Card fails, then recovers can be placed on a monthly lane and removed again", async ({ page }) => {
    await page.goto("/time-machine");
    await expect(page.getByRole("button", { name: "Clear events" })).toBeEnabled();
    await page.getByRole("button", { name: "Clear events" }).click();
    await page.getByRole("group", { name: "Lena plan" }).getByRole("button", { name: /Monthly/ }).click();
    const mar = lane(page, "Lena").getByRole("button", { name: /, Mar:/ });

    await page.getByRole("button", { name: /^Card fails, then recovers/ }).click();
    await mar.click();

    await expect(mar).toHaveAttribute("aria-label", /Mar: Card fails, then recovers/);
    await expect(page.getByText("Lena: the renewal is declined, then Stripe retries about two days later")).toBeVisible();
    await mar.click();
    await expect(mar).toHaveAttribute("aria-label", /Mar: not played yet/);
    await expect(page.getByText("Only regular renewals")).toBeVisible();
  });

  test("Card fails, then recovers is blocked on a yearly lane with the same explanation, and dropped when a lane goes yearly", async ({ page }) => {
    const reason = "Yearly customers pay once up front, so a card can't fail this year.";
    await page.goto("/time-machine");
    await expect(page.getByRole("button", { name: "Clear events" })).toBeEnabled();
    await page.getByRole("button", { name: "Clear events" }).click();
    await page.getByRole("group", { name: "Marco plan" }).getByRole("button", { name: /Yearly/ }).click();
    await page.getByRole("button", { name: /^Card fails, then recovers/ }).click();

    await lane(page, "Marco").getByRole("button", { name: /, Mar:/ }).hover();
    await expect(page.getByTestId("tip-Marco-3")).toHaveCSS("opacity", "1");
    await lane(page, "Marco").getByRole("button", { name: /, Mar:/ }).click({ force: true });
    await expect(page.getByTestId("banner")).toContainText(reason);
    await expect(lane(page, "Marco").getByRole("button", { name: /, Mar: not played yet/ })).toBeVisible();

    await lane(page, "Lena").getByRole("button", { name: /, Mar:/ }).click();
    await page.getByRole("group", { name: "Lena plan" }).getByRole("button", { name: /Yearly/ }).click();
    await expect(lane(page, "Lena").getByRole("button", { name: /, Mar: not played yet/ })).toBeVisible();
  });

  test("a month paid after a retry shows as its own state in a saved year", async ({ page }) => {
    const run = savedRun("done");
    run.lanes[0].events = [{ month: 3, type: "recover" }];
    run.lanes[0].months = run.lanes[0].months.map((m) => (m.month === 3 ? { ...m, attempts: 2 } : m));
    await page.route("**/api/time-machine/runs/latest", (route) => route.fulfill({ json: run }));
    await page.goto("/time-machine");
    await expect(page.getByTestId("sandbox-date")).toHaveText("Nov 1, 2027");

    await expect(lane(page, "Priya").getByRole("button", { name: /, Mar: paid after a retry \(Card fails, then recovers\)/ })).toBeVisible();
    await expect(lane(page, "Priya").getByRole("button", { name: /, Apr: paid$/ })).toBeVisible();
  });

  test("hovering a yearly lane with Card fails selected explains why it cannot be placed", async ({ page }) => {
    const reason = "Yearly customers pay once up front, so a card can't fail this year.";
    await page.goto("/time-machine");
    await expect(page.getByRole("button", { name: "Clear events" })).toBeEnabled();
    await page.getByRole("button", { name: "Clear events" }).click(); // a played year would lock the builder
    await page.getByRole("group", { name: "Marco plan" }).getByRole("button", { name: /Yearly/ }).click();
    await page.getByRole("group", { name: "Lena plan" }).getByRole("button", { name: /Monthly/ }).click();
    const tip = (name: string) => page.getByTestId(`tip-${name}-3`); // month 3 is March

    // Not selected: no explanation, the cell is just a cell.
    await lane(page, "Marco").getByRole("button", { name: /, Mar:/ }).hover();
    await expect(tip("Marco")).toHaveCount(0);

    await page.getByRole("button", { name: /^Card fails(?!, then)/ }).click();
    await lane(page, "Marco").getByRole("button", { name: /, Mar:/ }).hover();
    await expect(tip("Marco")).toHaveCSS("opacity", "1");
    await expect(lane(page, "Marco").getByRole("button", { name: /, Mar:/ })).toHaveAttribute("aria-disabled", "true");

    // A monthly lane accepts it, so there is nothing to explain.
    await lane(page, "Lena").getByRole("button", { name: /, Mar:/ }).hover();
    await expect(tip("Lena")).toHaveCount(0);

    // No hover on touch screens: clicking the blocked cell says it in the banner too.
    // force: Playwright treats aria-disabled as unclickable, but a real finger can still tap it.
    await lane(page, "Marco").getByRole("button", { name: /, Mar:/ }).click({ force: true });
    await expect(page.getByText(reason).first()).toBeVisible();
    await expect(page.getByTestId("banner")).toContainText(reason);
  });

  test("clicking a placed event again with the same event selected removes it", async ({ page }) => {
    await page.goto("/time-machine");
    await expect(page.getByRole("button", { name: "Clear events" })).toBeEnabled();
    await page.getByRole("button", { name: "Clear events" }).click();
    const aug = lane(page, "Lena").getByRole("button", { name: /, Aug:/ });

    await page.getByRole("button", { name: /^Card fails(?!, then)/ }).click();
    await aug.click();
    await expect(aug).toHaveAttribute("aria-label", /Aug: Card fails/);
    await aug.click();

    await expect(aug).toHaveAttribute("aria-label", /Aug: not played yet/);
    await expect(page.getByText("Only regular renewals")).toBeVisible();
  });


  test("once a year has played the builder is read-only and Clear events is the only way back", async ({ page }) => {
    await openWithSavedRun(page);
    const cells = lane(page, "Priya").getByRole("button");

    // Every cell, event button and plan switch is disabled; results stay readable.
    for (let i = 0; i < 12; i++) await expect(cells.nth(i)).toBeDisabled();
    await expect(page.getByRole("button", { name: /^Card fails(?!, then)/ })).toBeDisabled();
    await expect(page.getByRole("button", { name: /^Cancel/ })).toBeDisabled();
    await expect(page.getByRole("group", { name: "Marco plan" }).getByRole("button", { name: /Monthly/ })).toBeDisabled();
    await expect(page.getByTestId("banner")).toContainText("Clear events");
    await expect(page.getByTestId("total-charged")).toHaveText("$261.00");
    await expect(lane(page, "Lena").getByRole("button", { name: /, Aug: payment failed/ })).toBeVisible();
    // Clear events and Play again stay available.
    await expect(page.getByRole("button", { name: "Clear events" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Play again" })).toBeEnabled();

    // A forced click on a locked cell changes nothing.
    await lane(page, "Marco").getByRole("button", { name: /, Mar:/ }).click({ force: true });
    await expect(lane(page, "Marco").getByRole("button", { name: /, Mar: covered/ })).toBeVisible();
    await expect(page.getByTestId("total-charged")).toHaveText("$261.00");

    await page.getByRole("button", { name: "Clear events" }).click();

    // Cleared: a fresh builder you can edit again.
    await expect(page.getByTestId("total-charged")).toHaveText("$0.00");
    await expect(page.getByTestId("sandbox-date")).toHaveText("Dec 1, 2026");
    await expect(cells.nth(3)).toBeEnabled();
    await page.getByRole("button", { name: /^Cancel/ }).click();
    await lane(page, "Priya").getByRole("button", { name: /, Mar:/ }).click();
    await expect(lane(page, "Priya").getByRole("button", { name: /, Mar: Cancel/ })).toBeVisible();
    await expect(page.getByText("Priya: cancel the Subscription")).toBeVisible();
  });

  test("a year that stopped early can still be edited and replayed", async ({ page }) => {
    await openWithSavedRun(page, "failed");

    await expect(page.getByRole("alert").filter({ hasText: "stopped early" })).toBeVisible();
    await expect(lane(page, "Priya").getByRole("button").nth(3)).toBeEnabled();
    await expect(page.getByRole("button", { name: /^Card fails(?!, then)/ })).toBeEnabled();
  });
});
