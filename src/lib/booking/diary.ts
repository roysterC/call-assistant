/**
 * Putting an appointment in the diary, and moving one.
 *
 * On a Google diary a booking is two writes: the calendar event, then our
 * record of it. On our own (native) diary the record IS the booking, so the
 * check that the chair is free and the insert that takes it must happen as
 * one step — otherwise two callers offered the same 2pm can both be told yes.
 *
 * That step holds a transaction-scoped advisory lock on the stylist for the
 * length of check-and-write. Two bookings for different stylists never wait
 * on each other; two for the same stylist queue, and the second one sees the
 * first one's row. A Google diary holds the same lock across its free/busy
 * check, the event and our row, so its bookings queue the same way; an event
 * we then fail to record is taken off the calendar again. They wait in line
 * for it first (turns.ts), as each holds a database connection throughout.
 *
 * A booking's status changes here too (changeAppointmentStatus): putting a
 * cancelled booking or a no-show back takes the chair again, so it is held to
 * the same lock and the same check as making one.
 *
 * Blocked time (lunch, holidays, closures) is checked in the same step, on
 * either diary: a phone booking into a block is refused exactly like one into
 * another booking. The desk may book into either, as it may overbook.
 */

import { prisma } from "@/lib/prisma";
import { byTechnician, technicianIdFor } from "@/lib/technicians";
import {
  insertNumberedAppointment,
  type NewAppointment,
  type Tx,
} from "@/lib/booking-number";
import type { Prisma } from "@/generated/prisma/client";
import { parseTimezone } from "@/lib/business-hours";
import {
  blockApplies,
  expandBlocks,
  type BlockOccurrence,
} from "@/lib/time-blocks";
import type { BusyBlock } from "./availability";
import { inTurn, NoTurn } from "./turns";
import { canCreateBooking, type BookingProvider, type BookingWrite, type WritableProvider } from "./types";

/** Statuses that hold a chair. Cancelled and no-show time is free again. */
const OCCUPYING_STATUSES = ["booked", "completed"];

/**
 * Serialise every check-and-write for one technician at one salon: by her id,
 * so a rename cannot split the lock. `technicianId` when the caller has it
 * already (a booking's own, which still says who after she leaves the team).
 */
