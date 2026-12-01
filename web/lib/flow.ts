/** Types and small helpers for "Where the money goes". Amounts are Stripe's, in minor units (cents). */

import { formatMoney } from "./money";

export type StepId = "charges" | "fees" | "refunds" | "disputes" | "payouts";

export type Flow = {
  month: string; // "2026-11"
  currency: string;
  charged: number;
  fees: number; // negative: money Stripe kept
  refunds: number; // negative
  disputes: number; // negative
  net: number; // charged + fees + refunds + disputes
  paid_out: number; // carried to the bank by a payout
  on_the_way: number; // net that is not in a payout yet
  counts: Record<StepId, number>;
  payouts: { id: string; amount: number; arrival_date: number; status: string }[];
};

export type FlowTransaction = {
  txn_id: string;
  type: string;
  description: string | null;
  source_id: string | null;
  payout_id: string | null;
  created: number;
  amount: number;
  currency: string;
};

export type Tone = "charge" | "fee" | "refund" | "dispute" | "payout" | "balance";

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

/** The two checks that make the screen trustworthy: the steps make net, and net is paid out or still waiting. */
export function flowAddsUp(f: Flow): boolean {
  return f.charged + f.fees + f.refunds + f.disputes === f.net && f.paid_out + f.on_the_way === f.net;
}

export function headline(f: Flow): { lead: string; rest: string } {
  if (f.charged === 0 && f.net === 0) {
    return { lead: "Nothing charged yet.", rest: "Pick another month, or make a payment." };
  }
  const lead = `${formatMoney(f.charged, f.currency)} charged.`;
  if (f.paid_out > 0) return { lead, rest: `${formatMoney(f.paid_out, f.currency)} reached your bank.` };
  return { lead, rest: `You keep ${formatMoney(f.net, f.currency)}, not in your bank yet.` };
}

export function flowRows(f: Flow): FlowRow[] {
  const rows: FlowRow[] = [
    { id: "charges", label: "Charges", detail: plural(f.counts.charges, "payment"), amount: f.charged, tone: "charge", viewable: true },
    {
      id: "fees",
      label: "Stripe fees",
      detail: f.counts.disputes > 0 ? "2.9% + 30¢ on each payment, plus a flat fee for each dispute" : "2.9% + 30¢ on each payment",
      amount: f.fees,
      tone: "fee",
      viewable: true,
    },
  ];
  if (f.counts.refunds > 0) {
    rows.push({
      id: "refunds",
      label: "Refunds",
      detail: `${plural(f.counts.refunds, "refund")} · Stripe kept its original fee`,
      amount: f.refunds,
      tone: "refund",
      viewable: true,
    });
  }
  if (f.counts.disputes > 0) {
    rows.push({
      id: "disputes",
      label: "Disputes",
      detail: `${plural(f.counts.disputes, "dispute")} · the customer's bank took the money back, and Stripe charged a dispute fee`,
      amount: f.disputes,
      tone: "dispute",
      viewable: true,
    });
  }
  if (f.counts.payouts > 0) {
    const last = f.payouts[f.payouts.length - 1];
    const when = last.status === "paid" ? "Arrived" : "Due";
    rows.push({
      id: "payouts",
      label: "Payout to your bank",
      detail: f.payouts.length === 1 ? `${when} ${shortDate(last.arrival_date)}` : `${f.payouts.length} payouts, last ${when.toLowerCase()} ${shortDate(last.arrival_date)}`,
      amount: f.paid_out,
      tone: "payout",
      viewable: true,
    });
  }
  if (f.on_the_way !== 0) {
    rows.push({
      id: "balance",
      label: "Still in your Stripe balance",
      detail: "Not in a payout yet. Stripe holds new charges for a couple of days first.",
      amount: f.on_the_way,
      tone: "balance",
      viewable: false,
    });
  }
  return rows;
}

export type Band = { id: "keep" | "fees" | "refunds" | "disputes"; y: number; h: number };

/** Heights of the parts the charged money splits into, stacked from the top. Parts too thin to see get `minHeight`. */
export function sankeyBands(f: Flow, height: number, minHeight: number): Band[] {
  const all: { id: Band["id"]; value: number }[] = [
    { id: "keep", value: Math.max(f.net, 0) },
    { id: "fees", value: Math.abs(f.fees) },
    { id: "refunds", value: Math.abs(f.refunds) },
    { id: "disputes", value: Math.abs(f.disputes) },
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
