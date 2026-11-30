import type { Interval } from "@/lib/plans";
import { formatMoney } from "./money";

export type ClockInvoice = {
  invoice_id: string;
  amount: number; // cents
  currency: string;
  status: string; // paid, failed (open and already tried), open, void, uncollectible
  billed_at: number; // unix seconds, on the sandbox clock
  attempt_count: number;
  next_attempt_at: number | null;
};

export type ClockCustomer = {
  name: string;
  interval: Interval | null;
  invoices: ClockInvoice[];
  subscription_status?: string | null; // "canceled" once Stripe gives up on a failing card
};

export type TimeMachine = {
  clock_time: number;
  advancing: boolean;
  customers: ClockCustomer[];
};

export type Cell = "paid" | "recovered" | "failed" | "pending" | "covered" | "cancelled" | "upcoming";

export type GridRow = { name: string; interval: Interval | null; cells: Cell[]; invoiceCount: number };

export type Grid = { months: { label: string }[]; rows: GridRow[] };

const MONTHS = 12;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Months since year 0, in UTC, so month arithmetic is plain subtraction. */
const monthIndex = (unix: number) => {
  const d = new Date(unix * 1000);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};

/** A paid invoice that needed more than one attempt was recovered by one of Stripe's retries. */
function cellFor(invoice: ClockInvoice): Cell {
  if (invoice.status === "failed") return "failed";
  if (invoice.status !== "paid") return "pending"; // a draft, or open and not tried yet
  return invoice.attempt_count > 1 ? "recovered" : "paid";
}

/** The month of the first invoice: where the first year starts. */
function firstMonth(machine: TimeMachine): number {
  const billedAt = machine.customers.flatMap((c) => c.invoices.map((i) => i.billed_at));
  return monthIndex(billedAt.length ? Math.min(...billedAt) : machine.clock_time);
}

/**
 * The first year is over once the clock is in the twelfth month on screen. Advancing again
 * would bill year two, which the grid has no column for.
 */
export function isYearComplete(machine: TimeMachine): boolean {
  return monthIndex(machine.clock_time) >= firstMonth(machine) + MONTHS - 1;
}

/** The date to show: the clock, but never past the last month of the first year on screen. */
export function displayClockTime(machine: TimeMachine): number {
  const lastMonth = firstMonth(machine) + MONTHS - 1;
  const lastMonthStart = Date.UTC(Math.floor(lastMonth / 12), lastMonth % 12, 1) / 1000;
  return Math.min(machine.clock_time, lastMonthStart);
}

/** True before the first advance: only the signup invoices exist. */
export function isAtStart(machine: TimeMachine): boolean {
  return monthIndex(machine.clock_time) <= firstMonth(machine);
}

/** The first twelve months of billing: one column per month, one row per customer. */
export function buildGrid(machine: TimeMachine): Grid {
  const start = firstMonth(machine);

  return {
    months: Array.from({ length: MONTHS }, (_, i) => ({ label: MONTH_NAMES[(start + i) % 12] })),
    rows: machine.customers.map((c) => ({
      name: c.name,
      interval: c.interval,
      // Only invoices inside the twelve months on screen; a later one belongs to year two.
      invoiceCount: c.invoices.filter((inv) => monthIndex(inv.billed_at) < start + MONTHS).length,
      cells: Array.from({ length: MONTHS }, (_, i): Cell => {
        const month = start + i;
        const invoice = c.invoices.find((inv) => monthIndex(inv.billed_at) === month);
        if (invoice) return cellFor(invoice);
        // A yearly payment covers the eleven months after the one it was paid in.
        const coverage = c.interval === "year" ? 12 : 1;
        const covered = c.invoices.some((inv) => {
          const billed = monthIndex(inv.billed_at);
          return month > billed && month < billed + coverage;
        });
        if (covered) return "covered";
        return c.subscription_status === "canceled" ? "cancelled" : "upcoming";
      }),
    })),
  };
}

export type TimelineEvent = {
  id: string;
  date: string; // "Jan 1", in UTC
  text: string;
  badge: string;
  tone: "success" | "failure" | "info";
};

const shortDate = (unix: number) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(unix * 1000);

/** What happened on each invoice, newest first, in words a founder would use. */
export function describeEvents(machine: TimeMachine): TimelineEvent[] {
  const end = firstMonth(machine) + MONTHS;
  const events = machine.customers.flatMap((c) =>
    c.invoices.map((inv, n) => ({ inv, n })).filter(({ inv }) => monthIndex(inv.billed_at) < end).map(({ inv, n }) => {
      const money = formatMoney(inv.amount, inv.currency);
      const base = { id: inv.invoice_id, date: shortDate(inv.billed_at), at: inv.billed_at };
      if (inv.status === "failed") {
        const customerCancelled = c.subscription_status === "canceled";
        const retry = inv.next_attempt_at
          ? ` Stripe will retry on ${shortDate(inv.next_attempt_at)}.`
          : customerCancelled
            ? ` Stripe tried ${inv.attempt_count} times, then cancelled the subscription.`
            : "";
        return { ...base, text: `${c.name}'s card was declined on renewal.${retry}`, badge: "Failed", tone: "failure" as const };
      }
      if (inv.status !== "paid") {
        return {
          ...base,
          text: `${c.name}'s invoice for ${money} is ready. Stripe charges it in about an hour.`,
          badge: "Pending",
          tone: "info" as const,
        };
      }
      if (n === 0) {
        return { ...base, text: `${c.name} subscribed and paid ${money}.`, badge: "Subscribed", tone: "info" as const };
      }
      if (inv.attempt_count > 1) {
        return { ...base, text: `${c.name}'s retry succeeded and ${money} was paid.`, badge: "Recovered", tone: "success" as const };
      }
      return { ...base, text: `${c.name} paid ${money}.`, badge: "Paid", tone: "success" as const };
    }),
  );
  return events
    .sort((a, b) => b.at - a.at)
    .map((e) => ({ id: e.id, date: e.date, text: e.text, badge: e.badge, tone: e.tone }));
}
