import { describe, expect, it } from "vitest";
import {
  buildPublicSalon,
  DEFAULT_BRAND_COLOR,
  findPublicService,
  onlineServices,
  parseBrandColor,
  parseDaysAhead,
  parseSiteText,
} from "./catalogue";
import { parseBusinessHours } from "@/lib/business-hours";
import type { SalonService, Stylist } from "@/lib/salon-config";

const CUT: SalonService = { name: "Cut & blow dry", durationMinutes: 60, requiresPatchTest: false, priceMinor: 4500 };
const COLOUR: SalonService = { name: "Root colour", durationMinutes: 90, requiresPatchTest: true, priceMinor: 6000 };
const CONSULT: SalonService = { name: "Consultation", durationMinutes: 15, requiresPatchTest: false, priceMinor: null, bookableOnline: false };
const NAILS: SalonService = { name: "Gel nails", durationMinutes: 45, requiresPatchTest: false, priceMinor: 3000 };

const JO: Stylist = {
  name: "Jo",
  role: "Colourist",
  email: "jo@example.com",
  phone: "07700900001",
  bookable: true,
  workingDays: [],
  services: ["Root colour", "Consultation"],
};
const SAM: Stylist = { name: "Sam", bookable: true, workingDays: [], services: [] };
const OFF: Stylist = { name: "Lee", bookable: false, workingDays: [], services: ["Gel nails"] };

const HOURS = parseBusinessHours([{ day: 2, closed: false, open: "09:00", close: "17:30" }]);

function salon(over: Partial<Parameters<typeof buildPublicSalon>[0]> = {}) {
  return buildPublicSalon({
    slug: "maison-hair",
    name: "Maison Hair",
    timeZone: "Europe/London",
    hours: HOURS,
    services: [CUT, COLOUR, CONSULT, NAILS],
    stylists: [JO, SAM, OFF],
    stylistChoice: true,
    maxDaysAhead: 56,
    ...over,
  });
}

describe("online services", () => {
  it("leaves out services not bookable online", () => {
    expect(onlineServices([CUT, CONSULT], [SAM]).map((s) => s.name)).toEqual(["Cut & blow dry"]);
  });

  it("leaves out services nobody bookable does", () => {
    expect(onlineServices([CUT, NAILS], [JO, OFF]).map((s) => s.name)).toEqual([]);
    expect(onlineServices([CUT, NAILS], [SAM, OFF]).map((s) => s.name)).toEqual(["Cut & blow dry", "Gel nails"]);
  });
});

describe("buildPublicSalon", () => {
  it("lists bookable services with who does them", () => {
    const s = salon();
    expect(s.services.map((x) => x.name)).toEqual(["Cut & blow dry", "Root colour", "Gel nails"]);
    expect(findPublicService(s, "root colour")?.stylists).toEqual(["Jo", "Sam"]);
    expect(findPublicService(s, "Cut & blow dry")?.stylists).toEqual(["Sam"]);
  });

  it("never hands a browser the team's contact details or calendars", () => {
    const json = JSON.stringify(salon());
    expect(json).not.toContain("jo@example.com");
    expect(json).not.toContain("07700900001");
    expect(json).not.toContain("Lee");
    expect(salon().stylists).toEqual([
      { name: "Jo", role: "Colourist" },
      { name: "Sam", role: null },
    ]);
  });

  it("offers no choice of stylist when the salon says no, or has only one", () => {
    const off = salon({ stylistChoice: false });
    expect(off.stylistChoice).toBe(false);
    expect(off.stylists).toEqual([]);
    expect(off.services.every((x) => x.stylists.length === 0)).toBe(true);
    expect(salon({ stylists: [SAM] }).stylistChoice).toBe(false);
  });

  it("falls back to the default colour and a sane booking window", () => {
    expect(salon({ brandColor: "red" }).brandColor).toBe(DEFAULT_BRAND_COLOR);
    expect(salon({ brandColor: "#1F4E5F" }).brandColor).toBe("#1f4e5f");
    expect(salon({ maxDaysAhead: 9999 }).maxDaysAhead).toBe(365);
  });

  it("finds no service that is not online", () => {
    expect(findPublicService(salon(), "Consultation")).toBeNull();
    expect(findPublicService(salon(), 42)).toBeNull();
  });
});

