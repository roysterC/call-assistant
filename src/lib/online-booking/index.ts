/**
 * Online booking: the salon's own website (/s/<slug>), and the same booking
 * flow as a link or embed on a website the salon already has
 * (/embed/book/<slug>, public/book.js).
 *
 * Nothing here decides what may be booked. Free times come from the same
 * provider and slot engine as the phone receptionist, and a booking goes
 * through the receptionist's own handleBookAppointment: every rule a phone
 * booking is held to (opening hours, rotas, blocked time, the skin-test wait,
 * the locked diary write that refuses a double booking), the client record,
 * the booking number, the salon's pop-up and the confirmation text. This
 * module only adds what is particular to the web: which services are online,
 * how far ahead, whether clients choose who they see, and saying the outcome
 * to a client rather than to a voice agent.
 */

import { prisma } from "@/lib/prisma";
import { salonPhotos } from "@/lib/photos";
import { publicReviews } from "@/lib/reviews";
import { PAGE_UP, pageIsUp } from "./page-up";
import {
  canCreateBooking,
  canReadAvailability,
  getSalonConfig,
  selectProvider,
  type BookingProvider,
  type SalonConfig,
} from "@/lib/booking";
import { normalisePhone } from "@/lib/phone";
import { resolveBookedService, serviceIsStaffedOn, stylistWorksOn } from "@/lib/salon-config";
import { addCalendarDays, zonedDateString } from "@/lib/business-hours";
import { normaliseCallerName } from "@/lib/caller-name";
import { handleBookAppointment } from "@/lib/receptionist/booking";
import type { DepositDue } from "@/lib/deposits/ask";
import { depositLabel, policyLines, type DepositType } from "@/lib/deposits/rules";
import { buildPublicSalon, pickPublicServices, type PublicSalon } from "./catalogue";
import { groupSlotsByDay, nearestSlots, slotWindow, type DaySlots, type PublicSlot } from "./slots";

export * from "./catalogue";
export * from "./slots";

interface OnlineSalon {
  organizationId: string;
  salon: PublicSalon;
  cfg: SalonConfig;
  provider: BookingProvider;
  /** The diary can show free times and take a booking. */
  takesBookings: boolean;
}

/** Slugs are lower-case letters, digits and hyphens. */
function isSlug(raw: unknown): raw is string {
  return typeof raw === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(raw);
}

/**
 * The salon at /s/<slug>, or null when there is none, it is switched off, or
 * its page is not on. A page with online booking off, or whose diary is not
 * set up yet, still shows; it just cannot be booked (`takesBookings` false),
 * and says to ring.
 */
/**
 * The organisations that have a salon page, as a query: what loadOnlineSalon
 * below checks, for anything that only needs to know (the certificate
 * check, src/app/api/salon-tls). Change the two together.
 */
export function onlineSalonWhere(slug: string) {
  return { slug, enabled: true, settings: PAGE_UP } as const;
}