async function lockStylist(tx: Tx, organizationId: string, stylistName: string, technicianId?: string | null) {
  const who = technicianId ?? (await technicianIdFor(tx, organizationId, stylistName)) ?? stylistName.toLowerCase();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}), hashtext(${who}))`;
}

/** The first appointment holding `stylistName`'s chair within [start, end). */
export async function findClash(
  db: Tx | typeof prisma,
  organizationId: string,
  stylistName: string,
  start: Date,
  end: Date,
  opts: {
    excludeId?: string;
    /** Only bookings written or changed since then. */
    since?: Date;
    /** Hers, when the caller has it: a booking's own. */
    technicianId?: string | null;
  } = {}
) {
  // Hers by id (src/lib/technicians.ts), so a rename cannot hide her bookings.
  const technicianId = opts.technicianId ?? (await technicianIdFor(db, organizationId, stylistName));
  return db.appointment.findFirst({
    where: {
      organizationId,
      ...byTechnician(technicianId, stylistName),
      status: { in: OCCUPYING_STATUSES },
      startsAt: { lt: end },
      endsAt: { gt: start },
      ...(opts.excludeId ? { id: { not: opts.excludeId } } : {}),
      ...(opts.since ? { updatedAt: { gte: opts.since } } : {}),
    },
    select: { id: true, startsAt: true, endsAt: true, serviceText: true, lead: { select: { name: true } } },
  });
}

/**
 * Every stretch of blocked time overlapping [from, to), for anyone.
 *
 * Weekly blocks are read whole and expanded here; a salon has a handful, and
 * filtering the rule in SQL would mean re-implementing the expansion there.
 */
export async function blocksBetween(
  db: Tx | typeof prisma,
  organizationId: string,
  from: Date,
  to: Date,
  timeZone: string
): Promise<BlockOccurrence[]> {
  const rows = await db.timeBlock.findMany({
    where: {
      organizationId,
      OR: [{ repeat: "weekly" }, { startsAt: { lt: to }, endsAt: { gt: from } }],
    },
  });
  return expandBlocks(rows, from, to, timeZone);
}

async function salonTimeZone(db: Tx | typeof prisma, organizationId: string) {
  const settings = await db.organizationSettings.findUnique({
    where: { organizationId },
    select: { timezone: true },
  });
  return parseTimezone(settings?.timezone);
}

/** The first block keeping `stylistName` out of [start, end), if any. */
export async function findBlockClash(
  db: Tx | typeof prisma,
  organizationId: string,
  stylistName: string,
  start: Date,
  end: Date
): Promise<BlockOccurrence | null> {
  const timeZone = await salonTimeZone(db, organizationId);
  const blocks = await blocksBetween(db, organizationId, start, end, timeZone);
  const technicianId = await technicianIdFor(db, organizationId, stylistName);
  return blocks.find((b) => blockApplies(b, stylistName, technicianId)) ?? null;
}

/** Busy time per stylist (keyed lower-case) from our own appointments. */
export async function busyFromDiary(
  organizationId: string,
  stylistNames: string[],
  from: Date,
  to: Date
): Promise<Map<string, BusyBlock[]>> {
  const ids = await Promise.all(stylistNames.map((name) => technicianIdFor(prisma, organizationId, name)));
  const keyOf = new Map<string, string>();
  ids.forEach((id, i) => id && keyOf.set(id, stylistNames[i].toLowerCase()));
  const rows = await prisma.appointment.findMany({
    where: {
      organizationId,
      status: { in: OCCUPYING_STATUSES },
      startsAt: { lt: to },
      endsAt: { gt: from },
      OR: stylistNames.map((name, i) => byTechnician(ids[i], name)),
    },
    select: { stylistName: true, technicianId: true, startsAt: true, endsAt: true },
  });
  const out = new Map<string, BusyBlock[]>();
  for (const r of rows) {
    // Keyed by the name asked for: hers by id whatever the row's label says.
    const key = (r.technicianId && keyOf.get(r.technicianId)) || r.stylistName.toLowerCase();
    const list = out.get(key) ?? [];
    list.push({ start: r.startsAt, end: r.endsAt });
    out.set(key, list);
  }
  return out;
}

/** Not booked, and why: thrown inside a transaction so nothing in it is kept. */
class NotBooked extends Error {
  constructor(readonly refusal: DiaryRefusal) {
    super(refusal.reason);
  }
}

class SlotTaken extends NotBooked {
  constructor(reason: string) {
    super({ ok: false, conflict: true, reason });
  }
}

const TAKEN = "That time was taken while we were talking.";

/**
 * Why a block refused a booking, as the phone agent will say it. The label is
 * left out on purpose: it is written for staff ("Doctor's appointment") and
 * the agent would read it to the caller.
 */
function blockedReason(stylistName: string, block: BlockOccurrence): string {
  return block.stylistName === null
    ? "The salon is closed then."
    : `${stylistName} is not available then.`;
}

/** Everything about an appointment except where the diary put it. */
type AppointmentRecord = Omit<
  NewAppointment,
  "startsAt" | "endsAt" | "googleEventId" | "googleCalendarId"
>;

/** Why an online booking was turned away for how many there have been (online-booking/limits.ts). */
export type LimitReached = "number" | "network" | "salon";

type DiaryRefusal = { ok: false; reason: string; conflict?: boolean; limited?: LimitReached };

type DiaryResult<T> = { ok: true; appointment: T } | DiaryRefusal;

/** Long enough for Google's two answers (its own calls give up at ten seconds each) inside the lock. */
const GOOGLE_TRANSACTION = { timeout: 45_000, maxWait: 10_000 };

/**
 * One transaction of the diary's: straight away on our own diary, and in the
 * salon's turn when Google is asked something inside it.
 */
function diaryTransaction<T>(organizationId: string, asksGoogle: boolean, work: (tx: Tx) => Promise<T>): Promise<T> {
  return asksGoogle
    ? inTurn(organizationId, () => prisma.$transaction(work, GOOGLE_TRANSACTION))
    : prisma.$transaction(work);
}

/** What went wrong as a refusal, when it is one: anything else is thrown on. */
function asRefusal(err: unknown): DiaryRefusal {
  if (err instanceof NotBooked) return err.refusal;
  if (err instanceof NoTurn) return { ok: false, reason: err.message };
  throw err;
}

/** Google may take a moment to call a time busy after an event goes in: ours from the last while are checked too. */
const JUST_WRITTEN_MS = 2 * 60_000;

/** What bookAppointment is told beyond the booking itself. */
interface BookOptions {
  /**
   * A last question before the row is written, asked inside the same
   * transaction: whether this salon, or this number, has had all the online
   * bookings it may (online-booking/limits.ts).
   */
  limit?: (tx: Tx) => Promise<LimitReached | null>;
}

type Booked = Awaited<ReturnType<typeof insertNumberedAppointment>>;

/**
 * Book `write` into the diary and record it as `record`.
 *
 * The result is the same whichever diary the salon is on, so callers do not
 * branch: ok means the chair is taken and the appointment is numbered.
 *
 * `record.onlineKey` makes it safe to ask twice: the second time gives back
 * the booking the first one made (`repeat`), and writes nothing.
 */
export async function bookAppointment(
  provider: WritableProvider,
  write: BookingWrite,
  record: AppointmentRecord,
  opts: BookOptions = {}
): Promise<DiaryResult<Booked> & { repeat?: boolean }> {
  const { organizationId, stylistName } = write;
  const startsAt = new Date(write.startsAt);
  const endsAt = new Date(startsAt.getTime() + write.durationMinutes * 60_000);
  const native = provider.id === "native";
  /** The calendar event, once there is one: to take off again if our row does not follow. */
  let event = null as CalendarEvent | null;

  try {
    return await diaryTransaction(organizationId, !native, async (tx) => {
      const before = record.onlineKey ? await bookedWithKey(tx, organizationId, record.onlineKey) : null;
      if (before) return { ok: true as const, appointment: before, repeat: true };

      await lockStylist(tx, organizationId, stylistName);
      // A desk overbook is a decision made looking at the diary; a caller
      // cannot see it, so the phone never gets one.
      if (!write.allowOverlap) {
        await refuseIfBusy(tx, organizationId, stylistName, startsAt, endsAt, { native });
      }
      const limited = await opts.limit?.(tx);
      if (limited) throw new NotBooked({ ok: false, limited, reason: "Too many online bookings." });
      if (native) {
        return { ok: true as const, appointment: await insertNumberedAppointment(tx, { ...record, startsAt, endsAt }) };
      }

      const written = await provider.createBooking(write);
      if (!written.ok) throw new NotBooked(written);
      event = { ref: written.ref, calendarId: written.calendarId };
      const appointment = await insertNumberedAppointment(tx, {
        ...record,
        startsAt: new Date(written.startsAt),
        endsAt: new Date(written.endsAt),
        googleEventId: written.ref,
        googleCalendarId: written.calendarId ?? null,
      });
      return { ok: true as const, appointment };
    });
  } catch (err) {
    if (event) await takeOffCalendar(provider, organizationId, event);
    return asRefusal(err);
  }
}

/**
 * The booking already made with this key, if there is one. Waits for another
 * request with the same key to finish first, so two sent at once make one
 * booking whoever each of them would have been with.
 */
async function bookedWithKey(tx: Tx, organizationId: string, onlineKey: string): Promise<Booked | null> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`online|${organizationId}`}), hashtext(${onlineKey}))`;
  return tx.appointment.findFirst({ where: { organizationId, onlineKey }, include: { lead: true } });
}

