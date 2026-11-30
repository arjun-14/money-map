import { describe, expect, it } from "vitest";

import { buildGrid, describeEvents, displayClockTime, isAtStart, isYearComplete, type ClockInvoice, type TimeMachine } from "./time-machine";

// First of each month, 00:00 UTC.
const DEC_1_2026 = 1796083200;
const JAN_1_2027 = 1798761600;
const FEB_1_2027 = 1801440000;

function invoice(id: string, billed_at: number, overrides: Partial<ClockInvoice> = {}): ClockInvoice {
  return {
    invoice_id: id,
    amount: 900,
    currency: "usd",
    status: "paid",
    billed_at,
    attempt_count: 1,
    next_attempt_at: null,
    ...overrides,
  };
}

describe("buildGrid", () => {
  it("lays a monthly customer out over twelve months, paid so far and not yet after the clock", () => {
    const machine: TimeMachine = {
      clock_time: JAN_1_2027,
      advancing: false,
      customers: [
        {
          name: "Ana",
          interval: "month",
          invoices: [invoice("in_1", DEC_1_2026), invoice("in_2", JAN_1_2027)],
        },
      ],
    };

    const grid = buildGrid(machine);

    expect(grid.months.map((m) => m.label)).toEqual([
      "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov",
    ]);
    expect(grid.rows[0].cells).toEqual([
      "paid", "paid", "upcoming", "upcoming", "upcoming", "upcoming",
      "upcoming", "upcoming", "upcoming", "upcoming", "upcoming", "upcoming",
    ]);
  });

  it("shows one yearly payment as paid, then covered for the rest of the year", () => {
    const machine: TimeMachine = {
      clock_time: FEB_1_2027,
      advancing: false,
      customers: [
        { name: "Marco", interval: "year", invoices: [invoice("in_1", DEC_1_2026, { amount: 9000 })] },
      ],
    };

    expect(buildGrid(machine).rows[0].cells).toEqual([
      "paid", "covered", "covered", "covered", "covered", "covered",
      "covered", "covered", "covered", "covered", "covered", "covered",
    ]);
  });

  it("marks a declined renewal as failed, and a renewal paid on a retry as recovered", () => {
    const machine: TimeMachine = {
      clock_time: FEB_1_2027,
      advancing: false,
      customers: [
        {
          name: "Lena",
          interval: "month",
          invoices: [
            invoice("in_1", DEC_1_2026),
            invoice("in_2", JAN_1_2027, { status: "failed", next_attempt_at: JAN_1_2027 + 3 * 86400 }),
            invoice("in_3", FEB_1_2027, { attempt_count: 2 }),
          ],
        },
      ],
    };

    expect(buildGrid(machine).rows[0].cells.slice(0, 4)).toEqual([
      "paid", "failed", "recovered", "upcoming",
    ]);
  });

  it("counts twelve invoices in the first year, even after a thirteenth is billed", () => {
    // Dec 2026 through Dec 2027: thirteen invoices once the clock has advanced twelve months.
    const firstOfMonth = (n: number) => Date.UTC(2026, 11 + n, 1) / 1000;
    const machine: TimeMachine = {
      clock_time: firstOfMonth(12),
      advancing: false,
      customers: [
        {
          name: "Ana",
          interval: "month",
          invoices: Array.from({ length: 13 }, (_, n) => invoice(`in_${n}`, firstOfMonth(n))),
        },
      ],
    };

    const [row] = buildGrid(machine).rows;

    expect(row.invoiceCount).toBe(12);
    expect(row.cells.every((c) => c === "paid")).toBe(true);
  });
});

describe("a customer whose subscription Stripe cancelled after the retries failed", () => {
  const machine: TimeMachine = {
    clock_time: FEB_1_2027,
    advancing: false,
    customers: [
      {
        name: "Lena",
        interval: "month",
        subscription_status: "canceled",
        invoices: [invoice("in_1", DEC_1_2026), invoice("in_2", JAN_1_2027, { status: "failed", attempt_count: 9 })],
      },
    ],
  };

  it("shows the months after the failure as cancelled, not as upcoming", () => {
    expect(buildGrid(machine).rows[0].cells.slice(0, 4)).toEqual(["paid", "failed", "cancelled", "cancelled"]);
  });

  it("says Stripe retried and then cancelled the subscription", () => {
    expect(describeEvents(machine)[0]).toEqual({
      id: "in_2",
      date: "Jan 1",
      text: "Lena's card was declined on renewal. Stripe tried 9 times, then cancelled the subscription.",
      badge: "Failed",
      tone: "failure",
    });
  });
});

