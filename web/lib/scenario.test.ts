import { describe, expect, it } from "vitest";

import {
  activeAtYearEnd,
  addCustomer,
  addRefusal,
  blockedReason,
  cellsFor,
  clickCell,
  draftKey,
  laneTimeline,
  parseDraft,
  planSteps,
  progressLabel,
  removeCustomer,
  requestLanes,
  sandboxDate,
  suggestName,
  timeline,
  totalsOf,
  type Draft,
  type PlacedEvent,
  type RunMonth,
} from "./scenario";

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
  const MONTHLY = { interval: "month" as const, join_period: 0 };
  const YEARLY = { interval: "year" as const, join_period: 0 };
  const fail: PlacedEvent = { lane: 2, month: 8, type: "fail" };

  it("places the selected event on an empty cell", () => {
    expect(clickCell([], 2, 8, "fail", MONTHLY)).toEqual([fail]);
  });

  it("removes a placed event when nothing is selected", () => {
    expect(clickCell([fail], 2, 8, null, MONTHLY)).toEqual([]);
  });

  it("replaces a placed event with the selected one, so a cell never holds two", () => {
    expect(clickCell([fail], 2, 8, "leave", MONTHLY)).toEqual([{ lane: 2, month: 8, type: "leave" }]);
  });

  it("removes a placed event when you click it again with the same event selected", () => {
    expect(clickCell([fail], 2, 8, "fail", MONTHLY)).toEqual([]);
  });

  it("does nothing to an empty cell when nothing is selected, and leaves other cells alone", () => {
    const other: PlacedEvent = { lane: 0, month: 3, type: "leave" };
    expect(clickCell([other], 2, 8, null, MONTHLY)).toEqual([other]);
  });

  it("refuses a declined card on a yearly lane, where nothing renews inside the year", () => {
    expect(clickCell([], 1, 4, "fail", YEARLY)).toEqual([]);
    expect(clickCell([], 1, 4, "recover", YEARLY)).toEqual([]);
  });

  it("places a card that fails and then recovers on a monthly lane", () => {
    expect(clickCell([], 2, 8, "recover", MONTHLY)).toEqual([{ lane: 2, month: 8, type: "recover" }]);
  });

  it("still lets a yearly customer leave", () => {
    expect(clickCell([], 1, 4, "leave", YEARLY)).toEqual([{ lane: 1, month: 4, type: "leave" }]);
  });

  it("takes events only after the customer joins", () => {
    const joined = { interval: "month" as const, join_period: 5 };
    expect(clickCell([], 1, 3, "leave", joined)).toEqual([]);
    expect(clickCell([], 1, 5, "leave", joined)).toEqual([]);
    expect(clickCell([], 1, 6, "leave", joined)).toEqual([{ lane: 1, month: 6, type: "leave" }]);
  });

  it("refuses anything after the customer has left", () => {
    const left: PlacedEvent[] = [{ lane: 0, month: 4, type: "leave" }];
    expect(clickCell(left, 0, 6, "fail", MONTHLY)).toEqual(left);
    expect(blockedReason(left, 0, 6, "fail", MONTHLY)).toBe("This customer has already left by then.");
  });

  it("drops the events that came after the day a customer now leaves", () => {
    const events: PlacedEvent[] = [{ lane: 0, month: 2, type: "recover" }, { lane: 0, month: 9, type: "fail" }, { lane: 1, month: 9, type: "fail" }];

    expect(clickCell(events, 0, 5, "leave", MONTHLY)).toEqual([events[0], events[2], { lane: 0, month: 5, type: "leave" }]);
  });

  it("says why a yearly customer's card cannot fail", () => {
    expect(blockedReason([], 1, 4, "fail", YEARLY)).toBe("Yearly customers pay once up front, so a card can't fail this year.");
    expect(blockedReason([], 1, 4, "leave", YEARLY)).toBeNull();
  });
});

