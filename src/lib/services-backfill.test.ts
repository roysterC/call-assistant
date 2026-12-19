import { describe, expect, it } from "vitest";
import { ADD_ONS, planCatalogue, planLines } from "./services-backfill";

/**
 * Moving a price list into tables must change nothing that books: every name,
 * length and price the flat list held comes out as a service, finishes as
 * services of their own and extras as ordinary services under "Add-ons".
 */

const nailMenu = {
  treatments: [
    {
      id: "acrylic",
      name: "Acrylic",
      colour: "#3f88d4",
      kinds: [
        { name: "Acrylic full set", durationMinutes: 75, priceMinor: 3500, rebookWeeks: 3, rebookAs: "Acrylic infill" },
        { name: "Acrylic infill", durationMinutes: 60, priceMinor: 2700, rebookWeeks: 3 },
      ],
      finishes: [
        { name: "Plain", priceMinor: 0, minutes: 0 },
        { name: "French tip", priceMinor: 500, minutes: 10 },
      ],
      extras: ["art"],
    },
    { id: "facials", name: "Facials", colour: "#2f9455", kinds: [], finishes: [], extras: [] },
  ],
  extras: [{ id: "art", name: "Nail art", durationMinutes: 15, priceMinor: 500, photo: true }],
};

// What flattenMenu made of it, as stored in `services`.
const nailFlat = [
  { name: "Acrylic full set, plain", durationMinutes: 75, priceMinor: 3500, requiresPatchTest: false, rebookWeeks: 3, rebookAs: "Acrylic infill, plain", colour: "#3f88d4", treatment: "Acrylic", details: "Full set of acrylic extensions." },
  { name: "Acrylic full set, French tip", durationMinutes: 85, priceMinor: 4000, requiresPatchTest: false, rebookWeeks: 3, rebookAs: "Acrylic infill, French tip", colour: "#3f88d4", treatment: "Acrylic" },
  { name: "Acrylic infill, plain", durationMinutes: 60, priceMinor: 2700, requiresPatchTest: false, rebookWeeks: 3, colour: "#3f88d4", treatment: "Acrylic" },
  { name: "Acrylic infill, French tip", durationMinutes: 70, priceMinor: 3200, requiresPatchTest: false, rebookWeeks: 3, colour: "#3f88d4", treatment: "Acrylic" },
  { name: "Nail art", durationMinutes: 15, priceMinor: 500, requiresPatchTest: false, extra: true, photoQuote: true },
];

describe("planCatalogue", () => {
  it("keeps every booked name, length and price, finishes as services of their own", () => {
    const plan = planCatalogue({ services: nailFlat, menu: nailMenu });
    expect(plan.services.map((s) => [s.name, s.durationMinutes, s.priceMinor])).toEqual(
      nailFlat.map((s) => [s.name, s.durationMinutes, s.priceMinor])
    );
  });

  it("takes the menu's groups in order with their colours, empty ones too, and puts extras under Add-ons", () => {
    const plan = planCatalogue({ services: nailFlat, menu: nailMenu });
    expect(plan.categories).toEqual([
      { name: "Acrylic", colour: "#3f88d4", sortOrder: 0 },
      { name: "Facials", colour: "#2f9455", sortOrder: 1 },
      { name: ADD_ONS, colour: null, sortOrder: 2 },
    ]);
    expect(plan.services.find((s) => s.name === "Nail art")?.category).toBe(ADD_ONS);
    expect(plan.services.find((s) => s.name === "Acrylic infill, plain")?.category).toBe("Acrylic");
  });

  it("carries details as the description and rebooking targets by name", () => {
    const plan = planCatalogue({ services: nailFlat, menu: nailMenu });
    const full = plan.services[0];
    expect(full.description).toBe("Full set of acrylic extensions.");
    expect(full.rebookWeeks).toBe(3);
    expect(full.rebookAs).toBe("Acrylic infill, plain");
    expect(plan.services[2].rebookAs).toBeNull();
  });

  it("drops a rebooking target that is no longer on the list", () => {
    const plan = planCatalogue({
      services: [{ name: "Cut", durationMinutes: 30, priceMinor: null, rebookWeeks: 6, rebookAs: "Gone" }],
    });
    expect(plan.services[0].rebookAs).toBeNull();
    expect(plan.services[0].rebookWeeks).toBe(6);
  });

  it("makes categories from the flat list's headings when there is no menu, and leaves unheaded services out of any", () => {
    const plan = planCatalogue({
      services: [
        { name: "Cut & blow-dry", durationMinutes: 60, priceMinor: 4500, treatment: "Hair", colour: "#c47726" },
        { name: "Consultation", durationMinutes: 15, priceMinor: null },
        { name: "Root colour", durationMinutes: 90, priceMinor: null, requiresPatchTest: true, treatment: "hair" },
      ],
    });
    expect(plan.categories).toEqual([{ name: "Hair", colour: "#c47726", sortOrder: 0 }]);
    expect(plan.services.map((s) => s.category)).toEqual(["Hair", null, "Hair"]);
    expect(plan.services[2].requiresPatchTest).toBe(true);
  });

  it("marks services hidden online, ignoring case", () => {
    const plan = planCatalogue({
      services: [
        { name: "Consultation", durationMinutes: 15, priceMinor: null },
        { name: "Cut", durationMinutes: 30, priceMinor: 2000 },
      ],
      onlineHiddenServices: ["consultation"],
    });
    expect(plan.services.map((s) => s.bookableOnline)).toEqual([false, true]);
  });

  it("gives nothing for nothing", () => {
    expect(planCatalogue({ services: null, menu: null })).toEqual({ categories: [], services: [] });
  });
});

describe("planLines", () => {
  const byName = new Map([
    ["cut", { id: "s-cut", durationMinutes: 30, priceMinor: 2000 }],
    ["root colour", { id: "s-root", durationMinutes: 90, priceMinor: 5500 }],
  ]);

  it("links one service and keeps the booking's own length and quoted price", () => {
    expect(planLines({ serviceText: "Cut", durationMinutes: 45, quotedPriceMinor: 2500 }, byName)).toEqual([
      { serviceId: "s-cut", position: 0, name: "Cut", durationMinutes: 45, priceMinor: 2500 },
    ]);
  });

  it("splits a combined booking in order, by name ignoring case", () => {
    expect(planLines({ serviceText: "root colour + Cut", durationMinutes: 120 }, byName)).toEqual([
      { serviceId: "s-root", position: 0, name: "root colour", durationMinutes: 90, priceMinor: 5500 },
      { serviceId: "s-cut", position: 1, name: "Cut", durationMinutes: 30, priceMinor: 2000 },
    ]);
  });

  it("keeps a service no longer on the list by name, with the time left over", () => {
    expect(planLines({ serviceText: "Cut + Balayage", durationMinutes: 150 }, byName)).toEqual([
      { serviceId: "s-cut", position: 0, name: "Cut", durationMinutes: 30, priceMinor: 2000 },
      { serviceId: null, position: 1, name: "Balayage", durationMinutes: 120, priceMinor: null },
    ]);
  });

  it("gives no lines for a booking with no service text", () => {
    expect(planLines({ serviceText: "  ", durationMinutes: 30 }, byName)).toEqual([]);
  });
});
