import { shortDateUtc } from "./payment";

export type Cell = "checkout" | "paid" | "recovered" | "failed" | "pending" | "covered" | "cancelled" | "upcoming";

export type RunMonth = {
  month: number; // 0 is the signup month
  status: "paid" | "failed" | "pending" | "covered" | "cancelled";
  amount: number; // cents
  fee: number;
  net: number;
  currency: string;
  attempts: number;
};

export const MONTHS = 12;

/**
 * The first customer's twelve cells. The first period was paid at checkout, so it shows before Play.
 * A paid invoice that took more than one attempt was recovered by a retry.
 */
export function cellsFor(months: RunMonth[]): Cell[] {
  return Array.from({ length: MONTHS }, (_, i): Cell => {
    if (i === 0) return "checkout";
    const saved = months.find((m) => m.month === i);
    if (!saved) return "upcoming";
    return saved.status === "paid" && saved.attempts > 1 ? "recovered" : saved.status;
  });
}

export type EventType = "fail" | "recover" | "cancel";

/** Events that decline the renewal charge: a yearly plan has no renewal inside the year, so it cannot hold one. */
export const declinesCard = (type: EventType | null): boolean => type === "fail" || type === "recover";
export type PlacedEvent = { lane: number; month: number; type: EventType };

/**
 * A click on a month cell. With an event selected it places that event (replacing a different one),
 * or removes it if that same event is already there; with none selected it removes the placed event. Month 0 is the signup month, so it takes no events.
 */
export function clickCell(
  events: PlacedEvent[],
  lane: number,
  month: number,
  selected: EventType | null,
  interval: "month" | "year",
): PlacedEvent[] {
  if (month < 1 || month >= MONTHS) return events;
  // A yearly customer pays once up front: nothing renews inside the year, so a card cannot fail.
  if (declinesCard(selected) && interval === "year") return events;
  const rest = events.filter((e) => !(e.lane === lane && e.month === month));
  const already = events.find((e) => e.lane === lane && e.month === month);
  // Clicking an event that is already there with the same event selected undoes it.
  if (!selected || already?.type === selected) return rest;
  return [...rest, { lane, month, type: selected }];
}

export type CheckoutPayment = { amount: number; fee: number; net: number; currency: string };

/** The periods on screen: the checkout payment, then what has been saved. `upTo` limits them for a replay. */
export function timeline(checkout: CheckoutPayment, saved: RunMonth[], upTo = MONTHS): RunMonth[] {
  const { amount, fee, net, currency } = checkout;
  const first = saved.find((m) => m.month === 0) ?? { month: 0, status: "paid", amount, fee, net, currency, attempts: 1 };
  return [first, ...saved.filter((m) => m.month > 0 && m.month < upTo)];
}

export function totalsOf(months: RunMonth[]): { charged: number; fees: number; keep: number } {
  const paid = months.filter((m) => m.status === "paid");
  const charged = paid.reduce((sum, m) => sum + m.amount, 0);
  const fees = paid.reduce((sum, m) => sum + m.fee, 0);
  return { charged, fees, keep: charged - fees };
}

export type LaneSpec = { name: string; interval: "month" | "year" };

/** What Stripe will be asked to do for each placed event, in date order. `periods` are the billing days. */
export function planSteps(lanes: LaneSpec[], events: PlacedEvent[], periods: number[]): { when: string; text: string }[] {
  return [...events]
    .sort((a, b) => a.month - b.month || a.lane - b.lane)
    .map(({ lane, month, type }) => {
      const { name } = lanes[lane];
      const when = shortDateUtc(periods[month]);
      if (type === "cancel") {
        return { when, text: `${name}: cancel the Subscription after this period's renewal, so nothing renews after it.` };
      }
      if (type === "recover") {
        return { when, text: `${name}: the renewal is declined, then Stripe retries about two days later and the retry succeeds with a good card.` };
      }
      return { when, text: `${name}: the renewal is charged to a test card that declines, then Stripe retries it.` };
    });
}

/** The sandbox clock as shown on screen: the latest billing day Stripe has settled. */
export function sandboxDate(months: RunMonth[], periods: number[]): string {
  const latest = months.reduce((max, m) => Math.max(max, m.month), 0);
  return new Date(periods[latest] * 1000).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

export type RunLane = { name: string; interval: "month" | "year"; events: { month: number; type: EventType }[]; months: RunMonth[] };

export type Run = {
  run_id: string;
  status: "running" | "done" | "failed" | "stalled";
  error: string | null;
  lanes: RunLane[];
  periods: number[]; // when each of the twelve billing periods begins, unix seconds
};

export type FirstCustomer = CheckoutPayment & { name: string; interval: "month" | "year"; periods: number[] };
