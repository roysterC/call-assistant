/**
 * Booking by voice: what the person at the desk asked for, as a card on the
 * screen, and nothing in the diary until they say yes.
 *
 * Everything the assistant can do ends here as a draft: a booking, a move, a
 * cancellation or a change to a client's details, checked against the same
 * rules as the phone or the client's page and shown to the person who asked
 * for it. Only `commitDraft` writes, and only the route
 * calls it, after a plain "yes" or a tap on Save. The model has no way to
 * reach it.
 *
 * Rules, as the proposal set them: the diary is checked live, services take
 * their proper length, stylists only do what they do and only on the days
 * they work, a new client's colour waits for the 48-hour skin test, and a
 * booking never lands on another or in blocked time. Where the desk differs
 * from the phone it is because the person is standing in the salon: a
 * walk-in can be booked for now, any clock time will do, and staff can say a
 * skin test has been done.
 */

import { depositOnCancel, ifCancelled, type DepositFate } from "@/lib/deposits/after";
import { spendCredit } from "@/lib/deposits/credit";
import { movedUnpaid } from "@/lib/deposits/payments";
import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import {
  canCreateBooking,
  earliestBookableStart,
  getBookingProvider,
  getSalonConfig,
  type SalonConfig,
} from "@/lib/booking";
import { bookAppointment, moveAppointment } from "@/lib/booking/diary";
import type { BookingProvider } from "@/lib/booking/types";
import {
  describeAppointmentWhen,
  parseDateOnly,
  parseSpokenTimeOn,
  resolveSpokenDate,
  resolveSpokenPastDate,
  zonedDateString,
  zonedParts,
  zonedWallTimeToUtc,
} from "@/lib/business-hours";
import { clientForBooking, textRecipient } from "@/lib/client-link";
import {
  cancellationBody,
  confirmationBody,
  rescheduleBody,
  sendSms,
  type AppointmentMessageInput,
} from "@/lib/sms";
import { smsSize, toGsm } from "@/lib/sms-encoding";
import { namesMatch, splitName } from "@/lib/client-name";
import { checkClientEmail, checkClientPhone } from "@/lib/client-details";
import { normalisePhone, speakablePhone } from "@/lib/phone";
import { matchStylist, resolveBookedService, servicesLike, type SalonService, type Stylist } from "@/lib/salon-config";
import type { TenantContext } from "@/lib/tenant";
import { colourStatus, moveClientType, staffSlotProblem, stylistServiceProblem } from "@/lib/booking/rules";
import { parsePatchTestDate, spokenPatchTest } from "@/lib/patch-test";

/** Who is asking, as far as drafting cares. */
export type Asker = Pick<TenantContext, "organizationId" | "role">;

interface DraftBase {
  id: string;
  /** Who it is for, as the card shows it. */
  clientName: string;
}

/** A text to go to the client once the change is saved. */
interface TextPlan {
  to: string;
  /** Whom it greets: the client, or the parent a child is reached through. */
  greet: string | null;
  /** Set when it goes to someone else's phone about this client. */
  forName: string | null;
}

interface DiaryDraft extends DraftBase {
  service: string;
  stylist: string;
  startsAt: string;
  endsAt: string;
  /** Text the client about it once saved; null for no text. */
  text: TextPlan | null;
}

interface BookDraft extends DiaryDraft {
  kind: "book";
  leadId: string | null;
  /** For a client not yet on the books. */
  newClient: { name: string; phone: string | null } | null;
  durationMinutes: number;
  clientType: "new" | "returning";
  patchTestRequired: boolean;
  notes: string | null;
}

interface MoveDraft extends DiaryDraft {
  kind: "move";
  appointmentId: string;
  from: { startsAt: string; stylist: string };
  durationMinutes: number;
}

interface CancelDraft extends DiaryDraft {
  kind: "cancel";
  appointmentId: string;
  /** What becomes of a deposit already paid. */
  deposit?: DepositFate | null;
}

/** A line added to a client's notes. */
interface NoteDraft extends DraftBase {
  kind: "note";
  leadId: string;
  note: string;
}

/** A text to a client, word for word as the card shows it. */
interface TextDraft extends DraftBase {
  kind: "text";
  leadId: string;
  to: string;
  /** Already in plain characters (sms-encoding.ts), so it is exactly what goes. */
  body: string;
  /** What it will be billed as; the card says so when it is more than one. */
  segments: number;
}

/** What can change about a client by voice; the rest is for their page. */
type DetailField = "name" | "phone" | "email" | "patchTest";

/** A change to a client's details, old beside new as the card shows them. */
export interface DetailsDraft extends DraftBase {
  kind: "details";
  leadId: string;
  changes: {
    field: DetailField;
    /** As the card and the assistant show it ("07700 900123", "6 October 2026"). */
    from: string | null;
    to: string;
    /** As it is stored: +44 form, lower-cased email, "YYYY-MM-DD". */
    value: string;
  }[];
}

export type Draft = BookDraft | MoveDraft | CancelDraft | NoteDraft | TextDraft | DetailsDraft;

export type Proposal = { ok: true; draft: Draft } | { ok: false; message: string; [k: string]: unknown };

/** Booking into the last few minutes is fine (the client is in the chair); earlier is a mistake. */
const PAST_GRACE_MS = 15 * 60_000;

// --- Finding things ------------------------------------------------------------------

