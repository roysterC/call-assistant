import { describe, expect, it } from "vitest";
import { resumeAt, stepProblem, stepsFor, usualHours, wrongWayDay, type OnboardingDraft } from "./onboarding";

const open = { day: 2, closed: false, open: "09:00", close: "17:00" };
const cut = { name: "Cut", durationMinutes: 45, requiresPatchTest: false, priceMinor: 3000 };
const sam = { name: "Sam", workingDays: [], services: [] };

const done: OnboardingDraft = { businessName: "Shears", businessHours: [open], services: [cut], teamMembers: [sam] };
const blank: OnboardingDraft = { businessName: "", businessHours: [], services: [], teamMembers: [] };

describe("stepsFor", () => {
  it("asks about the salon only when something answers customers", () => {
    expect(stepsFor(true)).toEqual(["hours", "services", "details", "about", "ready"]);
    expect(stepsFor(false)).toEqual(["hours", "services", "details", "ready"]);
  });

  it("asks the names first when one is missing", () => {
    expect(stepsFor(false, true)).toEqual(["salon", "hours", "services", "details", "ready"]);
  });
});

describe("stepProblem", () => {
  it("passes a salon that can take bookings", () => {
    for (const step of stepsFor(true)) expect(stepProblem(step, done), step).toBeNull();
  });

  it("says what each step still needs", () => {
    expect(stepProblem("salon", { ...done, businessName: "  " })).toBe("name");
    expect(stepProblem("salon", { ...done, ownerName: " " })).toBe("ownerName");
    expect(stepProblem("salon", { ...done, ownerName: "Mai" })).toBeNull();
    expect(stepProblem("hours", { ...done, businessHours: [{ ...open, closed: true }] })).toBe("openDay");
    // Closing before opening: stopped here, not dropped by the server.
    expect(stepProblem("hours", { ...done, businessHours: [open, { day: 1, closed: false, open: "09:00", close: "08:00" }] })).toBe("hoursOrder");
    expect(stepProblem("services", { ...done, services: [] })).toBe("service");
    expect(stepProblem("services", { ...done, services: [{ ...cut, durationMinutes: 0 }] })).toBe("duration");
    expect(stepProblem("team", { ...done, teamMembers: [] })).toBe("team");
  });

  it("lets the about step be skipped, and holds Finish until the diary could book", () => {
    expect(stepProblem("about", blank)).toBeNull();
    // Finish puts the owner on the team: an empty one is not what stops it.
    expect(stepProblem("ready", { ...done, teamMembers: [] })).toBeNull();
    expect(stepProblem("ready", { ...done, services: [] })).toBe("notReady");
    // The name is changed on the last look now, so Finish needs one.
    expect(stepProblem("ready", { ...done, businessName: " " })).toBe("name");
  });
});

describe("resumeAt", () => {
  it("picks up at the first step still to do, never stopping at the optional one", () => {
    expect(resumeAt(stepsFor(true), blank)).toBe("hours");
    expect(resumeAt(stepsFor(true), { ...done, services: [] })).toBe("services");
    expect(resumeAt(stepsFor(true), done)).toBe("ready");
  });
});

describe("wrongWayDay", () => {
  it("finds the first open day that closes before it opens, Monday first", () => {
    const day = (d: number, o: string, c: string) => ({ day: d, closed: false, open: o, close: c });
    expect(wrongWayDay([day(2, "09:00", "17:00")])).toBeNull();
    expect(wrongWayDay([day(0, "10:00", "09:00"), day(3, "09:00", "09:00")])).toBe(3);
    expect(wrongWayDay([{ day: 1, closed: true, open: "", close: "" }])).toBeNull();
  });
});

describe("usualHours", () => {
  it("is the hours most open days keep, or nine till half five", () => {
    const day = (d: number, o: string, c: string, closed = false) => ({ day: d, closed, open: o, close: c });
    expect(usualHours([day(1, "09:00", "17:00"), day(2, "09:00", "17:00"), day(6, "10:00", "16:00")])).toEqual({ open: "09:00", close: "17:00" });
    expect(usualHours([day(0, "", "", true)])).toEqual({ open: "09:00", close: "17:30" });
  });
});
