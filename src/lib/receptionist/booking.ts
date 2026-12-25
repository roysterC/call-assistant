import { formatMoneyShort } from "@/lib/money";
import { noticeNewCallback } from "@/lib/callback-notices";
import { prisma } from "@/lib/prisma";
import { technicianFields } from "@/lib/technicians";
import { bookAppointment, type LimitReached } from "@/lib/booking/diary";
import type { Tx } from "@/lib/booking-number";
import {
  canCreateBooking,
  canReadAvailability,
  earliestBookableStart,
  getBookingProvider,
  getSalonConfig,
  type SalonConfig,
} from "@/lib/booking";
import type { WritableProvider } from "@/lib/booking/types";
import { colourStatus, slotProblem, stylistServiceProblem } from "@/lib/booking/rules";
import {
  matchStylist,
  resolveBookedService,
  withQuotedMinutes,
  type CombinedService,
  type Stylist,
} from "@/lib/salon-config";
import { normalisePhone, speakablePhone } from "@/lib/phone";
import { nameRequiredMessage, normaliseCallerName } from "@/lib/caller-name";
import { confirmationBody, depositAskBody, sendSms, smsStatus } from "@/lib/sms";
import {
  describeAppointmentWhen,
  parseDateOnly,
  parseSpokenTime,
  parseSpokenTimeOn,
  resolveSpokenDate,
  zonedDateString,
  zonedIsoString,
  zonedWallTimeToUtc,
} from "@/lib/business-hours";
import { namesMatch, splitName } from "@/lib/client-name";
import { noticeNewBooking } from "@/lib/booking-notices";
import { clientForBooking, clientForMessage, type NumberProof } from "@/lib/client-link";
import { fillGaps, newClientFromTyped } from "@/lib/client-identity";
import { spokenPatchTest } from "@/lib/patch-test";
import { depositDue, paymentRow, type DepositDue } from "@/lib/deposits/ask";
import { closeUnpaid, openCheckout, payUrl } from "@/lib/deposits/payments";
import { spendCredit } from "@/lib/deposits/credit";
import { askWords, spokenTerms } from "@/lib/deposits/rules";
import {
  blankToUndefined,
  normaliseClientType,
  numberProof,
  resolveCallerPhone,
  serviceNotResolvedMessage,
  spokenDay,
  spokenTime,
  validEmail,
} from "./action-helpers";

/**
 * Booking a new appointment, and saving a caller's details.
 *
 * book_appointment is checked first (checkBooking) and then either read back
 * to the caller (a dry run, for prepare_booking) or written to the diary and
 * texted (writeBooking). Nothing is written until the checks have passed.
 */