/**
 * Throws SlotTaken when the time is booked or blocked out. On a Google diary
 * the calendar itself says what is booked (createBooking asks it), and staff
 * move things there without telling us, so only our own latest writes are
 * checked here: the ones Google may not be showing yet.
 */
async function refuseIfBusy(
  tx: Tx,
  organizationId: string,
  stylistName: string,
  start: Date,
  end: Date,
  opts: { native: boolean; excludeId?: string }
) {
  const since = opts.native ? undefined : new Date(Date.now() - JUST_WRITTEN_MS);
  if (await findClash(tx, organizationId, stylistName, start, end, { excludeId: opts.excludeId, since })) {
    throw new SlotTaken(TAKEN);
  }
  const block = await findBlockClash(tx, organizationId, stylistName, start, end);
  if (block) throw new SlotTaken(blockedReason(stylistName, block));
}

interface CalendarEvent {
  ref: string;
  calendarId?: string;
}

/** Undo a calendar event whose booking was not kept. Never throws: what went wrong is already on its way back. */
async function takeOffCalendar(provider: WritableProvider, organizationId: string, event: CalendarEvent): Promise<void> {
  try {
    if (!provider.cancelBooking) throw new Error(`${provider.id} bookings cannot be cancelled from here`);
    await provider.cancelBooking(organizationId, event.ref, event.calendarId);
  } catch (err) {
    console.error(`[DIARY] Event ${event.ref} has no booking and could not be removed from ${event.calendarId}:`, err);
  }
}

