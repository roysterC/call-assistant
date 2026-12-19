"use client";

/**
 * How many callbacks are waiting, for the red counter beside "Callbacks" in
 * the menu (and the dot on the phone's menu button).
 *
 * One count shared by everything that shows it, fetched once a minute, again
 * when the window comes back into focus, at once when a callback's push
 * reaches this device, and when a callback is ticked off (callbacksChanged). A message the receptionist takes therefore
 * shows within the minute, without anyone opening the page.
 */

import { apiFetch } from "@/lib/api-fetch";
import { polledStore, usePolled } from "@/lib/polled-store";

const CHANGED = "kikai:callbacks-changed";

const store = polledStore(0, {
  async load() {
    const res = await apiFetch("/api/callbacks?count=1");
    // Signed out, or a login that cannot see callbacks: nothing to show.
    if (!res.ok) return 0;
    const data = await res.json();
    return Math.max(0, Number(data.pending) || 0);
  },
  everyMs: 60_000,
  events: [CHANGED],
  // A callback's push on this device: count again now (callback-notices.ts).
  isPush: (msg) => msg.kind === "callback",
});

/** Callbacks waiting; 0 when `enabled` is false (no voice). */
export function usePendingCallbacks(enabled: boolean): number {
  return usePolled(store, enabled, 0);
}

/** Count again now: after a callback is completed, or the organisation changes. */
export function callbacksChanged() {
  window.dispatchEvent(new Event(CHANGED));
}
