import { expect, test, type Frame, type Page } from "@playwright/test";

// One visitor's whole journey on their own app, in a real browser against the real sandbox:
// welcome -> create -> pricing -> pay -> success -> home (continue) -> time machine -> upgrades -> metrics ->
// where money goes -> playground -> build a second app (no yearly) and check nothing leaks from the first.
// Soft assertions: one run reports every problem it finds, not just the first.

const SHOTS = process.env.SHOTS ?? "e2e/results/shots";

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {}); // Stripe pages never go idle
  await page.waitForTimeout(600); // let numbers and charts finish drawing
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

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

async function pay(page: Page, name: string) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  const form = await checkoutFrame(page);
  await shot(page, "checkout");
  await form.getByRole("textbox", { name: "Email" }).fill("tester@example.com");
  await form.getByRole("button", { name: "Card", exact: true }).click();
  await form.getByRole("textbox", { name: "Card number" }).fill("4242424242424242");
  await form.getByRole("textbox", { name: "Expiration (MM/YY)" }).fill("12 / 34");
  await form.getByRole("textbox", { name: "Security code" }).fill("123");
  await form.getByRole("textbox", { name: "Name on card" }).fill(name);
  await form.getByRole("textbox", { name: "ZIP code" }).fill("94107");
  await form.getByRole("checkbox", { name: "Save my information for faster checkout" }).uncheck();
  await form.getByRole("button", { name: "Subscribe", exact: true }).click();
  await page.waitForURL(/\/success\?session_id=cs_test_/, { timeout: 60_000 });
}

async function createApp(page: Page, { name, price, yearly }: { name: string; price: number; yearly: boolean }) {
  await page.goto("/create");
  await page.getByLabel("App name").fill(name);
  await page.getByLabel("Monthly price").fill(String(price));
  const box = page.getByRole("checkbox", { name: /yearly plan/ });
  if ((await box.isChecked()) !== yearly) await box.click();
  await page.getByRole("button", { name: `Create ${name} in the sandbox` }).click();
  await page.waitForURL(/\/pricing$/, { timeout: 60_000 });
}