export async function handleSaveCustomerDetails(
  organizationId: string,
  params: {
    name?: string;
    email?: string;
    phone?: string;
    /** Caller ID, filled in by the line. */
    callerNumber?: string;
    /** The client the chat is filed under, filled in by the chat. */
    clientId?: string;
    company?: string;
    businessType?: string;
    issue?: string;
  },
  cardSource: CardSource = "phone"
) {
  const { name, email, phone, company, businessType, issue } = params;

  // Unlike the booking tools this one is deliberately allowed to save what it
  // has — it is called early, before the name may be known. But a filler is
  // worse than nothing: it looks like a captured name in the CRM and stops
  // anyone noticing the gap. So an unusable one is dropped, not refused.
  const parsedName = normaliseCallerName(name);
  const cleanName = parsedName.ok ? parsedName.name : undefined;
  const cleanEmail = validEmail(email);
  const cleanIssue = blankToUndefined(issue);
  const cleanCompany = blankToUndefined(company);
  const noteIssue = blankToUndefined(businessType)
    ? `[${blankToUndefined(businessType)}] ${cleanIssue ?? ""}`.trim()
    : cleanIssue;

  const resolved = resolveCallerPhone(phone, params.callerNumber);

  // A bad number used to throw the whole call away with it. The name and what
  // they were ringing about are worth keeping even when the digits were
  // mis-heard — the salon can still work out who it was, and the number
  // usually arrives correctly later when the booking is made.
  if (!resolved.ok) {
    if (!cleanEmail) {
      return {
        success: false,
        savedAnything: false,
        message:
          `${resolved.reason} Read the number back digit by digit and call ` +
          "this again — nothing could be saved without it.",
      };
    }

    // Kept against the email they gave: on the chat's own client, or on a
    // new one (an email said proves nothing, so it finds nobody on file).
    const own = params.clientId
      ? await prisma.lead.findFirst({ where: { id: params.clientId, organizationId, anonymisedAt: null } })
      : null;
    const lead = own
      ? await prisma.lead.update({
          where: { id: own.id },
          data: fillGaps(own, { name: cleanName, email: cleanEmail, company: cleanCompany, issue: noteIssue }),
        })
      : await newClientFromTyped(prisma, organizationId, {
          email: cleanEmail,
          name: cleanName,
          company: cleanCompany,
          issue: noteIssue,
          source: cardSource,
        });

    return {
      success: true,
      savedAnything: true,
      phoneMissing: true,
      leadId: lead.id,
      message:
        `Saved against their email. ${resolved.reason} Read the number back ` +
        "digit by digit and call this again so we can ring them.",
    };
  }

  const normalisedPhone = resolved.e164;

  // The client the number reaches (client-link.ts): for a number said rather
  // than rung from, the chat's own client or a new one, never a client on
  // file. Then details are only added where missing: an email said on the
  // phone does not replace hers, nor a friend's name rename her. A different
  // person's name goes on the note instead.
  const lead0 = await clientForMessage(
    organizationId,
    normalisedPhone,
    cleanName ?? null,
    cardSource,
    numberProof(normalisedPhone, params)
  );
  const someoneElse = Boolean(lead0.name) && Boolean(cleanName) && !namesMatch(lead0.name, cleanName);
  const issueText = someoneElse && noteIssue ? `From ${cleanName}: ${noteIssue}` : noteIssue;
  // The same person saying more of her name ("Sarah" to "Sarah Friend") is
  // the one change a name on file takes from here.
  const saysMore =
    !someoneElse &&
    Boolean(cleanName && lead0.name) &&
    cleanName!.trim().split(/\s+/).length > lead0.name!.trim().split(/\s+/).length;
  const lead = await prisma.lead.update({
    where: { id: lead0.id },
    data: {
      ...fillGaps(lead0, { name: someoneElse ? null : cleanName, email: cleanEmail, company: cleanCompany, issue: issueText }),
      ...(saysMore ? { name: cleanName } : {}),
    },
  });

  return {
    success: true,
    savedAnything: true,
    phone: normalisedPhone,
    usedCallerId: resolved.source === "callerId",
    leadId: lead.id,
    message:
      (someoneElse
        ? `That number is ${lead0.name}'s, not ${cleanName}'s: saved as a message from ${cleanName} on it. ` +
          "It has not changed any booking."
        : `Saved for ${lead.name || speakablePhone(normalisedPhone)}.`) +
      (resolved.source === "callerId"
        ? ` The number they spoke could not be used, so the one they are ` +
          `ringing from was taken instead: ${speakablePhone(normalisedPhone)}. ` +
          `Read that back and check it is the right one to reach them on.`
        : ""),
  };
}

/** What book_appointment is sent. */
type BookingParams = {
    /** A design quoted with a length: how long, in minutes, instead of the service's own. */
    minutes?: number | string;
    date?: string;
    day?: string;
    time: string;
    service: string;
    stylist?: string;
    customerPhone: string;
    /** Caller ID, filled in by the line. */
    callerNumber?: string;
    /** The client the chat is filed under, filled in by the chat. */
    clientId?: string;
    customerName?: string;
    clientType?: string;
    newClient?: boolean;
    notes?: string;
  };

/** A booking that has passed every rule, with all that writing it needs. */
interface CheckedBooking {
  provider: WritableProvider;
  cfg: SalonConfig;
  service: CombinedService;
  stylist: Stylist;
  startsAt: Date;
  clientName: string;
  /** E.164: the number the booking goes on, and its text to. */
  phone: string;
  /** Whether that number may find a client on file (client-identity.ts). */
  how: NumberProof;
  usedCallerId: boolean;
  /** As said or found on their record: what the booking records. */
  clientType: "new" | "returning" | "unknown";
  needsSkinTest: boolean;
  /** A patch test on the salon's records, as said ("1 September 2026"). */
  onFile: string | null;
  notes?: string;
  today: string;
  /** A design quoted in the chat: its price, in pence. */
  quotedPriceMinor: number | null;
  /** The deposit this client is asked for (src/lib/deposits), if any. */
  deposit: DepositDue | null;
  depositBy: DepositBy;
}

