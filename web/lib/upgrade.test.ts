import { describe, expect, it } from "vitest";

import { creditTotal, dayLabel, explainLine, linesAddUp, monthSplit, type UpgradeLine } from "./upgrade";

// The sandbox's real answer for a change at noon on December 14, 2026.
const credit: UpgradeLine = {
  description: "Unused time on SafePlate Pro after 14 Dec 2026",
  amount: -508,
  period_start: 1797249600,
  period_end: 1798761600,
  proration: true,
};
const yearly: UpgradeLine = {
  description: "Remaining time on SafePlate Pro after 14 Dec 2026",
  amount: 8667,
  period_start: 1797249600,
  period_end: 1827619200,
  proration: true,
};

describe("explainLine", () => {
  it("explains a credit by its unused days", () => {
    expect(explainLine(credit)).toBe(
      "Credit for about 18 unused days of the monthly plan. They were already paid for, so Stripe gives them back.",
    );
  });

  it("explains the yearly charge with its dates", () => {
    expect(explainLine(yearly)).toContain("from December 14 until its first renewal on December 1, 2027");
  });

  it("explains a plain charge and falls back to Stripe's words for unknown shapes", () => {
    expect(explainLine({ ...yearly, proration: false })).toBe("A regular charge for the new plan.");
    expect(explainLine({ ...credit, proration: false })).toBe(credit.description);
    expect(explainLine({ ...credit, amount: 0, proration: false })).toBe(credit.description);
  });

  it("never leaves a line without an explanation", () => {
    for (const l of [credit, yearly, { ...yearly, proration: false }, { ...credit, proration: false }]) {
      expect(explainLine(l).length).toBeGreaterThan(10);
    }
  });
});

describe("totals", () => {
  it("sums the credit as a positive number", () => {
    expect(creditTotal([credit, yearly])).toBe(508);
    expect(creditTotal([yearly])).toBe(0);
  });

  it("checks that lines add up to Stripe's total", () => {
    expect(linesAddUp([credit, yearly], 8159)).toBe(true);
    expect(linesAddUp([credit, yearly], 8160)).toBe(false);
  });
});

describe("the month bar", () => {
  it("splits December into used and left days", () => {
    expect(monthSplit(14)).toEqual({ used: 13, left: 18 });
    expect(monthSplit(2)).toEqual({ used: 1, left: 30 });
    expect(monthSplit(30)).toEqual({ used: 29, left: 2 });
  });

  it("labels the day", () => {
    expect(dayLabel(14)).toBe("December 14");
  });
});
