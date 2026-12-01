import { describe, expect, it } from "vitest";

import { compare, estimateFee, defaultYearly, type PlaygroundCustomer } from "./playground";

// Priya paid 12 monthly charges, Lena 9 (Stripe cancelled her), Marco one yearly charge.
// Fees are the real ones from the sandbox: 56 cents on $9, 291 on $90.
const customers: PlaygroundCustomer[] = [
  { name: "Priya", interval: "month", price: 900, charges: 12, charged: 10800, fees: 672, net: 10128 },
  { name: "Marco", interval: "year", price: 9000, charges: 1, charged: 9000, fees: 291, net: 8709 },
  { name: "Lena", interval: "month", price: 900, charges: 9, charged: 8100, fees: 504, net: 7596 },
];

describe("estimateFee", () => {
  it("is 2.9% plus 30 cents, rounded per charge, and matches the real fees on $9 and $90", () => {
    expect(estimateFee(900)).toBe(56);
    expect(estimateFee(9000)).toBe(291);
  });

  it("rounds the percentage to a whole cent", () => {
    expect(estimateFee(1200)).toBe(65); // 34.8 -> 35, plus 30
    expect(estimateFee(1000)).toBe(59); // 29 + 30
  });
});

describe("defaultYearly", () => {
  it("gives two months free", () => {
    expect(defaultYearly(900)).toBe(9000);
    expect(defaultYearly(1200)).toBe(12000);
  });
});

describe("compare", () => {
  it("shows what was really charged, from the customers' own numbers", () => {
    const result = compare(customers, { month: 1200, year: 12000 }, false);

    expect(result.played).toEqual({ customers: 3, charged: 27900, fees: 1467, keep: 26433 });
  });

  it("reruns every charge at the new prices", () => {
    const result = compare(customers, { month: 1200, year: 12000 }, false);

    // 21 monthly charges of $12.00 and 1 yearly of $120.00; fees 21 x 65 + 378
    expect(result.next).toEqual({ customers: 3, charged: 37200, fees: 1743, keep: 35457 });
    expect(result.delta).toBe(9024);
  });

  it("at the prices already played, only the fee estimate can differ", () => {
    const result = compare(customers, { month: 900, year: 9000 }, false);

    expect(result.next.charged).toBe(result.played.charged);
    expect(result.delta).toBe(0);
  });

  it("with 5% of customers leaving, scales the new column down, not the played one", () => {
    const result = compare(customers, { month: 1200, year: 12000 }, true);

    expect(result.played.charged).toBe(27900);
    expect(result.next).toEqual({ customers: 2.85, charged: 35340, fees: 1656, keep: 33684 });
    expect(result.delta).toBe(7251);
  });

  it("a cheaper price can lower what you keep", () => {
    const result = compare(customers, { month: 500, year: 5000 }, false);

    expect(result.delta).toBeLessThan(0);
  });

  it("handles no customers", () => {
    expect(compare([], { month: 1200, year: 12000 }, false).delta).toBe(0);
  });
});