describe("the salon's own photos and words", () => {
  const shot = (name: string, extra: Record<string, unknown> = {}) => ({
    src: `https://photos.example/${name}/1400.webp`,
    srcSet: `https://photos.example/${name}/1400.webp 1400w`,
    width: 1400,
    height: 1000,
    alt: null,
    ...extra,
  });

  it("shows the team with their photos and bios, even when clients can't pick who", () => {
    const s = salon({
      stylists: [{ ...JO, id: "t-jo", bio: " Colour for twelve years. " }, { ...SAM, id: "t-sam" }, OFF],
      stylistChoice: false,
      photos: { cover: shot("cover"), work: [], team: { "t-jo": shot("jo") } },
    });
    expect(s.stylists).toEqual([]);
    expect(s.team.map((p) => [p.name, p.bio, p.photo?.src ?? null])).toEqual([
      ["Jo", "Colour for twelve years.", "https://photos.example/jo/1400.webp"],
      ["Sam", null, null],
    ]);
    expect(s.cover?.src).toBe("https://photos.example/cover/1400.webp");
    // Nothing private rides along.
    expect(JSON.stringify(s)).not.toContain("jo@example.com");
  });

  it("adds someone who isn't booked online once the owner gives them a photo or a bio", () => {
    const team = (off: object) => salon({ stylists: [JO, { ...OFF, id: "t-off", ...off }] }).team.map((p) => p.name);
    expect(team({})).toEqual(["Jo"]);
    expect(team({ bio: "Owner. Runs the front desk." })).toEqual(["Jo", OFF.name]);
    const withFace = salon({ stylists: [JO, { ...OFF, id: "t-off" }], photos: { cover: null, work: [], team: { "t-off": shot("off") } } });
    expect(withFace.team.map((p) => p.name)).toEqual(["Jo", OFF.name]);
    // Still not someone to book with.
    expect(withFace.stylists.map((p) => p.name)).not.toContain(OFF.name);
  });

  it("links work only to groups on the page, and carries each treatment's details", () => {
    const s = salon({
      services: [{ ...CUT, category: "Hair", description: "Wash, cut and finish." }, { ...NAILS, category: "Nails" }],
      photos: {
        cover: null,
        work: [{ ...shot("a"), serviceGroup: "hair" }, { ...shot("b"), serviceGroup: "Waxing" }, { ...shot("c"), serviceGroup: null }],
        team: {},
      },
    });
    expect(s.work.map((w) => w.group)).toEqual(["Hair", null, null]);
    expect(s.services.find((x) => x.name === CUT.name)?.description).toBe("Wash, cut and finish.");
    expect(salon().cover).toBeNull();
    expect(salon().work).toEqual([]);
  });
});

describe("settings parsers", () => {
  it("parseBrandColor takes only #rrggbb", () => {
    expect(parseBrandColor(" #ABCDEF ")).toBe("#abcdef");
    expect(parseBrandColor("#abc")).toBeNull();
    expect(parseBrandColor("javascript:alert(1)")).toBeNull();
    expect(parseBrandColor(null)).toBeNull();
  });

  it("parseDaysAhead clamps and defaults", () => {
    expect(parseDaysAhead(0)).toBe(1);
    expect(parseDaysAhead("28")).toBe(28);
    expect(parseDaysAhead("soon")).toBe(56);
    expect(parseDaysAhead(1000)).toBe(365);
  });

  it("parseSiteText trims, caps and blanks to null", () => {
    expect(parseSiteText("  Hello  ", 10)).toBe("Hello");
    expect(parseSiteText("   ", 10)).toBeNull();
    expect(parseSiteText("abcdefghijkl", 5)).toBe("abcde");
    expect(parseSiteText(5, 10)).toBeNull();
  });
});

describe("the Services list (menu)", () => {
  it("lists every service with how it is offered: book, enquire, or listed only", () => {
    const ASK: SalonService = { name: "Nail art", durationMinutes: 30, requiresPatchTest: false, priceMinor: 500, bookableOnline: false, enquireOnline: true };
    const s = salon({ services: [CUT, CONSULT, ASK] });
    expect(s.menu.map((x) => [x.name, x.mode])).toEqual([
      ["Cut & blow dry", "book"],
      ["Consultation", "none"],
      ["Nail art", "enquire"],
    ]);
    // Only bookable ones go to the booking flow, and only they say who does them.
    expect(s.services.map((x) => x.name)).toEqual(["Cut & blow dry"]);
    expect(s.menu.find((x) => x.name === "Nail art")?.stylists).toEqual([]);
  });

  it("leaves out a bookable service nobody bookable does", () => {
    expect(salon({ services: [NAILS], stylists: [JO, OFF] }).menu).toEqual([]);
  });
});
