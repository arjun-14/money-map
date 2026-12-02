export type Cell = "before" | "checkout" | "paid" | "recovered" | "failed" | "pending" | "covered" | "cancelled" | "upcoming";

export type RunMonth = {
  month: number; // 0 is the signup month
  status: "not_joined" | "paid" | "failed" | "pending" | "covered" | "cancelled";
  amount: number; // cents
  fee: number;
  net: number;
  currency: string;
  attempts: number;
};

export const MONTHS = 12;
export const MAX_CUSTOMERS = 10; // the first one included

/** A billing period as the screen names it. Stripe has the exact day; the year is easier to read by month. */
export function monthOf(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
}

/**
 * One customer's twelve cells. The first customer paid period 0 at checkout, so it shows before Play.
 * A paid invoice that took more than one attempt was recovered by a retry.
 */
export function cellsFor(months: RunMonth[], join = 0, first = true): Cell[] {
  return Array.from({ length: MONTHS }, (_, i): Cell => {
    if (i < join) return "before";
    if (i === 0 && first) return "checkout";
    const saved = months.find((m) => m.month === i);
    if (!saved || saved.status === "not_joined") return "upcoming";
    return saved.status === "paid" && saved.attempts > 1 ? "recovered" : saved.status;
  });
}

export type EventType = "fail" | "recover" | "leave";
export type Interval = "month" | "year";

/** Events that decline the renewal charge: a yearly plan has no renewal inside the year, so it cannot hold one. */
export const declinesCard = (type: EventType | null): boolean => type === "fail" || type === "recover";
export type PlacedEvent = { lane: number; month: number; type: EventType };
export type Joining = { interval: Interval; join_period: number };

const YEARLY_FAIL_REASON = "Yearly customers pay once up front, so a card can't fail this year.";

/** Why the selected event cannot go on a day the customer is there for, or null if it can. */
export function blockedReason(
  events: PlacedEvent[],
  lane: number,
  month: number,
  selected: EventType | null,
  customer: Joining,
): string | null {
  if (!selected || month <= customer.join_period) return null;
  // A yearly customer pays once up front: nothing renews inside the year, so a card cannot fail.
  if (declinesCard(selected) && customer.interval === "year") return YEARLY_FAIL_REASON;
  const left = events.find((e) => e.lane === lane && e.type === "leave");
  return left && month > left.month ? "This customer has already left by then." : null;
}

/**
 * A click on a billing day. With an event selected it places that event (replacing a different one),
 * or removes it if that same event is already there; with none selected it removes the placed event.
 * Events only land after the customer joins, and leaving clears whatever was placed later.
 */