export async function loadOnlineSalon(
  slug: unknown,
  opts: {
    /** False where nothing is shown (times, a booking, page titles): no photo or review query. */
    photos?: boolean;
    /**
     * For the owner's preview in Settings (src/app/(salon)/site-preview):
     * the page as it would be with the website and booking on, saved or not.
     * Never for a client.
     */
    preview?: boolean;
  } = {},
): Promise<OnlineSalon | null> {
  if (!isSlug(slug)) return null;
  const org = await prisma.organization.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      name: true,
      enabled: true,
      settings: {
        select: {
          businessName: true,
          contactPhone: true,
          onlineBookingEnabled: true,
          websiteEnabled: true,
          siteAbout: true,
          siteAddress: true,
          siteBrandColor: true,
          onlineMaxDaysAhead: true,
          onlineStylistChoice: true,
        },
      },
    },
  });
  const s = org?.settings;
  // The same rule as onlineSalonWhere above.
  if (!org || !s || (!opts.preview && (!org.enabled || !pageIsUp(s)))) return null;

  const [cfg, photos, reviews] = await Promise.all([
    getSalonConfig(org.id),
    // The page shows without photos rather than not at all.
    opts.photos === false
      ? null
      : salonPhotos(org.id).catch((e) => {
          console.error("[SALON PAGE] photos unavailable:", e);
          return null;
        }),
    // And without reviews: the section then reads as none yet.
    opts.photos === false
      ? null
      : publicReviews(org.id).catch((e) => {
          console.error("[SALON PAGE] reviews unavailable:", e);
          return null;
        }),
  ]);
  const provider = selectProvider(cfg);
  const salon = buildPublicSalon({
    slug: org.slug,
    name: s.businessName || org.name,
    about: s.siteAbout,
    address: s.siteAddress,
    phone: s.contactPhone,
    brandColor: s.siteBrandColor,
    timeZone: cfg.timeZone,
    hours: cfg.hours,
    services: cfg.services,
    stylists: cfg.stylists,
    stylistChoice: s.onlineStylistChoice,
    maxDaysAhead: s.onlineMaxDaysAhead,
    staffWord: cfg.staffWord,
    photos,
    reviews,
  });
  // The website is the base plan: it keeps taking bookings even while the
  // salon's plan is paused (src/lib/plan.ts), so its clients can still book.
  return {
    organizationId: org.id,
    salon,
    cfg,
    provider,
    takesBookings:
      (opts.preview || s.onlineBookingEnabled) &&
      canCreateBooking(provider) &&
      canReadAvailability(provider) &&
      salon.services.length > 0,
  };
}

type Visit = Extract<ReturnType<typeof pickPublicServices>, { ok: true }>;

/** Someone on the public list who does everything in the visit, or null for "anyone". */
function chosenStylist(salon: PublicSalon, visit: Visit, raw: unknown): string | null {
  if (!salon.stylistChoice || typeof raw !== "string") return null;
  const n = raw.trim().toLowerCase();
  return visit.stylists.find((s) => s.toLowerCase() === n) ?? null;
}

/**
 * What the client chose (one treatment, or up to four for one visit), and
 * the appointment the diary makes of it. The diary reads the visit by its
 * name ("Gel manicure + Gel pedicure", resolveBookedService), so the name is
 * read back here and must give exactly the treatments chosen: a salon whose
 * names run into each other is told no rather than booked the wrong thing.
 */
function visitOf(online: OnlineSalon, raw: unknown) {
  const visit = pickPublicServices(online.salon, raw);
  if (!visit.ok) return visit;
  const resolved = resolveBookedService(visit.name, online.cfg.services);
  const want = visit.services.map((s) => s.name.toLowerCase()).sort().join("\n");
  const got = resolved.ok ? resolved.service.parts.map((s) => s.name.toLowerCase()).sort().join("\n") : "";
  if (!resolved.ok || got !== want) {
    return { ok: false as const, code: "together" as const, error: "Those can't be booked together online. Please book them separately." };
  }
  return { ...visit, diary: resolved.service };
}

type AvailabilityResult =
  | { ok: true; days: DaySlots[]; from: string; next: string | null; lastDate: string }
  | { ok: false; status: number; error: string };

/**
 * A week of free times for `service` from `from`. A new client's colour is
 * only offered times after the skin-test wait, exactly as by phone.
 */
export async function onlineAvailability(
  online: OnlineSalon,
  q: { service: unknown; stylist?: unknown; from?: unknown; newClient?: boolean },
  now: Date = new Date()
): Promise<AvailabilityResult> {
  if (!online.takesBookings || !canReadAvailability(online.provider)) {
    return { ok: false, status: 409, error: "Online booking is not open just now." };
  }
  const visit = visitOf(online, q.service);
  if (!visit.ok) return { ok: false, status: visit.code === "together" ? 409 : 404, error: visit.error };

  const window = slotWindow(
    typeof q.from === "string" ? q.from : null,
    online.salon.maxDaysAhead,
    online.salon.timeZone,
    now
  );
  if (!window) return { ok: true, days: [], from: "", next: null, lastDate: "" };

  const stylist = chosenStylist(online.salon, visit, q.stylist);
  const slots = await online.provider.getAvailability({
    organizationId: online.organizationId,
    date: window.from,
    serviceName: visit.name,
    stylistName: stylist ?? undefined,
    clientType: visit.requiresPatchTest ? (q.newClient ? "new" : "returning") : "unknown",
    searchDays: window.days,
    maxDaysWithSlots: window.days,
  });

  // The window stops at the last day the salon takes online bookings for,
  // so the engine is never asked past it.
  // A day nobody who does it works is "off", not "full": it'll be the same
  // next week, so a client shouldn't keep trying it.
  // For several treatments, someone who does them all.
  const rostered = online.cfg.stylists.find((s) => s.name === stylist);
  const staffed = (weekday: number) =>
    rostered ? stylistWorksOn(rostered, weekday) : serviceIsStaffedOn(visit.diary, online.cfg.stylists, weekday);
  const days = groupSlotsByDay(slots, window, online.salon.timeZone, online.salon.hours, staffed);
  const nextFrom = addCalendarDays(window.from, window.days);
  const next = nextFrom <= window.lastDate ? nextFrom : null;
  return { ok: true, days, from: window.from, next, lastDate: window.lastDate };
}