export async function handleBookAppointment(
  organizationId: string,
  params: BookingParams,
  /**
   * Check only: every rule a booking is held to, and nothing written. Gives
   * back exactly what would be booked, for the receptionist to read back
   * before it is (src/lib/receptionist/read-back.ts).
   */
  opts: {
    dryRun?: boolean;
    /**
     * Where the booking came from: the phone and the chats are "voice"; the
     * online booking page is "website" (src/lib/online-booking), held to
     * exactly the same rules and written the same way.
     */
    source?: BookingSource;
    /**
     * A design the salon quoted in the chat: booked at its price. Here rather
     * than in params, which come from the model: a price is never its to set.
     * Its length comes as params.minutes, checked like any quoted length.
     */
    quote?: { priceMinor: number };
    /**
     * Ask for the salon's deposit, where one is due. `acceptedMinor` is the
     * amount the client was shown and agreed to pay: when a different one is
     * due (or they have been shown none), nothing is booked and the answer
     * says what is (depositNeeded). A dry run says it with the rest.
     *
     * `by`: how they are sent to pay. "page", the booking page takes them
     * there; "text", the link is texted in place of the confirmation;
     * "chat", the link goes in the reply. Not given (the lab, tests): none
     * is asked for.
     */
    deposit?: { acceptedMinor: number | null; by: DepositBy };
    /** Lead.source for a client card made by this (CardSource). */
    cardSource?: CardSource;
    /** Whether there have been too many made on the salon's website, asked as the booking is written. */
    limit?: WebsiteLimit;
    /** What only the online booking page asks for (src/lib/online-booking). */
    online?: OnlineBookingOptions;
  } = {}
) {
  const checked = await checkBooking(organizationId, params);
  if (checked.ok !== true) return checked;
  const b = checked.booking;
  b.quotedPriceMinor = opts.quote?.priceMinor ?? null;
  if (opts.deposit && (opts.deposit.by !== "text" || (await canBeTexted(organizationId, b.phone)))) {
    b.depositBy = opts.deposit.by;
    b.deposit = await depositDue(organizationId, {
      services: b.service.parts,
      quotedPriceMinor: b.quotedPriceMinor,
      startsAt: b.startsAt,
      phone: b.phone,
      clientName: b.clientName,
      clientId: params.clientId,
    });
    if (!opts.dryRun && b.deposit && b.deposit.amountMinor !== opts.deposit.acceptedMinor) {
      return {
        success: false,
        depositNeeded: b.deposit,
        message:
          `A ${b.deposit.terms.kind === "card" ? "saved card" : `${formatMoneyShort(b.deposit.amountMinor)} deposit`} is needed to book this, and they have not agreed to it. ` +
          "Call prepare_booking again and read back what it gives you.",
      };
    }
  }
  return opts.dryRun
    ? readBackDetails(checked.booking)
    : writeBooking(organizationId, checked.booking, opts);
}

/** What a booking from the salon's website is asked before it is written (online-booking/limits.ts). */
export type WebsiteLimit = (tx: Tx, who: { phone: string; leadId: string }) => Promise<LimitReached | null>;

interface OnlineBookingOptions {
  /** This checkout's own key: confirming again with it books nothing more. */
  key: string | null;
  /**
   * Runs work once the page has its answer. Nobody is on the line to be told
   * whether the text went, and waiting for it could lose the answer that the
   * booking was made.
   */
  later: (work: () => Promise<unknown>) => void;
}

/** How a client is sent to pay a deposit. */
type DepositBy = "page" | "text" | "chat";

/**
 * Whether a link to pay can reach them by text. If not (a landline, or a
 * salon whose texts are not set up) they are not asked for a deposit: they
 * would have no way to pay it, and lose the booking for that.
 */
async function canBeTexted(organizationId: string, phone: string): Promise<boolean> {
  const n = normalisePhone(phone);
  return n.ok && n.isMobile && (await smsStatus(organizationId)).ready;
}

/** Appointment.source for a booking made through handleBookAppointment. */
type BookingSource = "voice" | "website";

/**
 * Lead.source for a card the receptionist makes. "website" for its chat on
 * the salon's site as for the booking page: a number typed there says nothing
 * of whether the salon knows its owner (online-booking/limits.ts).
 */
export type CardSource = "phone" | "website";

/**
 * Every rule a phone booking is held to, in order: a number, a name, a diary
 * that takes bookings, the service, the stylist, the time, new or returning
 * (from what was said, their record, or a patch test on file), the skin-test
 * and lead-time floor, who owns an unnamed slot, the stylist doing the
 * service, and the slot being one the diary offers. The refusal for the first
 * that fails, or the booking ready to write.
 */
