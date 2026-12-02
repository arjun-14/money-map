import { expect, test } from "@playwright/test";

import { createExampleApp, payWithTestCard, wakeApi } from "./helpers";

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
