import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type BrowserContext, type Frame, type Page } from "@playwright/test";

// Real sandbox, real API. Every visitor here is a separate browser context, so they share nothing but Stripe.
// Apps made by these tests are deleted by the nightly cleanup (or the lazy cleanup on the next create).

async function visitor(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

async function createApp(page: Page, { name, price, yearly }: { name: string; price: number; yearly: boolean }) {
  await page.goto("/");
  await page.getByRole("link", { name: /Create your own app/ }).click();
  await expect(page).toHaveURL(/\/create$/);
  await page.getByLabel("App name").fill(name);
  await page.getByLabel("Monthly price").fill(String(price));
  const box = page.getByRole("checkbox", { name: /yearly plan/ });
  if ((await box.isChecked()) !== yearly) await box.click();
  await page.getByRole("button", { name: `Create ${name} in the sandbox` }).click();
  await page.waitForURL(/\/pricing$/, { timeout: 60_000 });
}

test("the live preview follows the form before anything is created", async ({ page }) => {
  await page.goto("/create");

  await expect(page.getByTestId("preview-name")).toHaveText("TaskTide"); // the starter name until you type
  await page.getByLabel("App name").fill("Lumen");
  await page.getByLabel("Monthly price").fill("7");

  const preview = page.getByTestId("preview");
  await expect(preview.getByTestId("preview-name")).toHaveText("Lumen");
  await expect(preview).toContainText("$7");
  await expect(preview).toContainText("$70"); // ten months: two are free
  await page.getByRole("checkbox", { name: /yearly plan/ }).click();
  await expect(preview).not.toContainText("Pro yearly");
  await expect(page.getByTestId("session-tag")).toHaveText(/metadata\.session = "mm_\w{4}"/);
  // Nothing exists yet, so the browser holds no session.
  expect((await page.context().cookies()).some((c) => c.name === "mm_session")).toBe(false);
});

test("two browsers creating different apps never see each other's app", async ({ browser }) => {
  const a = await visitor(browser);
  const b = await visitor(browser);
  const stranger = await visitor(browser);

  await createApp(a.page, { name: "TaskTide", price: 12, yearly: true });
  await createApp(b.page, { name: "Lumen", price: 7, yearly: false });

  // Each pricing page is built from that visitor's own Product and Prices in Stripe.
  await expect(a.page.getByText("TaskTide · your first dollar")).toBeVisible();
  await expect(a.page.getByText("$12.00")).toBeVisible();
  await expect(a.page.getByText("$120.00")).toBeVisible();
  await expect(b.page.getByText("Lumen · your first dollar")).toBeVisible();
  await expect(b.page.getByText("$7.00")).toBeVisible();
  await expect(b.page.getByText("Pro yearly")).toHaveCount(0);
  await expect(a.page.getByText("Lumen")).toHaveCount(0);
  await expect(b.page.getByText("TaskTide")).toHaveCount(0);
  await expect(a.page.getByTestId("app-name")).toHaveText("TaskTide");
  await expect(b.page.getByTestId("app-name")).toHaveText("Lumen");

  // The API agrees, for each browser's own cookie.
  const plansOf = async (p: Page) => (await (await p.request.get("/api/plans")).json()).product.name;
  expect(await plansOf(a.page)).toBe("TaskTide");
  expect(await plansOf(b.page)).toBe("Lumen");
  for (const p of [a.page, b.page]) {
    expect((await p.request.get("/api/time-machine/runs/latest")).status()).toBe(404); // nobody has played a year
    expect((await p.request.get("/api/upgrades/latest")).status()).toBe(404);
  }

  // A visitor with no app at all still sees SafePlate, untouched.
  await stranger.page.goto("/pricing");
  await expect(stranger.page.getByText("SafePlate · your first dollar")).toBeVisible();
  await expect(stranger.page.getByText("$9.00")).toBeVisible();
  await expect(stranger.page.getByText("TaskTide")).toHaveCount(0);
  await expect(stranger.page.getByText("Lumen")).toHaveCount(0);

  await Promise.all([a, b, stranger].map((v) => v.context.close()));
});

test("a created app runs on the other screens too, and Back to SafePlate leaves it", async ({ browser }) => {
  const { context, page } = await visitor(browser);
  await createApp(page, { name: "Nimbus", price: 10, yearly: true });

  // Founder metrics and the playground are named for the app, and empty until a year is played.
  await page.getByRole("link", { name: "Founder metrics" }).click();
  await expect(page.getByTestId("headline")).toHaveText("How is Nimbus doing?");
  await page.getByRole("link", { name: "Pricing playground" }).click();
  await expect(page.getByTestId("headline")).toContainText("What if Nimbus cost");

  // The upgrade demo prices the customer on Nimbus's own plans: $10 a month, then yearly at $100.
  await page.getByRole("link", { name: "Upgrades" }).click();
  await expect(page.getByRole("main").getByText(/SafePlate/)).toHaveCount(0); // the sidebar's "Back to SafePlate" is not content
  await page.getByRole("button", { name: "Set up the customer" }).click();
  await expect(page.getByText("Upgrades · Priya, Nimbus monthly")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Remaining time on Nimbus/)).toBeVisible({ timeout: 60_000 });

  // Back to SafePlate drops the cookie and every screen reads the demo again.
  await page.getByRole("button", { name: "Back to SafePlate" }).click();
  await page.waitForURL(/\/pricing$/);
  await expect(page.getByText("SafePlate · your first dollar")).toBeVisible();
  await expect(page.getByText("Nimbus")).toHaveCount(0);
  expect((await context.cookies()).some((c) => c.name === "mm_session" && c.value)).toBe(false);

  await context.close();
});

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
  await form.getByRole("checkbox", { name: "Save my information for faster checkout" }).uncheck(); // skip Link sign-up
  await form.getByRole("button", { name: "Subscribe", exact: true }).click();
  await page.waitForURL(/\/success\?session_id=cs_test_/, { timeout: 60_000 });
}

