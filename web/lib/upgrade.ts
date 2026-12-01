/** Types and plain-English wording for the upgrade screen. Amounts are always Stripe's, in cents. */

export const FIRST_DAY = 2;
export const LAST_DAY = 30;
export const DEFAULT_DAY = 14;
export const DAYS_IN_MONTH = 31; // the demo bills monthly from December 1, 2026

const DAY_SECONDS = 86400;

export type UpgradeLine = {
  description: string;
  amount: number;
  period_start: number;
  period_end: number;
  proration: boolean;
};

export type Preview = { lines: UpgradeLine[]; total: number; currency: string };

export type UpgradeResult = {
  invoice_id: string;
  lines: UpgradeLine[];
  total: number;
  currency: string;
  status: string;
  fee: number;
  net: number;
  preview_total: number;
};

export type Upgrade = {
  upgrade_id: string;
  customer_name: string;
  status: "ready" | "confirmed";
  day: number | null;
  result: UpgradeResult | null;
};

const longDate = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const longDateYear = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export function dayLabel(day: number): string {
  return `December ${day}`;
}

/** Days of the month already used and still left when the change happens on `day` (the 1st counts as used). */
export function monthSplit(day: number): { used: number; left: number } {
  const used = day - 1;
  return { used, left: DAYS_IN_MONTH - used };
}

/** What a line says in plain English. Never recomputes an amount: wording only. */
export function explainLine(line: UpgradeLine): string {
  const days = Math.round((line.period_end - line.period_start) / DAY_SECONDS);
  const from = longDate.format(new Date(line.period_start * 1000));
  const until = longDateYear.format(new Date(line.period_end * 1000));
  if (line.proration && line.amount < 0) {
    return `Credit for about ${days} unused ${days === 1 ? "day" : "days"} of the monthly plan. They were already paid for, so Stripe gives them back.`;
  }
  if (line.proration && line.amount > 0) {
    return `The yearly plan from ${from} until its first renewal on ${until}. Stripe charges only that stretch, because the renewal date stays where it was.`;
  }
  if (line.amount > 0) return "A regular charge for the new plan.";
  return line.description; // a shape we have not met: Stripe's own words are better than nothing
}

/** Total credit for unused time, as a positive number of cents. */
export function creditTotal(lines: UpgradeLine[]): number {
  return lines.filter((l) => l.amount < 0).reduce((sum, l) => sum - l.amount, 0);
}

export function linesAddUp(lines: UpgradeLine[], total: number): boolean {
  return lines.reduce((sum, l) => sum + l.amount, 0) === total;
}
