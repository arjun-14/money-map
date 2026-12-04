import { describe, expect, it } from "vitest";

import { counted, withoutSessionId } from "./analytics";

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

function memory() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}

const HOME = "https://moneymap.arjunadukathil.com/";

describe("whose visits are counted", () => {
  it("counts an ordinary visitor", () => {
    expect(counted(HOME, memory(), false)).toBe(true);
  });

  it("never counts an automated browser, such as the one the tests drive", () => {
    expect(counted(HOME, memory(), true)).toBe(false);
  });

  it("stops counting a browser that opens ?count=off, from that view on and on later pages", () => {
    const browser = memory();
    expect(counted(`${HOME}?count=off`, browser, false)).toBe(false);
    expect(counted(`${HOME}pricing`, browser, false)).toBe(false);
  });

  it("counts it again after ?count=on", () => {
    const browser = memory();
    counted(`${HOME}?count=off`, browser, false);
    expect(counted(`${HOME}?count=on`, browser, false)).toBe(true);
    expect(counted(HOME, browser, false)).toBe(true);
  });

  it("still counts when the browser refuses to remember anything", () => {
    const refusing = () => {
      throw new Error("blocked");
    };
    expect(counted(HOME, { getItem: refusing, setItem: refusing, removeItem: refusing }, false)).toBe(true);
  });
});
