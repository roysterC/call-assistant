import { describe, expect, it } from "vitest";
import { addImported, clashingNames, isNewId, newId, parseCatalogue, placeCategory, placeService, servicesOf, siteModeOf, withSiteModes, type Catalogue } from "./catalogue";

/** The price list as Settings sends it and the screens read it. */

const svc = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, durationMinutes: 45, categoryId: null, ...extra });

describe("a price list sent to be saved", () => {
  it("keeps what is sensible and drops empty rows", () => {
    const parsed = parseCatalogue({
      categories: [{ id: "c1", name: "  Nails ", colour: "#AABBCC" }, { id: "c2", name: "" }],
      services: [
        svc("s1", " Gel   manicure ", { categoryId: "c1", priceMinor: "2500", description: "  Shape,  cuticles and gel. " }),
        svc("s2", ""),
        svc("s3", "No length", { durationMinutes: 0 }),
        svc("s4", "In a category not sent", { categoryId: "gone" }),
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.catalogue.categories).toEqual([{ id: "c1", name: "Nails", colour: "#aabbcc" }]);
    expect(parsed.catalogue.services.map((s) => [s.id, s.name, s.categoryId])).toEqual([
      ["s1", "Gel manicure", "c1"],
      ["s4", "In a category not sent", null],
    ]);
    expect(parsed.catalogue.services[0]).toMatchObject({ priceMinor: 2500, description: "Shape, cuticles and gel.", bookableOnline: true });
  });

  it("keeps Enquire only on a service that cannot be booked online", () => {
    const parsed = parseCatalogue({
      services: [
        svc("a", "Consultation", { bookableOnline: false, enquireOnline: true }),
        svc("b", "Nail art", { bookableOnline: false }),
        svc("c", "Gel", { enquireOnline: true }),
      ],
    });
    expect(parsed.ok && parsed.catalogue.services.map((s) => [s.bookableOnline, s.enquireOnline])).toEqual([
      [false, true],
      [false, false],
      [true, false],
    ]);
    if (!parsed.ok) return;
    expect(servicesOf(parsed.catalogue).map((s) => [s.bookableOnline, s.enquireOnline])).toEqual([
      [false, true],
      [false, undefined],
      [undefined, undefined],
    ]);
  });

  it("refuses two services, or two categories, with one name", () => {
    expect(parseCatalogue({ services: [svc("a", "Gel"), svc("b", "gel ")] })).toEqual({ ok: false, problem: { code: "duplicateService", name: "gel" } });
    expect(parseCatalogue({ categories: [{ id: "a", name: "Nails" }, { id: "b", name: "NAILS" }] })).toMatchObject({
      ok: false,
      problem: { code: "duplicateCategory" },
    });
  });

  it("rebooks only as another service on the list, and only with weeks set", () => {
    const parsed = parseCatalogue({
      services: [
        svc("a", "Full set", { rebookWeeks: 3, rebookServiceId: "b" }),
        svc("b", "Infill", { rebookWeeks: 3, rebookServiceId: "b" }),
        svc("c", "Removal", { rebookServiceId: "a" }),
        svc("d", "Polish", { rebookWeeks: 2, rebookServiceId: "gone" }),
      ],
    });
    if (!parsed.ok) throw new Error("refused");
    expect(parsed.catalogue.services.map((s) => [s.rebookWeeks, s.rebookServiceId])).toEqual([
      [3, "b"],
      [3, null],
      [null, null],
      [2, null],
    ]);
  });
});

describe("the price list as everything that books reads it", () => {
  it("carries each service's id, its category's name and colour, and its description", () => {
    const c: Catalogue = {
      categories: [{ id: "c1", name: "Nails", colour: "#112233" }],
      services: [
        { ...svc("a", "Full set", { categoryId: "c1" }), priceMinor: 3000, requiresPatchTest: false, description: "Tips and gel.", bookableOnline: false, rebookWeeks: 3, rebookServiceId: "b" },
        { ...svc("b", "Infill"), priceMinor: null, requiresPatchTest: true, description: "", bookableOnline: true, enquireOnline: false, rebookWeeks: null, rebookServiceId: null },
      ] as Catalogue["services"],
    };
    expect(servicesOf(c)).toEqual([
      {
        id: "a",
        categoryId: "c1",
        name: "Full set",
        durationMinutes: 45,
        requiresPatchTest: false,
        priceMinor: 3000,
        rebookWeeks: 3,
        rebookAs: "Infill",
        colour: "#112233",
        category: "Nails",
        description: "Tips and gel.",
        bookableOnline: false,
      },
      { id: "b", categoryId: null, name: "Infill", durationMinutes: 45, requiresPatchTest: true, priceMinor: null },
    ]);
  });
});

describe("how a service shows on the website", () => {
  it("reads Bookable, Enquire and Not bookable from the two flags", () => {
    expect(siteModeOf({})).toBe("book");
    expect(siteModeOf({ bookableOnline: true, enquireOnline: true })).toBe("book");
    expect(siteModeOf({ bookableOnline: false, enquireOnline: true })).toBe("enquire");
    expect(siteModeOf({ bookableOnline: false })).toBe("none");
  });

  it("sets the flags of the services named and leaves the rest", () => {
    const c = {
      categories: [],
      services: [
        { ...svc("a", "Full set"), bookableOnline: true, enquireOnline: false },
        { ...svc("b", "Infill"), bookableOnline: true, enquireOnline: false },
      ],
    } as unknown as Catalogue;
    const out = withSiteModes(c, { a: "enquire" }).services;
    expect(out[0]).toMatchObject({ bookableOnline: false, enquireOnline: true });
    expect(out[1]).toBe(c.services[1]);
    expect(withSiteModes(c, { b: "none" }).services[1]).toMatchObject({ bookableOnline: false, enquireOnline: false });
  });
});

describe("services read from a photo", () => {
  it("update the ones already listed, and go under their heading's category otherwise", () => {
    const start: Catalogue = {
      categories: [{ id: "c1", name: "Nails", colour: "#112233" }],
      services: [{ ...svc("a", "Gel manicure", { categoryId: "c1" }), priceMinor: 2000, requiresPatchTest: false, description: "Keep me", bookableOnline: true, rebookWeeks: null, rebookServiceId: null }] as Catalogue["services"],
    };
    const next = addImported(
      start,
      [
        { name: "gel manicure", durationMinutes: 50, requiresPatchTest: false, priceMinor: 2200, category: "Nails" },
        { name: "Brow tint", durationMinutes: 15, requiresPatchTest: true, priceMinor: 900, category: "Brows" },
        { name: "Consultation", durationMinutes: 15, requiresPatchTest: false, priceMinor: null },
      ],
      () => "#445566"
    );
    expect(next.services[0]).toMatchObject({ id: "a", durationMinutes: 50, priceMinor: 2200, description: "Keep me" });
    expect(next.categories.map((c) => [c.name, c.colour])).toEqual([
      ["Nails", "#112233"],
      ["Brows", "#445566"],
    ]);
    const brows = next.categories[1].id;
    expect(isNewId(brows)).toBe(true);
    expect(next.services.slice(1).map((s) => [s.name, s.categoryId, isNewId(s.id)])).toEqual([
      ["Brow tint", brows, true],
      ["Consultation", null, true],
    ]);
    expect(start.services[0].durationMinutes).toBe(45);
  });
});

it("marks names used twice, and makes ids that never repeat", () => {
  expect(clashingNames({ categories: [], services: [svc("a", "Gel"), svc("b", " gel")] as Catalogue["services"] })).toEqual(["Gel"]);
  expect(new Set(Array.from({ length: 50 }, newId)).size).toBe(50);
});

describe("dragging services and categories into a new order", () => {
  const base = (): Catalogue => ({
    categories: [
      { id: "c1", name: "Nails", colour: null },
      { id: "c2", name: "Lashes", colour: null },
    ],
    services: [
      { ...svc("a", "A", { categoryId: "c1" }), priceMinor: null, requiresPatchTest: false, description: "", bookableOnline: true, enquireOnline: false, rebookWeeks: null, rebookServiceId: null },
      { ...svc("b", "B", { categoryId: "c1" }), priceMinor: null, requiresPatchTest: false, description: "", bookableOnline: true, enquireOnline: false, rebookWeeks: null, rebookServiceId: null },
      { ...svc("c", "C", { categoryId: "c2" }), priceMinor: null, requiresPatchTest: false, description: "", bookableOnline: true, enquireOnline: false, rebookWeeks: null, rebookServiceId: null },
      { ...svc("d", "D"), priceMinor: null, requiresPatchTest: false, description: "", bookableOnline: true, enquireOnline: false, rebookWeeks: null, rebookServiceId: null },
    ],
  });
  const order = (c: Catalogue) => c.services.map((s) => `${s.id}:${s.categoryId ?? "-"}`);

  it("moves a service before another in its category", () => {
    expect(order(placeService(base(), "b", "c1", "a"))).toEqual(["b:c1", "a:c1", "c:c2", "d:-"]);
  });

  it("moves a service into another category, at its end or before one there", () => {
    expect(order(placeService(base(), "a", "c2", null))).toEqual(["b:c1", "c:c2", "a:c2", "d:-"]);
    expect(order(placeService(base(), "d", "c2", "c"))).toEqual(["a:c1", "b:c1", "d:c2", "c:c2"]);
  });

  it("moves a service into an empty category, or out of every category", () => {
    const empty = { ...base(), categories: [...base().categories, { id: "c3", name: "Brows", colour: null }] };
    expect(order(placeService(empty, "a", "c3", null))).toEqual(["b:c1", "c:c2", "d:-", "a:c3"]);
    expect(order(placeService(base(), "a", null, null))).toEqual(["b:c1", "c:c2", "d:-", "a:-"]);
  });

  it("moves a category before another, or to the end", () => {
    expect(placeCategory(base(), "c2", "c1").categories.map((c) => c.id)).toEqual(["c2", "c1"]);
    expect(placeCategory(base(), "c1", null).categories.map((c) => c.id)).toEqual(["c2", "c1"]);
    expect(placeCategory(base(), "c1", "c1")).toEqual(base());
  });
});
