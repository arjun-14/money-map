import type { Page } from "@playwright/test";

/** Everything that goes wrong on our own pages while someone uses them. */
export function watch(page: Page, origin: string) {
  const problems: string[] = [];
  // Asking for a year or a first customer that does not exist yet is how the time machine finds that out.
  const expected = (url: string, status: number) => status === 404 && /\/(runs\/latest|first-customer)$/.test(url);
  page.on("pageerror", (e) => problems.push(`script error on ${page.url()}: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && page.url().startsWith(origin) && !/status of 404/.test(m.text()))
      problems.push(`console error on ${page.url()}: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.url().startsWith(origin) && r.status() >= 400 && !expected(r.url(), r.status()))
      problems.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  return problems;
}