interface OnlineBookingRequest {
  /** One treatment's name, or a list of up to MAX_PER_VISIT for one visit. */
  service: unknown;
  /** ISO instant of the slot chosen. */
  start: unknown;
  stylist?: unknown;
  name: unknown;
  phone: unknown;
  /** For colour: a new client to the salon. */
  newClient?: unknown;
  notes?: unknown;
  /** The deposit, in pence, they were shown and agreed to pay. */
  acceptDeposit?: unknown;
}

/** A deposit to pay before the booking stands (src/lib/deposits). */
export interface DepositToPay {
  /** "deposit" to pay, or "card" to save. */
  kind: string;
  amountMinor: number;
  /** The time is held until then. */
  expiresAt: string;
  token: string;
  /** Our page for it, which always works, and Stripe's own. */
  payUrl: string;
  checkoutUrl: string;
}

type OnlineBookingResult =
  | {
      ok: true;
      bookingNumber: number | null;
      start: string;
      service: string;
      stylist: string;
      name: string;
      textSent: boolean;
      skinTest: boolean;
      /** Set: held, not booked, until this is paid. */
      deposit?: DepositToPay;
    }
  | {
      ok: false;
      status: number;
      /** What went wrong, for the page to choose what to show. */
      code: "closed" | "service" | "name" | "phone" | "time" | "taken" | "too_soon" | "deposit" | "failed";
      error: string;
      /** For "deposit": what is asked for, and on what terms. Sent again with acceptDeposit, it is booked. */
      deposit?: { kind: DepositType; amountMinor: number; policy: string[] };
      /** For "taken" and "too_soon": the nearest times still free. */
      alternatives?: PublicSlot[];
    };

const NOTES_MAX = 500;

