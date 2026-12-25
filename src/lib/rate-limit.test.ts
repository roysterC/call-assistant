import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MINUTE = 60_000;

describe("rateLimit", () => {
  let rateLimit: typeof import("./rate-limit").rateLimit;
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    ({ rateLimit } = await import("./rate-limit"));
  });
  afterEach(() => vi.useRealTimers());

  it("allows a burst, then one each time the bucket refills", () => {
    const take = () => rateLimit("t", "a", { tokens: 2, refillPerSecond: 1 / 60 }).allowed;
    expect([take(), take(), take()]).toEqual([true, true, false]);
    vi.advanceTimersByTime(MINUTE);
    expect([take(), take()]).toEqual([true, false]);
  });

  it("does not forget a slow limit that is left alone for a while", () => {
    // Emptied buckets were dropped after 15 idle minutes, so "one every half
    // hour" became a fresh burst every quarter of an hour.
    const take = () => rateLimit("t", "b", { tokens: 4, refillPerSecond: 1 / (30 * 60) }).allowed;
    for (let i = 0; i < 4; i++) expect(take()).toBe(true);
    vi.advanceTimersByTime(21 * MINUTE);
    expect(take()).toBe(false);
    vi.advanceTimersByTime(10 * MINUTE);
    expect([take(), take()]).toEqual([true, false]);
  });

  it("says how long until the next one", () => {
    const opts = { tokens: 1, refillPerSecond: 1 / 10 };
    rateLimit("t", "c", opts);
    expect(rateLimit("t", "c", opts)).toEqual({ allowed: false, retryAfterMs: 10_000 });
  });

  it("keeps each scope and key apart", () => {
    const opts = { tokens: 1, refillPerSecond: 1 / 60 };
    expect(rateLimit("one", "k", opts).allowed).toBe(true);
    expect(rateLimit("two", "k", opts).allowed).toBe(true);
    expect(rateLimit("one", "j", opts).allowed).toBe(true);
    expect(rateLimit("one", "k", opts).allowed).toBe(false);
  });
});
