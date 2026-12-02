import { expect, test, type Page } from "@playwright/test";

import { createApp, wakeApi } from "./helpers";

// Money Map only runs on the visitor's own app: what a browser without one (or with a deleted one) gets.

test.beforeAll(async ({ request }) => wakeApi(request));

test("the landing page has exactly one action, Create your app, for a new visitor and for one with an app", async ({ page }) => {
  const oneAction = async () => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Follow every dollar");
    await expect(page.getByRole("link", { name: "Create your app", exact: true })).toBeVisible();
    const screen = page.locator("body > div"); // leaves out Next's dev tools button
    await expect(screen.getByRole("link")).toHaveCount(1);
    await expect(screen.getByRole("button")).toHaveAccessibleName("Toggle light and dark mode"); // the only other control
    await expect(page.locator("body")).not.toContainText("SafePlate");
  };

  await oneAction();
  await page.getByRole("link", { name: "Create your app", exact: true }).click();
  await expect(page).toHaveURL(/\/create$/);

  await createApp(page, { name: "Lumen", price: 7, yearly: false });
  await oneAction();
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

async function expectCreateFirst(page: Page) {
  await expect(page.getByRole("heading", { name: "Create your app first" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Create your app", exact: true })).toHaveAttribute("href", "/create");
  await expect(page.locator("body")).not.toContainText("SafePlate");
}

test("without an app, Your first dollar asks you to create one first", async ({ page }) => {
  await page.goto("/pricing");

  await expectCreateFirst(page);
  await expect(page.getByRole("main")).not.toContainText("deleted after 24 hours"); // you never had one
  await expect(page.getByRole("button", { name: /Subscribe/ })).toHaveCount(0);
});

for (const path of ["/success?session_id=cs_test_x", "/time-machine", "/where-money-goes", "/metrics", "/playground"]) {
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
  test(`after an app is deleted, ${path} says so, and nothing from the demo shows up`, async ({ page, baseURL }) => {
    await holdCookieOfDeletedApp(page, baseURL!);
    const shown: string[] = []; // every text that was ever on screen, however briefly
    await page.exposeFunction("sawText", (text: string) => shown.push(text));
    await page.addInitScript(() => {
      new MutationObserver(() => (window as unknown as { sawText: (t: string) => void }).sawText(document.body?.innerText ?? ""))
        .observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(path);

    await expectExpired(page);
    await page.waitForLoadState("networkidle");
    expect(shown.filter((t) => t.includes("SafePlate"))).toEqual([]);
  });
}
