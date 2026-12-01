import { execFileSync } from "node:child_process";

import { expect, test } from "@playwright/test";

// Real sandbox. Expected numbers come from Stripe's own charges (read with the Stripe CLI), worked out by
// hand here, never from the app. It reads the latest time machine year, so a year must have been played
// and ingested (open Founder metrics and press Refresh from Stripe).
test.setTimeout(3 * 60_000);

type Charge = { status: string; amount: number; balance_transaction: { net: number; fee: number } };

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

function latestRunCustomers(): string[] {
  const prefix = "Money Map run ";
  const clocks = stripe<{ id: string; name: string; created: number }>("test_helpers", "test_clocks", "list").filter((c) => c.name?.startsWith(prefix) && !c.name.slice(prefix.length).split(" ")[0].includes("@")); // a visitor's run is "id@session"
  const runOf = (c: { name: string }) => c.name.slice(prefix.length).split(" ")[0];
  const newest = runOf([...clocks].sort((a, b) => b.created - a.created)[0]);
  return clocks
    .filter((c) => runOf(c) === newest)
    .flatMap((c) => stripe<{ id: string }>("customers", "list", "--test-clock", c.id).map((cust) => cust.id));
}

function usd(cents: number): string {
  const text = (Math.abs(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  return cents < 0 ? `−${text}` : text;
}

const estimate = (amount: number) => Math.round(amount * 0.029) + 30; // Stripe's published card fee

test.beforeAll(async ({ request }) => {
  const api = process.env.API_HEALTH_URL;
  if (api) await request.get(api, { timeout: 120_000 });
});

test("the played column matches Stripe's charges, and the slider reruns them within 500 ms", async ({ page, request }) => {
  const charges = latestRunCustomers()
    .flatMap((c) => stripe<Charge>("charges", "list", "--customer", c, "--expand", "data.balance_transaction"))
    .filter((c) => c.status === "succeeded");
  await request.post("/api/ingest", { timeout: 120_000 });

  await page.goto("/playground");
  const played = page.getByTestId("played");
  await expect(played.getByTestId("charged")).toHaveText(usd(charges.reduce((s, c) => s + c.amount, 0)));
  await expect(played.getByTestId("fees")).toHaveText(usd(-charges.reduce((s, c) => s + c.balance_transaction.fee, 0)));
  await expect(played.getByTestId("keep")).toHaveText(usd(charges.reduce((s, c) => s + c.balance_transaction.net, 0)));

  // Rerun the same charges at $15 a month and $150 a year. A charge of $90 was a yearly one.
  const rerun = charges.map((c) => (c.amount >= 5000 ? 15000 : 1500));
  const newCharged = rerun.reduce((s, p) => s + p, 0);
  const newFees = rerun.reduce((s, p) => s + estimate(p), 0);
  const delta = newCharged - newFees - charges.reduce((s, c) => s + c.balance_transaction.net, 0);

  const monthly = page.getByLabel("Monthly price for SafePlate Pro");
  const started = Date.now();
  await monthly.fill("15");
  await expect(page.getByTestId("delta")).toHaveText(`${delta >= 0 ? "+" : "−"}${usd(Math.abs(delta))}`, { timeout: 500 });
  console.log(`slider to screen: ${Date.now() - started} ms`);
  await expect(page.getByTestId("headline")).toHaveText("What if SafePlate cost $15?");
  await expect(page.getByTestId("yearly-label")).toHaveText("$150"); // two months free, until you set it yourself
  const next = page.getByTestId("rerun");
  await expect(next.getByTestId("charged")).toHaveText(usd(newCharged));
  await expect(next.getByTestId("fees")).toHaveText(usd(-newFees));
  await expect(next.getByTestId("keep")).toHaveText(usd(newCharged - newFees));
});

test("the 5% leave toggle only changes the new column", async ({ page }) => {
  await page.goto("/playground");
  const played = await page.getByTestId("played").getByTestId("keep").textContent();
  const before = await page.getByTestId("rerun").getByTestId("charged").textContent();

  await page.getByRole("button", { name: /5% of customers leave/ }).click();

  await expect(page.getByRole("button", { name: /Assuming 5%/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("played").getByTestId("keep")).toHaveText(played!);
  await expect(page.getByTestId("rerun").getByTestId("charged")).not.toHaveText(before!);
});

// Needs the API's Stripe key to have Prices (write).
test("Create this price in Stripe puts it on the pricing page, and Restore brings $9 and $90 back", async ({ page, request }) => {
  try {
    await page.goto("/playground");
    await page.getByLabel("Monthly price for SafePlate Pro").fill("12");
    await page.getByRole("button", { name: "Create this price in Stripe" }).click();
    await expect(page.getByTestId("notice")).toContainText("$12 a month and $120 a year", { timeout: 30_000 });

    await expect(async () => {
      await page.goto("/pricing");
      await expect(page.getByText("$12.00", { exact: true }).first()).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByText("$120.00", { exact: true }).first()).toBeVisible();

    await page.goto("/playground");
    await page.getByRole("button", { name: "Restore $9 and $90" }).click();
    await expect(page.getByTestId("notice")).toContainText("$9 a month and $90 a year", { timeout: 30_000 });
    await expect(async () => {
      await page.goto("/pricing");
      await expect(page.getByText("$9.00", { exact: true }).first()).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });
  } finally {
    await request.post("/api/prices/restore"); // never leave the sandbox on a demo price
  }
});

test("a refused price change shows the reason", async ({ page }) => {
  await page.route("**/api/prices", (route) =>
    route.fulfill({ status: 429, contentType: "application/json", body: '{"detail":"Too many price changes this hour. Try again later."}' }),
  );
  await page.goto("/playground");

  await page.getByRole("button", { name: "Create this price in Stripe" }).click();

  await expect(page.locator("p[role=alert]")).toHaveText("Too many price changes this hour. Try again later.");
  await expect(page.getByTestId("notice")).toHaveCount(0);
});

test("before a year has been played the page says so and points to the time machine", async ({ page }) => {
  await page.route("**/api/playground", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: '{"currency":"usd","customers":[]}' }),
  );
  await page.goto("/playground");

  await expect(page.getByTestId("no-customers")).toBeVisible();
  await expect(page.getByTestId("no-customers").getByRole("link", { name: "time machine" })).toHaveAttribute("href", "/time-machine");
});

test("when the API cannot be read, the page says so and offers a retry", async ({ page }) => {
  await page.route("**/api/playground", (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"detail":"boom"}' }));
  await page.goto("/playground");

  await expect(page.locator("p[role=alert]")).toHaveText("boom");
  await expect(page.getByTestId("no-customers")).toHaveCount(0);
  await page.unroute("**/api/playground");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("played")).toBeVisible();
});

test("the sidebar links to the playground, and dark mode keeps it readable", async ({ page }) => {
  await page.goto("/metrics");
  await page.getByRole("link", { name: "Pricing playground" }).click();
  await expect(page).toHaveURL(/\/playground$/);
  await expect(page.getByRole("link", { name: "Pricing playground" })).toHaveAttribute("aria-current", "page");

  await page.getByRole("button", { name: /dark|light|theme/i }).first().click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByTestId("delta")).toBeVisible();
});