/** Spoken digits. A Map, so a word like "constructor" is never mistaken for one. */
const DIGIT_WORDS = new Map<string, string>(Object.entries({
  zero: "0", oh: "0", o: "0", nought: "0", one: "1", two: "2", three: "3", four: "4",
  five: "5", six: "6", seven: "7", eight: "8", nine: "9",
}));

/**
 * A phone number as said or typed, in digits: "07700 900123", "+44 7700…",
 * "oh seven seven double oh nine", "ending 123". Only for text that is the
 * number: a name is never read here (find_client and propose_booking take
 * the name and the number apart). Null with fewer than three digits.
 */
export function phoneDigits(said: string | null | undefined): string | null {
  if (!said) return null;
  const words = said.toLowerCase().split(/[\s,.-]+/).map((w) => w.replace(/[^a-z0-9]/g, "")).filter(Boolean);
  const numeric = (w: string | undefined) =>
    w !== undefined && (/\d/.test(w) || DIGIT_WORDS.has(w) || w === "double" || w === "triple");
  let digits = "";
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if ((w === "double" || w === "triple") && i + 1 < words.length) {
      const n = words[i + 1];
      const d = DIGIT_WORDS.get(n) ?? (/^\d$/.test(n) ? n : undefined);
      if (d) {
        digits += d.repeat(w === "double" ? 2 : 3);
        i++;
        continue;
      }
    }
    if (/\d/.test(w)) digits += w.replace(/\D/g, "");
    // A digit word counts beside other digits only: "the one ending 123" is 123.
    else if (DIGIT_WORDS.has(w) && (numeric(words[i - 1]) || numeric(words[i + 1]))) digits += DIGIT_WORDS.get(w);
  }
  return digits.length >= 3 ? digits : null;
}

/** Words that only lead into a number: "ending", "the one ending in". */
const NUMBER_LEAD_INS = new Set(["the", "one", "ending", "ends", "in", "on", "number", "phone", "mobile", "whos", "who"]);

/**
 * Whether text is a number and nothing else (digits, spoken digits,
 * "ending…"), so it is looked up as a number even if given as a name.
 */
export function isNumberText(text: string | null | undefined): boolean {
  if (!phoneDigits(text)) return false;
  return (text ?? "")
    .toLowerCase()
    .split(/[\s,.-]+/)
    .map((w) => w.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean)
    .every((w) => /^\d+$/.test(w) || DIGIT_WORDS.has(w) || w === "double" || w === "triple" || NUMBER_LEAD_INS.has(w));
}

/**
 * A number as a search: the whole number matched on its last nine digits,
 * so 07700… and +447700… are the same client; three to five digits, the
 * number's ending.
 */
export function phoneSearch(said: string | null | undefined): { endsWith: string } | null {
  const digits = phoneDigits(said);
  return digits ? { endsWith: digits.slice(-9) } : null;
}

/** Curly apostrophes as straight ones, as names are stored ("O’Brien"). */
const straightQuotes = (s: string) => s.replace(/[’‘]/g, "'");

