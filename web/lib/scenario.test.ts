import { describe, expect, it } from "vitest";

import { cellsFor, clickCell, planSteps, sandboxDate, timeline, totalsOf, type PlacedEvent, type RunMonth } from "./scenario";

// Dec 14, 2026 15:32 UTC and the eleven billing days after it.
const PERIODS = [
  [2026, 11], [2027, 0], [2027, 1], [2027, 2], [2027, 3], [2027, 4],
  [2027, 5], [2027, 6], [2027, 7], [2027, 8], [2027, 9], [2027, 10],
].map(([year, month]) => Date.UTC(year, month, 14, 15, 32) / 1000);

const CHECKOUT = { amount: 900, fee: 56, net: 844, currency: "usd" };

function month(m: number, status: RunMonth["status"], overrides: Partial<RunMonth> = {}): RunMonth {
  return { month: m, status, amount: 900, fee: 56, net: 844, currency: "usd", attempts: 1, ...overrides };
}

describe("cellsFor", () => {
  it("shows the first period as paid at checkout even before Play, and the rest as not yet", () => {
    expect(cellsFor([])).toEqual(["checkout", ...Array(11).fill("upcoming")]);
  });

  it("shows saved periods as they are, and a payment that took two attempts as recovered", () => {
    const cells = cellsFor([month(0, "paid"), month(1, "paid", { attempts: 3 }), month(2, "failed"), month(3, "cancelled")]);

    expect(cells.slice(0, 4)).toEqual(["checkout", "recovered", "failed", "cancelled"]);
    expect(cells.slice(4)).toEqual(Array(8).fill("upcoming"));
  });

  it("shows a yearly payment's covered periods and an invoice still being charged", () => {
    const cells = cellsFor([month(0, "paid", { amount: 9000 }), month(1, "covered"), month(2, "pending")]);

    expect(cells.slice(0, 3)).toEqual(["checkout", "covered", "pending"]);
  });
});

describe("timeline", () => {
  it("holds the checkout payment before anything is played", () => {
    expect(timeline(CHECKOUT, [])).toEqual([month(0, "paid")]);
  });

  it("reveals a saved year one period at a time for a replay", () => {
    const saved = Array.from({ length: 12 }, (_, i) => month(i, "paid"));

    expect(timeline(CHECKOUT, saved, 3).map((m) => m.month)).toEqual([0, 1, 2]);
    expect(timeline(CHECKOUT, saved)).toEqual(saved);
  });
});

describe("totalsOf", () => {
  it("adds up only what was really charged", () => {
    const months = [month(0, "paid"), month(1, "failed", { fee: 0, net: 0 }), month(2, "covered", { amount: 0, fee: 0 }), month(3, "paid")];

    expect(totalsOf(months)).toEqual({ charged: 1800, fees: 112, keep: 1688 });
  });
});

describe("clickCell", () => {
  const fail: PlacedEvent = { lane: 2, month: 8, type: "fail" };

  it("places the selected event on an empty cell", () => {
    expect(clickCell([], 2, 8, "fail", "month")).toEqual([fail]);
  });

  it("removes a placed event when nothing is selected", () => {
    expect(clickCell([fail], 2, 8, null, "month")).toEqual([]);
  });

  it("replaces a placed event with the selected one, so a cell never holds two", () => {
    expect(clickCell([fail], 2, 8, "cancel", "month")).toEqual([{ lane: 2, month: 8, type: "cancel" }]);
  });

  it("removes a placed event when you click it again with the same event selected", () => {
    expect(clickCell([fail], 2, 8, "fail", "month")).toEqual([]);
  });

  it("does nothing to an empty cell when nothing is selected, and leaves other cells alone", () => {
    const other: PlacedEvent = { lane: 0, month: 3, type: "cancel" };
    expect(clickCell([other], 2, 8, null, "month")).toEqual([other]);
  });

  it("refuses a declined card on a yearly lane, where nothing renews inside the year", () => {
    expect(clickCell([], 1, 4, "fail", "year")).toEqual([]);
  });

  it("places a card that fails and then recovers on a monthly lane", () => {
    expect(clickCell([], 2, 8, "recover", "month")).toEqual([{ lane: 2, month: 8, type: "recover" }]);
  });

  it("refuses a card that recovers on a yearly lane too, for the same reason", () => {
    expect(clickCell([], 1, 4, "recover", "year")).toEqual([]);
  });

  it("still lets a yearly lane be cancelled", () => {
    expect(clickCell([], 1, 4, "cancel", "year")).toEqual([{ lane: 1, month: 4, type: "cancel" }]);
  });

  it("refuses the signup month, where nothing renews", () => {
    expect(clickCell([], 1, 0, "fail", "month")).toEqual([]);
  });
});

describe("planSteps", () => {
  const lanes = [{ name: "Priya", interval: "month" as const }];

  it("is empty for a plain year, which is only regular renewals", () => {
    expect(planSteps(lanes, [], PERIODS)).toEqual([]);
  });

  it("lists each event in date order with the billing day it lands on", () => {
    const steps = planSteps(lanes, [{ lane: 0, month: 10, type: "cancel" }, { lane: 0, month: 8, type: "fail" }], PERIODS);

    expect(steps).toEqual([
      { when: "Aug 14", text: "Priya: the renewal is charged to a test card that declines, then Stripe retries it." },
      { when: "Oct 14", text: "Priya: cancel the Subscription after this period's renewal, so nothing renews after it." },
    ]);
  });

  it("says a recovering card is declined first and a retry about two days later succeeds", () => {
    expect(planSteps(lanes, [{ lane: 0, month: 3, type: "recover" }], PERIODS)).toEqual([
      {
        when: "Mar 14",
        text: "Priya: the renewal is declined, then Stripe retries about two days later and the retry succeeds with a good card.",
      },
    ]);
  });
});

describe("sandboxDate", () => {
  it("starts on the checkout day and ticks to the latest billing day Stripe has settled", () => {
    expect(sandboxDate([], PERIODS)).toBe("Dec 14, 2026");
    expect(sandboxDate([month(0, "paid"), month(1, "paid"), month(2, "paid")], PERIODS)).toBe("Feb 14, 2027");
    expect(sandboxDate(Array.from({ length: 12 }, (_, i) => month(i, "paid")), PERIODS)).toBe("Nov 14, 2027");
  });
});
