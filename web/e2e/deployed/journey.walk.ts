import { expect, test, type Page } from "@playwright/test";

import {
  addCustomer, addedTo, daysOf, firstClocksOf, onClock, payersOf, payWithTestCard, sessionOf, stripeList, usd, wakeApi,
} from "../helpers";

const PAYER = "Priya Demo";

const SHOTS = "e2e/results/deployed-shots"; // outside the run's own folder, which every run empties
const DESKTOP = { width: 1440, height: 900 };

/** The screen as it stands, light and dark, wide and narrow. Leaves it light and wide. */
async function looks(page: Page, name: string) {
  const toggle = page.getByRole("button", { name: "Toggle light and dark mode" });
  for (const theme of ["light", "dark"]) {
    for (const [size, viewport] of [["wide", DESKTOP], ["narrow", { width: 420, height: 900 }]] as const) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(500); // let charts redraw
      await page.screenshot({ path: `${SHOTS}/${name}-${theme}-${size}.png`, fullPage: true });
      if (size === "narrow" && theme === "light") await fitsAPhone(page, name);
    }
    await toggle.click();
  }
  await page.setViewportSize(DESKTOP);
}

/** At phone width the sidebar spans the top, and no amount of money breaks across two lines. */
async function fitsAPhone(page: Page, name: string) {
  const sidebar = page.locator("aside");
  if (await sidebar.count()) {
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    expect.soft((await sidebar.boundingBox())!.width, `${name}: sidebar width`).toBe(width);
  }
  const broken = await page.locator("main span, main div, main td").evaluateAll((elements) =>
    elements
      .filter((e) => e.children.length === 0 && /^−?\$[\d,]+\.\d\d$/.test(e.textContent!.trim()))
      .filter((e) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
      })
      .map((e) => e.textContent),
  );
  expect.soft(broken, `${name}: amounts broken over two lines`).toEqual([]);
}