/** What is needed of an appointment to move it. */
interface MovableAppointment {
  id: string;
  organizationId: string;
  googleEventId: string | null;
  googleCalendarId: string | null;
  lead: { id: string; name: string | null; phone: string | null; email?: string | null };
}

interface AppointmentMove {
  startsAt: Date;
  durationMinutes: number;
  stylistName: string;
  /** For the calendar event on a Google diary. */
  serviceName: string;
  /**
   * Move onto another booking or into blocked time. Only the desk, which can
   * see what it is doing; the phone never gets one.
   */
  allowOverlap?: boolean;
}

/**
 * Move an appointment — new time, new stylist or new length — on whichever
 * diary the salon is on. The desk and the phone both come through here, so a
 * move means the same thing wherever it was made.
 *
 * On the native diary it is one locked check-and-update, checked against
 * everyone else's bookings but not its own old slot, so moving 2pm to 2:30 is
 * not refused for overlapping itself.
 *
 * On Google the new slot is booked BEFORE the old one is released: if the new
 * time turned out to be taken, releasing first would leave the client with no
 * appointment at all. It is released once our record says the new time, so a
 * move that fails leaves the old one as it was; if it then cannot be removed
 * the move still stands, and a line in the notes says so.
 */
export async function moveAppointment(
  provider: WritableProvider,
  appt: MovableAppointment,
  move: AppointmentMove,
  /** Anything else to change on the appointment in the same write. */
  data: Prisma.AppointmentUncheckedUpdateInput = {}
): Promise<
  DiaryResult<{ id: string; startsAt: Date; endsAt: Date }> & {
    /** False when a Google event for the old time could not be removed. */
    oldCleared?: boolean;
  }
> {
  const { organizationId } = appt;
  const endsAt = new Date(move.startsAt.getTime() + move.durationMinutes * 60_000);
  const native = provider.id === "native";
  const placed = {
    startsAt: move.startsAt,
    endsAt,
    stylistName: move.stylistName,
    technicianId: await technicianIdFor(prisma, organizationId, move.stylistName),
    durationMinutes: move.durationMinutes,
  };
  let event = null as CalendarEvent | null;

  let appointment: { id: string; startsAt: Date; endsAt: Date };
  try {
    appointment = await diaryTransaction(organizationId, !native, async (tx) => {
      await lockStylist(tx, organizationId, move.stylistName);
      if (!move.allowOverlap) {
        await refuseIfBusy(tx, organizationId, move.stylistName, move.startsAt, endsAt, { native, excludeId: appt.id });
      }
      let calendar: Prisma.AppointmentUncheckedUpdateInput = {};
      if (!native) {
        const written = await provider.createBooking({
          organizationId,
          startsAt: move.startsAt.toISOString(),
          durationMinutes: move.durationMinutes,
          serviceName: move.serviceName,
          stylistName: move.stylistName,
          clientName: appt.lead.name || appt.lead.phone || "Client",
          clientPhone: appt.lead.phone ?? "",
          clientEmail: appt.lead.email ?? null,
          leadId: appt.lead.id,
          allowOverlap: move.allowOverlap,
        });
        if (!written.ok) throw new NotBooked(written);
        event = { ref: written.ref, calendarId: written.calendarId };
        calendar = {
          startsAt: new Date(written.startsAt),
          endsAt: new Date(written.endsAt),
          googleEventId: written.ref,
          googleCalendarId: written.calendarId ?? null,
        };
      }
      return tx.appointment.update({
        where: { id: appt.id },
        data: { ...data, ...placed, ...calendar },
        select: { id: true, startsAt: true, endsAt: true },
      });
    });
  } catch (err) {
    if (event) await takeOffCalendar(provider, organizationId, event);
    return asRefusal(err);
  }
  if (native || !appt.googleEventId || !provider.cancelBooking) return { ok: true, appointment, oldCleared: true };

  try {
    await provider.cancelBooking(organizationId, appt.googleEventId, appt.googleCalendarId ?? undefined);
    return { ok: true, appointment, oldCleared: true };
  } catch (err) {
    console.error("[DIARY] Releasing the old slot failed:", err);
  }
  // Moved all the same: the note asks the desk to take the old entry out.
  if (typeof data.notes === "string") {
    await prisma.appointment
      .update({
        where: { id: appt.id },
        data: { notes: `${data.notes} — OLD CALENDAR ENTRY NOT REMOVED, delete it by hand` },
      })
      .catch((err) => console.error("[DIARY] Could not note the old calendar entry:", err));
  }
  return { ok: true, appointment, oldCleared: false };
}

