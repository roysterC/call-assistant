import { describe, expect, it } from "vitest";
import { latch, readPrefs, stepsFor } from "@/lib/getting-started";

const base = { owner: true, live: false, hasPage: true, prefs: {}, teamSize: 1, lineAsked: false };
const keys = (s: { key: string; done: boolean }[]) => s.map((x) => `${x.key}${x.done ? "✓" : ""}`);

describe("stepsFor", () => {
  it("gives the owner the page, the phone, the team and the line", () => {
    expect(keys(stepsFor(base))).toEqual(["booking", "phone", "team", "line"]);
  });
  it("ticks the team once someone else is on it, or it's just them", () => {
    expect(keys(stepsFor({ ...base, teamSize: 2 }))).toContain("team✓");
    expect(keys(stepsFor({ ...base, prefs: { justMeAt: "2026-12-19" } }))).toContain("team✓");
  });
  it("ticks each step from the salon as it is", () => {
    const s = stepsFor({ ...base, live: true, teamSize: 2, lineAsked: true, prefs: { phoneAt: "2026-12-14" } });
    expect(keys(s)).toEqual(["booking✓", "phone✓", "team✓", "line✓"]);
  });
  it("gives staff only what is theirs: the phone, and sharing the page once it is live", () => {
    expect(keys(stepsFor({ ...base, owner: false }))).toEqual(["phone"]);
    expect(keys(stepsFor({ ...base, owner: false, live: true }))).toEqual(["phone", "share"]);
    expect(keys(stepsFor({ ...base, owner: false, live: true, prefs: { linkCopiedAt: "x" } }))).toEqual(["phone", "share✓"]);
  });
  it("keeps a step ticked once it was done, though the salon changed since", () => {
    const s = stepsFor({ ...base, live: false, lineAsked: false, prefs: { doneSteps: ["booking", "line"] } });
    expect(keys(s)).toEqual(["booking✓", "phone", "team", "line✓"]);
  });
  it("leaves the page out when the salon has no address", () => {
    expect(keys(stepsFor({ ...base, hasPage: false }))).toEqual(["phone", "team", "line"]);
  });
});

describe("readPrefs", () => {
  it("keeps only the known fields, as text", () => {
    expect(readPrefs({ hiddenAt: "a", phoneAt: 3, other: "x" })).toEqual({ hiddenAt: "a" });
    expect(readPrefs(null)).toEqual({});
    expect(readPrefs(["x"])).toEqual({});
    expect(readPrefs({ doneSteps: ["booking", "nope", 3], goneAt: "t", justMeAt: "j" })).toEqual({ doneSteps: ["booking"], goneAt: "t", justMeAt: "j" });
  });
});

describe("latch", () => {
  const at = { owner: true, live: true, hasPage: true };
  const steps = (done: Record<string, boolean>) => Object.entries(done).map(([key, d]) => ({ key: key as never, done: d }));
  it("keeps newly done steps, and ends the card once every step there can be is done", () => {
    expect(latch(steps({ booking: true, phone: false, team: true, line: true }), { doneSteps: ["line"] }, at)).toEqual({ keep: ["booking", "team"], gone: false });
    expect(latch(steps({ booking: true, phone: true, team: true, line: true }), {}, at).gone).toBe(true);
  });
  it("does not end the card while a step could still appear", () => {
    // Staff before the page is live: sharing it comes later.
    expect(latch(steps({ phone: true }), {}, { ...at, owner: false, live: false }).gone).toBe(false);
    expect(latch(steps({ phone: true, share: true }), {}, { ...at, owner: false }).gone).toBe(true);
  });
});