/** A name's words for comparing: no accents, apostrophes or hyphens, lower case (as namesMatch). */
function plainWords(name: string | null | undefined): string[] {
  return (name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’‘'-]/g, "")
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/**
 * Whether a name said fits a client: the same name (namesMatch), or a
 * single word that is one of theirs ("Jones", or "Mrs Jones", for Sarah
 * Jones).
 */
function nameAgrees(clientName: string | null, said: string): boolean {
  if (namesMatch(clientName, said)) return true;
  const titles = new Set(["mr", "mrs", "ms", "miss", "mx", "dr"]);
  const saidWords = plainWords(said).filter((w) => !titles.has(w));
  return saidWords.length === 1 && plainWords(clientName).includes(saidWords[0]);
}

interface FoundClient {
  clientId: string;
  name: string;
  phoneEnding: string | null;
  reachedThrough: string | null;
  lastVisit: string | null;
  patchTest: string | null;
  /** The number looked up is theirs, or reaches them through someone. */
  onThatNumber: boolean;
  /** Certain enough to go ahead without asking (findClients). */
  exactMatch: boolean;
}

/**
 * Clients matching a name, a phone number, or both, best first: up to five,
 * plus everyone on the number, who is never left out. The name comes
 * through speech recognition, so each word is matched on its own and a near
 * miss on one ("Jon" for "John") still finds the other; a number said with
 * a name also finds the name, so one misheard digit doesn't lose the client.
 *
 * exactMatch is the assistant's licence to go ahead without asking: with a
 * name alone, the whole name matched; with a number, the whole number is
 * this client's own and nobody else's (a child booked through a parent's
 * number shares it, so then it asks), and any name said with it fits them.
 */
export async function findClients(
  organizationId: string,
  lookup: { name?: string | null; phone?: string | null }
): Promise<FoundClient[]> {
  // Curly apostrophes as straight ones, as names are stored ("O’Brien").
  let name = straightQuotes(lookup.name ?? "").trim();
  let phoneSaid = lookup.phone ?? null;
  // A number given as the name, with no number apart: looked up as a number.
  if (!phoneSaid && isNumberText(name)) [phoneSaid, name] = [name, ""];
  const byPhone = phoneSearch(phoneSaid);
  const words = name
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}' -]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 4);
  if (words.length === 0 && !byPhone) return [];
  const select = {
    id: true,
    name: true,
    phone: true,
    patchTestAt: true,
    contactLead: { select: { name: true, phone: true } },
    appointments: {
      where: { status: { in: ["booked" as const, "completed" as const] } },
      select: { startsAt: true, status: true },
      orderBy: { startsAt: "desc" as const },
      take: 1,
    },
  };
  // The number and the name as two lookups: a common name can't crowd out
  // the number's owner, and everyone on the number is counted.
  const [byNumber, byName] = await Promise.all([
    byPhone
      ? prisma.lead.findMany({
          where: { organizationId, anonymisedAt: null, OR: [{ phone: byPhone }, { contactLead: { phone: byPhone } }] },
          select,
          take: 25,
        })
      : [],
    words.length
      ? prisma.lead.findMany({
          where: {
            organizationId,
            anonymisedAt: null,
            OR: words.map((w) => ({ name: { contains: w, mode: "insensitive" as const } })),
          },
          select,
          // Wide enough that a short word ("Jo", "An") in many names can't
          // push the client out before the ranking below.
          take: 200,
        })
      : [],
  ]);
  type Row = (typeof byNumber)[number];
  const onNumber = byNumber.filter((r) => r.name);
  const wholeNumber = Boolean(byPhone && byPhone.endsWith.length >= 9);
  const ownNumber = (r: Row) => Boolean(byPhone && r.phone?.endsWith(byPhone.endsWith));
  const score = (r: Row) => {
    if (namesMatch(r.name, name)) return 100;
    const have = (r.name ?? "").toLowerCase();
    return words.filter((w) => have.includes(w)).length;
  };
  const show = (r: Row): FoundClient => {
    const phone = r.phone ?? r.contactLead?.phone ?? null;
    const numberIsTheirs = wholeNumber && ownNumber(r) && onNumber.length === 1;
    return {
      clientId: r.id,
      name: r.name!,
      phoneEnding: phone ? phone.slice(-3) : null,
      reachedThrough: r.contactLead?.name ?? null,
      lastVisit: r.appointments[0]?.startsAt.toISOString().slice(0, 10) ?? null,
      patchTest: r.patchTestAt ? spokenPatchTest(r.patchTestAt) : null,
      onThatNumber: onNumber.some((n) => n.id === r.id),
      exactMatch: byPhone ? numberIsTheirs && (!name || nameAgrees(r.name, name)) : namesMatch(r.name, name),
    };
  };
  // Everyone on the number first (the owner ahead of those reached through
  // them), then the best of the names to make five.
  const numberFirst = [...onNumber].sort((a, b) => Number(ownNumber(b)) - Number(ownNumber(a)) || score(b) - score(a));
  // Names that match in full always get in, however many share the number:
  // a misheard digit must not lose the client whose name was said.
  const others = byName
    .filter((r) => r.name && !onNumber.some((n) => n.id === r.id))
    .sort((a, b) => score(b) - score(a));
  const fullNames = others.filter((r) => namesMatch(r.name, name)).slice(0, 3);
  const rest = others.filter((r) => !fullNames.includes(r)).slice(0, Math.max(0, 5 - numberFirst.length - fullNames.length));
  return [...numberFirst, ...fullNames, ...rest].map(show);
}

/** A client's upcoming bookings, for moving or cancelling one. */
export async function upcomingBookings(asker: Asker, clientId: string, cfg?: SalonConfig) {
  const salon = cfg ?? (await getSalonConfig(asker.organizationId));
  const rows = await prisma.appointment.findMany({
    where: {
      organizationId: asker.organizationId,
      leadId: clientId,
      status: "booked",
      startsAt: { gte: new Date(Date.now() - PAST_GRACE_MS) },
    },
    orderBy: { startsAt: "asc" },
    take: 8,
  });
  return rows.map((a) => ({
    appointmentId: a.id,
    bookingNumber: a.bookingNumber,
    when: spokenWhen(a.startsAt, salon.timeZone),
    service: a.serviceText,
    stylist: a.stylistName,
  }));
}

// --- Checking a slot -------------------------------------------------------------------

/** The day and time said, as an instant in the salon's clock; or why not. */
function resolveWhen(
  cfg: SalonConfig,
  date: string | undefined,
  time: string | undefined,
  defaultDate?: string
): { ok: true; at: Date } | { ok: false; message: string } {
  const day = date ? resolveSpokenDate(date, cfg.timeZone) : defaultDate ?? null;
  if (!day) return { ok: false, message: `Which day? "${date ?? ""}" is not a day I can place.` };
  const clock = parseSpokenTimeOn(time, cfg.hours, day);
  if (!clock) return { ok: false, message: `What time? "${time ?? ""}" is not a time I can read.` };
  const d = parseDateOnly(day);
  const [h, m] = clock.split(":").map(Number);
  return { ok: true, at: zonedWallTimeToUtc(d.year, d.month, d.day, h, m, cfg.timeZone) };
}


/**
 * The first stylist, in team order, who does the service and is free then;
 * or, when nobody is, the reason, if it is the same for everyone who does it
 * ("The salon is closed then" says more than "nobody is free").
 */
async function anyFreeStylist(
  asker: Asker,
  provider: BookingProvider,
  cfg: SalonConfig,
  startsAt: Date,
  service: SalonService
): Promise<{ stylist: Stylist } | { reason: string }> {
  const reasons = new Set<string>();
  for (const s of cfg.stylists) {
    if (s.bookable === false) continue;
    if (stylistServiceProblem(s.name, service, cfg.stylists)) continue;
    const why = await staffSlotProblem(provider, asker.organizationId, cfg, startsAt, service, s);
    if (!why) return { stylist: s };
    if (!/already has/.test(why)) reasons.add(why.replace(new RegExp(`^${s.name}\\b`), "Everyone"));
  }
  return {
    reason:
      reasons.size === 1 && ![...reasons][0].startsWith("Everyone")
        ? [...reasons][0]
        : `Nobody who does ${service.name.toLowerCase()} is free then.`,
  };
}

// --- Drafting ----------------------------------------------------------------------------

interface BookingRequest {
  clientId?: string;
  clientName?: string;
  clientPhone?: string;
  service?: string;
  stylist?: string;
  date?: string;
  time?: string;
  /** Staff saying the client has had their skin test. */
  skinTestDone?: boolean;
  notes?: string;
  /** Text the client a confirmation once it is saved. */
  textClient?: boolean;
}

/**
 * A service that did not resolve, said to staff: which ones it could be
 * ("blow dry": short, medium or long hair), or that it is not on the list.
 */
function unresolvedService(
  spoken: string | undefined,
  matched: SalonService[],
  unmatched: string[],
  services: SalonService[]
): string {
  const vague = unmatched.join(" ").trim() || (spoken ?? "").trim();
  const options = servicesLike(vague, services);
  const have = matched.length ? `I have ${matched.map((s) => s.name).join(" and ")}. ` : "";
  if (options.length > 1) return `${have}"${vague}" could be ${options.map((s) => s.name).join(", ")}. Ask which.`;
  if (options.length === 1) return `${have}"${vague}" is probably ${options[0].name}. Check that.`;
  return `${have}"${vague}" is not on the service list.`;
}

export async function proposeBooking(asker: Asker, req: BookingRequest): Promise<Proposal> {
  const cfg = await getSalonConfig(asker.organizationId);
  const provider = await getBookingProvider(asker.organizationId);
  if (!canCreateBooking(provider)) return { ok: false, message: "This diary is not set up to take bookings yet." };

  // Who it is for.
  let leadId: string | null = null;
  let clientName: string;
  let newClient: BookDraft["newClient"] = null;
  if (req.clientId) {
    const lead = await prisma.lead.findFirst({ where: { id: req.clientId, organizationId: asker.organizationId } });
    if (!lead) return { ok: false, message: "That client was not found. Look them up again." };
    leadId = lead.id;
    clientName = lead.name ?? "Client";
  } else {
    const name = straightQuotes(req.clientName?.trim() ?? "");
    const phone = req.clientPhone?.trim() ?? "";
    // A number given as the name, with no name: looked up as a number.
    const lookup = isNumberText(name) && !phone ? { name: "", phone: name } : { name, phone };
    if (/\d{3}/.test(lookup.name) || phoneDigits(lookup.name)) {
      return { ok: false, message: "Give the client's name and their number separately (clientName and clientPhone)." };
    }
    if (!lookup.name && !lookup.phone) return { ok: false, message: "Who is the booking for?" };
    const found = await findClients(asker.organizationId, lookup);
    const exact = found.filter((c) => c.exactMatch);
    const onIt = found.filter((c) => c.onThatNumber);
    const digits = phoneDigits(lookup.phone);
    if (exact.length === 1) {
      leadId = exact[0].clientId;
      clientName = exact[0].name;
    } else if (exact.length > 1) {
      return { ok: false, message: "More than one client has that name. Ask which one.", candidates: exact };
    } else if (onIt.length) {
      // On the number, but not certainly them: shared (a parent and a child),
      // or the name said doesn't fit.
      return { ok: false, message: "Not sure which client that is. Ask which one.", candidates: onIt };
    } else if (digits && digits.length < 10) {
      // An ending nobody has: a misheard digit, not a new client.
      const byName = found.filter((c) => nameAgrees(c.name, lookup.name));
      return {
        ok: false,
        message: byName.length
          ? "No client's number ends in that. Ask if it's one of these."
          : "No client's number ends in that. Check the number or ask for their name.",
        ...(byName.length ? { candidates: byName } : {}),
      };
    } else if (!lookup.name) {
      return { ok: false, message: "No client has that number. Ask for their name." };
    } else if (digits && found.some((c) => nameAgrees(c.name, lookup.name))) {
      // Someone by that name, on another number: them with a new number, or
      // someone new? Asked, not guessed.
      return {
        ok: false,
        message: "That number isn't on the books. Ask if it's one of these with a new number, or a new client.",
        candidates: found.filter((c) => nameAgrees(c.name, lookup.name)),
      };
    } else {
      let e164: string | null = null;
      if (lookup.phone) {
        // As written when it has digits (a + keeps an overseas number), else the spoken digits.
        const parsed = normalisePhone(/\d/.test(lookup.phone) ? lookup.phone : (digits ?? lookup.phone));
        if (!parsed.ok) return { ok: false, message: `That number does not look right: ${parsed.reason}` };
        e164 = parsed.e164;
      }
      newClient = { name: lookup.name, phone: e164 };
      clientName = lookup.name;
    }
  }

  // What, when, with whom.
  const svc = resolveBookedService(req.service, cfg.services);
  if (!svc.ok) {
    return {
      ok: false,
      message: unresolvedService(req.service, svc.matched, svc.unmatched, cfg.services),
      services: cfg.services.map((s) => s.name),
    };
  }
  const service = svc.service;
  const when = resolveWhen(cfg, req.date, req.time);
  if (!when.ok) return when;
  const startsAt = when.at;

  // New or returning from their visits; a patch test on their record, or
  // staff saying they have had one, counts as having had one. The same rule
  // as a phone booking (booking/rules.ts).
  const { clientType: knownType, needsSkinTest: needsTest } = await colourStatus(
    asker.organizationId,
    service,
    { leadId },
    { skinTestDone: req.skinTestDone }
  );
  const clientType = knownType === "returning" ? "returning" : "new";
  if (needsTest) {
    const floor = earliestBookableStart(service, "new", new Date(), 0, undefined, { hours: cfg.hours, timeZone: cfg.timeZone });
    if (startsAt < floor.at) {
      return {
        ok: false,
        message:
          `${clientName} has no visits on record, so ${service.name.toLowerCase()} needs a skin test 48 hours ` +
          `before; the earliest is ${spokenWhen(floor.at, cfg.timeZone)}. If they have had one, say so.`,
      };
    }
  }

  let stylist: Stylist | null;
  if (req.stylist?.trim()) {
    stylist = matchStylist(req.stylist, cfg.stylists);
    if (!stylist) {
      return { ok: false, message: `"${req.stylist}" is not on the team: ${cfg.stylists.map((s) => s.name).join(", ")}.` };
    }
    const why = await staffSlotProblem(provider, asker.organizationId, cfg, startsAt, service, stylist);
    if (why) return { ok: false, message: why };
  } else {
    const free = await anyFreeStylist(asker, provider, cfg, startsAt, service);
    if ("reason" in free) return { ok: false, message: free.reason };
    stylist = free.stylist;
  }

  let text: TextPlan | null = null;
  if (req.textClient) {
    const plan = leadId
      ? await textPlanFor(leadId)
      : newClient?.phone
        ? { ok: true as const, plan: { to: newClient.phone, greet: clientName, forName: null } }
        : { ok: false as const, message: `There is no number for ${clientName}, so they cannot be texted.` };
    if (!plan.ok) return { ok: false, message: `${plan.message} Book it without a text?` };
    text = plan.plan;
  }

  const endsAt = new Date(startsAt.getTime() + service.durationMinutes * 60_000);
  return {
    ok: true,
    draft: {
      id: randomUUID(),
      kind: "book",
      text,
      leadId,
      newClient,
      clientName,
      service: service.name,
      durationMinutes: service.durationMinutes,
      stylist: stylist.name,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      clientType,
      patchTestRequired: needsTest,
      notes: req.notes?.trim() || null,
    },
  };
}

/**
 * A number as the card shows it: a mobile grouped as people write one, any
 * other number left as it is, since landlines group by area code.
 */
function shownPhone(e164: string): string {
  const r = normalisePhone(e164);
  if (!r.ok) return e164;
  return r.isMobile ? speakablePhone(e164) : r.national;
}

/** An upcoming booking this person may change, or why not. */
async function changeable(asker: Asker, appointmentId: string | undefined) {
  if (!appointmentId) return { ok: false as const, message: "Which booking? Look the client's bookings up first." };
  const appt = await prisma.appointment.findFirst({
    where: { id: appointmentId, organizationId: asker.organizationId },
    include: { lead: { select: { id: true, name: true, phone: true, email: true } } },
  });
  if (!appt) return { ok: false as const, message: "That booking was not found." };
  if (appt.status !== "booked") return { ok: false as const, message: `That booking is ${appt.status}, so it cannot be changed.` };
  return { ok: true as const, appt };
}

export async function proposeMove(
  asker: Asker,
  req: { appointmentId?: string; date?: string; time?: string; stylist?: string; textClient?: boolean }
): Promise<Proposal> {
  const found = await changeable(asker, req.appointmentId);
  if (!found.ok) return found;
  const { appt } = found;
  const cfg = await getSalonConfig(asker.organizationId);
  const svc = resolveBookedService(appt.serviceText, cfg.services);
  const service: SalonService = svc.ok
    ? svc.service
    : { name: appt.serviceText, durationMinutes: appt.durationMinutes, requiresPatchTest: false, priceMinor: null };

  // "Move it to half two" keeps the day; "move it to Friday" keeps the time.
  const sameDay = zonedDateString(appt.startsAt, cfg.timeZone);
  const sameTime = spokenClock(appt.startsAt, cfg.timeZone);
  const when = resolveWhen(cfg, req.date, req.time ?? sameTime, sameDay);
  if (!when.ok) return when;

  const stylist = matchStylist(req.stylist ?? appt.stylistName, cfg.stylists);
  if (!stylist) return { ok: false, message: `"${req.stylist}" is not on the team.` };
  const provider = await getBookingProvider(asker.organizationId);
  const why = await staffSlotProblem(
    provider,
    asker.organizationId,
    cfg,
    when.at,
    { ...service, durationMinutes: appt.durationMinutes },
    stylist,
    appt.id
  );
  if (why) return { ok: false, message: why };
  // Still waiting on its skin test, unless one has been recorded since: the
  // same rule as a move by phone (booking/rules.ts).
  if ((await moveClientType({ patchTestRequired: appt.patchTestRequired, leadId: appt.leadId })) === "new") {
    const floor = earliestBookableStart(service, "new", new Date(), 0, undefined, { hours: cfg.hours, timeZone: cfg.timeZone });
    if (when.at < floor.at) {
      return { ok: false, message: `This colour is waiting on a skin test, so it cannot move before ${spokenWhen(floor.at, cfg.timeZone)}.` };
    }
  }

  const text = req.textClient ? await textPlanFor(appt.leadId) : null;
  if (text && !text.ok) return { ok: false, message: `${text.message} Move it without a text?` };
  return {
    ok: true,
    draft: {
      id: randomUUID(),
      kind: "move",
      text: text?.plan ?? null,
      appointmentId: appt.id,
      clientName: appt.lead.name ?? "Client",
      service: appt.serviceText,
      stylist: stylist.name,
      startsAt: when.at.toISOString(),
      endsAt: new Date(when.at.getTime() + appt.durationMinutes * 60_000).toISOString(),
      durationMinutes: appt.durationMinutes,
      from: { startsAt: appt.startsAt.toISOString(), stylist: appt.stylistName },
    },
  };
}

export async function proposeCancel(
  asker: Asker,
  req: { appointmentId?: string; textClient?: boolean }
): Promise<Proposal> {
  const found = await changeable(asker, req.appointmentId);
  if (!found.ok) return found;
  const { appt } = found;
  const text = req.textClient ? await textPlanFor(appt.leadId) : null;
  if (text && !text.ok) return { ok: false, message: `${text.message} Cancel it without a text?` };
  return {
    ok: true,
    draft: {
      id: randomUUID(),
      kind: "cancel",
      text: text?.plan ?? null,
      appointmentId: appt.id,
      deposit: await ifCancelled(appt, "salon"),
      clientName: appt.lead.name ?? "Client",
      service: appt.serviceText,
      stylist: appt.stylistName,
      startsAt: appt.startsAt.toISOString(),
      endsAt: appt.endsAt.toISOString(),
    },
  };
}

/** Where a text to this client would go, or why it cannot. */
async function textPlanFor(leadId: string): Promise<{ ok: true; plan: TextPlan } | { ok: false; message: string }> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { name: true, phone: true, contactLead: { select: { name: true, phone: true } } },
  });
  const who = lead?.name ?? "This client";
  const r = lead ? textRecipient(lead) : null;
  if (!r) return { ok: false, message: `${who} has no mobile number on file, so they cannot be texted.` };
  const parsed = normalisePhone(r.to);
  if (!parsed.ok || !parsed.isMobile) return { ok: false, message: `${who}'s number is not a mobile, so a text would not arrive.` };
  return { ok: true, plan: { to: r.to, greet: r.greet, forName: r.forName } };
}

