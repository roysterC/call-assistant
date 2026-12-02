import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The browser this runs in: a window that dispatches events, and a document.
const win = new EventTarget();
const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
vi.stubGlobal("window", win);
vi.stubGlobal("document", doc);
vi.mock("@/lib/push-client", () => ({ onServiceWorkerMessage: () => () => {} }));

const { polledStore } = await import("./polled-store");

const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("a value many parts of the screen show", () => {
  it("is fetched when the first part subscribes, on its timer and on its events, and stops when the last leaves", async () => {
    let n = 0;
    const load = vi.fn(async () => ++n);
    const store = polledStore(0, { load, everyMs: 1000, events: ["x:changed"], isPush: () => false });

    const a = vi.fn();
    const leaveA = store.subscribe(a);
    const leaveB = store.subscribe(vi.fn());
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(store.get()).toBe(1);
    expect(a).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(store.get()).toBe(2);
    win.dispatchEvent(new Event("x:changed"));
    win.dispatchEvent(new Event("focus"));
    await flush();
    expect(store.get()).toBe(4);

    leaveA();
    leaveB();
    await vi.advanceTimersByTimeAsync(5000);
    win.dispatchEvent(new Event("x:changed"));
    await flush();
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("keeps what is showing when offline or told to", async () => {
    const answers: Array<() => Promise<number | undefined>> = [
      async () => 7,
      async () => {
        throw new Error("offline");
      },
      async () => undefined,
    ];
    const store = polledStore(0, { load: () => answers.shift()!(), everyMs: 1000, events: [], isPush: () => false });
    const leave = store.subscribe(() => {});
    await flush();
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.get()).toBe(7);
    leave();
  });

  it("only looks when the tab comes back if asked to, and tells parts of a change made here", async () => {
    const load = vi.fn(async () => 1);
    const plain = polledStore(0, { load, everyMs: 60_000, events: [], isPush: () => false });
    const leave = plain.subscribe(() => {});
    await flush();
    doc.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    leave();

    const visible = polledStore(0, { load, everyMs: 60_000, events: [], isPush: () => false, whenVisible: true });
    const heard = vi.fn();
    const leave2 = visible.subscribe(heard);
    await flush();
    doc.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(load).toHaveBeenCalledTimes(3);
    visible.set(5);
    expect(visible.get()).toBe(5);
    expect(heard).toHaveBeenCalledTimes(2);
    leave2();
  });
});
