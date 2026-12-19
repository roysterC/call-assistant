"use client";

/**
 * The receptionist's new bookings this person has not closed yet, for the
 * pop-ups in the corner (src/components/notifications/booking-alerts.tsx).
 *
 * Fetched every 30 seconds, when the window comes back into focus, at once
 * when a push arrives on this device (the service worker says so), and when
 * a notice is closed or a booking opened here (noticesChanged).
 *
 * Closing a pop-up only hides it in this browser tab: the booking stays in
 * the bell until it is opened, or marked seen there. Hidden ones are
 * remembered for the tab (sessionStorage), so the next look does not bring
 * them back.
 */

import { apiFetch } from "@/lib/api-fetch";
import { polledStore, usePolled } from "@/lib/polled-store";

export interface BookingNotice {
  id: string;
  createdAt: string;
  appointmentId: string;
  bookingNumber: number | null;
  clientName: string;
  serviceText: string;
  stylistName: string;
  startsAt: string;
  status: string;
}

interface NoticeState {
  notices: BookingNotice[];
  /** All open, of which `notices` are the newest few. */
  total: number;
  timeZone: string;
}

const CHANGED = "kikai:booking-notices-changed";
const EMPTY: NoticeState = { notices: [], total: 0, timeZone: "Europe/London" };

const HIDDEN_KEY = "kikai:hidden-booking-notices";

/** What this tab has closed: notice ids, and "everything up to" a moment (Close all). */
interface Hidden {
  ids: string[];
  before: string | null;
}

function readHidden(): Hidden {
  try {
    const v = JSON.parse(sessionStorage.getItem(HIDDEN_KEY) ?? "null");
    if (v && Array.isArray(v.ids)) return { ids: v.ids.filter((x: unknown) => typeof x === "string"), before: typeof v.before === "string" ? v.before : null };
  } catch {
    // Private mode, or something else's value: nothing hidden.
  }
  return { ids: [], before: null };
}

function writeHidden(h: Hidden) {
  try {
    // The last hundred (all the server is sent): older notices have long gone.
    sessionStorage.setItem(HIDDEN_KEY, JSON.stringify({ ids: h.ids.slice(-100), before: h.before }));
  } catch {
    // Not kept past this page; the pop-up still goes now.
  }
}

const store = polledStore<NoticeState>(EMPTY, {
  async load() {
    // The server leaves out what this tab closed, so older ones come up in turn.
    const h = readHidden();
    const q = new URLSearchParams();
    if (h.ids.length) q.set("hide", h.ids.slice(-100).join(","));
    if (h.before) q.set("before", h.before);
    const qs = q.toString();
    const res = await apiFetch(`/api/booking-notices${qs ? `?${qs}` : ""}`);
    if (!res.ok) return undefined;
    const data = await res.json();
    // Closed while this was on its way: still hidden.
    const now = readHidden();
    const gone = (n: BookingNotice) => now.ids.includes(n.id) || (now.before !== null && n.createdAt <= now.before);
    const notices: BookingNotice[] = data.notices ?? [];
    const shown = notices.filter((n) => !gone(n));
    return {
      notices: shown,
      total: Math.max(shown.length, (Number(data.total) || 0) - (notices.length - shown.length)),
      timeZone: data.timeZone ?? EMPTY.timeZone,
    };
  },
  everyMs: 30_000,
  events: [CHANGED],
  isPush: (msg) => msg.type === "booking-notice",
});

/** Something here closed a notice or opened a booking: look again. */
export function noticesChanged() {
  window.dispatchEvent(new Event(CHANGED));
}

/** Take a notice off the screen now (and for the rest of this tab). */
export function hideNotice(id: string | "all") {
  const state = store.get();
  const h = readHidden();
  if (id === "all") {
    const newest = state.notices[0]?.createdAt ?? new Date().toISOString();
    writeHidden({ ids: h.ids, before: h.before && h.before > newest ? h.before : newest });
    return store.set({ ...state, notices: [], total: 0 });
  }
  writeHidden({ ids: [...h.ids.filter((x) => x !== id), id], before: h.before });
  store.set({ ...state, notices: state.notices.filter((n) => n.id !== id), total: Math.max(0, state.total - 1) });
}

/** The open notices; nothing while `enabled` is false (signed out, the widget's page). */
export function useBookingNotices(enabled: boolean): NoticeState {
  return usePolled(store, enabled, EMPTY);
}
