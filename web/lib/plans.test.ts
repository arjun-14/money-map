import { describe, expect, it } from "vitest";
import { everyInterval, perInterval, yearlySavings } from "./plans";

describe("yearlySavings", () => {
  it("is the cents saved by paying yearly, and how many months that buys", () => {
    // $9.00/month x 12 = $108.00; yearly is $90.00
    expect(yearlySavings(900, 9000)).toEqual({ savedCents: 1800, monthsFree: 2 });
  });

  it("is zero when yearly is not cheaper than twelve months", () => {
    expect(yearlySavings(900, 10800)).toEqual({ savedCents: 0, monthsFree: 0 });
    expect(yearlySavings(900, 12000)).toEqual({ savedCents: 0, monthsFree: 0 });
  });
});

describe("interval labels", () => {
  it("reads naturally in prices and sentences", () => {
    expect(perInterval("month")).toBe("per month");
    expect(perInterval("year")).toBe("per year");
    expect(everyInterval("month")).toBe("every month");
    expect(everyInterval("year")).toBe("every year");
  });
});
