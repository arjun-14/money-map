/** Types and small helpers for "Where the money goes". Amounts are Stripe's, in minor units (cents). */

import { formatMoney } from "./money";

export type StepId = "charges" | "fees";

export type Flow = {
  month: string; // "2026-11"
  currency: string;
  charged: number;
  fees: number; // negative: money Stripe kept
  net: number; // charged + fees
  counts: Record<StepId, number>;
};

export type FlowTransaction = {
  txn_id: string;
  type: string;
  description: string | null;
  source_id: string | null;
  created: number;
  amount: number;
  currency: string;
};

export type Tone = "charge" | "fee" | "balance";

export type FlowRow = {
  id: StepId | "balance";
  label: string;
  detail: string;
  amount: number;
  tone: Tone;
  viewable: boolean;
};

export function monthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** "Dec 2". UTC, so it does not shift with the viewer's time zone. */
export function shortDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The check that makes the screen trustworthy: what was charged, less the fees, is what is left. */
export function flowAddsUp(f: Flow): boolean {
  return f.charged + f.fees === f.net;
}

export function headline(f: Flow): { lead: string; rest: string } {
  if (f.charged === 0 && f.net === 0) {
    return { lead: "Nothing charged yet.", rest: "Pick another month, or make a payment." };
  }
  return {
    lead: `${formatMoney(f.charged, f.currency)} charged.`,
    rest: `You keep ${formatMoney(f.net, f.currency)}, not in your bank yet.`,
  };
}

export function flowRows(f: Flow): FlowRow[] {
  const rows: FlowRow[] = [
    { id: "charges", label: "Charges", detail: plural(f.counts.charges, "payment"), amount: f.charged, tone: "charge", viewable: true },
    { id: "fees", label: "Stripe fees", detail: "2.9% + 30¢ on each payment", amount: f.fees, tone: "fee", viewable: true },
  ];
  if (f.net !== 0) {
    rows.push({
      id: "balance",
      label: "Still in your Stripe balance",
      detail: "Not in a payout yet. Stripe holds new charges for a couple of days first.",
      amount: f.net,
      tone: "balance",
      viewable: false,
    });
  }
  return rows;
}

export type Band = { id: "keep" | "fees"; y: number; h: number };

/** Heights of the parts the charged money splits into, stacked from the top. Parts too thin to see get `minHeight`. */
export function sankeyBands(f: Flow, height: number, minHeight: number): Band[] {
  const all: { id: Band["id"]; value: number }[] = [
    { id: "keep", value: Math.max(f.net, 0) },
    { id: "fees", value: Math.abs(f.fees) },
  ];
  const parts = all.filter((p) => p.value > 0);
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  if (total === 0) return [];

  const heights = parts.map((p) => Math.max((p.value / total) * height, minHeight));
  const excess = heights.reduce((sum, h) => sum + h, 0) - height;
  if (excess > 0) heights[heights.indexOf(Math.max(...heights))] -= excess; // the biggest part pays for the thin ones

  let y = 0;
  return parts.map((p, i) => {
    const band = { id: p.id, y, h: heights[i] };
    y += heights[i];
    return band;
  });
}

export type Page<T> = { items: T[]; page: number; pages: number; from: number; to: number };

/** One page of a long list. `from` and `to` are 1-based positions, for "9 to 16 of 21". */
export function pageOf<T>(all: T[], page: number, size: number): Page<T> {
  const pages = Math.max(1, Math.ceil(all.length / size));
  const at = Math.min(Math.max(page, 0), pages - 1);
  const start = at * size;
  const items = all.slice(start, start + size);
  return { items, page: at, pages, from: items.length ? start + 1 : 0, to: start + items.length };
}
