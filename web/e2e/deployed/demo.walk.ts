import { writeFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { addCustomer, daysOf, payWithTestCard, wakeApi } from "../helpers";
import { DEMO_DIR, speak } from "./voice";
import { watch } from "./watch";

// The demo in docs/demo-script.md, paced like a person telling it: each step lasts at least as long as its line in
// narration.json, and the line is said while the clicks and Stripe are working. Told live it skips the overview,
// closes in one sentence and has to fit the limit. `RECORD=1` films the full story instead, for make-video.mjs.
// The money is checked against Stripe by journey.walk.ts; here the screen is checked.

const LIMIT = 5 * 60; // PLAN_V2, slice V8
const SIZE = { width: 1440, height: 900 };

test.beforeAll(async ({ request }) => {
  test.setTimeout(3 * 60_000);
  await wakeApi(request); // part of getting ready, so not timed
});

test("the demo: pay for my own app, then fast forward a year of customers", async ({ browser, baseURL }) => {
  const lines = speak();
  const record = !!process.env.RECORD;
  const context = await browser.newContext({
    baseURL, viewport: SIZE, ...(record ? { recordVideo: { dir: DEMO_DIR, size: SIZE } } : {}),
  });
  const page = await context.newPage();
  const filming = Date.now();
  const problems = watch(page, new URL(baseURL!).origin);
  const nav = page.getByRole("navigation", { name: "Main" });
  const steps: { id: string; start: number; end: number }[] = [];
  const now = () => (Date.now() - filming) / 1000;

  async function step(id: string, act: () => Promise<void>) {
    const start = now();
    await test.step(id, act);
    const left = start + lines[id].seconds + 0.7 - now();
    if (left > 0) await page.waitForTimeout(left * 1000);
    steps.push({ id, start, end: now() });
    console.log(`  ${id}: ${(now() - start).toFixed(0)} s, ${now().toFixed(0)} s in all`);
  }

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const began = now();

  if (record) await step("intro", async () => {}); // the overview, said on the landing page

  await step("create", async () => {
    await page.waitForTimeout(2500);
    await page.getByRole("link", { name: "Create your app", exact: true }).click();
    await page.getByRole("button", { name: "Fill with an example" }).click();
    await page.waitForTimeout(2500); // the filled form, before it goes
    await page.getByRole("button", { name: "Create TaskTide in the sandbox" }).click();
    await page.waitForURL(/\/pricing$/, { timeout: 60_000 });
    await expect(page.getByText("$90.00").first()).toBeVisible();
  });

  await step("pay", async () => {
    await page.getByRole("button", { name: "Subscribe monthly" }).click();
    await payWithTestCard(page, "Priya Demo");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Priya Demo just subscribed to TaskTide", { timeout: 60_000 });
  });

  await step("fee", async () => {
    await expect(page.getByText("−$0.56")).toBeVisible();
    await expect(page.getByText("$8.44").first()).toBeVisible();
  });

  await step("build", async () => {
    await nav.getByRole("link", { name: "Time machine" }).click();
    for (const [name, plan, join] of [["Marco", "Yearly", 3], ["Lena", "Monthly", 5], ["Sam", "Monthly", 1]] as const) {
      await addCustomer(page, name, plan, join);
      await page.waitForTimeout(700);
    }
    await page.getByRole("button", { name: /^Fails, then recovers/ }).click();
    await daysOf(page, "Lena").nth(7).click();
    await page.waitForTimeout(700);
    await page.getByRole("button", { name: /^Leaves/ }).click();
    await daysOf(page, "Sam").nth(8).click();
  });

  await step("play", async () => {
    await page.getByRole("button", { name: "Play the year" }).click();
    await expect(page.getByRole("button", { name: "Start a fresh year" })).toBeVisible({ timeout: LIMIT * 1000 });
    await expect(page.getByTestId("total-charged")).toHaveText("$333.00");
    await expect(page.getByTestId("total-fees")).toHaveText("−$18.03");
    await expect(page.getByTestId("total-keep")).toHaveText("$314.97");
  });

  await step("flow", async () => {
    await nav.getByRole("link", { name: "Where money goes" }).click();
    await expect(page.getByTestId("sankey")).toBeVisible({ timeout: 15_000 });
    await page.getByLabel("Month").selectOption({ label: await page.getByLabel("Month").locator("option", { hasText: "March" }).innerText() });
    await expect(page.getByTestId("headline")).toContainText("$108.00 charged"); // Priya $9, Sam $9, Marco's year $90
  });

  await step("metrics", async () => {
    await nav.getByRole("link", { name: "Founder metrics" }).click();
    await expect(page.getByTestId("stat-mrr").getByTestId("stat-value")).toHaveText("$25.50", { timeout: 15_000 });
    await expect(page.getByTestId("stat-subscribers").getByTestId("stat-value")).toHaveText("3");
  });

  await step(record ? "closing" : "closing_short", async () => {});

  const took = now() - began;
  console.log(`The demo took ${Math.floor(took / 60)}:${String(Math.round(took % 60)).padStart(2, "0")}`);
  await context.close(); // finishes the film
  if (record) {
    const video = path.join(DEMO_DIR, "raw.webm");
    await page.video()!.saveAs(video);
    writeFileSync(path.join(DEMO_DIR, "timeline.json"), JSON.stringify({ video, steps }, null, 2));
  }
  expect(problems, problems.join("\n")).toEqual([]);
  if (!record) expect(took, "seconds the demo took").toBeLessThan(LIMIT);
});
