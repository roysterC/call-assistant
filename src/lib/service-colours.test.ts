import { describe, expect, it } from "vitest";
import {
  buildServiceTones,
  contrastOnWhite,
  DEFAULT_COLOURS,
  groupLegend,
  NEW_BOOKING,
  nextGroupColour,
  OTHER_COLOUR,
  parseColour,
  solidTint,
  stepsOf,
  toneFor,
  visibleEdge,
} from "./service-colours";

describe("a group's colour", () => {
  it("is any colour the salon picks, read as #rrggbb", () => {
    expect(parseColour("#FF8800")).toBe("#ff8800");
    expect(parseColour("#f80")).toBe("#ff8800");
    expect(parseColour("red")).toBeNull();
    expect(parseColour("#12345")).toBeNull();
    expect(parseColour(undefined)).toBeNull();
  });

  it("keeps the colour a group was stored with by name, before colours were picked freely", () => {
    expect(parseColour("manicure")).toBe("#3f88d4");
    expect(parseColour("enhancement")).toBe("#8a6fd4");
    expect(parseColour("violet")).toBe("#b27ae8");
  });

  it("starts a new group on the next default no group has yet", () => {
    expect(nextGroupColour([])).toBe(DEFAULT_COLOURS[0]);
    expect(nextGroupColour([DEFAULT_COLOURS[0], undefined, "#123456"])).toBe(DEFAULT_COLOURS[1]);
    expect(nextGroupColour([...DEFAULT_COLOURS])).toBe(DEFAULT_COLOURS[0]);
    expect(nextGroupColour(["blue"])).toBe(DEFAULT_COLOURS[1]);
  });
});

describe("the diary's colours", () => {
  it("are a light fill under dark text, and an edge that shows on white whatever was picked", () => {
    expect(solidTint("#000000")).toBe("#d1d1d1");
    expect(solidTint("#ffffff")).toBe("#ffffff");
    for (const picked of ["#ffff00", "#f0f0f0", "#00ff00", "#3f88d4"]) {
      expect(contrastOnWhite(visibleEdge(picked))).toBeGreaterThanOrEqual(3);
    }
    // A colour that shows already is left as picked.
    expect(visibleEdge("#035787")).toBe("#035787");
  });

  it("give a group's services its colour, stepping lighter and darker so they stay apart", () => {
    const tones = buildServiceTones([
      { name: "Prescription facial", colour: "#7c4dff" },
      { name: "Acne treatment", colour: "#7c4dff" },
      { name: "Hot stone massage", colour: "#c47726" },
      { name: "Ear piercing" },
    ]);
    const steps = stepsOf("#7c4dff");
    expect(tones.get("prescription facial")).toEqual({ family: "#7c4dff", fill: solidTint(steps[0]), border: `${visibleEdge(steps[0])}b3` });
    expect(tones.get("acne treatment")?.fill).toBe(solidTint(steps[1]));
    expect(tones.get("hot stone massage")?.family).toBe("#c47726");
    expect(tones.get("ear piercing")).toMatchObject({ family: "other", fill: solidTint(OTHER_COLOUR) });
  });

  it("colour a booking of several services by its first, and anything unknown grey", () => {
    const tones = buildServiceTones([{ name: "Facial", colour: "#3f88d4" }]);
    expect(toneFor("Facial + Brow tint", tones).family).toBe("#3f88d4");
    expect(toneFor("Something since deleted", tones).family).toBe("other");
  });

  it("are named in the legend by the salon's groups, in its order", () => {
    expect(
      groupLegend({ treatments: [{ name: "Facials", colour: "#7c4dff" }, { name: " ", colour: "#000000" }, { name: "Waxing" }] })
    ).toEqual([
      { name: "Facials", colour: "#7c4dff" },
      { name: "Waxing", colour: OTHER_COLOUR },
    ]);
  });

  it("never start a group on the magenta kept for new bookings", () => {
    expect(DEFAULT_COLOURS).not.toContain(NEW_BOOKING.border);
  });
});

describe("a booking under a name since changed", () => {
  const tones = buildServiceTones([
    { name: "Gel polish, hands", colour: "#3f88d4", treatment: "Manicures" },
    { name: "Hot stone massage", colour: "#c47726", treatment: "Massage" },
  ]);

  it("takes the colour of the group or service sharing its telling word", () => {
    expect(toneFor("Gel manicure", tones).family).toBe("#3f88d4");
    expect(toneFor("Swedish massage", tones).family).toBe("#c47726");
    expect(toneFor("Full body massages", tones).family).toBe("#c47726");
  });

  it("is grey when nothing it says is on the price list", () => {
    expect(toneFor("Ear piercing", tones).family).toBe("other");
    expect(toneFor("Full luxury", tones).family).toBe("other");
  });
});
