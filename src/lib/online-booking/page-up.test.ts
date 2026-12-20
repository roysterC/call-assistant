import { describe, expect, it } from "vitest";
import { pageIsUp } from "./page-up";

describe("whether a salon's page is up", () => {
  it("is up with the website on, booking or not", () => {
    expect(pageIsUp({ websiteEnabled: true, onlineBookingEnabled: false })).toBe(true);
    expect(pageIsUp({ websiteEnabled: true, onlineBookingEnabled: true })).toBe(true);
  });

  it("stays up for a salon that turned booking on before the website had a switch", () => {
    expect(pageIsUp({ websiteEnabled: false, onlineBookingEnabled: true })).toBe(true);
  });

  it("is down with both off, or no settings", () => {
    expect(pageIsUp({ websiteEnabled: false, onlineBookingEnabled: false })).toBe(false);
    expect(pageIsUp(null)).toBe(false);
  });
});
