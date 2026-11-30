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

// Real sandbox payment: Subscribe -> Stripe hosted Checkout -> webhook -> success page.
test("subscribe, pay with the 4242 test card, see the fee and what you keep", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Subscribe to SafePlate" }).click();
  await page.waitForURL(/checkout\.stripe\.com/);

  const form = await checkoutFrame(page);
  await form.getByRole("textbox", { name: "Email" }).fill("priya@example.com");
  await form.getByRole("button", { name: "Card", exact: true }).click();
  await form.getByRole("textbox", { name: "Card number" }).fill("4242424242424242");
  await form.getByRole("textbox", { name: "Expiration (MM/YY)" }).fill("12 / 34");
  await form.getByRole("textbox", { name: "Security code" }).fill("123");
  await form.getByRole("textbox", { name: "Name on card" }).fill("Priya Test");
  await form.getByRole("textbox", { name: "ZIP code" }).fill("94107");
  // Skip Stripe Link sign-up, which would ask for a phone number.
  await form.getByRole("checkbox", { name: "Save my information for faster checkout" }).uncheck();
  await form.getByRole("button", { name: "Subscribe", exact: true }).click();

  await page.waitForURL(/\/success\?session_id=cs_test_/, { timeout: 60_000 });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Priya Test just subscribed", {
    timeout: 30_000,
  });
  await expect(page.getByText("Payment succeeded")).toBeVisible();
  await expect(page.getByText("Follow the $9.00")).toBeVisible();
  await expect(page.getByText("−$0.56")).toBeVisible();
  await expect(page.getByText("$8.44").first()).toBeVisible();
  await expect(page.getByText("93.8%")).toBeVisible();
});