// -------------------------------------------------------------------------
// Status
// -------------------------------------------------------------------------

export type AppointmentStatus = "booked" | "cancelled" | "completed" | "no_show";

/**
 * Where each status may go from the desk. A finished booking goes back to
 * booked (Undo) before it becomes anything else, so nothing takes a chair
 * again without passing the check that it is still free.
 */
const NEXT_STATUS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  booked: ["cancelled", "completed", "no_show"],
  cancelled: ["booked"],
  completed: ["booked"],
  no_show: ["booked"],
};

/** Whether a booking may go from one status to another. To the same one is always fine: nothing changes. */
export function statusCanGo(from: string, to: string): boolean {
  return from === to || (NEXT_STATUS[from as AppointmentStatus] ?? []).some((s) => s === to);
}

/** Whether going from one status to another takes the stylist's time again. */
export function takesChairAgain(from: string, to: string): boolean {
  return !OCCUPYING_STATUSES.includes(from) && OCCUPYING_STATUSES.includes(to);
}

type StatusChange =
  | {
      ok: true;
      from: string;
      appointment: Prisma.AppointmentGetPayload<object>;
      /** Put back, but with something left for the desk to do in the calendar. */
      warning?: string;
    }
  | {
      ok: false;
      reason: string;
      /** The desk may still put it back, knowing the reason (`anyway`), as it may overbook. */
      canOverride?: boolean;
    };

/**
 * Change a booking's status, and anything given with it (what was paid, a
 * note), as one step.
 *
 * The booking is read again once its row is held, so two people changing it
 * take turns. Putting one back (Undo) takes the stylist's lock too, so it
 * sees one made for the same time a moment earlier; nothing else does, as
 * that lock can be held for as long as Google takes to answer somebody else's
 * booking. On a Google diary, one put back whose calendar entry has since
 * been deleted is given a new one, or its time would show as free.
 */
