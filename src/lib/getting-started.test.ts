import { describe, expect, it } from "vitest";
import { readPrefs, stepsFor } from "@/lib/getting-started";

const base = { owner: true, live: false, hasPage: true, prefs: {}, teamSize: 1, otherLogins: 0, lineAsked: false };
const keys = (s: { key: string; done: boolean }[]) => s.map((x) => `${x.key}${x.done ? "✓" : ""}`);

describe("stepsFor", () => {
  it("gives the owner the page, the phone and the line, and the team only when there is one", () => {
    expect(keys(stepsFor(base))).toEqual(["booking", "phone", "line"]);
    expect(keys(stepsFor({ ...base, teamSize: 3 }))).toEqual(["booking", "phone", "team", "line"]);
  });
  it("ticks each step from the salon as it is", () => {
    const s = stepsFor({ ...base, live: true, teamSize: 2, otherLogins: 1, lineAsked: true, prefs: { phoneAt: "2026-12-14" } });
    expect(keys(s)).toEqual(["booking✓", "phone✓", "team✓", "line✓"]);
  });
  it("gives staff only what is theirs: the phone, and sharing the page once it is live", () => {
    expect(keys(stepsFor({ ...base, owner: false }))).toEqual(["phone"]);
    expect(keys(stepsFor({ ...base, owner: false, live: true }))).toEqual(["phone", "share"]);
    expect(keys(stepsFor({ ...base, owner: false, live: true, prefs: { linkCopiedAt: "x" } }))).toEqual(["phone", "share✓"]);
  });
  it("keeps a step ticked once it was done, though the salon changed since", () => {
    const s = stepsFor({ ...base, live: false, lineAsked: false, prefs: { doneSteps: ["booking", "line"] } });
    expect(keys(s)).toEqual(["booking✓", "phone", "line✓"]);
  });
  it("leaves the page out when the salon has no address", () => {
    expect(keys(stepsFor({ ...base, hasPage: false }))).toEqual(["phone", "line"]);
  });
});

describe("readPrefs", () => {
  it("keeps only the known fields, as text", () => {
    expect(readPrefs({ hiddenAt: "a", phoneAt: 3, other: "x" })).toEqual({ hiddenAt: "a" });
    expect(readPrefs(null)).toEqual({});
    expect(readPrefs(["x"])).toEqual({});
    expect(readPrefs({ doneSteps: ["booking", "nope", 3], goneAt: "t" })).toEqual({ doneSteps: ["booking"], goneAt: "t" });
  });
});