test("a new app, start to finish", async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`JS error on ${page.url()}: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/checkout\.stripe|stripe\.com|favicon|status of 404/.test(m.text() + page.url()))
      problems.push(`console.error on ${page.url()}: ${m.text()}`);
  });
  page.on("response", (r) => {
    const u = r.url();
    if (r.status() >= 400 && u.includes("localhost") && !u.includes("/_next/") && !/\/(runs|upgrades)\/latest$/.test(u))
      problems.push(`HTTP ${r.status()} ${r.request().method()} ${u}`);
  });

  // ---- 1. Welcome, no app yet
  await page.goto("/");
  await expect.soft(page.getByRole("link", { name: /Create your own app/ })).toBeVisible();
  await expect.soft(page.getByTestId("continue-card")).toHaveCount(0);
  await expect.soft(page.getByText("Start the tour")).toBeVisible();
  await shot(page, "01-welcome");

  // ---- 2. Create page
  await page.getByRole("link", { name: /Create your own app/ }).click();
  await expect(page).toHaveURL(/\/create$/);
  const body = page.locator("body");
  await expect.soft(body).not.toContainText("Step 1 of 1");
  await expect.soft(body).not.toContainText("What Stripe is doing");
  await expect.soft(body).not.toContainText("Pricing page");
  await expect.soft(page.getByRole("link", { name: /Back/ })).toHaveCount(0);
  await page.getByLabel("App name").fill("GigaChad");
  await page.getByLabel("Monthly price").fill("12");
  await expect.soft(page.getByTestId("preview")).toContainText("$120");
  await shot(page, "02-create");
  await page.getByRole("button", { name: "Create GigaChad in the sandbox" }).click();
  await page.waitForURL(/\/pricing$/, { timeout: 60_000 });

  // ---- 3. Pricing on the new app
  await expect.soft(page.getByTestId("app-name")).toHaveText("GigaChad");
  await expect.soft(page.getByText("GigaChad · your first dollar")).toBeVisible();
  await expect.soft(page.getByText("$12.00").first()).toBeVisible();
  await expect.soft(page.getByText("$120.00").first()).toBeVisible();
  await expect.soft(page.getByText("Save $24.00 a year")).toBeVisible();
  await expect.soft(page.getByText("4242 4242 4242 4242")).toBeVisible();
  await expect.soft(page.getByRole("status").filter({ hasText: "You subscribed" })).toHaveCount(0);
  await expect.soft(body).not.toContainText("Back to SafePlate");
  await expect.soft(body).not.toContainText("Create your own app");
  await expect.soft(body).not.toContainText("SafePlate");
  await expect.soft(body).not.toContainText("$9.00");
  // The server drew the sidebar box: it is in the raw HTML, so it cannot flash in.
  const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const raw = await (await page.request.get("/pricing", { headers: { cookie } })).text();
  expect.soft(raw, "sidebar box is in the server HTML").toContain("GigaChad");
  await shot(page, "03-pricing");

  // ---- 4. Logo goes home, home offers to continue
  await page.getByRole("link", { name: "Money Map home" }).click();
  await expect(page).toHaveURL(/localhost:\d+\/$/);
  await expect.soft(page.getByTestId("continue-card")).toContainText("GigaChad");
  await shot(page, "04-home-with-app");
  await page.getByRole("link", { name: "Continue with GigaChad" }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect.soft(page.getByText("$12.00").first()).toBeVisible();

  // ---- 5. Pay monthly with the test card
  await page.getByRole("button", { name: "Subscribe monthly" }).click();
  await pay(page, "Gia Tester");
  await expect.soft(page.getByRole("heading", { level: 1 })).toContainText("Gia Tester just subscribed to GigaChad", { timeout: 30_000 });
  await expect.soft(page.getByText("Follow the $12.00")).toBeVisible();
  await expect.soft(page.getByText("−$0.65")).toBeVisible(); // 2.9% of 12.00 is 35 cents, plus 30
  await expect.soft(page.getByText("$11.35").first()).toBeVisible();
  const tm = page.getByRole("link", { name: "Open the time machine" });
  await expect.soft(tm).toBeVisible();
  await shot(page, "05-success");

  // ---- 6. Back on pricing: the banner belongs to this app
  await page.getByRole("link", { name: "Your first dollar" }).click();
  await expect.soft(page.getByRole("status").filter({ hasText: "You subscribed to Pro monthly" })).toContainText("$12.00");
  await shot(page, "06-pricing-after-pay");

  // ---- 7. Time machine: this app's prices, play a year
  await page.getByRole("link", { name: "Time machine" }).click();
  await expect.soft(page.getByRole("button", { name: "Monthly $12" }).first()).toBeVisible();
  await expect.soft(page.getByRole("button", { name: "Yearly $120" }).first()).toBeVisible();
  await expect.soft(body).not.toContainText("$9");
  await shot(page, "07-time-machine-before");
  await page.getByRole("button", { name: /^Play the year$|^Play again$/ }).click();
  await expect(page.getByTestId("sandbox-date")).toHaveText("Nov 1, 2027", { timeout: 8 * 60_000 });
  await expect.soft(page.getByRole("button", { name: "Play again" })).toBeVisible();
  await expect.soft(page.getByTestId("total-charged")).not.toHaveText("$0.00");
  await shot(page, "08-time-machine-played");

  // ---- 8. Upgrades
  await page.getByRole("link", { name: "Upgrades" }).click();
  await expect.soft(body).not.toContainText("SafePlate");
  await expect.soft(body).not.toContainText("$9");
  await shot(page, "09-upgrades-before");
  await page.getByRole("button", { name: "Set up the customer" }).click();
  await expect(page.getByText(/Upgrades · .*GigaChad monthly/)).toBeVisible({ timeout: 90_000 });
  await expect.soft(page.getByText(/Remaining time on GigaChad/)).toBeVisible({ timeout: 90_000 });
  await expect.soft(body).not.toContainText("$9.00");
  await expect.soft(body).not.toContainText("SafePlate");
  await shot(page, "10-upgrades-ready");

  // ---- 9. Founder metrics
  await page.getByRole("link", { name: "Founder metrics" }).click();
  await page.getByRole("button", { name: "Refresh from Stripe" }).click();
  await expect(page.getByTestId("headline")).toContainText("GigaChad", { timeout: 120_000 });
  await expect.soft(body).not.toContainText("SafePlate");
  await shot(page, "11-metrics");

  // ---- 10. Where money goes
  await page.getByRole("link", { name: "Where money goes" }).click();
  await page.getByRole("button", { name: "Refresh from Stripe" }).click();
  await expect(page.getByTestId("headline")).toContainText("charged", { timeout: 120_000 });
  await expect.soft(body).not.toContainText("SafePlate");
  await shot(page, "12-where-money-goes");

  // ---- 11. Playground
  await page.getByRole("link", { name: "Pricing playground" }).click();
  await expect.soft(page.getByTestId("headline")).toContainText("What if GigaChad cost");
  await expect.soft(body).not.toContainText("SafePlate");
  await shot(page, "13-playground");

  // ---- 12. Build a second app, no yearly plan: nothing from the first may leak
  await page.goto("/");
  await page.getByRole("link", { name: "Build a new app" }).click();
  await page.getByLabel("App name").fill("JungleBook");
  await page.getByLabel("Monthly price").fill("20");
  const box = page.getByRole("checkbox", { name: /yearly plan/ });
  if (await box.isChecked()) await box.click();
  await page.getByRole("button", { name: "Create JungleBook in the sandbox" }).click();
  await page.waitForURL(/\/pricing$/, { timeout: 60_000 });
  await expect.soft(page.getByTestId("app-name")).toHaveText("JungleBook");
  await expect.soft(page.getByText("JungleBook · your first dollar")).toBeVisible();
  await expect.soft(page.getByText("$20.00").first()).toBeVisible();
  await expect.soft(page.getByText("Pro yearly")).toHaveCount(0);
  await expect.soft(body).not.toContainText("GigaChad");
  await expect.soft(body).not.toContainText("$12.00");
  await expect.soft(page.getByRole("status").filter({ hasText: "You subscribed" })).toHaveCount(0);
  await shot(page, "14-second-app-pricing");

  // Reload and back/forward must not resurrect the first app.
  await page.reload();
  await expect.soft(page.getByText("JungleBook · your first dollar")).toBeVisible();
  await page.goto("/time-machine");
  await expect.soft(page.getByRole("button", { name: "Monthly $20" }).first()).toBeVisible();
  await expect.soft(page.getByRole("button", { name: /Yearly/ })).toHaveCount(0);
  await expect.soft(body).not.toContainText("$12");
  await shot(page, "15-second-app-time-machine");
  await page.goBack();
  await expect.soft(page.getByText("JungleBook · your first dollar")).toBeVisible();

  // The server's own HTML (what is on screen before any script runs) must already name the right app and
  // never mention the demo or the first app, on every screen.
  const cookie2 = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  for (const path of ["/pricing", "/time-machine", "/upgrades", "/where-money-goes", "/metrics", "/playground"]) {
    const full = await (await page.request.get(path, { headers: { cookie: cookie2 } })).text();
    const html = full.replace(/<script[\s\S]*?<\/script>/g, ""); // what a person could read; scripts hold framework code
    expect.soft(html, `${path}: server HTML has the app name`).toContain("JungleBook");
    expect.soft(html, `${path}: server HTML never says SafePlate`).not.toContain("SafePlate");
    expect.soft(html, `${path}: server HTML never says GigaChad`).not.toContain("GigaChad");
    expect.soft(html, `${path}: server HTML never says $9`).not.toMatch(/\$9\b(?!\d)/);
  }

  // A second app has no payments yet: every screen, once loaded, must say so and name JungleBook.
  await page.goto("/metrics");
  await expect.soft(page.getByTestId("headline")).toContainText("JungleBook");
  await shot(page, "16-second-app-metrics");
  await expect.soft(body, "no money carried over from the first app").not.toContainText("$34.00");
  await expect.soft(page.getByText("No subscribers to measure yet")).toBeVisible();
  await expect.soft(body).not.toContainText("GigaChad");
  await expect.soft(body).not.toContainText("SafePlate");
  await page.goto("/where-money-goes");
  await shot(page, "17-second-app-flow");
  await expect.soft(page.getByText("No money has moved yet")).toBeVisible();
  await expect.soft(body).not.toContainText("GigaChad");
  await expect.soft(body).not.toContainText("$9 payment");
  await page.goto("/playground");
  await expect.soft(page.getByTestId("headline")).toContainText("What if JungleBook cost");
  await shot(page, "18-second-app-playground");
  await expect.soft(page.getByText("No customers to rerun yet")).toBeVisible();
  await expect.soft(body).not.toContainText("GigaChad");
  await expect.soft(body).not.toContainText("SafePlate");
  await page.goto("/upgrades");
  await shot(page, "19-second-app-upgrades");
  await expect.soft(page.getByText("Upgrades need a yearly plan")).toBeVisible();
  await expect.soft(body).not.toContainText("GigaChad");
  await expect.soft(body).not.toContainText("SafePlate");

  // ---- 13. Dark mode on a few screens
  await page.goto("/pricing");
  await page.getByRole("button", { name: /dark|theme|mode/i }).first().click();
  await shot(page, "20-dark-pricing");

  expect(problems, `Console and network problems:\n${problems.join("\n")}`).toEqual([]);
  await context.close();
});
