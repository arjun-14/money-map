/** Types and small helpers for "Founder metrics". Money is Stripe's, in integer minor units (cents). */

import { formatMoney } from "./money";

export type MetricsMonth = {
  month: string; // "2026-12", on the sandbox clock
  starting_mrr: number;
  new_mrr: number;
  cancelled_mrr: number;
  mrr: number; // starting + new - cancelled
  subscribers_at_start: number;
  new_subscribers: number;
  cancelled_subscribers: number;
  active_subscribers: number;
  charged: number;
  fees: number; // positive: what Stripe kept
  net: number;
  failed_payments: number;
  recovered_payments: number;
};

export type Metrics = {
  currency: string;
  customers: number;
  months: MetricsMonth[]; // oldest first
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function monthName(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
}

/** "Dec 2026". UTC, so it never shifts with the viewer's time zone. */
export function shortMonth(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1, 1)).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

export function longMonth(month: string): string {
  return `${monthName(month)} ${month.slice(0, 4)}`;
}

/** The month before the one at `index`, or null for the first month of the run. */
function before(months: MetricsMonth[], index: number): MetricsMonth | null {
  return index > 0 ? months[index - 1] : null;
}

/** "SafePlate grew 12.8% this month". The first month has nothing to compare with. */
export function headline(months: MetricsMonth[], index: number, currency: string, app = "SafePlate"): string {
  const now = months[index];
  const prev = before(months, index);
  if (!prev) return `${app} starts with ${formatMoney(now.mrr, currency)} a month`;
  if (prev.mrr === 0) return `${app} is at ${formatMoney(now.mrr, currency)} a month`;
  const change = ((now.mrr - prev.mrr) / prev.mrr) * 100;
  if (Math.abs(change) < 0.05) return `${app}'s MRR held steady this month`;
  return `${app} ${change > 0 ? "grew" : "shrank"} ${Math.abs(change).toFixed(1)}% this month`;
}

/** "+$153.00 vs October", or what the first month starts from. */
export function mrrChange(months: MetricsMonth[], index: number, currency: string): string {
  const prev = before(months, index);
  if (!prev) return "First month of the year";
  const diff = months[index].mrr - prev.mrr;
  const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
  return `${sign}${formatMoney(Math.abs(diff), currency)} vs ${monthName(prev.month)}`;
}

/** Churn is the share of month-start subscribers who left that month. Null when nobody was there to leave. */
export function churn(m: MetricsMonth): { value: string; detail: string } {
  if (m.subscribers_at_start === 0) return { value: "—", detail: "Nobody subscribed at the start of the month" };
  const rate = (m.cancelled_subscribers / m.subscribers_at_start) * 100;
  return {
    value: `${rate.toFixed(1)}%`,
    detail: `${m.cancelled_subscribers} of ${m.subscribers_at_start} at month start`,
  };
}

export function recovery(m: MetricsMonth): { value: string; detail: string } {
  if (m.failed_payments === 0) return { value: "—", detail: "No payment failed this month" };
  return { value: `${m.recovered_payments} of ${m.failed_payments}`, detail: "paid after Stripe retried" };
}

export function subscriberDetail(m: MetricsMonth): string {
  return `${m.new_subscribers} new, ${m.cancelled_subscribers} cancelled`;
}

/** The three lines that turn last month's MRR into this month's. They add up to `mrr`. */
export function bridge(m: MetricsMonth): { label: string; amount: number; tone: "plain" | "gain" | "loss" }[] {
  return [
    { label: `Starting MRR (${plural(m.subscribers_at_start, "subscriber")})`, amount: m.starting_mrr, tone: "plain" },
    { label: `New subscribers (${m.new_subscribers})`, amount: m.new_mrr, tone: m.new_mrr === 0 ? "plain" : "gain" },
    // Nothing cancelled is a plain $0.00, not a red "−$0.00".
    { label: `Cancelled (${m.cancelled_subscribers})`, amount: m.cancelled_mrr === 0 ? 0 : -m.cancelled_mrr, tone: m.cancelled_mrr === 0 ? "plain" : "loss" },
  ];
}

/** The same check the dbt test makes: the bridge ends where the month's MRR ends. */
export function bridgeAddsUp(m: MetricsMonth): boolean {
  return m.starting_mrr + m.new_mrr - m.cancelled_mrr === m.mrr;
}

export type Chart = { line: string; area: string; points: { x: number; y: number; month: string }[] };

export const CHART = { width: 880, left: 20, right: 856, top: 20, bottom: 210 };

/** MRR as a line across the run. The first month sits at the left edge, the last at the right. */
export function mrrChart(months: MetricsMonth[]): Chart {
  const { left, right, top, bottom } = CHART;
  const highest = Math.max(1, ...months.map((m) => m.mrr));
  const points = months.map((m, i) => ({
    x: months.length === 1 ? right : left + ((right - left) * i) / (months.length - 1),
    y: bottom - ((bottom - top) * m.mrr) / highest,
    month: m.month,
  }));
  const at = (p: { x: number; y: number }) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${at(p)}`).join(" ");
  const area = points.length ? `${line} L${points[points.length - 1].x.toFixed(1)},${bottom} L${points[0].x.toFixed(1)},${bottom} Z` : "";
  return { line, area, points };
}
