export type Cell = "paid" | "recovered" | "failed" | "pending" | "covered" | "cancelled" | "upcoming";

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

/** One lane's twelve cells. A paid invoice that took more than one attempt was recovered by a retry. */
export function cellsFor(months: RunMonth[]): Cell[] {
  return Array.from({ length: MONTHS }, (_, i): Cell => {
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

/** Changing a lane's plan: a yearly lane cannot hold a declined-card event, so those are dropped. */
export function switchPlan(events: PlacedEvent[], lane: number, interval: "month" | "year"): PlacedEvent[] {
  return interval === "year" ? events.filter((e) => !(e.lane === lane && declinesCard(e.type))) : events;
}

const MONTH_NAMES = ["Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"];

/** Month labels for the grid: the run starts in December. */
export const monthLabel = (month: number) => MONTH_NAMES[month];

export type LaneSpec = { name: string; interval: "month" | "year" };

/** What Stripe will be asked to do for each placed event, in calendar order. */
export function planSteps(lanes: LaneSpec[], events: PlacedEvent[]): { when: string; text: string }[] {
  return [...events]
    .sort((a, b) => a.month - b.month || a.lane - b.lane)
    .map(({ lane, month, type }) => {
      const { name } = lanes[lane];
      const when = monthLabel(month);
      if (type === "cancel") {
        return { when, text: `${name}: cancel the Subscription after this month's renewal, so nothing renews after it.` };
      }
      if (type === "recover") {
        return { when, text: `${name}: the renewal is declined, then Stripe retries about two days later and the retry succeeds with a good card.` };
      }
      return { when, text: `${name}: the renewal is charged to a test card that declines, then Stripe retries it.` };
    });
}

const DATE_LABELS = ["Dec 1, 2026", ...["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"].map((m) => `${m} 1, 2027`)];

/** The sandbox clock as shown on screen: the first of the latest month any lane has settled. */
export function sandboxDate(months: RunMonth[]): string {
  const latest = months.reduce((max, m) => Math.max(max, m.month), 0);
  return DATE_LABELS[latest];
}

export type RunLane = { name: string; interval: "month" | "year"; events: { month: number; type: EventType }[]; months: RunMonth[] };

export type Run = {
  run_id: string;
  status: "running" | "done" | "failed" | "stalled";
  error: string | null;
  lanes: RunLane[];
  totals: { charged: number; fees: number; refunds: number; keep: number; currency: string };
  by_customer: { name: string; plan: "month" | "year"; charged: number; fees: number; keep: number }[];
};
