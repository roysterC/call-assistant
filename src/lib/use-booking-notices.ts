"use client";

/**
 * The receptionist's new bookings this person has not closed yet, for the
 * pop-ups in the corner (src/components/notifications/booking-alerts.tsx).
 *
 * Fetched every 30 seconds, when the window comes back into focus, at once
 * when a push arrives on this device (the service worker says so), and when
 * a notice is closed or a booking opened here (noticesChanged).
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

export interface NoticeState {
  notices: BookingNotice[];
  /** All open, of which `notices` are the newest few. */
  total: number;
  timeZone: string;
}

const CHANGED = "kikai:booking-notices-changed";
const EMPTY: NoticeState = { notices: [], total: 0, timeZone: "Europe/London" };

const store = polledStore<NoticeState>(EMPTY, {
  async load() {
    const res = await apiFetch("/api/booking-notices");
    if (!res.ok) return EMPTY;
    const data = await res.json();
    return { notices: data.notices ?? [], total: Number(data.total) || 0, timeZone: data.timeZone ?? EMPTY.timeZone };
  },
  everyMs: 30_000,
  events: [CHANGED],
  isPush: (msg) => msg.type === "booking-notice",
});

/** Something here closed a notice or opened a booking: look again. */
export function noticesChanged() {
  window.dispatchEvent(new Event(CHANGED));
}

/** Take a notice off the screen now, before the server has answered. */
export function hideNotice(id: string | "all") {
  const state = store.get();
  if (id === "all") return store.set({ ...state, notices: [], total: 0 });
  store.set({ ...state, notices: state.notices.filter((n) => n.id !== id), total: Math.max(0, state.total - 1) });
}

/** The open notices; nothing while `enabled` is false (signed out, the widget's page). */
export function useBookingNotices(enabled: boolean): NoticeState {
  return usePolled(store, enabled, EMPTY);
}
