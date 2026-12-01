import { execFileSync } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

// Real sandbox. The expected numbers are worked out by hand from Stripe's own subscriptions, invoices and
// charges (read with the Stripe CLI), never from the app. It reads the latest time machine year, so a year
// must have been played (`make e2e` for the time machine does that).
test.setTimeout(3 * 60_000);

type Sub = {
  id: string;
  customer: string;
  status: string;
  start_date: number;
  canceled_at: number | null;
  items: { data: { quantity: number; price: { unit_amount: number; recurring: { interval: string } } }[] };
};
type Invoice = { id: string; status: string; amount_paid: number; created: number; attempt_count: number };
type Charge = { status: string; balance_transaction: { net: number; fee: number } };

function stripe<T>(...args: string[]): T[] {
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

/** The customers of the newest "Money Map run" test clocks. */
function latestRunCustomers(): string[] {
  const prefix = "Money Map run ";
  const clocks = stripe<{ id: string; name: string; created: number }>("test_helpers", "test_clocks", "list").filter((c) => c.name?.startsWith(prefix) && !c.name.slice(prefix.length).split(" ")[0].includes("@")); // a visitor's run is "id@session"
  const runOf = (c: { name: string }) => c.name.slice(prefix.length).split(" ")[0];
  const newest = runOf([...clocks].sort((a, b) => b.created - a.created)[0]);
  return clocks
    .filter((c) => runOf(c) === newest)
    .flatMap((c) => stripe<{ id: string }>("customers", "list", "--test-clock", c.id).map((cust) => cust.id));
}

const monthOf = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 7);
const startOfNextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return Date.UTC(y, m, 1) / 1000;
};
const monthlyAmount = (s: Sub) => {
  const { unit_amount, recurring } = s.items.data[0].price;
  return (recurring.interval === "year" ? Math.round(unit_amount / 12) : unit_amount) * s.items.data[0].quantity;
};

