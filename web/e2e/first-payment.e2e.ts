import { expect, test } from "@playwright/test";

import { createExampleApp, firstClocksOf, onClock, payWithTestCard, sessionOf, wakeApi } from "./helpers";

test.beforeAll(async ({ request }) => wakeApi(request));

// Real sandbox payments: Welcome -> Pricing -> Stripe hosted Checkout -> webhook -> success page.
test("welcome, create an app, pay monthly with the 4242 test card, see the fee and what you keep", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Follow every dollar");
  await page.getByRole("link", { name: "Create your app", exact: true }).click();
  await page.getByRole("button", { name: "Fill with an example" }).click();
  await page.getByRole("button", { name: "Create TaskTide in the sandbox" }).click();

  await page.waitForURL(/\/pricing/, { timeout: 60_000 });
  await expect(page.getByText("$9.00").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("$90.00").first()).toBeVisible();
  await expect(page.getByText("2 months free")).toBeVisible();
  await page.getByRole("button", { name: "Subscribe monthly" }).click();

  await payWithTestCard(page, "Priya Test");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Priya Test just subscribed to TaskTide", {
    timeout: 30_000,
  });
  await expect(page.getByText("Payment succeeded")).toBeVisible();
  await expect(page.getByText("Follow the $9.00")).toBeVisible();
  await expect(page.getByText("−$0.56")).toBeVisible();
  await expect(page.getByText("$8.44").first()).toBeVisible();
  await expect(page.getByText("93.8%")).toBeVisible();
  await expect(page.getByText("Next: fast forward a year")).toBeVisible();

  // Coming back to the pricing page remembers the payment instead of acting like a first visit.
  await page.getByRole("link", { name: "Your first dollar" }).click();
  await page.waitForURL(/\/pricing/);
  await expect(page.getByText(/You subscribed to Pro monthly/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay again (new test customer)" })).toHaveCount(2);
  await page.getByRole("link", { name: "View your payment →" }).click();
  await expect(page.getByText("Follow the $9.00")).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await page.getByRole("button", { name: "Forget this" }).click();
  await expect(page.getByText(/You subscribed to/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Subscribe monthly" })).toBeVisible();
});

test("light by default, even on a dark system; the saved choice wins", async ({ browser }) => {
  const ctx = await browser.newContext({ colorScheme: "dark" });
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "Toggle light and dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await ctx.close();
});

test("pay yearly: the success page shows $90.00, the fee, and 'every year'", async ({ page }) => {
  await createExampleApp(page);
  await page.getByRole("button", { name: "Subscribe yearly" }).click();

  await payWithTestCard(page, "Yara Test");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Yara Test just subscribed", {
    timeout: 30_000,
  });
  await expect(page.getByText("Follow the $90.00")).toBeVisible();
  // 2.9% of $90.00 is $2.61, plus 30 cents
  await expect(page.getByText("−$2.91")).toBeVisible();
  await expect(page.getByText("$87.09").first()).toBeVisible();
});

test("the paying customer lives on a test clock, and paying again swaps in a new one", async ({ page, context }) => {
  test.setTimeout(4 * 60_000);
  await createExampleApp(page);
  const session = await sessionOf(context);
  await page.getByRole("button", { name: "Subscribe monthly" }).click();
  await payWithTestCard(page, "Cleo Clock");
  await expect(page.getByText("−$0.56")).toBeVisible({ timeout: 30_000 });

  const [first, ...others] = firstClocksOf(session);
  expect(others).toEqual([]);
  const held = onClock(first.id);
  expect(held.customers.map((c) => c.name)).toEqual(["Cleo Clock"]);
  expect(held.subscriptions.map((s) => [s.test_clock, s.status])).toEqual([[first.id, "active"]]);
  expect(held.invoices.map((i) => [i.test_clock, i.amount_paid])).toEqual([[first.id, 900]]);

  // A checkout that is opened and abandoned leaves the paid customer alone.
  await page.goto("/pricing");
  await page.getByRole("button", { name: "Pay again (new test customer)" }).first().click();
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  expect(firstClocksOf(session).map((c) => c.id)).toContain(first.id);

  // Paying again leaves one clock: the new one. The abandoned and the replaced are gone.
  await page.goto("/pricing");
  await page.getByRole("button", { name: "Pay again (new test customer)" }).first().click();
  await payWithTestCard(page, "Nia Next");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Nia Next just subscribed", { timeout: 30_000 });
  await expect.poll(() => firstClocksOf(session).length, { timeout: 60_000 }).toBe(1);
  const [kept] = firstClocksOf(session);
  expect(kept.id).not.toBe(first.id);
  expect(onClock(kept.id).customers.map((c) => c.name)).toEqual(["Nia Next"]);
});