/** Book a slot chosen online, into the salon's diary. */
export async function bookOnline(
  online: OnlineSalon,
  req: OnlineBookingRequest,
  now: Date = new Date()
): Promise<OnlineBookingResult> {
  const call = online.salon.phone ? ` Please ring the salon on ${online.salon.phone}.` : "";
  if (!online.takesBookings) {
    return { ok: false, status: 409, code: "closed", error: `Online booking is not open just now.${call}` };
  }
  const visit = visitOf(online, req.service);
  if (!visit.ok) return { ok: false, status: 400, code: "service", error: visit.error };

  const name = normaliseCallerName(typeof req.name === "string" ? req.name : "");
  if (!name.ok) return { ok: false, status: 400, code: "name", error: "Please enter your name." };
  const phone = normalisePhone(typeof req.phone === "string" ? req.phone : "");
  if (!phone.ok) {
    return { ok: false, status: 400, code: "phone", error: "That mobile number does not look right." };
  }

  const start = typeof req.start === "string" ? new Date(req.start) : null;
  if (!start || Number.isNaN(start.getTime()) || start.getTime() < now.getTime()) {
    return { ok: false, status: 400, code: "time", error: "Please choose a time." };
  }
  const window = slotWindow(null, online.salon.maxDaysAhead, online.salon.timeZone, now);
  if (!window || zonedDateString(start, online.salon.timeZone) > window.lastDate) {
    return { ok: false, status: 400, code: "time", error: "That is further ahead than you can book online." };
  }

  const newClient = visit.requiresPatchTest && req.newClient === true;
  const notes = typeof req.notes === "string" ? req.notes.trim().slice(0, NOTES_MAX) : "";
  const stylist = chosenStylist(online.salon, visit, req.stylist);

  const result = (await handleBookAppointment(
    online.organizationId,
    {
      time: start.toISOString(),
      service: visit.name,
      stylist: stylist ?? undefined,
      customerPhone: phone.e164,
      customerName: name.name,
      ...(visit.requiresPatchTest ? { clientType: newClient ? "new" : "returning" } : {}),
      notes: notes || undefined,
    },
    { source: "website", deposit: { by: "page", acceptedMinor: typeof req.acceptDeposit === "number" ? req.acceptDeposit : null } }
  )) as Record<string, unknown>;

  if (result.success === true) {
    return {
      ok: true,
      bookingNumber: (result.bookingNumber as number | null) ?? null,
      start: start.toISOString(),
      service: String(result.service ?? visit.name),
      stylist: String(result.stylist ?? stylist ?? ""),
      name: name.name,
      textSent: result.textSent === true,
      skinTest: result.patchTestRequired === true,
      ...(result.depositPending ? { deposit: result.depositPending as DepositToPay } : {}),
    };
  }
  if (result.depositNeeded) {
    const { amountMinor, terms } = result.depositNeeded as DepositDue;
    return {
      ok: false,
      status: 402,
      code: "deposit",
      // Only ever read on a page open since before the salon took deposits.
      error: `This booking needs a ${terms.kind === "card" ? "card saved" : depositLabel(amountMinor)}. Please refresh the page and choose your time again.`,
      deposit: { kind: terms.kind, amountMinor, policy: [...policyLines(terms, start, now, amountMinor), ...(terms.policyText ? [terms.policyText] : [])] },
    };
  }

  return explainRefusal(online, visit, stylist, start, newClient, result, call, now);
}

/** A refusal from handleBookAppointment, said to the client. */
async function explainRefusal(
  online: OnlineSalon,
  visit: Visit,
  stylist: string | null,
  start: Date,
  newClient: boolean,
  r: Record<string, unknown>,
  call: string,
  now: Date
): Promise<OnlineBookingResult> {
  if (r.badPhone) {
    return { ok: false, status: 400, code: "phone", error: "That mobile number does not look right." };
  }
  if (r.missingName) return { ok: false, status: 400, code: "name", error: "Please enter your name." };

  // The diary itself failed, after the checks passed: the receptionist has
  // filed a callback, so the salon will ring. Not a time to offer another.
  if (r.conflict === false) {
    return {
      ok: false,
      status: 502,
      code: "failed",
      error: `Sorry, we could not confirm that booking. The salon will be in touch to sort it out.${call}`,
    };
  }

  const taken = r.conflict === true || r.notAvailable === true;
  const tooSoon = r.tooSoon === true;
  if (taken || tooSoon) {
    const alternatives = await alternativesNear(online, visit, stylist, start, newClient, now).catch(() => []);
    return tooSoon && r.patchTestRequired
      ? {
          ok: false,
          status: 409,
          code: "too_soon",
          error:
            "New colour clients need a skin test at least 48 hours before, so that time is too soon. Please choose a later one.",
          alternatives,
        }
      : {
          ok: false,
          status: 409,
          code: "taken",
          error: "Sorry, that time has just gone.",
          alternatives,
        };
  }

  console.warn("[ONLINE BOOKING] Refused:", r.message);
  return {
    ok: false,
    status: 409,
    code: "failed",
    error: `Sorry, that could not be booked online.${call}`,
  };
}

/** The free times nearest a time that has gone, from that day on. */
async function alternativesNear(
  online: OnlineSalon,
  visit: Visit,
  stylist: string | null,
  start: Date,
  newClient: boolean,
  now: Date
): Promise<PublicSlot[]> {
  const day = zonedDateString(start, online.salon.timeZone);
  // The same clock as the booking it stands in for, or a test (or a request
  // that crosses midnight) asks about one day and is answered about another.
  const res = await onlineAvailability(online, { service: visit.services.map((s) => s.name), stylist, from: day, newClient }, now);
  return res.ok ? nearestSlots(res.days, start.toISOString()) : [];
}
