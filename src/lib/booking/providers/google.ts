/**
 * Google Calendar booking provider.
 *
 * The salon's diary lives here — one calendar per stylist — so this provider
 * is authoritative, not advisory. It may confirm.
 *
 * Auth is a service account with each stylist calendar shared to its address
 * ("Make changes to events"). Not three-legged OAuth: Calendar is a sensitive
 * scope, so a consent screen serving external users needs Google verification
 * review, and OAuth would add refresh-token storage, rotation and revocation
 * handling. A service account needs none of that and works with personal
 * Gmail calendars as well as Workspace.
 *
 * A calendar shared read-only, or no longer shared, still answers
 * availability: it fails only when a booking is written to it, so a share
 * must be "Make changes to events".
 */

import { randomUUID } from "node:crypto";
import { google, type calendar_v3 } from "googleapis";
import { matchStylist, type Stylist } from "@/lib/salon-config";
import type { BusyBlock } from "../availability";
import { prisma } from "@/lib/prisma";
import { blocksBetween } from "../diary";
import { readAvailability, type DiaryConfig, type LoadBusy } from "./shared";
import type {
  AvailabilityQuery,
  BookingProvider,
  BookingWrite,
  BookingWriteResult,
  TimeSlot,
} from "../types";

const SCOPES = ["https://www.googleapis.com/auth/calendar"];

type GoogleProviderConfig = DiaryConfig;

export function googleCredentialsConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY
  );
}

/** How long to wait for one answer from Google before giving up on it. */
const GOOGLE_TIMEOUT_MS = 10_000;

let cachedClient: calendar_v3.Calendar | null = null;

function calendarClient(): calendar_v3.Calendar {
  if (cachedClient) return cachedClient;

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const rawKey = process.env.GOOGLE_PRIVATE_KEY;
  if (!email || !rawKey) {
    throw new Error(
      "Google Calendar not configured: set GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_PRIVATE_KEY"
    );
  }

  // Env vars cannot carry real newlines, so the PEM is stored with escaped
  // ones and unescaped here. Also tolerate a surrounding pair of quotes,
  // which several hosting dashboards add silently.
  const key = rawKey.replace(/^"|"$/g, "").replace(/\\n/g, "\n");

  const auth = new google.auth.JWT({ email, key, scopes: SCOPES });
  // Bounded: a booking holds its stylist's lock while Google answers.
  cachedClient = google.calendar({ version: "v3", auth, timeout: GOOGLE_TIMEOUT_MS });
  return cachedClient;
}

/** The HTTP status Google answered with, or null when it did not answer. */
function errorStatus(err: unknown): number | null {
  const e = err as { status?: unknown; response?: { status?: unknown } } | null;
  const status = Number(e?.response?.status ?? e?.status);
  return Number.isInteger(status) && status >= 400 ? status : null;
}

function isGone(err: unknown): boolean {
  const status = errorStatus(err);
  return status === 404 || status === 410;
}

// -------------------------------------------------------------------------
// Free/busy
// -------------------------------------------------------------------------

/**
 * Busy blocks for several calendars in ONE request.
 *
 * `freebusy.query` takes up to 50 calendar ids, so a five-stylist salon costs
 * a single call. Listing events per calendar would be five, plus pagination.
 */
async function fetchBusy(
  calendarIds: string[],
  timeMin: Date,
  timeMax: Date
): Promise<Map<string, BusyBlock[]>> {
  const out = new Map<string, BusyBlock[]>();
  if (calendarIds.length === 0) return out;

  const res = await calendarClient().freebusy.query({
    requestBody: {
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      items: calendarIds.map((id) => ({ id })),
    },
  });

  const calendars = res.data.calendars ?? {};
  for (const id of calendarIds) {
    const entry = calendars[id];

    // A calendar we cannot read must NOT look empty — an empty busy list
    // reads as "free all day" and would double-book the stylist. Fail loudly.
    if (!entry || (entry.errors && entry.errors.length > 0)) {
      const reason = entry?.errors?.map((e) => e.reason).join(", ") || "not returned";
      throw new Error(`Google Calendar unreadable for ${id}: ${reason}`);
    }

    out.set(
      id,
      (entry.busy ?? [])
        .filter((b) => b.start && b.end)
        .map((b) => ({
          start: new Date(b.start as string),
          end: new Date(b.end as string),
          calendarId: id,
        }))
    );
  }

  return out;
}

/**
 * Busy time from each stylist's Google calendar, keyed by name in lower
 * case: for "who is free now" (free-now.ts), which reads the day rather than
 * asking for slots. Throws when a calendar cannot be read, as fetchBusy does.
 */
export async function googleBusyByStylist(
  stylists: Stylist[],
  from: Date,
  to: Date
): Promise<Map<string, BusyBlock[]>> {
  const withCalendar = stylists.filter((s) => s.googleCalendarId);
  const busy = await fetchBusy(withCalendar.map((s) => s.googleCalendarId as string), from, to);
  return new Map(withCalendar.map((s) => [s.name.toLowerCase(), busy.get(s.googleCalendarId as string) ?? []]));
}

// -------------------------------------------------------------------------
// Provider
// -------------------------------------------------------------------------