function usd(cents: number): string {
  const text = (Math.abs(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  return cents < 0 ? `−${text}` : text;
}

test.beforeAll(async ({ request }) => {
  const api = process.env.API_HEALTH_URL;
  if (api) await request.get(api, { timeout: 120_000 });
});

async function refresh(page: Page) {
  const ingested = page.waitForResponse((r) => r.url().includes("/api/ingest") && r.request().method() === "POST", { timeout: 120_000 });
  const reloaded = page.waitForResponse((r) => r.url().includes("/api/metrics"), { timeout: 120_000 });
  await page.getByRole("button", { name: "Refresh from Stripe" }).click();
  expect((await ingested).ok()).toBe(true);
  await reloaded;
  await expect(page.getByRole("button", { name: "Refresh from Stripe" })).toBeEnabled();
}

const stat = (page: Page, id: string) => page.getByTestId(id).getByTestId("stat-value");

test("every month's MRR, subscribers, failures and collected money match Stripe's own objects", async ({ page }) => {
  const customers = latestRunCustomers();
  const subs = customers.flatMap((c) => stripe<Sub>("subscriptions", "list", "--customer", c, "--status", "all"));
  const invoices = customers.flatMap((c) => stripe<Invoice>("invoices", "list", "--customer", c));
  const charges = customers.flatMap((c) => stripe<Charge>("charges", "list", "--customer", c, "--expand", "data.balance_transaction"));

  await page.goto("/metrics");
  await expect(page.getByTestId("mrr-chart")).toBeVisible();
  await refresh(page);
  await expect(page.getByTestId("coverage")).toContainText(`${customers.length} customers`);

  const months = await page.getByLabel("Month").locator("option").evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
  expect(months.length).toBeGreaterThanOrEqual(12);

  let charged = 0;
  let net = 0;
  let fees = 0;
  for (const month of months) {
    await page.getByLabel("Month").selectOption(month);
    const end = startOfNextMonth(month);
    const start = Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1) / 1000;
    const live = (at: number) => subs.filter((s) => s.start_date < at && (s.canceled_at === null || s.canceled_at >= at));

    // MRR: what the subscriptions that are live at the end of the month are worth per month (yearly / 12).
    await expect(stat(page, "stat-mrr")).toHaveText(usd(live(end).reduce((sum, s) => sum + monthlyAmount(s), 0)));
    await expect(stat(page, "stat-subscribers")).toHaveText(String(live(end).length));

    // Churn: subscriptions cancelled inside the month, out of those live at its start.
    const left = subs.filter((s) => s.canceled_at !== null && s.canceled_at >= start && s.canceled_at < end).length;
    const atStart = live(start).length;
    await expect(stat(page, "stat-churn")).toHaveText(atStart === 0 ? "—" : `${((left / atStart) * 100).toFixed(1)}%`);

    // Failed payments: Stripe's first attempt did not work. Recovered: a later attempt got paid.
    const inMonth = invoices.filter((i) => monthOf(i.created) === month);
    const failed = inMonth.filter((i) => i.attempt_count > 1 || (i.status !== "paid" && i.attempt_count > 0));
    const recovered = failed.filter((i) => i.status === "paid" && i.attempt_count > 1);
    await expect(stat(page, "stat-recovery")).toHaveText(failed.length === 0 ? "—" : `${recovered.length} of ${failed.length}`);

    // What was charged that month, from the invoices.
    const paid = inMonth.reduce((sum, i) => sum + i.amount_paid, 0);
    await expect(page.getByTestId("collected-charged")).toHaveText(usd(paid));
    charged += paid;

    // The bridge adds up to the month's MRR on screen.
    await expect(page.getByText("do not add up")).toHaveCount(0);

    const text = async (id: string) => Math.round(parseFloat((await page.getByTestId(id).textContent())!.replace("−", "-").replace(/[$,]/g, "")) * 100);
    fees += -(await text("collected-fees"));
    net += await text("collected-net");
  }

  // Over the whole year, fees and net equal the balance transactions of the charges Stripe made.
  const succeeded = charges.filter((c) => c.status === "succeeded");
  expect(charged).toBe(invoices.reduce((sum, i) => sum + i.amount_paid, 0));
  expect(fees).toBe(succeeded.reduce((sum, c) => sum + c.balance_transaction.fee, 0));
  expect(net).toBe(succeeded.reduce((sum, c) => sum + c.balance_transaction.net, 0));
});

test("the chart, the month picker and the nav work, in light and dark mode", async ({ page }) => {
  await page.goto("/metrics");
  await expect(page.getByTestId("mrr-chart")).toBeVisible();
  await expect(page.getByRole("link", { name: "Founder metrics" })).toHaveAttribute("aria-current", "page");

  // The newest month is selected first. The oldest has nothing before it to compare with.
  const options = page.getByLabel("Month").locator("option");
  await page.getByLabel("Month").selectOption({ index: (await options.count()) - 1 });
  await expect(page.getByTestId("headline")).toContainText("SafePlate starts with");
  await expect(page.getByTestId("bridge")).toContainText("Ending MRR");

  await page.getByRole("button", { name: "Toggle light and dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByTestId("mrr-chart")).toBeVisible();
  await page.screenshot({ path: "e2e/results/metrics-dark.png", fullPage: true });
});

test("before a year has been played the page says so and points to the time machine", async ({ page }) => {
  await page.route("**/api/metrics", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ currency: "usd", customers: 0, months: [] }) }),
  );
  await page.goto("/metrics");

  await expect(page.getByTestId("no-metrics")).toContainText("No subscribers to measure yet");
  await expect(page.getByTestId("no-metrics").getByRole("link", { name: "time machine" })).toHaveAttribute("href", "/time-machine");
  await expect(page.getByTestId("mrr-chart")).toHaveCount(0);
});

test("when the API cannot be read, the page says so and offers a retry instead of claiming there is no data", async ({ page }) => {
  await page.route("**/api/metrics", (route) => route.fulfill({ status: 404, contentType: "application/json", body: '{"detail":"Not Found"}' }));
  await page.goto("/metrics");

  const message = page.locator("p[role=alert]"); // Next adds its own alert for route changes
  await expect(message).toHaveText("Not Found");
  await expect(page.getByTestId("no-metrics")).toHaveCount(0);

  await page.unroute("**/api/metrics");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("mrr-chart")).toBeVisible();
  await expect(message).toHaveCount(0);
});
