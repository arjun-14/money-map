import { describe, expect, it } from "vitest";

import {
  MAX_NAME,
  brandName,
  clearedSessionCookie,
  createAppRequest,
  isSessionId,
  newSessionId,
  previewFor,
  sessionCookie,
  sessionFromCookie,
  shortSession,
  EXAMPLE_APP,
} from "./create-app";

describe("previewFor", () => {
  it("shows the mockup's starter app until the visitor types a name", () => {
    expect(previewFor({ name: "", price: 12, yearly: true })).toEqual({
      name: "TaskTide",
      initial: "T",
      monthLabel: "$12",
      yearLabel: "$120",
    });
    expect(previewFor({ name: "   ", price: 12, yearly: true }).name).toBe("TaskTide");
  });

  it("uses the name as typed, trimmed, with its first letter as the logo", () => {
    expect(previewFor({ name: "  lumen ", price: 7, yearly: true })).toMatchObject({ name: "lumen", initial: "L" });
  });

  it("charges ten months for a year, which is the two free months", () => {
    expect(previewFor({ name: "x", price: 7, yearly: true }).yearLabel).toBe("$70");
  });

  it("has no yearly price when the visitor turns the yearly plan off", () => {
    expect(previewFor({ name: "x", price: 7, yearly: false }).yearLabel).toBeNull();
  });
});

describe("createAppRequest", () => {
  it("sends money as integer cents", () => {
    expect(createAppRequest({ name: "Lumen", price: 12, yearly: true })).toEqual({
      name: "Lumen",
      month: 1200,
      yearly: true,
    });
  });

  it("falls back to the starter name and cuts a long name to what the API accepts", () => {
    expect(createAppRequest({ name: " ", price: 5, yearly: false }).name).toBe("TaskTide");
    expect(createAppRequest({ name: "x".repeat(50), price: 5, yearly: false }).name).toHaveLength(MAX_NAME);
  });
});

describe("brandName", () => {
  it("calls SafePlate Pro just SafePlate, and leaves a visitor's own name alone", () => {
    expect(brandName("SafePlate Pro")).toBe("SafePlate");
    expect(brandName("TaskTide")).toBe("TaskTide");
    expect(brandName("Acme Pro")).toBe("Acme Pro");
  });
});

describe("sessions", () => {
  it("mints ids the API accepts, and never the same one twice", () => {
    const a = newSessionId();
    expect(a).toMatch(/^mm_[A-Za-z0-9]{22}$/);
    expect(newSessionId()).not.toBe(a);
  });

  it("reads the session out of a cookie header, and ignores anything that is not an id we minted", () => {
    const id = "mm_" + "a".repeat(22);
    expect(sessionFromCookie(`theme=dark; mm_session=${id}; other=1`)).toBe(id);
    expect(sessionFromCookie("theme=dark")).toBeNull();
    expect(sessionFromCookie("mm_session=not-an-id")).toBeNull();
    expect(sessionFromCookie("")).toBeNull();
  });

  it("recognises an id it minted and nothing else", () => {
    expect(isSessionId(newSessionId())).toBe(true);
    expect(isSessionId("mm_short")).toBe(false);
    expect(isSessionId(null)).toBe(false);
  });

  it("lasts a day, like the data it points to, and can be cleared", () => {
    const id = "mm_" + "b".repeat(22);
    expect(sessionCookie(id)).toBe(`mm_session=${id}; path=/; max-age=86400; samesite=lax`);
    expect(clearedSessionCookie()).toBe("mm_session=; path=/; max-age=0; samesite=lax");
  });

  it("shows a short form, like the mockup's mm_7f3a", () => {
    expect(shortSession("mm_" + "7f3a".repeat(6))).toBe("mm_7f3a");
  });
});

describe("the example app", () => {
  it("previews as TaskTide at $9 a month and $90 a year", () => {
    expect(previewFor(EXAMPLE_APP)).toMatchObject({ name: "TaskTide", monthLabel: "$9", yearLabel: "$90" });
  });
});
