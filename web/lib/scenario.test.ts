import { describe, expect, it } from "vitest";

import { cellsFor, clickCell, planSteps, sandboxDate, switchPlan, type PlacedEvent, type RunMonth } from "./scenario";

function month(m: number, status: RunMonth["status"], overrides: Partial<RunMonth> = {}): RunMonth {
  return { month: m, status, amount: 900, fee: 56, net: 844, currency: "usd", attempts: 1, ...overrides };
}

describe("cellsFor", () => {
  it("shows saved months as they are and the rest of the year as not yet", () => {
    const cells = cellsFor([month(0, "paid"), month(1, "paid", { attempts: 3 }), month(2, "failed"), month(3, "cancelled")]);

    expect(cells).toHaveLength(12);
    expect(cells.slice(0, 4)).toEqual(["paid", "recovered", "failed", "cancelled"]);
    expect(cells.slice(4)).toEqual(Array(8).fill("upcoming"));
  });

  it("shows a yearly payment's covered months and an invoice still being charged", () => {
    const cells = cellsFor([month(0, "paid", { amount: 9000 }), month(1, "covered"), month(2, "pending")]);

    expect(cells.slice(0, 3)).toEqual(["paid", "covered", "pending"]);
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
  const lanes = [
    { name: "Priya", interval: "month" as const },
    { name: "Marco", interval: "year" as const },
    { name: "Lena", interval: "month" as const },
  ];

  it("is empty for a plain year, which is only regular renewals", () => {
    expect(planSteps(lanes, [])).toEqual([]);
  });

  it("lists each event in calendar order with the month it lands in (month 0 is December)", () => {
    const steps = planSteps(lanes, [
      { lane: 0, month: 10, type: "cancel" },
      { lane: 2, month: 8, type: "fail" },
    ]);

    expect(steps).toEqual([
      { when: "Aug", text: "Lena: the renewal is charged to a test card that declines, then Stripe retries it." },
      { when: "Oct", text: "Priya: cancel the Subscription after this month's renewal, so nothing renews after it." },
    ]);
  });
});

describe("planSteps for a card that recovers", () => {
  it("says the first charge is declined and a retry about two days later succeeds", () => {
    const lanes = [{ name: "Priya", interval: "month" as const }, { name: "Marco", interval: "year" as const }, { name: "Lena", interval: "month" as const }];

    expect(planSteps(lanes, [{ lane: 0, month: 3, type: "recover" }])).toEqual([
      {
        when: "Mar",
        text: "Priya: the renewal is declined, then Stripe retries about two days later and the retry succeeds with a good card.",
      },
    ]);
  });
});

describe("sandboxDate", () => {
  it("starts on December 1, 2026 and ticks to the latest month Stripe has settled", () => {
    expect(sandboxDate([])).toBe("Dec 1, 2026");
    expect(sandboxDate([month(0, "paid"), month(1, "paid"), month(2, "paid")])).toBe("Feb 1, 2027");
    expect(sandboxDate(Array.from({ length: 12 }, (_, i) => month(i, "paid")))).toBe("Nov 1, 2027");
  });
});

describe("switchPlan", () => {
  it("drops a lane's declined-card events when it becomes yearly, and keeps everything else", () => {
    const events: PlacedEvent[] = [
      { lane: 1, month: 4, type: "fail" },
      { lane: 1, month: 6, type: "cancel" },
      { lane: 2, month: 8, type: "fail" },
    ];

    expect(switchPlan(events, 1, "year")).toEqual([
      { lane: 1, month: 6, type: "cancel" },
      { lane: 2, month: 8, type: "fail" },
    ]);
  });

  it("drops a card that recovers when the lane becomes yearly", () => {
    expect(switchPlan([{ lane: 1, month: 4, type: "recover" }], 1, "year")).toEqual([]);
  });

  it("keeps every event when a lane becomes monthly", () => {
    const events: PlacedEvent[] = [{ lane: 1, month: 6, type: "cancel" }];
    expect(switchPlan(events, 1, "month")).toEqual(events);
  });
});
