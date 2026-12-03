import { expect, test, type Page } from "@playwright/test";

import { createApp, wakeApi } from "./helpers";

// Money Map only runs on the visitor's own app: what a browser without one (or with a deleted one) gets.

test.beforeAll(async ({ request }) => wakeApi(request));

test("the landing page offers a new visitor one action, and takes one with an app back to it", async ({ page }) => {
  const screen = page.locator("body > div"); // leaves out Next's dev tools button
  const create = page.getByRole("link", { name: "Create your app", exact: true });

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Follow every dollar");
  await expect(screen.getByRole("link")).toHaveCount(1);
  await expect(screen.getByRole("button")).toHaveAccessibleName("Toggle light and dark mode"); // the only other control
  await create.click();
  await expect(page).toHaveURL(/\/create$/);

  await createApp(page, { name: "Lumen", price: 7, yearly: false });
  await page.getByRole("link", { name: "Money Map home" }).click();

  await expect(create).toHaveCount(0);
  await expect(screen.getByRole("link")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Create a new app" })).toHaveAttribute("href", "/create");
  await page.getByRole("link", { name: "Back to Lumen" }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByTestId("app-name")).toHaveText("Lumen");
});

test("Fill with an example fills the form and creates nothing", async ({ page }) => {
  await page.goto("/create");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create your app");
  await page.getByRole("checkbox", { name: /yearly plan/ }).click(); // off, so the example has to switch it back on

  await page.getByRole("button", { name: "Fill with an example" }).click();

  await expect(page.getByLabel("App name")).toHaveValue("TaskTide");
  await expect(page.getByLabel("Monthly price")).toHaveValue("9");
  await expect(page.getByRole("checkbox", { name: /yearly plan/ })).toBeChecked();
  await expect(page.getByTestId("preview")).toContainText("$90");
  await expect(page).toHaveURL(/\/create$/);
  expect((await page.context().cookies()).some((c) => c.name === "mm_session")).toBe(false);
});

test("there is no Upgrades page, in the sidebar or at its old address", async ({ page }) => {
  await page.goto("/pricing");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Time machine" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Upgrades" })).toHaveCount(0);
  expect((await page.goto("/upgrades"))!.status()).toBe(404);
});

test("there is no Pricing playground, in the sidebar or at its old address", async ({ page }) => {
  await page.goto("/pricing");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Founder metrics" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Pricing playground" })).toHaveCount(0);
  expect((await page.goto("/playground"))!.status()).toBe(404);
});

async function expectCreateFirst(page: Page) {
  await expect(page.getByRole("heading", { name: "Create your app first" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Create your app", exact: true })).toHaveAttribute("href", "/create");
}

test("without an app, Your first dollar asks you to create one first", async ({ page }) => {
  await page.goto("/pricing");

  await expectCreateFirst(page);
  await expect(page.getByRole("main")).not.toContainText("deleted after 24 hours"); // you never had one
  await expect(page.getByRole("button", { name: /Subscribe/ })).toHaveCount(0);
});

for (const path of ["/success?session_id=cs_test_x", "/time-machine", "/where-money-goes", "/metrics"]) {
  test(`without an app, ${path.split("?")[0]} asks you to create one and reads no data`, async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (r) => {
      const url = new URL(r.url());
      if (url.pathname.startsWith("/api/") && url.pathname !== "/api/plans") asked.push(url.pathname);
    });
    await page.goto(path);

    await expectCreateFirst(page);
    await page.waitForLoadState("networkidle");
    expect(asked).toEqual([]);
  });
}

/** A browser still holding the cookie of an app that is gone: well formed, but nothing in Stripe answers to it. */
async function holdCookieOfDeletedApp(page: Page, baseURL: string) {
  await page.context().addCookies([
    { name: "mm_session", value: "mm_gone000000000000000000", url: baseURL },
    { name: "mm_brand", value: "Ghost", url: baseURL },
  ]);
}

async function expectExpired(page: Page) {
  await expectCreateFirst(page);
  await expect(page.getByRole("main")).toContainText("deleted after 24 hours");
  await expect(page.getByTestId("app-switcher")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Create (your app|a new one)/ })).toHaveCount(1);
}

test("after an app is deleted, Your first dollar says so and asks for a new one", async ({ page, baseURL }) => {
  await holdCookieOfDeletedApp(page, baseURL!);
  await page.goto("/pricing");

  await expectExpired(page);
});

for (const path of ["/metrics", "/time-machine"]) {
  test(`after an app is deleted, ${path} says so and asks for a new one`, async ({ page, baseURL }) => {
    await holdCookieOfDeletedApp(page, baseURL!);
    await page.goto(path);

    await expectExpired(page);
  });
}