describe("planSteps", () => {
  const lanes = [{ name: "Priya", interval: "month" as const, join_period: 0 }];

  it("is empty for a plain year, which is only regular renewals", () => {
    expect(planSteps(lanes, [], PERIODS)).toEqual([]);
  });

  it("lists each event in date order with the billing day it lands on", () => {
    const steps = planSteps(lanes, [{ lane: 0, month: 10, type: "leave" }, { lane: 0, month: 8, type: "fail" }], PERIODS);

    expect(steps).toEqual([
      { when: "Aug", text: "Priya: the renewal is charged to a test card that declines, then Stripe retries it." },
      { when: "Oct", text: "Priya leaves: cancel the Subscription after this period's renewal, so nothing renews after it." },
    ]);
  });

  it("says when each added customer is subscribed, before anything that happens to them that day", () => {
    const customers = [...lanes, { name: "Marco", interval: "year" as const, join_period: 4 }];

    expect(planSteps(customers, [{ lane: 0, month: 4, type: "leave" }], PERIODS)).toEqual([
      { when: "Apr", text: "Marco joins: create their yearly Subscription on their own test clock. Stripe charges the first Invoice as they join." },
      { when: "Apr", text: "Priya leaves: cancel the Subscription after this period's renewal, so nothing renews after it." },
    ]);
  });

  it("says a recovering card is declined first and a retry about two days later succeeds", () => {
    expect(planSteps(lanes, [{ lane: 0, month: 3, type: "recover" }], PERIODS)).toEqual([
      {
        when: "Mar",
        text: "Priya: the renewal is declined, then Stripe retries about two days later and the retry succeeds with a good card.",
      },
    ]);
  });
});

describe("sandboxDate", () => {
  it("starts in the checkout month and ticks to the latest one Stripe has settled, without a day", () => {
    expect(sandboxDate([], PERIODS)).toBe("Dec 2026");
    expect(sandboxDate([month(0, "paid"), month(1, "paid"), month(2, "paid")], PERIODS)).toBe("Feb 2027");
    expect(sandboxDate(Array.from({ length: 12 }, (_, i) => month(i, "paid")), PERIODS)).toBe("Nov 2027");
  });
});

describe("an added customer who joins in the checkout month", () => {
  it("has not paid at checkout: that month is unplayed until Stripe charges it", () => {
    expect(cellsFor([], 0, false)).toEqual(Array(12).fill("upcoming"));
    expect(cellsFor([month(0, "paid")], 0, false).slice(0, 2)).toEqual(["paid", "upcoming"]);
  });

  it("is listed among what Stripe will do, unlike the first customer", () => {
    const customers = [
      { name: "Priya", interval: "month" as const, join_period: 0 },
      { name: "Marco", interval: "month" as const, join_period: 0 },
    ];

    expect(planSteps(customers, [], PERIODS)).toEqual([
      { when: "Dec", text: "Marco joins: create their monthly Subscription on their own test clock. Stripe charges the first Invoice as they join." },
    ]);
  });
});

describe("a customer who joins later", () => {
  it("is not a customer before their joining period, played or not", () => {
    expect(cellsFor([], 3)).toEqual([...Array(3).fill("before"), ...Array(9).fill("upcoming")]);
  });

  it("shows their first charge as an ordinary payment, not a checkout one", () => {
    const months = [0, 1].map((m) => month(m, "not_joined", { amount: 0, fee: 0 }));

    expect(cellsFor([...months, month(2, "paid")], 2).slice(0, 4)).toEqual(["before", "before", "paid", "upcoming"]);
  });

  it("is revealed by a replay one period at a time, while the first customer starts from checkout", () => {
    const saved = Array.from({ length: 12 }, (_, i) => month(i, "paid"));

    expect(laneTimeline(CHECKOUT, 1, saved, 2).map((m) => m.month)).toEqual([0, 1]);
    expect(laneTimeline(CHECKOUT, 1, [])).toEqual([]);
    expect(laneTimeline(CHECKOUT, 0, [])).toEqual([month(0, "paid")]);
  });
});

