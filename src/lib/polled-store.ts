"use client";

/**
 * A value from the server that many parts of the screen show at once (the
 * bell's notifications, the booking pop-ups, the callbacks counter), kept
 * in one shared store rather than fetched by each.
 *
 * It is fetched when the first part subscribes, every `everyMs`, when the
 * window comes back into focus, on any of `events` (dispatched on window by
 * something dealt with here), and at once when the service worker says a
 * push arrived that `isPush` cares about. It stops when the last part leaves.
 */

import { useSyncExternalStore } from "react";
import { onServiceWorkerMessage } from "@/lib/push-client";

type PushMessage = Parameters<Parameters<typeof onServiceWorkerMessage>[0]>[0];

interface PolledStore<T> {
  get(): T;
  /** Shows `next` now: for a change made here before the server has answered. */
  set(next: T): void;
  subscribe(listener: () => void): () => void;
}

export function polledStore<T>(
  empty: T,
  o: {
    /** The new value, or undefined to keep what is showing. Thrown errors (offline) keep it too. */
    load: () => Promise<T | undefined>;
    everyMs: number;
    events: string[];
    isPush: (msg: PushMessage) => boolean;
    /** Also fetch when the tab becomes visible again (a phone unlocking). */
    whenVisible?: boolean;
    /** Once, each time the first part subscribes. */
    onStart?: () => void;
  }
): PolledStore<T> {
  let state = empty;
  const listeners = new Set<() => void>();
  let stop: (() => void) | null = null;
  // Each look numbered: an older answer arriving after a newer one is dropped.
  let asked = 0;
  let applied = 0;

  const set = (next: T) => {
    if (Object.is(next, state)) return;
    state = next;
    for (const l of listeners) l();
  };

  const refresh = async () => {
    const mine = ++asked;
    try {
      const next = await o.load();
      if (mine < applied) return;
      applied = mine;
      if (next !== undefined) set(next);
    } catch {
      // Offline for a moment: keep what is showing rather than flash to empty.
    }
  };

  const onShow = () => {
    if (document.visibilityState === "visible") void refresh();
  };

  const start = () => {
    void refresh();
    const timer = setInterval(refresh, o.everyMs);
    window.addEventListener("focus", refresh);
    if (o.whenVisible) document.addEventListener("visibilitychange", onShow);
    for (const e of o.events) window.addEventListener(e, refresh);
    const stopSw = onServiceWorkerMessage((msg) => {
      if (o.isPush(msg)) void refresh();
    });
    o.onStart?.();
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      if (o.whenVisible) document.removeEventListener("visibilitychange", onShow);
      for (const e of o.events) window.removeEventListener(e, refresh);
      stopSw();
    };
  };

  return {
    get: () => state,
    set,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) stop = start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          stop?.();
          stop = null;
        }
      };
    },
  };
}

const noSubscribe = () => () => {};

/** The store's value, or `empty` (and no fetching at all) while `enabled` is false. */
export function usePolled<T>(store: PolledStore<T>, enabled: boolean, empty: T): T {
  return useSyncExternalStore(
    enabled ? store.subscribe : noSubscribe,
    () => (enabled ? store.get() : empty),
    () => empty
  );
}
