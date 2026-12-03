import { execFileSync } from "node:child_process";

import { expect, type APIRequestContext, type BrowserContext, type Frame, type Page } from "@playwright/test";

// Shared by the browser tests. Real sandbox: every app made here is deleted by the cleanup after 24 hours.

export type App = { name: string; price: number; yearly: boolean };

export async function createApp(page: Page, { name, price, yearly }: App) {
  await page.goto("/create");
  await page.getByLabel("App name").fill(name);
  await page.getByLabel("Monthly price").fill(String(price));
  const box = page.getByRole("checkbox", { name: /yearly plan/ });
  if ((await box.isChecked()) !== yearly) await box.click();
  await page.getByRole("button", { name: `Create ${name} in the sandbox` }).click();
  await page.waitForURL(/\/pricing$/, { timeout: 60_000 });
}

/** The app most tests run on: "Fill with an example", which is TaskTide at $9 a month and $90 a year. */
export async function createExampleApp(page: Page) {
  await page.goto("/create");
  await page.getByRole("button", { name: "Fill with an example" }).click();
  await page.getByRole("button", { name: "Create TaskTide in the sandbox" }).click();
  await page.waitForURL(/\/pricing$/, { timeout: 60_000 });
}

/** Presses Play on the time machine and waits for Stripe to settle everyone's whole year. */
export async function playYear(page: Page, timeout = 8 * 60_000) {
  await page.getByRole("button", { name: "Play the year" }).click();
  await expect(page.getByRole("button", { name: /^(Playing|Setting up)/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start a fresh year" })).toBeVisible({ timeout });
}

/** Fills in the add form under the timeline. `join` counts months from the checkout one (0). */
export async function addCustomer(page: Page, name: string, plan: "Monthly" | "Yearly", join: number) {
  const form = page.getByRole("form", { name: "Add a customer" });
  await form.getByLabel("Name").fill(name);
  await form.getByRole("button", { name: new RegExp(`^${plan}`) }).click();
  await form.getByLabel("Joins in").selectOption(String(join));
  await form.getByRole("button", { name: "+ Add customer" }).click();
}

/** One customer's twelve months on the time machine. */
export const daysOf = (page: Page, name: string) =>
  page.getByRole("group", { name: `${name}, 12 billing periods` }).getByRole("button");

/** The customers added to one visitor's year, each found on their own clock, with what Stripe billed them. */
export function addedTo(session: string) {
  return stripeList<FirstClock>("test_helpers", "test_clocks", "list")
    .filter((clock) => clock.name.startsWith("Money Map run ") && clock.name.includes(`@${session} `))
    .map((clock) => {
      const { customers, invoices } = onClock(clock.id);
      expect(customers).toHaveLength(1);
      // Stripe leaves cancelled ones out unless asked: someone who left still has theirs.
      const subscriptions = stripeList<{ id: string; status: string }>("subscriptions", "list", "--customer", customers[0].id, "--status", "all");
      return { name: customers[0].name, id: customers[0].id, subscriptions, invoices: invoices.sort((a, b) => a.created - b.created) };
    });
}

/** Subscribes on Your first dollar with the test card: this makes the visitor's first customer. */
export async function payFirstDollar(page: Page, name: string, plan: "monthly" | "yearly" = "monthly") {
  await page.goto("/pricing");
  await page.getByRole("button", { name: `Subscribe ${plan}` }).click();
  await payWithTestCard(page, name);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`${name} just subscribed`, { timeout: 30_000 });
}

export async function sessionOf(context: BrowserContext): Promise<string> {
  return (await context.cookies()).find((c) => c.name === "mm_session")!.value;
}

/** The CLI now and then fails once, in a run that makes many calls: try again, and say why if it keeps failing. */
function stripeCli(args: string[], attempts = 3): string {
  try {
    return execFileSync("stripe", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (attempts <= 1) throw new Error(`stripe ${args.join(" ")} failed: ${(error as { stderr?: string }).stderr}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2_000);
    return stripeCli(args, attempts - 1);
  }
}

/** Every row of a Stripe CLI list, so expected numbers come from Stripe and never from the app. */
export function stripeList<T>(...args: string[]): T[] {
  const rows: T[] = [];
  let after: string | undefined;
  for (;;) {
    const page = JSON.parse(stripeCli([...args, "--limit", "100", ...(after ? ["--starting-after", after] : [])]));
    rows.push(...page.data);
    if (!page.has_more) return rows;
    after = page.data[page.data.length - 1].id;
  }
}

export type FirstClock = { id: string; name: string; frozen_time: number };

/** The test clocks holding one visitor's paying customer, as Stripe lists them. */
export function firstClocksOf(session: string): FirstClock[] {
  return stripeList<FirstClock>("test_helpers", "test_clocks", "list").filter(
    (clock) => clock.name === `Money Map first ${session}`,
  );
}

/** The one customer on a clock, with the subscription and invoices that live there too. */
export function onClock(clockId: string) {
  const customers = stripeList<{ id: string; name: string }>("customers", "list", "--test-clock", clockId);
  const [customer] = customers;
  return {
    customers,
    subscriptions: stripeList<{ id: string; test_clock: string; status: string }>("subscriptions", "list", "--customer", customer.id),
    invoices: stripeList<{ id: string; test_clock: string; amount_paid: number; created: number; status: string }>("invoices", "list", "--customer", customer.id),
  };
}

/** The visitor's paying customer, found through the clock Stripe holds them on. Their year is theirs alone. */
export function payersOf(session: string): string[] {
  return firstClocksOf(session).flatMap((clock) => onClock(clock.id).customers).map((customer) => customer.id);
}

export function usd(cents: number): string {
  const text = (Math.abs(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  return cents < 0 ? `−${text}` : text;
}

/** A free Render API sleeps when idle; wake it before the first page that needs it. */
export async function wakeApi(request: APIRequestContext) {
  const api = process.env.API_HEALTH_URL;
  if (api) await request.get(api, { timeout: 120_000 });
}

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

export async function payWithTestCard(page: Page, name: string, onForm?: () => Promise<void>) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  const form = await checkoutFrame(page);
  await onForm?.();
  await form.getByRole("textbox", { name: "Email" }).fill("tester@example.com");
  await form.getByRole("button", { name: "Card", exact: true }).click();
  await form.getByRole("textbox", { name: "Card number" }).fill("4242424242424242");
  await form.getByRole("textbox", { name: "Expiration (MM/YY)" }).fill("12 / 34");
  await form.getByRole("textbox", { name: "Security code" }).fill("123");
  await form.getByRole("textbox", { name: "Name on card" }).fill(name);
  await form.getByRole("textbox", { name: "ZIP code" }).fill("94107");
  // Skip Stripe Link sign-up, which would ask for a phone number.
  await form.getByRole("checkbox", { name: "Save my information for faster checkout" }).uncheck();
  const subscribe = form.getByRole("button", { name: "Subscribe", exact: true });
  // Checkout sometimes swallows a click made while it is still looking the email up: nothing is sent, so press again.
  await expect(async () => {
    if (/checkout\.stripe\.com/.test(page.url())) await subscribe.click({ timeout: 5_000 }).catch(() => {});
    await page.waitForURL(/\/success\?session_id=cs_test_/, { timeout: 20_000 });
  }).toPass({ timeout: 70_000 });
}