async function checkBooking(organizationId: string, params: BookingParams) {
  const { time, customerPhone, customerName, notes } = params;

  const resolvedPhone = resolveCallerPhone(customerPhone, params.callerNumber);
  if (!resolvedPhone.ok) {
    return {
      success: false,
      badPhone: true,
      message: `${resolvedPhone.reason} Read it back digit by digit, confirm it, then book.`,
    };
  }
  const phone = resolvedPhone.e164;

  // Checked before any diary work, because there is no point holding a slot
  // for someone we cannot name. A transcription miss used to arrive here as
  // `undefined` and be written to the lead as `null`, which is how an
  // appointment reached the diary with nobody against it — and why the agent
  // thanked a caller for a name it had never heard.
  const resolvedName = normaliseCallerName(customerName);
  if (!resolvedName.ok) {
    return {
      success: false,
      missingName: true,
      message: nameRequiredMessage(resolvedName.reason),
    };
  }
  const clientName = resolvedName.name;

  const provider = await getBookingProvider(organizationId);
  if (!canCreateBooking(provider)) {
    return {
      success: false,
      message:
        "You cannot book directly. Take the request and tell the caller the " +
        "salon will confirm when they open.",
    };
  }

  const cfg = await getSalonConfig(organizationId);
  const bookedService = resolveBookedService(params.service, cfg.services);
  if (!bookedService.ok) {
    return {
      success: false,
      message: serviceNotResolvedMessage(
        params.service,
        bookedService.matched,
        bookedService.unmatched,
        cfg.services
      ),
    };
  }
  // One appointment covering everything they asked for: its length is the sum
  // of the parts, and it carries the patch-test rule of any colour in it.
  const service = withQuotedMinutes(bookedService.service, params.minutes);

  const requestedStylist = blankToUndefined(params.stylist);
  let stylist = matchStylist(requestedStylist, cfg.stylists);

  if (!stylist && requestedStylist) {
    // A name was given and not recognised — say so, rather than implying none
    // was supplied. Usually the transcriber mangling it ("Joe" for "Jo").
    return {
      success: false,
      message:
        `"${requestedStylist}" is not a stylist here. Confirm the name with ` +
        "the caller, or say who you offered the slot with.",
    };
  }

  // `time` is either the ISO startsAt handed back by check_availability, or a
  // plain "HH:MM" on `date`. Prefer the ISO form — it is unambiguous, and it
  // is what the tool result told the model to send back.
  let startsAt: Date;
  if (/^\d{4}-\d{2}-\d{2}T/.test(String(time))) {
    startsAt = new Date(time);
  } else {
    // "14:00", or however it was said: "2pm", "half two", "quarter to four".
    const said = parseSpokenTime(time);
    let m = said ? /^(\d{2}):(\d{2})$/.exec(said) : null;
    if (!m) {
      return {
        success: false,
        message: `That time did not parse ("${time}"). Ask for it again.`,
      };
    }
    const resolved = resolveSpokenDate(params.date || params.day, cfg.timeZone);
    if (!resolved) {
      return {
        success: false,
        message: "Which day did they mean? Ask for a specific day or date.",
      };
    }
    // "3" is three in the afternoon: a bare hour is read inside that day's hours.
    m = /^(\d{2}):(\d{2})$/.exec(parseSpokenTimeOn(time, cfg.hours, resolved) ?? "") ?? m;
    const d = parseDateOnly(resolved);
    startsAt = zonedWallTimeToUtc(
      d.year,
      d.month,
      d.day,
      Number(m[1]),
      Number(m[2]),
      cfg.timeZone
    );
  }

  if (Number.isNaN(startsAt.getTime())) {
    return { success: false, message: "That date and time did not parse." };
  }

  // New or returning (from what was said, or their own record found by name
  // and number), and a patch test on the salon's records for whoever this is
  // for: colour then needs no new test and no 48-hour wait, and there is
  // nothing to ask. patchType is for the skin-test rules only; the booking
  // still records clientType.
  const colour = await colourStatus(
    organizationId,
    service,
    { phone, name: clientName, how: numberProof(phone, params) },
    {
      said: normaliseClientType(
        params.clientType ?? (params.newClient === true ? "new" : params.newClient === false ? "returning" : undefined)
      ),
    }
  );
  const { clientType, patchType } = colour;
  const onFile = colour.testedOn ? spokenPatchTest(colour.testedOn) : null;

  // The rule the prompt states, enforced: colour needs to know. Treating
  // "unknown" as new is safe for the diary, but a regular who had colour
  // here last month was booked as new and told she needed a skin test.
  if (service.requiresPatchTest && patchType === "unknown") {
    return {
      success: false,
      needsClientType: true,
      message:
        `${service.name} is a colour service and there is no visit or patch test on record for ` +
        `${clientName} on this number. Ask whether they have had colour here before, then book ` +
        "again with clientType 'returning' if they have, or 'new' if not.",
    };
  }

  const today = zonedDateString(new Date(), cfg.timeZone);

  // Re-apply the lead-time rules here as well as in availability. The model
  // can reach book_appointment without ever calling check_availability, and a
  // patch-test window is not something to enforce only on the happy path.
  // Before the stylist is worked out, so a new client's colour is told about
  // the skin test rather than that nobody is free.
  const floor = earliestBookableStart(service, patchType, new Date(), undefined, undefined, cfg);
  if (startsAt < floor.at) {
    return {
      success: false,
      today,
      tooSoon: true,
      patchTestRequired: floor.reason === "patch_test",
      message:
        floor.reason === "patch_test"
          ? `${service.name} needs a skin patch test at least 48 hours beforehand for a new client. Explain that and offer a later date.`
          : "That is too soon. Offer a later time.",
    };
  }

  // No stylist named: work out who owns the slot that was offered.
  if (!stylist && canReadAvailability(provider)) {
    const iso = startsAt.toISOString();
    let names: string[] | null = null;
    try {
      const slots = await provider.getAvailability({
        organizationId,
        // The day the slot is on, whichever way it was given: an exact
        // time from check_availability arrives with no separate date.
        date: zonedDateString(startsAt, cfg.timeZone),
        serviceName: service.name,
        // At the quoted length, when there is one, as check_availability offered it.
        durationMinutes: service.durationMinutes,
        // As check_availability offered it: a returning client's colour, or
        // one with a patch test on record, has no 48-hour wait. Left out,
        // every colour slot inside 48 hours looked taken.
        clientType: patchType,
      });
      const atThatTime = slots.filter((sl) => sl.start === iso);
      const free = [...new Set(atThatTime.map((sl) => sl.stylistName ?? ""))];
      names = free;
      // Several free: the first is the one check_availability named when it
      // offered this time (it keeps the first slot at each start), so that
      // is who the caller was told. Asking "with whom?" instead sent one
      // call round in circles until the receptionist said "booked" anyway.
      if (free[0]) {
        stylist = matchStylist(free[0], cfg.stylists);
      }
    } catch (err) {
      console.warn("[RECEPTIONIST] Stylist inference failed:", err);
    }
    // Nobody can take it: closed, outside hours, too late to fit the
    // service, or already booked. Asking "with whom?" would send the caller
    // round in a circle for a slot that does not exist.
    if (names && names.length === 0) {
      return {
        success: false,
        notAvailable: true,
        message:
          "Nobody can take that time: the salon may be closed then, it may " +
          "run past closing, or it is booked. Call check_availability for " +
          "that day and offer one of the times it gives.",
      };
    }
  }

  if (!stylist) {
    return {
      success: false,
      message:
        "Which stylist is that with? More than one is free then, so say who " +
        "you offered it with.",
    };
  }

  // Also checked here, not only in check_availability: the agent can reach
  // book_appointment without having checked, and booking a colour specialist
  // for a cut is exactly the configuration the salon just set out to prevent.
  const bookingPairing = stylistServiceProblem(
    stylist.name,
    service,
    cfg.stylists
  );
  if (bookingPairing) {
    return { success: false, message: bookingPairing };
  }

  const slotIssue = await slotProblem(provider, organizationId, cfg, startsAt, service, stylist, {
    clientType: patchType,
    offeredOnly: true,
  });
  if (slotIssue) {
    return { success: false, today, notAvailable: true, message: slotIssue };
  }

  return {
    ok: true as const,
    booking: {
      provider,
      cfg,
      service,
      stylist,
      startsAt,
      clientName,
      phone,
      how: numberProof(phone, params),
      usedCallerId: resolvedPhone.source === "callerId",
      clientType,
      needsSkinTest: service.requiresPatchTest && patchType !== "returning",
      onFile,
      notes,
      today,
      quotedPriceMinor: null,
      deposit: null,
      depositBy: "page",
    } as CheckedBooking,
  };
}

