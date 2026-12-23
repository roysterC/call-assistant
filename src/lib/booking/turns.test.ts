import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inTurn, MAX_TURN_MS, MAX_WAIT_MS, NoTurn } from "./turns";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Work that goes on until told to stop, and whether it has started. */
function job(salon: string) {
  const j = { started: false, finish: () => {}, done: Promise.resolve() as Promise<unknown> };
  j.done = inTurn(salon, () => {
    j.started = true;
    return new Promise<void>((r) => (j.finish = r));
  });
  j.done.catch(() => {});
  return j;
}
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("inTurn", () => {
  it("does one salon's work one at a time, in order, and other salons' meanwhile", async () => {
    const [a1, a2, a3, b1] = [job("a"), job("a"), job("a"), job("b")];
    await settle();
    expect([a1, a2, a3, b1].map((j) => j.started)).toEqual([true, false, false, true]);
    a1.finish();
    await settle();
    expect([a2, a3].map((j) => j.started)).toEqual([true, false]);
    for (const j of [a2, b1]) j.finish();
    await settle();
    a3.finish();
    await settle();
  });

  it("lets only a few salons go at once, so connections are left for the rest", async () => {
    const jobs = ["a", "b", "c", "d", "e", "f"].map(job);
    await settle();
    expect(jobs.filter((j) => j.started)).toHaveLength(4);
    jobs[0].finish();
    await settle();
    expect(jobs.filter((j) => j.started)).toHaveLength(5);
    for (let i = 0; i < 2; i++) {
      jobs.forEach((j) => j.finish());
      await settle();
    }
  });

  it("moves on when work fails, and gives back what it threw", async () => {
    await expect(inTurn("a", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    await expect(inTurn("a", async () => 1)).resolves.toBe(1);
  });

  it("gives up waiting without doing the work, and ends a turn that never finishes", async () => {
    const stuck = job("a");
    const late = job("a");
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    await expect(late.done).rejects.toBeInstanceOf(NoTurn);
    await vi.advanceTimersByTimeAsync(MAX_TURN_MS - MAX_WAIT_MS);
    const next = job("a");
    await settle();
    expect(next.started).toBe(true);
    expect(late.started).toBe(false);
    // The stuck one finishing at last ends nobody else's turn.
    stuck.finish();
    const after = job("a");
    await settle();
    expect(after.started).toBe(false);
    next.finish();
    await settle();
    after.finish();
    await settle();
  });
});