// Real sandbox payment on a visitor's own app. $8 a month: 2.9% is 23 cents (23.2 rounded), plus 30, so Stripe
// keeps 53 cents and $7.47 is left. Worked out by hand, then compared with Stripe's own balance transaction.
test("subscribe to a created app with the 4242 test card: its name, its price, and the fee match Stripe", async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const { context, page } = await visitor(browser);
  await createApp(page, { name: "Orbit", price: 8, yearly: true });
  await expect(page.getByText("$8.00")).toBeVisible();
  await page.getByRole("button", { name: "Subscribe monthly" }).click();

  await payWithTestCard(page, "Mira Test");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Mira Test just subscribed to Orbit", { timeout: 30_000 });
  await expect(page.getByText("Orbit · first payment")).toBeVisible();
  await expect(page.getByText("Follow the $8.00")).toBeVisible();
  await expect(page.getByText("−$0.53")).toBeVisible();
  await expect(page.getByText("$7.47").first()).toBeVisible();

  const recent = JSON.parse(
    execFileSync("stripe", ["balance_transactions", "list", "--limit", "10"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }),
  ).data as { amount: number; fee: number; net: number; created: number }[];
  const newest = recent.find((t) => t.amount === 800 && Date.now() / 1000 - t.created < 300);
  expect(newest, "Stripe has the $8.00 charge").toBeTruthy();
  expect([newest!.fee, newest!.net]).toEqual([53, 747]);

  await context.close();
});

// A whole year on a visitor's own app: the time machine, then every screen that reads it. The expected numbers come
// from Stripe's own charges for this visitor's customers (found by their session in the clock names), not from the app.
type StripeCharge = { status: string; amount: number; balance_transaction: { fee: number; net: number } };