/** What would be booked, for the read-back: nothing is written. */
function readBackDetails(b: CheckedBooking) {
  const { cfg, startsAt } = b;
  return {
    success: true,
    ready: true,
    service: b.service.name,
    durationMinutes: b.service.durationMinutes,
    stylist: b.stylist.name,
    startsAt: zonedIsoString(startsAt, cfg.timeZone),
    // Weekday and date, always: what is read back is checked against a
    // calendar, and "Thursday" alone can be this week or next.
    when: `${new Intl.DateTimeFormat("en-GB", {
      timeZone: cfg.timeZone,
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(startsAt)} at ${spokenTime(startsAt.toISOString(), cfg.timeZone)}`,
    clientName: b.clientName,
    phone: b.phone,
    usedCallerId: b.usedCallerId,
    patchTestRequired: b.needsSkinTest,
    ...(b.onFile ? { patchTestOnRecord: b.onFile } : {}),
    ...(b.quotedPriceMinor !== null ? { quotedPrice: formatMoneyShort(b.quotedPriceMinor) } : {}),
    ...(b.deposit
      ? {
          deposit: {
            amountMinor: b.deposit.amountMinor,
            terms: spokenTerms(b.deposit.amountMinor, b.deposit.terms, startsAt, new Date(), b.depositBy === "text" ? "text" : "chat"),
          },
        }
      : {}),
  };
}

