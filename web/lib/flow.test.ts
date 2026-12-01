import { describe, expect, it } from "vitest";

import { flowAddsUp, flowRows, headline, monthLabel, pageOf, sankeyBands, shortDate, type Flow } from "./flow";

// The same November the API tests use: ten $9 charges, a refund, a dispute, and one payout.
const november: Flow = {
  month: "2026-11",
  currency: "usd",
  charged: 9000,
  fees: -2060,
  refunds: -900,
  disputes: -900,
  net: 5140,
  paid_out: 5008,
  on_the_way: 132,
  counts: { charges: 10, fees: 11, refunds: 1, disputes: 1, payouts: 1 },
  payouts: [{ id: "po_1", amount: 5008, arrival_date: 1796169600, status: "paid" }],
};

const quiet: Flow = {
  ...november,
  charged: 0, fees: 0, refunds: 0, disputes: 0, net: 0, paid_out: 0, on_the_way: 0,
  counts: { charges: 0, fees: 0, refunds: 0, disputes: 0, payouts: 0 },
  payouts: [],
};

describe("labels", () => {
  it("names a month in words", () => {
    expect(monthLabel("2026-11")).toBe("November 2026");
    expect(monthLabel("2027-01")).toBe("January 2027");
  });

  it("writes a payout date in UTC, so it never shifts with the viewer's time zone", () => {
    expect(shortDate(1796169600)).toBe("Dec 2");
  });
});

describe("the numbers add up", () => {
  it("accepts a flow whose steps sum to net and whose payout plus remainder sum to net", () => {
    expect(flowAddsUp(november)).toBe(true);
  });

  it("rejects a flow that is off by a single cent", () => {
    expect(flowAddsUp({ ...november, net: 5141 })).toBe(false);
    expect(flowAddsUp({ ...november, on_the_way: 131 })).toBe(false);
  });
});

describe("headline", () => {
  it("says how much reached the bank when a payout happened", () => {
    expect(headline(november)).toEqual({ lead: "$90.00 charged.", rest: "$50.08 reached your bank." });
  });

  it("says what you keep when nothing has been paid out yet", () => {
    expect(headline({ ...november, paid_out: 0, on_the_way: 5140, payouts: [] })).toEqual({
      lead: "$90.00 charged.",
      rest: "You keep $51.40, not in your bank yet.",
    });
  });

  it("is calm about an empty month", () => {
    expect(headline(quiet)).toEqual({ lead: "Nothing charged yet.", rest: "Pick another month, or make a payment." });
  });
});

describe("rows", () => {
  it("lists every step that has something in it, in the order money moves", () => {
    expect(flowRows(november).map((r) => r.id)).toEqual(["charges", "fees", "refunds", "disputes", "payouts", "balance"]);
  });

  it("leaves out refunds and disputes when there were none, and the payout when there was none", () => {
    const rows = flowRows({ ...november, refunds: 0, disputes: 0, paid_out: 0, on_the_way: 5140, counts: { charges: 10, fees: 10, refunds: 0, disputes: 0, payouts: 0 }, payouts: [] });
    expect(rows.map((r) => r.id)).toEqual(["charges", "fees", "balance"]);
  });

  it("keeps the signs: money in is positive, fees refunds and disputes are negative", () => {
    const amounts = Object.fromEntries(flowRows(november).map((r) => [r.id, r.amount]));
    expect(amounts).toEqual({ charges: 9000, fees: -2060, refunds: -900, disputes: -900, payouts: 5008, balance: 132 });
  });

  it("explains each step in plain words", () => {
    const detail = Object.fromEntries(flowRows(november).map((r) => [r.id, r.detail]));
    expect(detail.charges).toBe("10 payments");
    expect(detail.refunds).toBe("1 refund · Stripe kept its original fee");
    expect(detail.disputes).toBe("1 dispute · the customer's bank took the money back, and Stripe charged a dispute fee");
    expect(detail.payouts).toBe("Arrived Dec 2");
  });

  it("only lets you click into steps that have transactions behind them", () => {
    const viewable = Object.fromEntries(flowRows(november).map((r) => [r.id, r.viewable]));
    expect(viewable).toEqual({ charges: true, fees: true, refunds: true, disputes: true, payouts: true, balance: false });
  });
});

describe("sankey bands", () => {
  const H = 252;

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
    expect(keep.h / H).toBeCloseTo(5140 / 9000, 2);
  });

  it("never draws a part thinner than the minimum, so a tiny refund stays visible", () => {
    const tiny = { ...november, charged: 100000, net: 96140, fees: -2060, refunds: -900, disputes: -900 };
    const refunds = sankeyBands(tiny, H, 8).find((b) => b.id === "refunds")!;
    expect(refunds.h).toBeGreaterThanOrEqual(8);
  });

  it("draws nothing for a part that is zero, and nothing at all for an empty month", () => {
    expect(sankeyBands({ ...november, refunds: 0, disputes: 0 }, H, 8).map((b) => b.id)).toEqual(["keep", "fees"]);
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