function stripeRows<T>(...args: string[]): T[] {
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

function chargesOfVisitor(session: string): StripeCharge[] {
  const clocks = stripeRows<{ id: string; name: string }>("test_helpers", "test_clocks", "list").filter((c) =>
    (c.name ?? "").includes(`@${session} `),
  );
  return clocks
    .flatMap((clock) => stripeRows<{ id: string }>("customers", "list", "--test-clock", clock.id))
    .flatMap((customer) => stripeRows<StripeCharge>("charges", "list", "--customer", customer.id, "--expand", "data.balance_transaction"))
    .filter((c) => c.status === "succeeded");
}

const usd = (cents: number) => `${cents < 0 ? "−" : ""}${(Math.abs(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })}`;

test("a created app plays a whole year, and flow, metrics and playground match Stripe to the cent", async ({ browser }) => {
  test.setTimeout(10 * 60_000);
  const { context, page } = await visitor(browser);
  await createApp(page, { name: "Helio", price: 8, yearly: true });
  const session = (await context.cookies()).find((c) => c.name === "mm_session")!.value;

  // A plain year: Priya and Lena pay $8 monthly, Marco pays $80 yearly.
  await page.getByRole("link", { name: "Time machine" }).click();
  await page.getByRole("button", { name: "Clear events" }).click();
  await page.getByRole("group", { name: "Marco plan" }).getByRole("button", { name: /Yearly/ }).click();
  await page.getByRole("button", { name: /^Play the year$|^Play again$/ }).click();
  await expect(page.getByTestId("sandbox-date")).toHaveText("Nov 1, 2027", { timeout: 8 * 60_000 });
  await expect(page.getByRole("button", { name: "Play again" })).toBeVisible();

  // Worked out by hand: 24 monthly charges of $8 (fee 53 cents each) and one yearly $80 (fee 2.9% = 232, plus 30).
  const gross = 24 * 800 + 8000;
  const fees = 24 * 53 + 262;
  await expect(page.getByTestId("total-charged")).toHaveText(usd(gross));
  await expect(page.getByTestId("total-fees")).toHaveText(usd(-fees));
  await expect(page.getByTestId("total-keep")).toHaveText(usd(gross - fees));

  // And Stripe says the same about this visitor's customers.
  const charges = chargesOfVisitor(session);
  expect(charges.reduce((s, c) => s + c.amount, 0)).toBe(gross);
  expect(charges.reduce((s, c) => s + c.balance_transaction.fee, 0)).toBe(fees);

  // Founder metrics: named for the app, three live subscribers, MRR 8 + 8 + 80/12 (rounded to a cent) = $22.67.
  await page.getByRole("link", { name: "Founder metrics" }).click();
  await page.getByRole("button", { name: "Refresh from Stripe" }).click();
  await expect(page.getByTestId("headline")).toContainText("Helio", { timeout: 120_000 });
  await expect(page.getByTestId("stat-subscribers")).toContainText("3");
  await expect(page.getByText("$22.67").first()).toBeVisible();

  // Pricing playground: the played column is this visitor's real charges, not SafePlate's and not another app's.
  await page.getByRole("link", { name: "Pricing playground" }).click();
  const played = page.getByTestId("played");
  await expect(played.getByTestId("charged")).toHaveText(usd(gross));
  await expect(played.getByTestId("fees")).toHaveText(usd(-fees));
  await expect(played.getByTestId("keep")).toHaveText(usd(gross - fees));
  await expect(page.getByTestId("headline")).toContainText("What if Helio cost");

  // Where the money goes: this visitor's charges and fees only. Stripe's payouts belong to the whole account.
  await page.getByRole("link", { name: "Where money goes" }).click();
  await page.getByRole("button", { name: "Refresh from Stripe" }).click();
  await expect(page.getByTestId("headline")).toContainText(`${usd(gross)} charged`, { timeout: 120_000 });
  await expect(page.locator('[data-testid="step"][data-step="charges"]').getByTestId("step-amount")).toHaveText(usd(gross));
  await expect(page.locator('[data-testid="step"][data-step="fees"]').getByTestId("step-amount")).toHaveText(usd(-fees));
  await expect(page.locator('[data-testid="step"][data-step="payouts"]')).toHaveCount(0);

  await context.close();
});