export async function changeAppointmentStatus(
  /** The salon's diary, when putting a booking back; null when that is not what this does. */
  provider: BookingProvider | null,
  where: { organizationId: string; id: string },
  to: AppointmentStatus,
  data: Prisma.AppointmentUncheckedUpdateInput = {},
  opts: {
    /** Put it back over whatever has its time now, and whether or not the calendar can be written to. */
    anyway?: boolean;
  } = {}
): Promise<StatusChange> {
  const { organizationId, id } = where;
  const anyway = opts.anyway ?? false;
  const seen = await prisma.appointment.findFirst({
    where,
    select: { stylistName: true, technicianId: true, status: true },
  });
  if (!seen) return { ok: false, reason: GONE };
  const puttingBack = takesChairAgain(seen.status, to);
  const google = puttingBack && provider?.id === "google" && canCreateBooking(provider) ? provider : null;
  let event = null as CalendarEvent | null;

  try {
    return await diaryTransaction(organizationId, google !== null, async (tx): Promise<StatusChange> => {
      if (puttingBack) await lockStylist(tx, organizationId, seen.stylistName, seen.technicianId);
      await tx.$executeRaw`SELECT 1 FROM ca_appointments WHERE id = ${id} FOR UPDATE`;
      const a = await tx.appointment.findFirst({ where, include: { lead: true } });
      if (!a) return { ok: false, reason: GONE };
      if (!statusCanGo(a.status, to)) {
        return { ok: false, reason: `This booking is already marked as ${STATUS_WORDS[a.status] ?? a.status}. Undo that first.` };
      }

      let calendar: Prisma.AppointmentUncheckedUpdateInput = {};
      let warning: string | undefined;
      if (takesChairAgain(a.status, to)) {
        // Changed by somebody else since it was looked up: the lock held, if any, is not for this.
        if (!puttingBack || a.technicianId !== seen.technicianId || a.stylistName !== seen.stylistName) {
          return { ok: false, reason: "This booking has just been changed. Close it and open it again." };
        }
        const problem = anyway ? null : await whyNotBack(tx, a);
        if (problem) return { ok: false, canOverride: true, reason: problem };

        const there = google ? await stillOnCalendar(google, a) : true;
        if (there === null) {
          if (!anyway) {
            return { ok: false, canOverride: true, reason: "The Google calendar could not be reached, so nothing was changed." };
          }
          warning = "Put back, but the Google calendar could not be reached. Check this booking is still in it.";
        }
        if (google && there === false) {
          const written = await google.createBooking({
            organizationId,
            startsAt: a.startsAt.toISOString(),
            durationMinutes: a.durationMinutes,
            serviceName: a.serviceText,
            stylistName: a.stylistName,
            clientName: a.lead.name || a.lead.phone || "Client",
            clientPhone: a.lead.phone ?? "",
            clientEmail: a.lead.email,
            leadId: a.leadId,
            allowOverlap: anyway,
          });
          if (written.ok) {
            event = { ref: written.ref, calendarId: written.calendarId };
            calendar = { googleEventId: written.ref, googleCalendarId: written.calendarId ?? null };
          } else if (!anyway) {
            return {
              ok: false,
              canOverride: true,
              reason: written.conflict
                ? "Something else is in the Google calendar at that time now."
                : "It could not be put back in the Google calendar, so nothing was changed.",
            };
          } else {
            // Its old entry has gone, so there is none to move or delete later.
            calendar = { googleEventId: null, googleCalendarId: null };
            warning = "Put back, but it could not be added to the Google calendar. Add it there by hand, or its time will show as free.";
          }
        }
      }

      const appointment = await tx.appointment.update({ where: { id }, data: { ...data, ...calendar, status: to } });
      return { ok: true, from: a.status, appointment, ...(warning ? { warning } : {}) };
    });
  } catch (err) {
    if (event && google) await takeOffCalendar(google, organizationId, event);
    if (err instanceof NoTurn) {
      return { ok: false, reason: "The Google calendar is taking too long to answer, so nothing was changed. Please try again." };
    }
    throw err;
  }
}

/** What has a booking's time now that it is being put back, or null when nothing has. */
async function whyNotBack(
  tx: Tx,
  a: { id: string; organizationId: string; stylistName: string; technicianId: string | null; startsAt: Date; endsAt: Date }
): Promise<string | null> {
  const taken = await findClash(tx, a.organizationId, a.stylistName, a.startsAt, a.endsAt, {
    excludeId: a.id,
    technicianId: a.technicianId,
  });
  if (taken) return `That time has been booked since (${taken.lead.name ?? "another client"}, ${taken.serviceText}).`;
  const block = await findBlockClash(tx, a.organizationId, a.stylistName, a.startsAt, a.endsAt);
  if (!block) return null;
  return block.stylistName === null
    ? "The salon is now closed at that time."
    : `${a.stylistName} is blocked out at that time now.`;
}

const GONE = "This booking could not be found.";

const STATUS_WORDS: Record<string, string> = {
  booked: "booked",
  cancelled: "cancelled",
  completed: "done",
  no_show: "a no-show",
};

/** Whether a booking's calendar entry is still there (one never written is not), or null when the calendar cannot say. */
async function stillOnCalendar(
  provider: WritableProvider,
  a: { googleEventId: string | null; googleCalendarId: string | null }
): Promise<boolean | null> {
  if (!a.googleEventId || !a.googleCalendarId || !provider.hasBooking) return false;
  try {
    return await provider.hasBooking(a.googleEventId, a.googleCalendarId);
  } catch (err) {
    console.error(`[DIARY] Could not look up calendar event ${a.googleEventId}:`, err);
    return null;
  }
}