export async function proposeNote(asker: Asker, req: { clientId?: string; note?: string }): Promise<Proposal> {
  const note = req.note?.trim();
  if (!note) return { ok: false, message: "What should the note say?" };
  if (note.length > 1000) return { ok: false, message: "That note is too long; say it shorter." };
  const lead = req.clientId
    ? await prisma.lead.findFirst({ where: { id: req.clientId, organizationId: asker.organizationId } })
    : null;
  if (!lead) return { ok: false, message: "Which client? Look them up first." };
  return { ok: true, draft: { id: randomUUID(), kind: "note", leadId: lead.id, clientName: lead.name ?? "Client", note } };
}

/**
 * A text to a client in the salon's name: running late, a gap has opened.
 * A message from the salon's number is the salon speaking.
 */
export async function proposeText(asker: Asker, req: { clientId?: string; message?: string }): Promise<Proposal> {
  const body = toGsm(req.message?.replace(/\s+/g, " ").trim() ?? "");
  if (!body) return { ok: false, message: "What should the text say?" };
  // Each segment is billed as a text. Two is the most a salon's note to a
  // client needs; one is the aim.
  const { segments } = smsSize(body);
  if (segments > 2) return { ok: false, message: "That is too long for a text; say it in a sentence or two." };
  const lead = req.clientId
    ? await prisma.lead.findFirst({ where: { id: req.clientId, organizationId: asker.organizationId } })
    : null;
  if (!lead) return { ok: false, message: "Which client? Look them up first." };
  const plan = await textPlanFor(lead.id);
  if (!plan.ok) return plan;
  return {
    ok: true,
    draft: { id: randomUUID(), kind: "text", leadId: lead.id, clientName: lead.name ?? "Client", to: plan.plan.to, body, segments },
  };
}

