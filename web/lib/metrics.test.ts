import { describe, expect, it } from "vitest";

import {
  bridge,
  bridgeAddsUp,
  churn,
  headline,
  longMonth,
  mrrChange,
  mrrChart,
  recovery,
  shortMonth,
  subscriberDetail,
  type MetricsMonth,
} from "./metrics";

const month = (over: Partial<MetricsMonth>): MetricsMonth => ({
  month: "2026-12",
  starting_mrr: 0,
  new_mrr: 0,
  cancelled_mrr: 0,
  mrr: 0,
  subscribers_at_start: 0,
  new_subscribers: 0,
  cancelled_subscribers: 0,
  active_subscribers: 0,
  charged: 0,
  fees: 0,
  net: 0,
  failed_payments: 0,
  recovered_payments: 0,
  ...over,
});

// Priya $9/month, Marco $90/year (a twelfth is $7.50), Lena $9/month who is cancelled in May.
const december = month({ month: "2026-12", new_mrr: 2550, mrr: 2550, new_subscribers: 3, active_subscribers: 3 });
const april = month({ month: "2027-04", starting_mrr: 2550, mrr: 2550, subscribers_at_start: 3, active_subscribers: 3 });
const may = month({
  month: "2027-05", starting_mrr: 2550, cancelled_mrr: 900, mrr: 1650,
  subscribers_at_start: 3, cancelled_subscribers: 1, active_subscribers: 2, failed_payments: 1,
});
const run = [december, april, may];

describe("month names", () => {
  it("writes months in UTC, so they never shift with the viewer's time zone", () => {
    expect(shortMonth("2026-12")).toBe("Dec 2026");
    expect(longMonth("2027-05")).toBe("May 2027");
  });
});

describe("headline", () => {
  it("has nothing to compare the first month with", () => {
    expect(headline(run, 0, "usd")).toBe("SafePlate starts with $25.50 a month");
  });

  it("says a month where MRR did not move held steady", () => {
    expect(headline(run, 1, "usd")).toBe("SafePlate's MRR held steady this month");
  });

  it("says how far MRR fell when a customer left", () => {
    expect(headline(run, 2, "usd")).toBe("SafePlate shrank 35.3% this month");
  });

  it("says how far MRR grew", () => {
    const grown = [december, month({ month: "2027-01", starting_mrr: 2550, new_mrr: 900, mrr: 3450 })];
    expect(headline(grown, 1, "usd")).toBe("SafePlate grew 35.3% this month");
  });

  it("names the visitor's own app instead of SafePlate", () => {
    const grown = [december, month({ month: "2027-01", starting_mrr: 2550, new_mrr: 900, mrr: 3450 })];
    expect(headline(run, 0, "usd", "TaskTide")).toBe("TaskTide starts with $25.50 a month");
    expect(headline(run, 1, "usd", "TaskTide")).toBe("TaskTide's MRR held steady this month");
    expect(headline(run, 2, "usd", "TaskTide")).toBe("TaskTide shrank 35.3% this month");
    expect(headline(grown, 1, "usd", "TaskTide")).toBe("TaskTide grew 35.3% this month");
  });
});

describe("MRR change", () => {
  it("compares with the month before, by name", () => {
    expect(mrrChange(run, 2, "usd")).toBe("−$9.00 vs April");
    expect(mrrChange(run, 1, "usd")).toBe("$0.00 vs December");
  });

  it("says so for the first month", () => {
    expect(mrrChange(run, 0, "usd")).toBe("First month of the year");
  });
});

describe("churn", () => {
  it("is the share of month-start subscribers who left", () => {
    expect(churn(may)).toEqual({ value: "33.3%", detail: "1 of 3 at month start" });
  });

  it("is 0% when nobody left", () => {
    expect(churn(april).value).toBe("0.0%");
  });

  it("is a dash, not 0%, when nobody was there to leave", () => {
    expect(churn(december).value).toBe("—");
  });
});

describe("failed payment recovery", () => {
  it("counts what Stripe's retries won back", () => {
    expect(recovery(month({ failed_payments: 5, recovered_payments: 4 }))).toEqual({
      value: "4 of 5",
      detail: "paid after Stripe retried",
    });
  });

  it("shows a failure nothing recovered as 0 of 1", () => {
    expect(recovery(may).value).toBe("0 of 1");
  });

  it("is a dash when no payment failed", () => {
    expect(recovery(april).value).toBe("—");
  });
});

describe("subscribers and the MRR bridge", () => {
  it("counts new and cancelled", () => {
    expect(subscriberDetail(may)).toBe("0 new, 1 cancelled");
  });

  it("lists where the month's MRR came from, with cancelled as a loss", () => {
    expect(bridge(may)).toEqual([
      { label: "Starting MRR (3 subscribers)", amount: 2550, tone: "plain" },
      { label: "New subscribers (0)", amount: 0, tone: "plain" },
      { label: "Cancelled (1)", amount: -900, tone: "loss" },
    ]);
  });

  it("shows nothing new or cancelled as a plain zero, never a coloured or negative one", () => {
    const [, added, lost] = bridge(april);

    expect(added).toEqual({ label: "New subscribers (0)", amount: 0, tone: "plain" });
    expect(lost.amount).toBe(0);
    expect(Object.is(lost.amount, -0)).toBe(false);
    expect(lost.tone).toBe("plain");
  });

  it("marks new subscribers as a gain", () => {
    expect(bridge(december)[1]).toEqual({ label: "New subscribers (3)", amount: 2550, tone: "gain" });
  });

  it("says subscriber, not subscribers, for one", () => {
    expect(bridge(month({ subscribers_at_start: 1 }))[0].label).toBe("Starting MRR (1 subscriber)");
  });

  it("accepts a bridge that ends at the month's MRR and rejects one that is a cent off", () => {
    expect(bridgeAddsUp(may)).toBe(true);
    expect(bridgeAddsUp({ ...may, mrr: 1651 })).toBe(false);
  });
});

describe("MRR chart", () => {
  it("puts the first month at the left, the last at the right, and the highest MRR at the top", () => {
    const { points } = mrrChart(run);

    expect(points[0]).toMatchObject({ x: 20, y: 20, month: "2026-12" });
    expect(points[2].x).toBe(856);
    expect(points[2].y).toBeGreaterThan(points[1].y); // MRR fell, so the line goes down
  });

  it("draws a flat line at the bottom when there is no MRR", () => {
    expect(mrrChart([month({}), month({ month: "2027-01" })]).points.map((p) => p.y)).toEqual([210, 210]);
  });

  it("handles a single month and an empty run", () => {
    expect(mrrChart([december]).points).toHaveLength(1);
    expect(mrrChart([])).toEqual({ line: "", area: "", points: [] });
  });

  it("closes the area under the line", () => {
    const { area } = mrrChart(run);

    expect(area.startsWith("M20.0,20.0")).toBe(true);
    expect(area.endsWith("L856.0,210 L20.0,210 Z")).toBe(true);
  });
});