export function createGoogleProvider(
  cfg: GoogleProviderConfig
): BookingProvider {
  /** Busy time from each stylist's calendar, in one free/busy request. */
  const loadBusy: LoadBusy = async (pool, from, to) => {
    const withCalendar = pool.filter((s) => s.googleCalendarId);
    const ids = withCalendar.map((s) => s.googleCalendarId as string);
    if (ids.length === 0) return [];
    const busyByCalendar = await fetchBusy(ids, from, to);
    return withCalendar.map((stylist) => ({
      stylist,
      busy: busyByCalendar.get(stylist.googleCalendarId as string) ?? [],
    }));
  };

  return {
    id: "google",

    capabilities: {
      readAvailability: true,
      createBooking: true,
      perStaffAvailability: true,
      // One freebusy query covers the whole range, so looking a fortnight
      // ahead costs the same call as looking at Thursday.
      forwardSearch: true,
      // Google IS the diary, not a mirror of one. The agent may confirm.
      availabilityIsAdvisory: false,
    },

    getAvailability(q: AvailabilityQuery): Promise<TimeSlot[]> {
      return readAvailability(cfg, q, loadBusy, (from, to) =>
        blocksBetween(prisma, q.organizationId, from, to, cfg.timeZone)
      );
    },

    async createBooking(r: BookingWrite): Promise<BookingWriteResult> {
      const stylist = matchStylist(r.stylistName, cfg.stylists);
      if (!stylist?.googleCalendarId) {
        return {
          ok: false,
          reason: `No calendar configured for stylist "${r.stylistName}"`,
        };
      }

      const start = new Date(r.startsAt);
      const end = new Date(start.getTime() + r.durationMinutes * 60 * 1000);

      // Re-check immediately before writing. Between the agent offering 2pm
      // and the caller saying yes, thirty seconds may pass — and a second
      // caller may be on another line. The window is small; it is not zero.
      //
      // Skipped for a deliberate overbook from the desk: the check exists to
      // stop a caller being promised a chair that has gone, and the person
      // standing at the desk is looking at the clash they are creating.
      if (!r.allowOverlap) {
        try {
          const busy = await fetchBusy([stylist.googleCalendarId], start, end);
          const blocks = busy.get(stylist.googleCalendarId) ?? [];
          const clash = blocks.some((b) => start < b.end && b.start < end);
          if (clash) {
            return {
              ok: false,
              conflict: true,
              reason: "That time was taken while we were talking.",
            };
          }
        } catch (err) {
          // Could not verify, so do not write. Claiming a booking we could
          // not confirm is the worst outcome available here.
          console.error("[GOOGLE] Pre-insert free/busy check failed:", err);
          return {
            ok: false,
            reason: "Could not verify the diary is still free.",
          };
        }
      }

      // Our own id for the event (Google takes letters a-v and digits), so one
      // whose answer never came can still be found and taken off again.
      const eventId = randomUUID().replace(/-/g, "");
      try {
        const res = await calendarClient().events.insert({
          calendarId: stylist.googleCalendarId,
          requestBody: {
            id: eventId,
            summary: `${r.serviceName} — ${r.clientName}`,
            description: [
              `Client: ${r.clientName}`,
              `Phone: ${r.clientPhone}`,
              r.clientEmail ? `Email: ${r.clientEmail}` : null,
              r.notes ? `Notes: ${r.notes}` : null,
              "",
              "Booked by the AI receptionist.",
            ]
              .filter(Boolean)
              .join("\n"),
            start: { dateTime: start.toISOString(), timeZone: cfg.timeZone },
            end: { dateTime: end.toISOString(), timeZone: cfg.timeZone },
            extendedProperties: {
              private: {
                source: "call-assistant",
                ...(r.leadId ? { leadId: r.leadId } : {}),
              },
            },
          },
        });

        const id = res.data.id;
        if (!id) {
          return { ok: false, reason: "Google returned no event id." };
        }

        return {
          ok: true,
          ref: id,
          calendarId: stylist.googleCalendarId,
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
        };
      } catch (err) {
        console.error("[GOOGLE] events.insert failed:", err);
        // No answer is not a no: it may have been written all the same, and
        // would block the time with nobody booked in it.
        if (!errorStatus(err)) {
          await calendarClient()
            .events.delete({ calendarId: stylist.googleCalendarId, eventId })
            .catch((e) => {
              if (!isGone(e)) console.error(`[GOOGLE] Could not check that event ${eventId} was not written:`, e);
            });
        }
        return {
          ok: false,
          reason: err instanceof Error ? err.message : "Calendar write failed.",
        };
      }
    },

    async cancelBooking(
      _organizationId: string,
      ref: string,
      calendarId?: string
    ): Promise<void> {
      if (!calendarId) throw new Error("cancelBooking requires a calendarId");
      await calendarClient().events.delete({ calendarId, eventId: ref });
    },

    async hasBooking(ref: string, calendarId: string): Promise<boolean> {
      try {
        const res = await calendarClient().events.get({ calendarId, eventId: ref });
        // A deleted event can still be read for a while, marked cancelled.
        return res.data.status !== "cancelled";
      } catch (err) {
        if (isGone(err)) return false;
        throw err;
      }
    },
  };
}
