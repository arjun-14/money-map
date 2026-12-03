export type Interval = "month" | "year";

export type Plan = {
  price_id: string;
  interval: Interval;
  amount: number; // cents
  currency: string;
};

export type PlanCatalog = {
  product: { name: string; description: string | null };
  plans: Plan[];
  /** The prices the app was created with, whatever they have been changed to in Stripe since. */
  original: { month: number; year: number | null };
};

/** What paying yearly saves compared with twelve monthly payments. */
export function yearlySavings(monthlyCents: number, yearlyCents: number) {
  const savedCents = Math.max(0, monthlyCents * 12 - yearlyCents);
  return { savedCents, monthsFree: Math.floor(savedCents / monthlyCents) };
}

export const perInterval = (i: Interval) => `per ${i}`;
export const everyInterval = (i: Interval) => `every ${i}`;