interface DetailsRequest {
  clientId?: string;
  /** The whole name, as it should read. */
  name?: string;
  phone?: string;
  email?: string;
  /** The day of a patch test they have had, in the words used. */
  patchTestDate?: string;
}

/**
 * A change to who a client is or how they are reached, under the same rules
 * as their page: a number or email another client has is refused, and a
 * patch test cannot be in the future. Only what differs from the record goes
 * on the card. Taking a number or email away is left to the client's page.
 */
export async function proposeDetails(asker: Asker, req: DetailsRequest, now: Date = new Date()): Promise<Proposal> {
  const lead = req.clientId
    ? await prisma.lead.findFirst({
        where: { id: req.clientId, organizationId: asker.organizationId },
        select: { id: true, name: true, phone: true, email: true, patchTestAt: true },
      })
    : null;
  if (!lead) return { ok: false, message: "Which client? Look them up first." };
  const changes: DetailsDraft["changes"] = [];

  const name = req.name?.replace(/\s+/g, " ").trim();
  if (name) {
    if (name.length < 2 || name.length > 120) return { ok: false, message: "What should their name be?" };
    if (name !== lead.name) changes.push({ field: "name", from: lead.name, to: name, value: name });
  }

  if (req.phone?.trim()) {
    const phone = await checkClientPhone(asker.organizationId, lead.id, req.phone);
    if (!phone.ok) return { ok: false, message: phone.message };
    if (phone.value !== lead.phone) {
      changes.push({
        field: "phone",
        from: lead.phone ? shownPhone(lead.phone) : null,
        to: shownPhone(phone.value),
        value: phone.value,
      });
    }
  }

  if (req.email?.trim()) {
    const email = await checkClientEmail(asker.organizationId, lead.id, req.email);
    if (!email.ok) return { ok: false, message: email.message };
    if (email.value && email.value !== lead.email) {
      changes.push({ field: "email", from: lead.email, to: email.value, value: email.value });
    }
  }

  if (req.patchTestDate?.trim()) {
    const cfg = await getSalonConfig(asker.organizationId);
    const day = resolveSpokenPastDate(req.patchTestDate, cfg.timeZone, now);
    if (!day) {
      return { ok: false, message: `Which day was the patch test? "${req.patchTestDate}" is not a day that has passed.` };
    }
    const parsed = parsePatchTestDate(day, now);
    if (!parsed.ok) return { ok: false, message: parsed.error };
    const at = parsed.value!;
    if (at.getTime() !== lead.patchTestAt?.getTime()) {
      changes.push({
        field: "patchTest",
        from: lead.patchTestAt ? spokenPatchTest(lead.patchTestAt) : null,
        to: spokenPatchTest(at),
        value: day,
      });
    }
  }

  if (changes.length === 0) {
    const asked = name || req.phone?.trim() || req.email?.trim() || req.patchTestDate?.trim();
    return {
      ok: false,
      message: asked
        ? `That is already what ${lead.name ?? "the client"} has on file.`
        : "What should change: their name, number, email or patch test?",
    };
  }
  return { ok: true, draft: { id: randomUUID(), kind: "details", leadId: lead.id, clientName: lead.name ?? "Client", changes } };
}

