import { describe, expect, it } from "vitest";

// A US timezone is where midnight-UTC dates slip back a day.
process.env.TZ = "America/Los_Angeles";

import { shortDateUtc } from "./payment";

describe("shortDateUtc", () => {
  it("shows Stripe's available_on date as its UTC calendar day, whatever the viewer's timezone", () => {
    // 1796601600 = 2026-12-07 00:00:00 UTC (that is Dec 6, 4 pm in Los Angeles)
    expect(shortDateUtc(1796601600)).toBe("Dec 7");
  });
});
