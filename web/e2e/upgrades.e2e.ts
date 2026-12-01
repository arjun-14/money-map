import { expect, test } from "@playwright/test";

// Real sandbox: sets up a test clock customer, previews at a day, then really upgrades.
test.setTimeout(3 * 60_000);

test.beforeAll(async ({ request }) => {
  const api = process.env.API_HEALTH_URL;
  if (api) await request.get(api, { timeout: 120_000 });
});

test("preview, then upgrade: the invoice matches the preview, every line is explained", async ({ page }) => {
  await page.goto("/upgrades");
  await page.getByRole("button", { name: /^Set up the customer$|^Start over with a new customer$/ }).click();

  // Move the slider to December 14 (noon UTC). The sandbox's numbers for that day are fixed.
  await page.getByLabel("Change happens on").fill("14");
  await expect(page.getByTestId("day-label")).toHaveText("December 14");
  await expect(page.getByTestId("preview-total")).toHaveText("$81.59", { timeout: 30_000 });

  const lines = page.getByTestId("invoice-line");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("−$5.08");
  await expect(lines.nth(1)).toContainText("$86.67");
  // Every line carries a plain English explanation.
  const explanations = page.getByTestId("line-explanation");
  await expect(explanations).toHaveCount(2);
  for (const text of await explanations.allTextContents()) expect(text.length).toBeGreaterThan(30);
  await expect(explanations.nth(0)).toContainText("Credit for about 18 unused days of the monthly plan");
  await expect(page.getByTestId("key-number")).toHaveText("$5.08");

  // Moving the slider asks Stripe again: a later day credits less.
  await page.getByLabel("Change happens on").fill("30");
  await expect(page.getByTestId("preview-total")).toHaveText("$82.29", { timeout: 30_000 });
  await page.getByLabel("Change happens on").fill("14");
  await expect(page.getByTestId("preview-total")).toHaveText("$81.59", { timeout: 30_000 });

  await page.getByRole("button", { name: "Confirm upgrade in the sandbox" }).click();
  await expect(page.getByTestId("invoice-total")).toHaveText("$81.59", { timeout: 90_000 });
  await expect(page.getByTestId("match")).toContainText("The preview said $81.59 and Stripe charged $81.59. They match.");
  // 2.9% + 30c of $81.59 is $2.67, read from the balance transaction (checked with `stripe balance_transactions list`).
  await expect(page.getByTestId("key-number")).toHaveText("$78.92");
  await expect(page.getByText("$2.67 went to Stripe")).toBeVisible();

  // A reload shows the same saved result, and the plan can no longer be changed.
  await page.reload();
  await expect(page.getByTestId("invoice-total")).toHaveText("$81.59");
  await expect(page.getByTestId("match")).toContainText("They match");
  await expect(page.getByLabel("Upgraded on")).toBeDisabled();
});