describe("building a year", () => {
  const marco = { name: "Marco", interval: "month" as const, join_period: 4 };
  const lena = { name: "Lena", interval: "year" as const, join_period: 2 };
  const empty: Draft = { added: [], events: [] };

  it("adds a customer after the first one, with their name tidied", () => {
    expect(addCustomer(empty, "Priya", { ...marco, name: "  Marco " }).added).toEqual([marco]);
  });

  it.each([
    ["   ", "Give this customer a name."],
    ["priya", "Another customer already has that name."],
    ["MARCO", "Another customer already has that name."],
  ])("refuses the name %j", (name, why) => {
    const draft = { added: [marco], events: [] };

    expect(addRefusal(draft, "Priya", name)).toBe(why);
    expect(addCustomer(draft, "Priya", { ...lena, name })).toBe(draft);
  });

  it("holds ten customers, counting the first", () => {
    const nine = Array.from({ length: 9 }, (_, i) => ({ ...marco, name: `c${i}` }));

    expect(addRefusal({ added: nine.slice(0, 8), events: [] }, "Priya", "Zed")).toBeNull();
    expect(addRefusal({ added: nine, events: [] }, "Priya", "Zed")).toBe("Up to 10 customers, so a year plays in a few minutes.");
  });

  it("removes a customer with their events, and the others keep theirs", () => {
    const draft: Draft = {
      added: [marco, lena],
      events: [{ lane: 0, month: 3, type: "leave" }, { lane: 1, month: 6, type: "fail" }, { lane: 2, month: 7, type: "leave" }],
    };

    expect(removeCustomer(draft, 1)).toEqual({
      added: [lena],
      events: [{ lane: 0, month: 3, type: "leave" }, { lane: 1, month: 7, type: "leave" }],
    });
  });

  it("never removes the first customer", () => {
    expect(removeCustomer({ added: [marco], events: [] }, 0).added).toEqual([marco]);
  });

  it("suggests a name nobody has yet", () => {
    expect(suggestName(["Priya"])).toBe("Marco");
    expect(suggestName(["marco", "Lena"])).toBe("Sam");
  });

  it("sends the first customer and everyone added, each with their own events", () => {
    const draft: Draft = { added: [marco], events: [{ lane: 1, month: 6, type: "leave" }] };

    expect(requestLanes({ name: "Priya", interval: "month" }, draft)).toEqual([
      { name: "Priya", interval: "month", join_period: 0, events: [] },
      { ...marco, events: [{ month: 6, type: "leave" }] },
    ]);
  });
});

describe("keeping an unplayed year in the browser", () => {
  const draft: Draft = {
    added: [{ name: "Marco", interval: "month", join_period: 4 }],
    events: [{ lane: 1, month: 6, type: "leave" }],
  };

  it("is kept per first customer, by the day they paid", () => {
    expect(draftKey(PERIODS)).toBe(`money-map:year:${PERIODS[0]}`);
  });

  it("keeps someone who joins in the checkout month", () => {
    const early: Draft = { added: [{ name: "Marco", interval: "month", join_period: 0 }], events: [] };

    expect(parseDraft(JSON.stringify(early))).toEqual(early);
  });

  it("comes back as it was saved", () => {
    expect(parseDraft(JSON.stringify(draft))).toEqual(draft);
  });

  it.each([
    null,
    "not json",
    "{}",
    JSON.stringify({ added: [{ name: "Marco", interval: "week", join_period: 4 }], events: [] }),
    JSON.stringify({ added: [{ name: "Marco", interval: "month", join_period: 12 }], events: [] }),
    JSON.stringify({ added: [], events: [{ lane: 3, month: 6, type: "leave" }] }),
    JSON.stringify({ added: [], events: [{ lane: 0, month: 6, type: "cancel" }] }),
  ])("starts empty rather than trust %j", (raw) => {
    expect(parseDraft(raw)).toEqual({ added: [], events: [] });
  });
});

describe("while and after playing", () => {
  it("says which month is being played, counting the checkout one", () => {
    expect(progressLabel(0, PERIODS)).toBe("Setting up customers…");
    expect(progressLabel(4, PERIODS)).toBe("Playing Apr, 5 of 12");
    expect(progressLabel(12, PERIODS)).toBe("Finishing…");
  });

  it("counts who is still a customer once the whole year is shown", () => {
    const year = (last: RunMonth["status"]) => Array.from({ length: 12 }, (_, i) => month(i, i === 11 ? last : "paid"));

    expect(activeAtYearEnd([year("paid"), year("covered"), year("cancelled"), year("failed")])).toBe(2);
    expect(activeAtYearEnd([year("paid").slice(0, 5)])).toBeNull();
  });
});
