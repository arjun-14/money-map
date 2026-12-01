/** Types and small helpers for the upgrade screen. Amounts are always Stripe's, in cents. */

export const FIRST_DAY = 2;
export const LAST_DAY = 30;
export const DEFAULT_DAY = 14;
export const DAYS_IN_MONTH = 31; // the demo bills monthly from December 1, 2026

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

export function dayLabel(day: number): string {
  return `December ${day}`;
}

/** Days of the month already used and still left when the change happens on `day` (the 1st counts as used). */
export function monthSplit(day: number): { used: number; left: number } {
  const used = day - 1;
  return { used, left: DAYS_IN_MONTH - used };
}

/** Total credit for unused time, as a positive number of cents. */
export function creditTotal(lines: UpgradeLine[]): number {
  return lines.filter((l) => l.amount < 0).reduce((sum, l) => sum - l.amount, 0);
}

export function linesAddUp(lines: UpgradeLine[], total: number): boolean {
  return lines.reduce((sum, l) => sum + l.amount, 0) === total;
}
