import { expect, test, type Frame, type Page } from "@playwright/test";

// Stripe's hosted Checkout renders its form inside an iframe; find the one with the email box.
async function checkoutFrame(page: Page): Promise<Frame> {
  const email = (f: Frame) => f.getByRole("textbox", { name: "Email" });
  await expect
    .poll(async () => {
      for (const f of page.frames()) if (await email(f).count()) return true;
      return false;
    }, { timeout: 30_000 })
    .toBe(true);
  for (const f of page.frames()) if (await email(f).count()) return f;
  throw new Error("Checkout form frame not found");
}

async function payWithTestCard(page: Page, name: string) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  const form = await checkoutFrame(page);
  await form.getByRole("textbox", { name: "Email" }).fill("priya@example.com");
  await form.getByRole("button", { name: "Card", exact: true }).click();
  await form.getByRole("textbox", { name: "Card number" }).fill("4242424242424242");
  await form.getByRole("textbox", { name: "Expiration (MM/YY)" }).fill("12 / 34");
  await form.getByRole("textbox", { name: "Security code" }).fill("123");
  await form.getByRole("textbox", { name: "Name on card" }).fill(name);
  await form.getByRole("textbox", { name: "ZIP code" }).fill("94107");
  // Skip Stripe Link sign-up, which would ask for a phone number.
  await form.getByRole("checkbox", { name: "Save my information for faster checkout" }).uncheck();
  await form.getByRole("button", { name: "Subscribe", exact: true }).click();
  await page.waitForURL(/\/success\?session_id=cs_test_/, { timeout: 60_000 });
}

// A free Render API sleeps when idle; wake it before the first page that needs it.
test.beforeAll(async ({ request }) => {
  const api = process.env.API_HEALTH_URL;
  if (api) await request.get(api, { timeout: 120_000 });
});

// Real sandbox payments: Welcome -> Pricing -> Stripe hosted Checkout -> webhook -> success page.
test("welcome, explore, pay monthly with the 4242 test card, see the fee and what you keep", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Follow every dollar");
  await page.getByRole("link", { name: /Explore SafePlate/ }).click();

  await page.waitForURL(/\/pricing/);
  await expect(page.getByText("$9.00").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("$90.00").first()).toBeVisible();
  await expect(page.getByText("2 months free")).toBeVisible();
  await page.getByRole("button", { name: "Subscribe monthly" }).click();

  await payWithTestCard(page, "Priya Test");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Priya Test just subscribed", {
    timeout: 30_000,
  });
  await expect(page.getByText("Payment succeeded")).toBeVisible();
  await expect(page.getByText("Follow the $9.00")).toBeVisible();
  await expect(page.getByText("−$0.56")).toBeVisible();
  await expect(page.getByText("$8.44").first()).toBeVisible();
  await expect(page.getByText("93.8%")).toBeVisible();
  await expect(page.getByText("every month")).toBeVisible();
});

test("pay yearly: the success page shows $90.00, the fee, and 'every year'", async ({ page }) => {
  await page.goto("/pricing");
  await page.getByRole("button", { name: "Subscribe yearly" }).click();

  await payWithTestCard(page, "Yara Test");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Yara Test just subscribed", {
    timeout: 30_000,
  });
  await expect(page.getByText("Follow the $90.00")).toBeVisible();
  // 2.9% of $90.00 is $2.61, plus 30 cents
  await expect(page.getByText("−$2.91")).toBeVisible();
  await expect(page.getByText("$87.09").first()).toBeVisible();
  await expect(page.getByText("every year")).toBeVisible();
});