export function clickCell(
  events: PlacedEvent[],
  lane: number,
  month: number,
  selected: EventType | null,
  customer: Joining,
): PlacedEvent[] {
  if (month <= customer.join_period || month >= MONTHS) return events;
  if (blockedReason(events, lane, month, selected, customer)) return events;
  const already = events.find((e) => e.lane === lane && e.month === month);
  const rest = events.filter((e) => !(e.lane === lane && e.month === month));
  // Clicking an event that is already there with the same event selected undoes it.
  if (!selected || already?.type === selected) return rest;
  const kept = selected === "leave" ? rest.filter((e) => !(e.lane === lane && e.month > month)) : rest;
  return [...kept, { lane, month, type: selected }];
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

/** One customer's periods on screen. Only the first one has a checkout payment before anything is played. */
export function laneTimeline(checkout: CheckoutPayment, lane: number, saved: RunMonth[], upTo = MONTHS): RunMonth[] {
  return lane === 0 ? timeline(checkout, saved, upTo) : saved.filter((m) => m.month < upTo);
}

export type LaneSpec = { name: string; interval: Interval; join_period: number };

/** What Stripe will be asked to do for each joining and event, in date order. `periods` are the billing days. */
export function planSteps(lanes: LaneSpec[], events: PlacedEvent[], periods: number[]): { when: string; text: string }[] {
  const joins = lanes.flatMap(({ name, interval, join_period }, lane) =>
    lane === 0 // paid at checkout
      ? []
      : [{
          month: join_period,
          text: `${name} joins: create their ${interval === "year" ? "yearly" : "monthly"} Subscription on their own test clock. Stripe charges the first Invoice as they join.`,
        }],
  );
  const happenings = [...events]
    .sort((a, b) => a.lane - b.lane)
    .map(({ lane, month, type }) => {
      const { name } = lanes[lane];
      if (type === "leave") {
        return { month, text: `${name} leaves: cancel the Subscription after this period's renewal, so nothing renews after it.` };
      }
      if (type === "recover") {
        return { month, text: `${name}: the renewal is declined, then Stripe retries about two days later and the retry succeeds with a good card.` };
      }
      return { month, text: `${name}: the renewal is charged to a test card that declines, then Stripe retries it.` };
    });
  // A stable sort, so someone joining is listed before what happens to others that day.
  return [...joins, ...happenings]
    .sort((a, b) => a.month - b.month)
    .map(({ month, text }) => ({ when: monthOf(periods[month]), text }));
}

/** The sandbox clock as shown on screen: the latest month Stripe has settled. */
export function sandboxDate(months: RunMonth[], periods: number[]): string {
  const latest = months.reduce((max, m) => Math.max(max, m.month), 0);
  return new Date(periods[latest] * 1000).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

export type RunLane = LaneSpec & { events: { month: number; type: EventType }[]; months: RunMonth[] };

export type Run = {
  run_id: string;
  status: "running" | "done" | "failed" | "stalled";
  error: string | null;
  lanes: RunLane[];
  periods: number[]; // when each of the twelve billing periods begins, unix seconds
};

export type FirstCustomer = CheckoutPayment & { name: string; interval: Interval; periods: number[] };

/** A year being built: the customers added after the first one, and the events placed on anyone. */
export type Draft = { added: LaneSpec[]; events: PlacedEvent[] };

export const EMPTY_DRAFT: Draft = { added: [], events: [] };
const SAMPLE_NAMES = ["Marco", "Lena", "Sam", "Ana", "Ben", "Chen", "Dev", "Eli", "Fatima", "Gus", "Hana"];

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function suggestName(taken: string[]): string {
  return SAMPLE_NAMES.find((name) => !taken.some((t) => sameName(t, name))) ?? "";
}

/** Why a customer of this name cannot be added, or null if they can. */
export function addRefusal(draft: Draft, firstName: string, name: string): string | null {
  if (draft.added.length + 1 >= MAX_CUSTOMERS) return `Up to ${MAX_CUSTOMERS} customers, so a year plays in a few minutes.`;
  if (!name.trim()) return "Give this customer a name.";
  if ([firstName, ...draft.added.map((c) => c.name)].some((t) => sameName(t, name))) return "Another customer already has that name.";
  return null;
}

export function addCustomer(draft: Draft, firstName: string, customer: LaneSpec): Draft {
  if (addRefusal(draft, firstName, customer.name)) return draft;
  return { ...draft, added: [...draft.added, { ...customer, name: customer.name.trim() }] };
}

/** `lane` counts from the first customer (0), who paid at checkout and stays. */
export function removeCustomer(draft: Draft, lane: number): Draft {
  if (lane < 1) return draft;
  return {
    added: draft.added.filter((_, i) => i !== lane - 1),
    events: draft.events.filter((e) => e.lane !== lane).map((e) => (e.lane > lane ? { ...e, lane: e.lane - 1 } : e)),
  };
}

/** The year as the API takes it. */
export function requestLanes(first: { name: string; interval: Interval }, draft: Draft) {
  const { name, interval } = first;
  return [{ name, interval, join_period: 0 }, ...draft.added].map((customer, lane) => ({
    ...customer,
    events: draft.events.filter((e) => e.lane === lane).map(({ month, type }) => ({ month, type })),
  }));
}

/** Each first customer has their own saved draft: a new payment starts a new one. */
export const draftKey = (periods: number[]) => `money-map:year:${periods[0]}`;

/** A draft read back from the browser, or an empty one if anything about it is off. */
export function parseDraft(raw: string | null): Draft {
  try {
    const { added, events } = JSON.parse(raw ?? "") as Draft;
    const whole = (n: unknown, from: number, to: number) => Number.isInteger(n) && (n as number) >= from && (n as number) <= to;
    const customersOk =
      added.length < MAX_CUSTOMERS &&
      added.every((c) => typeof c.name === "string" && ["month", "year"].includes(c.interval) && whole(c.join_period, 0, MONTHS - 1));
    const eventsOk = events.every(
      (e) => whole(e.lane, 0, added.length) && whole(e.month, 1, MONTHS - 1) && ["fail", "recover", "leave"].includes(e.type),
    );
    return customersOk && eventsOk ? { added, events } : EMPTY_DRAFT;
  } catch {
    return EMPTY_DRAFT;
  }
}

/** The button while a year plays. `saved` is how many months are done. */
export function progressLabel(saved: number, periods: number[]): string {
  if (saved === 0) return "Setting up customers…";
  if (saved >= MONTHS) return "Finishing…";
  return `Playing ${monthOf(periods[saved])}, ${saved + 1} of ${MONTHS}`;
}

/** Customers still subscribed on the last billing day, or null until the whole year is on screen. */
export function activeAtYearEnd(lanes: RunMonth[][]): number | null {
  const last = lanes.map((months) => months.find((m) => m.month === MONTHS - 1));
  if (last.some((m) => !m)) return null;
  return last.filter((m) => m && ["paid", "covered", "pending"].includes(m.status)).length;
}