// --- Saving --------------------------------------------------------------------------------

export type Committed =
  | {
      ok: true;
      kind: Draft["kind"];
      appointmentId?: string;
      startsAt?: string;
      stylist?: string;
      /** For a draft that texts: whether it went, and why not. */
      texted?: { sent: boolean; reason?: string };
    }
  | { ok: false; message: string };

/**
 * Put a confirmed draft in the diary. The slot is checked again inside the
 * diary's own lock: the draft may be a minute old, and someone at the desk
 * may have taken the time since.
 */
export async function commitDraft(asker: Asker, draft: Draft): Promise<Committed> {
  if (draft.kind === "note") return commitNote(asker, draft);
  if (draft.kind === "details") return commitDetails(asker, draft);
  if (draft.kind === "text") {
    const sent = await sendSms(asker.organizationId, draft.to, draft.body);
    return sent.ok
      ? { ok: true, kind: "text", texted: { sent: true } }
      : { ok: false, message: `The text did not go: ${sent.reason}` };
  }
  const provider = await getBookingProvider(asker.organizationId);
  if (!canCreateBooking(provider)) return { ok: false, message: "This diary is not set up to take bookings yet." };

  if (draft.kind === "book") {
    let lead;
    if (draft.leadId) {
      lead = await prisma.lead.findFirst({ where: { id: draft.leadId, organizationId: asker.organizationId } });
      if (!lead) return { ok: false, message: "That client is no longer on the books." };
    } else if (draft.newClient?.phone) {
      lead = (await clientForBooking(asker.organizationId, draft.newClient.phone, draft.newClient.name, "manual")).lead;
    } else {
      lead = await prisma.lead.create({
        data: { organizationId: asker.organizationId, name: draft.newClient?.name ?? draft.clientName, source: "manual" },
      });
    }
    const booked = await bookAppointment(
      provider,
      {
        organizationId: asker.organizationId,
        startsAt: draft.startsAt,
        durationMinutes: draft.durationMinutes,
        serviceName: draft.service,
        stylistName: draft.stylist,
        clientName: lead.name || draft.clientName,
        clientPhone: lead.phone ?? "",
        clientEmail: lead.email,
        notes: draft.notes ?? undefined,
        leadId: lead.id,
        allowOverlap: false,
      },
      {
        organizationId: asker.organizationId,
        leadId: lead.id,
        serviceText: draft.service,
        durationMinutes: draft.durationMinutes,
        stylistName: draft.stylist,
        clientType: draft.clientType,
        patchTestRequired: draft.patchTestRequired,
        notes: draft.notes,
        source: "voice",
      }
    );
    if (!booked.ok) return { ok: false, message: `Not booked: ${booked.reason}` };
    // A deposit kept as credit from their last visit goes on this one.
    const credit = await spendCredit(booked.appointment.id);
    const texted = await textAbout(asker, draft, (i) => confirmationBody({ ...i, bookingNumber: booked.appointment.bookingNumber, depositPaidMinor: credit }));
    return { ok: true, kind: "book", appointmentId: booked.appointment.id, startsAt: draft.startsAt, stylist: draft.stylist, texted };
  }

  const found = await changeable(asker, draft.appointmentId);
  if (!found.ok) return found;
  const { appt } = found;

  if (draft.kind === "move") {
    const moved = await moveAppointment(provider, appt, {
      startsAt: new Date(draft.startsAt),
      durationMinutes: draft.durationMinutes,
      stylistName: draft.stylist,
      serviceName: appt.serviceText,
      allowOverlap: false,
    });
    if (!moved.ok) return { ok: false, message: `Not moved: ${moved.reason}` };
    const cfg = await getSalonConfig(asker.organizationId);
    const unpaid = await movedUnpaid(appt.id, new Date(draft.startsAt));
    const texted = await textAbout(asker, draft, (i) =>
      rescheduleBody({
        ...i,
        deposit: unpaid && { kind: unpaid.kind, amountMinor: unpaid.amountMinor, byText: describeAppointmentWhen(unpaid.payBy, cfg.timeZone), url: unpaid.url },
        bookingNumber: appt.bookingNumber,
        previousWhenText: describeAppointmentWhen(new Date(draft.from.startsAt), cfg.timeZone),
      })
    );
    return { ok: true, kind: "move", appointmentId: appt.id, startsAt: draft.startsAt, stylist: draft.stylist, texted };
  }

  // Cancel: off the stylist's calendar too, as the phone does, or the slot
  // stays blocked.
  if (appt.googleEventId && provider.cancelBooking) {
    try {
      await provider.cancelBooking(asker.organizationId, appt.googleEventId, appt.googleCalendarId ?? undefined);
    } catch (err) {
      console.error("[VOICE BOOKING] Calendar cancellation failed:", err);
    }
  }
  await prisma.appointment.update({ where: { id: appt.id }, data: { status: "cancelled" } });
  // Cancelled by the salon: a deposit goes back in full, as the card said.
  const deposit = await depositOnCancel(appt, "salon");
  const texted = await textAbout(asker, draft, (i) => cancellationBody({ ...i, deposit }));
  return { ok: true, kind: "cancel", appointmentId: appt.id, startsAt: draft.startsAt, stylist: draft.stylist, texted };
}

