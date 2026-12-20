/**
 * Whether a salon's page is up: its website switched on, or online booking
 * on (before the website had a switch of its own, turning booking on put the
 * page up, and a salon that did still has its page). Online booking alone
 * decides whether the page takes bookings (loadOnlineSalon's takesBookings).
 *
 * Kept apart from ./index.ts so the proxy's list of pages (live-slugs.ts)
 * does not load the booking code.
 */

/** As a query on the settings row. */
export const PAGE_UP = { OR: [{ websiteEnabled: true }, { onlineBookingEnabled: true }] };

/** On a settings row already read. */
export function pageIsUp(s: { websiteEnabled?: boolean | null; onlineBookingEnabled?: boolean | null } | null | undefined): boolean {
  return Boolean(s?.websiteEnabled || s?.onlineBookingEnabled);
}
