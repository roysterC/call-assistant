import { describe, expect, it } from "vitest";
import { agoText, initialsOf } from "./salon-bits";

describe("initialsOf", () => {
  it("takes the first letters of the first two words", () => {
    expect(initialsOf("DOAI Systems")).toBe("DS");
    expect(initialsOf("The Nail Room")).toBe("TN");
    expect(initialsOf("Lux")).toBe("LU");
    expect(initialsOf("Nails & Co")).toBe("NC");
  });
});

describe("agoText", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const back = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  it("says how long ago in words", () => {
    expect(agoText(back(0), now)).toBe("today");
    expect(agoText(back(1), now)).toBe("yesterday");
    expect(agoText(back(3), now)).toBe("3 days ago");
    expect(agoText(back(14), now)).toBe("2 weeks ago");
    expect(agoText(back(60), now)).toBe("2 months ago");
    expect(agoText(back(400), now)).toBe("1 year ago");
  });
});