/** Add a dated line to the client's notes, under whoever said it. */
async function commitNote(asker: Asker, draft: NoteDraft): Promise<Committed> {
  const lead = await prisma.lead.findFirst({ where: { id: draft.leadId, organizationId: asker.organizationId } });
  if (!lead) return { ok: false, message: "That client is no longer on the books." };
  const cfg = await getSalonConfig(asker.organizationId);
  const day = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: cfg.timeZone });
  const line = `${day}: ${draft.note}`;
  await prisma.lead.update({ where: { id: lead.id }, data: { notes: lead.notes?.trim() ? `${lead.notes.trim()}\n${line}` : line } });
  return { ok: true, kind: "note" };
}

/**
 * Save a confirmed change of details. The number and email are checked
 * again: someone at the desk may have given them to another client since
 * the card went up.
 */
async function commitDetails(asker: Asker, draft: DetailsDraft): Promise<Committed> {
  const lead = await prisma.lead.findFirst({
    where: { id: draft.leadId, organizationId: asker.organizationId },
    select: { id: true },
  });
  if (!lead) return { ok: false, message: "That client is no longer on the books." };
  const data: { name?: string; firstName?: string | null; lastName?: string | null; phone?: string; email?: string; patchTestAt?: Date } = {};
  for (const c of draft.changes) {
    if (c.field === "name") Object.assign(data, { name: c.value, ...splitName(c.value) });
    if (c.field === "phone") {
      const phone = await checkClientPhone(asker.organizationId, lead.id, c.value);
      if (!phone.ok) return { ok: false, message: `Not saved: ${phone.message}` };
      data.phone = phone.value;
    }
    if (c.field === "email") {
      const email = await checkClientEmail(asker.organizationId, lead.id, c.value);
      if (!email.ok || !email.value) return { ok: false, message: `Not saved: ${email.ok ? "no email given." : email.message}` };
      data.email = email.value;
    }
    if (c.field === "patchTest") {
      const parsed = parsePatchTestDate(c.value);
      if (!parsed.ok || !parsed.value) return { ok: false, message: `Not saved: ${parsed.ok ? "no date given." : parsed.error}` };
      data.patchTestAt = parsed.value;
    }
  }
  try {
    await prisma.lead.update({ where: { id: lead.id }, data });
  } catch (err) {
    // Taken in the moment between the check and the save.
    if ((err as { code?: string }).code === "P2002") {
      return { ok: false, message: "Not saved: another client has just been given that number or email." };
    }
    throw err;
  }
  return { ok: true, kind: "details" };
}