/**
 * Write a checked booking: the client record, the diary entry (whose own
 * lock refuses a clash that crept in), the salon's notice, the confirmation
 * text, and the reply.
 */
async function writeBooking(
  organizationId: string,
  b: CheckedBooking,
  opts: { source?: BookingSource; cardSource?: CardSource; limit?: WebsiteLimit; online?: OnlineBookingOptions }
) {
  const { source = "voice", cardSource = "phone", limit, online } = opts;
  const { provider, cfg, service, stylist, startsAt, clientName, phone, clientType, needsSkinTest, onFile, notes, today, usedCallerId } = b;
  const payment = b.deposit ? paymentRow(organizationId, b.deposit) : null;

  // One number, one client record, but not always one person: a mum books
  // herself and her daughter on her own phone. The daughter goes on a record
  // of her own, reached through her mum's number (src/lib/client-link.ts).
  const { lead, contact } = await clientForBooking(
    organizationId,
    phone,
    clientName,
    cardSource,
    b.how
  );
  const bookingNotes = blankToUndefined(notes);

  const written = await bookAppointment(
    provider,
    {
      organizationId,
      startsAt: startsAt.toISOString(),
      durationMinutes: service.durationMinutes,
      serviceName: service.name,
      stylistName: stylist.name,
      clientName,
      clientPhone: phone,
      clientEmail: lead.email,
      notes: bookingNotes,
      leadId: lead.id,
    },
    {
      organizationId,
      leadId: lead.id,
      serviceText: service.name,
      durationMinutes: service.durationMinutes,
      stylistName: stylist.name,
      clientType,
      patchTestRequired: needsSkinTest,
      notes: bookingNotes ?? null,
      ...(b.quotedPriceMinor !== null ? { quotedPriceMinor: b.quotedPriceMinor } : {}),
      // With the booking, in one write: never one without the other.
      ...(payment ? { payments: { create: payment } } : {}),
      source,
      ...(online?.key ? { onlineKey: online.key } : {}),
    },
    { limit: limit && ((tx) => limit(tx, { phone, leadId: lead.id })) }
  );

  // Booked by this same checkout a moment ago, or not booked but the client is
  // simply shown another time or asked to ring: the card just made for them
  // (a typed number makes one, unless it is the chat's own client) has
  // nothing on it and would only clutter the salon's list.
  const madeForThis = cardSource === "website" && b.how.proof === "typed" && lead.id !== b.how.clientId;
  if (madeForThis && (written.ok ? written.repeat : written.conflict || written.limited)) {
    await dropUnusedClient(organizationId, lead.id);
  }
  if (written.ok && written.repeat) return { success: false, today, repeat: true, message: "Already booked." };

  if (!written.ok) {
    if (written.limited) {
      return {
        success: false,
        today,
        limited: written.limited,
        // For the chat; the page says it its own way.
        message:
          "No more bookings can be taken here just now. Do not try again. Say sorry, and ask them to ring the salon to book.",
      };
    }

    // No lying-true: the caller must not be told they are booked in.
    //
    // A slot taken by someone else is not a failure to hand to the salon:
    // the agent offers another time and the caller is still on the line to
    // pick one. Filing a callback there left a "COULD NOT BOOK" message for
    // someone who usually rebooked a minute later.
    if (written.conflict) {
      return {
        success: false,
        today,
        conflict: true,
        // "Taken while we were talking", or the stylist is blocked out
        // (lunch, holiday) or the salon closed — the reason says which.
        message: `${written.reason} Apologise and offer another time.`,
      };
    }

    // Anything else is the diary failing, and the caller has been told the
    // salon will ring. A callback is what makes that true.
    const notBookedNotes = [
      `COULD NOT BOOK: ${written.reason}`,
      `Wanted: ${service.name} with ${stylist.name} at ${startsAt.toISOString()}`,
      bookingNotes,
    ]
      .filter(Boolean)
      .join("\n");
    const callback = await prisma.callback.create({
      data: {
        organizationId,
        leadId: lead.id,
        assignedTo: stylist.name,
        ...(await technicianFields(prisma, organizationId, stylist.name)),
        // Listed by when the caller rang, like every message.
        scheduledAt: new Date(),
        notes: notBookedNotes,
      },
    });
    if (callback) {
      void noticeNewCallback(organizationId, { id: callback.id, kind: "not_booked", clientName, notes: notBookedNotes });
    }

    return {
      success: false,
      today,
      conflict: false,
      message:
        "The booking did not go through. Apologise, say the salon will ring to confirm, and do not tell the caller they are booked in.",
    };
  }

  const { appointment } = written;

  // Who a text about it greets: a parent booking for a child is greeted
  // themselves and told whose booking it is.
  const about = async () => {
    const settings = await prisma.organizationSettings.findUnique({
      where: { organizationId },
      select: { businessName: true, contactPhone: true },
    });
    return {
      clientName: contact ? contact.name : clientName,
      forName: contact ? (splitName(clientName).firstName ?? clientName) : null,
      bookingNumber: appointment.bookingNumber,
      serviceName: service.name,
      stylistName: stylist.name,
      whenText: describeAppointmentWhen(appointment.startsAt, cfg.timeZone),
      businessName: settings?.businessName ?? "the salon",
      contactPhone: settings?.contactPhone ?? null,
    };
  };

  // A deposit first: the time is held, and nobody is told it is booked until
  // it is paid (src/lib/deposits/payments.ts). If Stripe cannot open its
  // page, the booking stands without one rather than being lost.
  if (payment) {
    const byText = describeAppointmentWhen(payment.expiresAt, cfg.timeZone);
    const say = askWords(payment.kind, payment.amountMinor);
    const row = await prisma.payment.findUniqueOrThrow({ where: { token: payment.token }, select: { id: true } });
    const page = await openCheckout(row.id);
    const texted =
      page.ok && b.depositBy === "text"
        ? await sendSms(
            organizationId,
            phone,
            depositAskBody({ ...(await about()), kind: payment.kind, amountMinor: payment.amountMinor, byText, url: payUrl(payment.token) })
          )
        : null;
    if (page.ok && (!texted || texted.ok)) {
      await prisma.lead.update({ where: { id: lead.id }, data: { status: "resolved" } });
      return {
        success: true,
        today,
        startsAt: zonedIsoString(appointment.startsAt, cfg.timeZone),
        bookingNumber: appointment.bookingNumber,
        stylist: stylist.name,
        service: service.name,
        clientName,
        leadId: lead.id,
        textSent: Boolean(texted),
        patchTestRequired: needsSkinTest,
        // For the receptionist, who has no page to show them.
        ...(b.depositBy === "page"
          ? {}
          : {
              confirmed: false,
              payBy: byText,
              message:
                `Held, NOT confirmed: ${service.name} for ${clientName} with ${stylist.name}, until ${say.until}. Say only ` +
                `that the time is held, that ${say.link} is ` +
                (texted ? "on its way by text" : "under your message (it is added for you: do not write a link or an address yourself)") +
                `, that it needs ${say.doing} by ${byText} or the time is let go, and that a text confirms it once it is ${say.done}. ` +
                "Do not say it is booked, and never take card details yourself. Then ask if there is anything else.",
            }),
        // The link, for whoever shows it. On the phone it has been texted.
        ...(b.depositBy === "text"
          ? {}
          : {
              depositPending: {
                kind: payment.kind,
                amountMinor: payment.amountMinor,
                expiresAt: payment.expiresAt.toISOString(),
                token: payment.token,
                payUrl: payUrl(payment.token),
                checkoutUrl: page.url,
              },
            }),
      };
    }
    await closeUnpaid(appointment.id, "waived");
    await prisma.payment.updateMany({
      where: { id: row.id, status: "waived" },
      data: {
        error: page.ok
          ? `The text with the link did not go${texted && !texted.ok ? `: ${texted.reason}` : "."}`
          : (page.error ?? "Stripe's payment page could not be opened."),
      },
    });
  }

  // Tell the salon: a pop-up on their screens, the diary's "new" colour, and
  // a push to the phones that asked for one. Not awaited: the caller is on
  // the line waiting to hear they are booked in.
  void noticeNewBooking(
    organizationId,
    {
      id: appointment.id,
      bookingNumber: appointment.bookingNumber,
      clientName,
      serviceText: service.name,
      stylistName: stylist.name,
      startsAt: appointment.startsAt,
    },
    cfg.timeZone
  );

  // A deposit kept as credit from their last visit goes on this one.
  const credit = await spendCredit(appointment.id);

  // Confirmation text. Deliberately after the appointment is committed: the
  // appointment is real whether or not the text lands.
  const confirm = () =>
    textConfirmation(organizationId, appointment.id, lead.id, phone, async () =>
      confirmationBody({ ...(await about()), depositPaidMinor: credit })
    );
  let textSent = false;
  if (online) online.later(confirm);
  else textSent = await confirm();

  // The day as well as the time, so the read-back is the tool's words rather
  // than the model's own calendar arithmetic.
  const bookedDay = spokenDay(zonedDateString(appointment.startsAt, cfg.timeZone), cfg.timeZone);
  const bookedWhen =
    `${bookedDay === "today" || bookedDay === "tomorrow" ? bookedDay : `on ${bookedDay}`} ` +
    `at ${spokenTime(appointment.startsAt.toISOString(), cfg.timeZone)}`;

  return {
    success: true,
    today,
    startsAt: zonedIsoString(appointment.startsAt, cfg.timeZone),
    bookingNumber: appointment.bookingNumber,
    stylist: stylist.name,
    service: service.name,
    clientName,
    // The record it went on: a chat is filed under it (chat-booking.ts).
    leadId: lead.id,
    textSent,
    usedCallerId: usedCallerId,
    patchTestRequired: needsSkinTest,
    ...(onFile ? { patchTestOnRecord: onFile } : {}),
    message:
      `Booked: ${service.name} for ${clientName} with ${stylist.name} ${bookedWhen}. Say only ` +
      (textSent
        ? `that it is booked and a text is on its way, then ask if there is anything else: "That's booked, and a text is on its way. Anything else?"`
        : // Why it failed is not the caller's business, and a guess ("a
          // landline?") is wrong whenever it was our side that failed.
          `that it is booked, then ask if there is anything else. Do NOT promise a text: one could not be sent.`) +
      // Everything else was in the read-back: the details, and the skin test
      // for a new colour client. Asking afterwards whether a caller-ID
      // number is right questioned something they could not change and had
      // just been told was done; it only sounded unsure.
      " Do not repeat the details" +
      (usedCallerId ? ", and do not read the number out or ask whether it is right" : "") +
      "." +
      // A model left to explain the skin test invented one: "Jo will do it
      // as part of the colour appointment", which is the one thing it is not.
      (needsSkinTest
        ? " The skin test was in the read-back; if they ask again, it is separate, at the salon, and the salon will arrange it."
        : ""),
  };
}

