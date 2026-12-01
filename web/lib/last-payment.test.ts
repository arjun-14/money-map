import { describe, expect, it } from "vitest";

import { parseLastPayment } from "./last-payment";

const good = { sessionId: "cs_test_1", interval: "month", gross: 900, currency: "usd" };

describe("parseLastPayment", () => {
  it("accepts a saved payment", () => {
    expect(parseLastPayment(JSON.stringify(good))).toEqual({ ...good, app: "" });
  });
  it("keeps which app the payment was for", () => {
    expect(parseLastPayment(JSON.stringify({ ...good, app: "mm_abc" }))?.app).toBe("mm_abc");
  });
  it("returns null for nothing saved", () => {
    expect(parseLastPayment(null)).toBeNull();
  });
  it("ignores corrupt or wrongly shaped data", () => {
    expect(parseLastPayment("{nope")).toBeNull();
    expect(parseLastPayment(JSON.stringify({ ...good, interval: "week" }))).toBeNull();
    expect(parseLastPayment(JSON.stringify({ ...good, gross: 9.5 }))).toBeNull();
    expect(parseLastPayment(JSON.stringify({ ...good, sessionId: "" }))).toBeNull();
  });
});
