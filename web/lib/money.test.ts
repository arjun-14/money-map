import { describe, expect, it } from "vitest";
import { formatMoney, keepRate } from "./money";

describe("formatMoney", () => {
  it("shows integer cents as dollars with two decimals", () => {
    expect(formatMoney(900, "usd")).toBe("$9.00");
    expect(formatMoney(844, "usd")).toBe("$8.44");
  });
});

describe("formatMoney with a negative amount", () => {
  it("uses a true minus sign like the design (−$0.56)", () => {
    expect(formatMoney(-56, "usd")).toBe("−$0.56");
  });
});

describe("keepRate", () => {
  it("is the share of the charge you keep, to one decimal place", () => {
    expect(keepRate(844, 900)).toBe("93.8%");
  });
});