describe("an invoice Stripe has not charged yet", () => {
  // Stripe holds a renewal invoice as a draft for about an hour before it finalizes and charges it.
  const machine: TimeMachine = {
    clock_time: JAN_1_2027,
    advancing: false,
    customers: [
      {
        name: "Ana",
        interval: "month",
        invoices: [invoice("in_1", DEC_1_2026), invoice("in_2", JAN_1_2027, { status: "draft", attempt_count: 0 })],
      },
    ],
  };

  it("is pending in the grid, not paid", () => {
    expect(buildGrid(machine).rows[0].cells.slice(0, 3)).toEqual(["paid", "pending", "upcoming"]);
  });

  it("is described as waiting, not as a payment", () => {
    expect(describeEvents(machine)[0]).toEqual({
      id: "in_2",
      date: "Jan 1",
      text: "Ana's invoice for $9.00 is ready. Stripe charges it in about an hour.",
      badge: "Pending",
      tone: "info",
    });
  });
});

describe("describeEvents", () => {
  it("tells a signup and a declined renewal in plain words, newest first, with the retry date", () => {
    const machine: TimeMachine = {
      clock_time: JAN_1_2027,
      advancing: false,
      customers: [
        {
          name: "Lena",
          interval: "month",
          invoices: [
            invoice("in_1", DEC_1_2026),
            invoice("in_2", JAN_1_2027, { status: "failed", next_attempt_at: JAN_1_2027 + 3 * 86400 }),
          ],
        },
      ],
    };

    expect(describeEvents(machine)).toEqual([
      {
        id: "in_2",
        date: "Jan 1",
        text: "Lena's card was declined on renewal. Stripe will retry on Jan 4.",
        badge: "Failed",
        tone: "failure",
      },
      { id: "in_1", date: "Dec 1", text: "Lena subscribed and paid $9.00.", badge: "Subscribed", tone: "info" },
    ]);
  });

  it("says a retry succeeded when a renewal needed more than one attempt", () => {
    const machine: TimeMachine = {
      clock_time: FEB_1_2027,
      advancing: false,
      customers: [
        {
          name: "Lena",
          interval: "month",
          invoices: [invoice("in_1", DEC_1_2026), invoice("in_2", JAN_1_2027, { attempt_count: 2 })],
        },
      ],
    };

    expect(describeEvents(machine)[0]).toEqual({
      id: "in_2",
      date: "Jan 1",
      text: "Lena's retry succeeded and $9.00 was paid.",
      badge: "Recovered",
      tone: "success",
    });
  });
});

describe("the one-year limit", () => {
  // Dec 2026 is the first month; the twelfth month on screen is Nov 2027.
  const month = (n: number) => Date.UTC(2026, 11 + n, 1) / 1000;
  const at = (advances: number): TimeMachine => ({
    clock_time: month(advances),
    advancing: false,
    customers: [
      {
        name: "Ana",
        interval: "month",
        invoices: Array.from({ length: advances + 1 }, (_, n) => invoice(`in_${n}`, month(n))),
      },
    ],
  });

  it("starts at the signup and is not complete until the twelfth month on screen", () => {
    expect(isAtStart(at(0))).toBe(true);
    expect(isAtStart(at(1))).toBe(false);
    expect(isYearComplete(at(10))).toBe(false);
    expect(isYearComplete(at(11))).toBe(true);
  });

  it("keeps a year-two invoice out of the event list", () => {
    const events = describeEvents(at(12));

    expect(events).toHaveLength(12);
    expect(events.some((e) => e.id === "in_12")).toBe(false);
  });

  it("never shows a sandbox date past the last month of the first year", () => {
    expect(displayClockTime(at(5))).toBe(month(5));
    expect(displayClockTime(at(15))).toBe(month(11));
  });
});