/** Everything that goes wrong on our own pages while someone uses them. */
function watch(page: Page, origin: string) {
  const problems: string[] = [];
  // Asking for a year or a first customer that does not exist yet is how the time machine finds that out.
  const expected = (url: string, status: number) => status === 404 && /\/(runs\/latest|first-customer)$/.test(url);
  page.on("pageerror", (e) => problems.push(`script error on ${page.url()}: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && page.url().startsWith(origin) && !/status of 404/.test(m.text()))
      problems.push(`console error on ${page.url()}: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.url().startsWith(origin) && r.status() >= 400 && !expected(r.url(), r.status()))
      problems.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  return problems;
}

// Worked out by hand, at $9 a month and $90 a year, over twelve billing periods (the checkout one is 0):
//   Priya pays 12 times. Marco (yearly) joins in 3 and pays once. Lena joins in 5 and pays 7 times, one of
//   them after a retry. Sam joins in 1 and leaves in 8, so pays 8 times.
//   27 charges of $9.00 ($0.56 fee each) and 1 of $90.00 ($2.91 fee).
const YEAR = { invoices: 28, charged: 333_00, fees: 18_03, keep: 314_97, active: "3" };

type Charge = { status: string; amount: number; balance_transaction: { fee: number } };

/** What Stripe itself charged everyone in this visitor's year. */
function chargedByStripe(session: string) {
  const customers = [...payersOf(session), ...addedTo(session).map((c) => c.id)];
  const charges = customers
    .flatMap((id) => stripeList<Charge>("charges", "list", "--customer", id, "--expand", "data.balance_transaction"))
    .filter((c) => c.status === "succeeded");
  const charged = charges.reduce((sum, c) => sum + c.amount, 0);
  const fees = charges.reduce((sum, c) => sum + c.balance_transaction.fee, 0);
  return { invoices: charges.length, charged, fees, keep: charged - fees };
}

// The public link, as a visitor meets it. Expected numbers are worked out by hand and checked against Stripe.

test.beforeAll(async ({ request }) => {
  test.setTimeout(3 * 60_000);
  await wakeApi(request);
});

test("one visitor: create an app, pay, play a year, follow the money", async ({ page, context, baseURL }) => {
  const problems = watch(page, new URL(baseURL!).origin);
  await page.setViewportSize(DESKTOP);

  await test.step("a new visitor has one action and gets the example app at $9 and $90", async () => {
    await page.goto("/");
    await expect.soft(page.getByRole("heading", { level: 1 })).toHaveText("Follow every dollar from your customer to your balance");
    await expect(page.locator("body > div").getByRole("link")).toHaveCount(1);
    await looks(page, "01-landing");
    await page.getByRole("link", { name: "Create your app", exact: true }).click();
    await expect(page.getByRole("button", { name: "Fill with an example" })).toBeVisible();
    await looks(page, "02-create");
    await page.getByRole("button", { name: "Fill with an example" }).click();
    await page.getByRole("button", { name: "Create TaskTide in the sandbox" }).click();
    await page.waitForURL(/\/pricing$/, { timeout: 60_000 });
    await expect(page.getByText("$9.00").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("$90.00").first()).toBeVisible();
    await looks(page, "03-pricing");
  });

  await test.step("paying $9 shows the fee and what is kept, and Stripe has the subscription on a test clock", async () => {
    await page.getByRole("button", { name: "Subscribe monthly" }).click();
    await payWithTestCard(page, PAYER);
    // The success page waits on the hosted webhook, and Stripe comes back to WEB_URL.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${PAYER} just subscribed to TaskTide`, { timeout: 60_000 });
    await expect(page.getByText("Follow the $9.00")).toBeVisible();
    await expect(page.getByText("−$0.56")).toBeVisible();
    await expect(page.getByText("$8.44").first()).toBeVisible();
    await expect(page.getByText("93.8%")).toBeVisible();
    await expect.soft(page.getByText("Available in your balance")).toBeVisible();
    await expect.soft(page.getByRole("main")).not.toContainText(/bank/i);
    await looks(page, "04-success");

    const [clock, ...others] = firstClocksOf(await sessionOf(context));
    expect(others).toEqual([]);
    const held = onClock(clock.id);
    expect(held.subscriptions.map((s) => [s.test_clock, s.status])).toEqual([[clock.id, "active"]]);
    expect(held.invoices.map((i) => [i.test_clock, i.amount_paid])).toEqual([[clock.id, 900]]);
  });

  await test.step("a year of four customers plays out to the cent, and survives a reload", async () => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Time machine" }).click();
    await expect(page.getByTestId("total-charged")).toHaveText("$9.00");
    await looks(page, "05-time-machine-empty");
    await addCustomer(page, "Marco", "Yearly", 3);
    await addCustomer(page, "Lena", "Monthly", 5);
    await addCustomer(page, "Sam", "Monthly", 1);
    await page.getByRole("button", { name: /^Fails, then recovers/ }).click();
    await daysOf(page, "Lena").nth(7).click();
    await page.getByRole("button", { name: /^Leaves/ }).click();
    await daysOf(page, "Sam").nth(8).click();
    await looks(page, "06-time-machine-built");

    const began = Date.now();
    await page.getByRole("button", { name: "Play the year" }).click();
    const playing = page.getByRole("button", { name: /^(Playing|Setting up)/ });
    await expect(playing).toBeVisible();
    await page.reload();
    await expect(playing).toBeDisabled({ timeout: 30_000 });
    // Say when each period lands, so a slow year shows where the time went.
    const seconds = () => Math.round((Date.now() - began) / 1000);
    const done = page.getByRole("button", { name: "Start a fresh year" });
    let shown = "";
    await expect(async () => {
      const label = (await playing.allTextContents())[0];
      if (label && label !== shown) console.log(`  ${seconds()} s: ${(shown = label)}`);
      expect(await done.count()).toBe(1);
    }).toPass({ timeout: 20 * 60_000, intervals: [1_000] });
    console.log(`The year played in ${seconds()} seconds`);

    await expect(page.getByTestId("total-charged")).toHaveText(usd(YEAR.charged));
    await expect(page.getByTestId("total-fees")).toHaveText(usd(-YEAR.fees));
    await expect(page.getByTestId("total-keep")).toHaveText(usd(YEAR.keep));
    await expect(page.getByTestId("total-active")).toHaveText(YEAR.active);
    await expect(daysOf(page, "Lena").nth(7)).toHaveAttribute("aria-label", /paid after a retry/);
    await expect(daysOf(page, "Sam").nth(9)).toHaveAttribute("aria-label", /subscription cancelled/);

    const { invoices, charged, fees, keep } = YEAR;
    expect(chargedByStripe(await sessionOf(context))).toEqual({ invoices, charged, fees, keep });
  });

  const nav = page.getByRole("navigation", { name: "Main" });

  await test.step("where the money goes shows this year as soon as it has played", async () => {
    await looks(page, "07-time-machine-played");
    await nav.getByRole("link", { name: "Where money goes" }).click();
    // The copy of Stripe is taken after the year ends, so give it a moment, without pressing anything.
    await expect(page.getByTestId("sankey")).toBeVisible({ timeout: 60_000 });
    // One month at a time on screen: the twelve of them add up to the year.
    const picker = page.getByLabel("Month");
    const months = await picker.locator("option").evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
    expect(months).toHaveLength(12);
    const total = { charges: 0, fees: 0, balance: 0 };
    async function addUpWhatIsShown() {
      for (const step of ["charges", "fees", "balance"] as const) {
        const text = await page.locator(`[data-testid="step"][data-step="${step}"]`).getByTestId("step-amount").innerText();
        total[step] += Math.round(Number(text.replace("−", "-").replace(/[$,]/g, "")) * 100);
      }
    }
    expect(await picker.inputValue()).toBe(months[0]); // the latest is on screen already
    await addUpWhatIsShown();
    for (const month of months.slice(1)) {
      const loaded = page.waitForResponse((r) => r.url().endsWith(`/api/flow?month=${month}`));
      await picker.selectOption(month);
      await (await loaded).finished();
      await page.waitForTimeout(300); // let the new amounts draw
      await addUpWhatIsShown();
    }
    expect(total).toEqual({ charges: YEAR.charged, fees: -YEAR.fees, balance: YEAR.keep });
    await picker.selectOption(months[0]);
    await looks(page, "08-where-money-goes");
  });

  await test.step("founder metrics end the year at $25.50 a month from three subscribers", async () => {
    await nav.getByRole("link", { name: "Founder metrics" }).click();
    const value = (id: string) => page.getByTestId(id).getByTestId("stat-value");
    // $9 for Priya, $9 for Lena and $90 / 12 for Marco. Sam has left.
    await expect(value("stat-mrr")).toHaveText("$25.50", { timeout: 60_000 });
    await expect(value("stat-subscribers")).toHaveText("3");
    await looks(page, "09-metrics");
    const { customers, months } = await (await page.request.get("/api/metrics")).json();
    expect(customers).toBe(4);
    expect((months as { charged: number }[]).reduce((sum, m) => sum + m.charged, 0)).toBe(YEAR.charged);
  });

  expect(problems, problems.join("\n")).toEqual([]);
});

test("without an app every screen asks for one, and the removed pages are gone", async ({ page }) => {
  for (const path of ["/pricing", "/time-machine", "/where-money-goes", "/metrics"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Create your app first" })).toBeVisible();
  }
  await looks(page, "10-no-app");
  for (const path of ["/playground", "/upgrades", "/api/playground", "/api/prices"]) {
    expect((await page.request.get(path)).status(), path).toBe(404);
  }
});
