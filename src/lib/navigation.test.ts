import { describe, expect, it } from "vitest";
import {
  DIARY,
  NAV_PAGES,
  isNavAllowed,
  isNavVisible,
  isNavShown,
  splitNav,
  resolveStartPage,
  featureFlags,
  type FeatureFlags,
} from "./navigation";

const salon: FeatureFlags = {
  voiceEnabled: true,
  diaryEnabled: true,
  chatbotEnabled: false,
  whatsappEnabled: false,
  instagramEnabled: false,
  facebookEnabled: false,
};
const chatOnly: FeatureFlags = { ...salon, voiceEnabled: false, diaryEnabled: false, chatbotEnabled: true };

describe("isNavVisible", () => {
  it("shows no feature page until the organisation's features have loaded", () => {
    const diary = NAV_PAGES.find((p) => p.href === DIARY)!;
    expect(isNavVisible(diary, null)).toBe(false);
    expect(isNavVisible(diary, salon)).toBe(true);
    expect(isNavVisible(diary, chatOnly)).toBe(false);
  });
});

describe("the diary", () => {
  const diary = NAV_PAGES.find((p) => p.href === DIARY)!;
  const flags = (s: Parameters<typeof featureFlags>[0]) => featureFlags(s);

  it("is every salon's: the base plan, never switched off", () => {
    expect(featureFlags({ diaryEnabled: false }).diaryEnabled).toBe(true);
  });

  it("hides the receptionist's pages when it is not on the plan, and keeps the inbox for staff", () => {
    const set = { voiceEnabled: true, chatbotEnabled: true, whatsappEnabled: true };
    expect(featureFlags(set, { receptionist: false, chatReplies: false })).toMatchObject({
      voiceEnabled: false,
      chatbotEnabled: true,
      whatsappEnabled: true,
      diaryEnabled: true,
    });
    expect(featureFlags(set, { receptionist: true, chatReplies: true })).toMatchObject({ voiceEnabled: true, whatsappEnabled: true });
    // Not switched on is off, on the plan or not.
    expect(featureFlags({}, { chatReplies: true }).chatbotEnabled).toBe(false);
    expect(featureFlags({}, { receptionist: true }).voiceEnabled).toBe(false);
  });

  it("shows the diary, clients, sales and callbacks to a salon booking only by Instagram", () => {
    const instagramOnly = flags({ instagramEnabled: true, chatBookingEnabled: true });
    for (const href of [DIARY, "/clients", "/sales", "/callbacks"]) {
      expect(isNavVisible(NAV_PAGES.find((p) => p.href === href)!, instagramOnly)).toBe(true);
    }
    expect(isNavVisible(NAV_PAGES.find((p) => p.href === "/receptionist")!, instagramOnly)).toBe(false);
  });

  it("and to a salon that only wants the diary", () => {
    expect(isNavVisible(diary, flags({ diaryEnabled: true }))).toBe(true);
  });
});

describe("removed pages", () => {
  it("are gone from the menu: Dashboard, Call history, Leads, Appointments, Websites and Insights", () => {
    for (const href of ["/dashboard", "/calls", "/leads", "/appointments", "/websites", "/insights"]) {
      expect(NAV_PAGES.some((p) => p.href === href)).toBe(false);
    }
  });

  it("leave a salon's people on Clients", () => {
    const clients = NAV_PAGES.find((p) => p.href === "/clients")!;
    expect(isNavShown(clients, salon, "member")).toBe(true);
  });
});

describe("resolveStartPage", () => {
  it("opens a salon whose diary takes bookings on the diary", () => {
    expect(resolveStartPage({ flags: salon, diaryTakesBookings: true })).toBe(DIARY);
  });

  it("opens a salon whose diary is not set up yet on Settings, where services and team are added", () => {
    expect(resolveStartPage({ flags: salon, diaryTakesBookings: false })).toBe("/settings");
  });

  it("opens an organisation without the diary on Conversations", () => {
    expect(resolveStartPage({ flags: chatOnly, diaryTakesBookings: true })).toBe("/conversations");
  });

  it("opens on Settings when there is nothing else to show", () => {
    const nothing = { ...chatOnly, chatbotEnabled: false };
    expect(resolveStartPage({ flags: nothing, diaryTakesBookings: false })).toBe("/settings");
  });
});

describe("the receptionist lab", () => {
  it("is for Kikai's own super-admins only", () => {
    const lab = NAV_PAGES.find((p) => p.href === "/receptionist")!;
    expect(isNavAllowed(lab, "member")).toBe(false);
    expect(isNavAllowed(lab, "admin")).toBe(false);
    expect(isNavAllowed(lab, "superAdmin")).toBe(true);
  });
});

describe("the menu's three parts", () => {
  const page = (href: string) => ({ href });
  const salon = ["/conversations", "/calendar", "/clients", "/sales", "/callbacks", "/settings"].map(page);
  const hrefs = (ps: { href: string }[]) => ps.map((p) => p.href);

  it("puts Diary and Conversations up front, Settings apart, the rest under More in order", () => {
    const { primary, more, settings } = splitNav(salon);
    expect(hrefs(primary)).toEqual([DIARY, "/conversations"]);
    expect(hrefs(more)).toEqual(["/clients", "/sales", "/callbacks"]);
    expect(settings?.href).toBe("/settings");
  });

  it("never leaves an organisation with nothing up front", () => {
    const chatless = ["/clients", "/sales", "/settings"].map(page);
    expect(hrefs(splitNav(chatless).primary)).toEqual(["/clients"]);
    expect(hrefs(splitNav(chatless).more)).toEqual(["/sales"]);
  });
});
