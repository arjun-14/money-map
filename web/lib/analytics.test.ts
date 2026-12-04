import { describe, expect, it } from "vitest";

import { withoutSessionId } from "./analytics";

describe("what a page view sends to analytics", () => {
  it("leaves the Checkout Session id out of the success page's address", () => {
    expect(withoutSessionId("https://moneymap.arjunadukathil.com/success?session_id=cs_test_a1B2")).toBe(
      "https://moneymap.arjunadukathil.com/success",
    );
  });

  it("keeps everything else, so a link marked ?ref=email can still be told apart", () => {
    expect(withoutSessionId("https://moneymap.arjunadukathil.com/success?ref=email&session_id=cs_test_a1B2")).toBe(
      "https://moneymap.arjunadukathil.com/success?ref=email",
    );
    expect(withoutSessionId("https://moneymap.arjunadukathil.com/?ref=email")).toBe(
      "https://moneymap.arjunadukathil.com/?ref=email",
    );
  });
});