/**
 * Text a client that they are booked in, and record on the appointment
 * whether it went, so staff see a failure there rather than hear of it from
 * an unhappy client. True when it went. Never throws: the booking is made,
 * and nothing about its text may come back as if it were not.
 */
async function textConfirmation(
  organizationId: string,
  appointmentId: string,
  leadId: string,
  phone: string,
  body: () => Promise<string>
): Promise<boolean> {
  let sent = false;
  try {
    const sms = await sendSms(organizationId, phone, await body());
    sent = sms.ok;
    if (!sms.ok) console.warn(`[SMS] Confirmation not sent for appointment ${appointmentId}: ${sms.reason}`);
    await prisma.appointment.update({
      where: { id: appointmentId },
      data: sms.ok
        ? { confirmationSentAt: new Date(), confirmationError: null }
        : { confirmationError: sms.reason },
    });
    await prisma.lead.update({ where: { id: leadId }, data: { status: "resolved" } });
  } catch (err) {
    console.error(`[SMS] Could not finish confirming appointment ${appointmentId}:`, err);
  }
  return sent;
}

/**
 * Take away the client card a booking on the website made for itself and then
 * did not use. Only one from the website with nothing on it. Never throws.
 */
async function dropUnusedClient(organizationId: string, leadId: string): Promise<void> {
  await prisma.lead
    .deleteMany({
      where: { id: leadId, organizationId, source: "website", appointments: { none: {} }, callbacks: { none: {} } },
    })
    .catch((err) => console.error("[ONLINE BOOKING] Could not remove an unused client card:", err));
}
