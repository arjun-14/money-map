/** Pricing playground: rerun the latest time machine year at other prices. Money is integer cents. */

export type PlaygroundCustomer = {
  name: string;
  interval: "month" | "year";
  price: number; // what the plan cost when the year was played
  charges: number; // paid invoices
  charged: number; // real, from Stripe
  fees: number; // real, from the charges' balance transactions
  net: number;
};

export type Prices = { month: number; year: number };

export type Column = { customers: number; charged: number; fees: number; keep: number };

export const MONTHLY_RANGE = { min: 5, max: 20 }; // dollars; the API refuses anything outside it
export const YEARLY_RANGE = { min: 50, max: 200 };
export const LEAVE_SHARE = 0.05;

/** Stripe's standard card fee: 2.9% plus 30 cents, rounded per charge. Only used for prices never charged. */
export function estimateFee(amount: number): number {
  return Math.round(amount * 0.029) + 30;
}

/** Two months free: the yearly price is ten monthly ones. */
export function defaultYearly(monthly: number): number {
  return monthly * 10;
}

export function compare(customers: PlaygroundCustomer[], prices: Prices, leave: boolean) {
  const played: Column = {
    customers: customers.length,
    charged: sum(customers.map((c) => c.charged)),
    fees: sum(customers.map((c) => c.fees)),
    keep: sum(customers.map((c) => c.net)),
  };
  const rerun = customers.map((c) => {
    const price = c.interval === "year" ? prices.year : prices.month;
    return { charged: c.charges * price, fees: c.charges * estimateFee(price) };
  });
  const share = leave ? 1 - LEAVE_SHARE : 1;
  const charged = Math.round(sum(rerun.map((r) => r.charged)) * share);
  const fees = Math.round(sum(rerun.map((r) => r.fees)) * share);
  const next: Column = { customers: Math.round(customers.length * share * 100) / 100, charged, fees, keep: charged - fees };
  return { played, next, delta: next.keep - played.keep };
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
