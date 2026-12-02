import { describe, expect, it } from "vitest";

import { flowAddsUp, flowRows, headline, monthLabel, pageOf, sankeyBands, shortDate, type Flow } from "./flow";

// The same November the API tests use: ten $9 charges and Stripe's fee on each.
const november: Flow = {
  month: "2026-11",
  currency: "usd",
  charged: 9000,
  fees: -560,
  net: 8440,
  counts: { charges: 10, fees: 10 },
};

const quiet: Flow = { ...november, charged: 0, fees: 0, net: 0, counts: { charges: 0, fees: 0 } };

describe("labels", () => {
  it("names a month in words", () => {
    expect(monthLabel("2026-11")).toBe("November 2026");
    expect(monthLabel("2027-01")).toBe("January 2027");
  });

  it("writes a date in UTC, so it never shifts with the viewer's time zone", () => {
    expect(shortDate(1796169600)).toBe("Dec 2");
  });
});

describe("the numbers add up", () => {
  it("accepts a flow whose charges less fees make net", () => {
    expect(flowAddsUp(november)).toBe(true);
  });

  it("rejects a flow that is off by a single cent", () => {
    expect(flowAddsUp({ ...november, net: 8441 })).toBe(false);
  });
});

describe("headline", () => {
  it("says what was charged and what you keep", () => {
    expect(headline(november)).toEqual({ lead: "$90.00 charged.", rest: "You keep $84.40, not in your bank yet." });
  });

  it("is calm about an empty month", () => {
    expect(headline(quiet)).toEqual({ lead: "Nothing charged yet.", rest: "Pick another month, or make a payment." });
  });
});

describe("rows", () => {
  it("lists charges, Stripe's fees and what is still in the balance, with money in positive and fees negative", () => {
    expect(flowRows(november).map((r) => [r.id, r.amount, r.viewable])).toEqual([
      ["charges", 9000, true],
      ["fees", -560, true],
      ["balance", 8440, false],
    ]);
  });

  it("explains each step in plain words", () => {
    expect(flowRows(november).map((r) => r.detail)).toEqual([
      "10 payments",
      "2.9% + 30¢ on each payment",
      "Not in a payout yet. Stripe holds new charges for a couple of days first.",
    ]);
  });

  it("shows no balance row when nothing is left", () => {
    expect(flowRows(quiet).map((r) => r.id)).toEqual(["charges", "fees"]);
  });
});

describe("sankey bands", () => {
  const H = 252;

  it("splits the charged money into what you keep and the fees", () => {
    expect(sankeyBands(november, H, 8).map((b) => b.id)).toEqual(["keep", "fees"]);
  });

  it("fills the full height, so the left bar and the right bars line up", () => {
    const bands = sankeyBands(november, H, 8);
    expect(bands.reduce((sum, b) => sum + b.h, 0)).toBeCloseTo(H, 5);
  });

  it("stacks from the top without gaps", () => {
    const bands = sankeyBands(november, H, 8);
    bands.forEach((b, i) => {
      expect(b.y).toBeCloseTo(i === 0 ? 0 : bands[i - 1].y + bands[i - 1].h, 5);
    });
  });

  it("gives each part a share of the height in proportion to its money", () => {
    const keep = sankeyBands(november, H, 8).find((b) => b.id === "keep")!;
    expect(keep.h / H).toBeCloseTo(8440 / 9000, 2);
  });

  it("never draws a part thinner than the minimum, so a tiny fee stays visible", () => {
    const tiny = { ...november, charged: 100000, net: 99440 };
    expect(sankeyBands(tiny, H, 8).find((b) => b.id === "fees")!.h).toBeGreaterThanOrEqual(8);
  });

  it("draws nothing at all for an empty month", () => {
    expect(sankeyBands(quiet, H, 8)).toEqual([]);
  });
});

describe("paging a long list", () => {
  const items = Array.from({ length: 21 }, (_, i) => i + 1);

  it("shows one page at a time and says where you are", () => {
    expect(pageOf(items, 0, 8)).toEqual({ items: [1, 2, 3, 4, 5, 6, 7, 8], page: 0, pages: 3, from: 1, to: 8 });
    expect(pageOf(items, 2, 8)).toEqual({ items: [17, 18, 19, 20, 21], page: 2, pages: 3, from: 17, to: 21 });
  });

  it("stays on a real page when asked for one that does not exist", () => {
    expect(pageOf(items, 9, 8).page).toBe(2);
    expect(pageOf(items, -3, 8).page).toBe(0);
  });

  it("handles a list that fits on one page and an empty list", () => {
    expect(pageOf([1, 2], 0, 8)).toEqual({ items: [1, 2], page: 0, pages: 1, from: 1, to: 2 });
    expect(pageOf([], 0, 8)).toEqual({ items: [], page: 0, pages: 1, from: 0, to: 0 });
  });
});