/**
 * The text that goes with a booking, move or cancellation, if the card said
 * one would. Sent after the diary is changed, never instead of it; a text
 * that fails does not undo the change, it is reported.
 */
async function textAbout(
  asker: Asker,
  draft: BookDraft | MoveDraft | CancelDraft,
  body: (i: AppointmentMessageInput) => string
): Promise<{ sent: boolean; reason?: string } | undefined> {
  if (!draft.text) return undefined;
  const [cfg, settings] = await Promise.all([
    getSalonConfig(asker.organizationId),
    prisma.organizationSettings.findUnique({
      where: { organizationId: asker.organizationId },
      select: { businessName: true, contactPhone: true },
    }),
  ]);
  const sent = await sendSms(
    asker.organizationId,
    draft.text.to,
    body({
      clientName: draft.text.greet,
      forName: draft.text.forName,
      serviceName: draft.service,
      stylistName: draft.stylist,
      whenText: describeAppointmentWhen(new Date(draft.startsAt), cfg.timeZone),
      businessName: settings?.businessName ?? "The salon",
      contactPhone: settings?.contactPhone ?? null,
    })
  );
  return sent.ok ? { sent: true } : { sent: false, reason: sent.reason };
}

// --- Words ---------------------------------------------------------------------------------

function spokenClock(at: Date, timeZone: string): string {
  const p = zonedParts(at, timeZone);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

function spokenTime(at: Date, timeZone: string): string {
  return at.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).replace(":00", "").replace(" ", "");
}

function spokenWhen(at: Date, timeZone: string): string {
  const day = at.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone });
  return `${day} at ${spokenTime(at, timeZone)}`;
}
