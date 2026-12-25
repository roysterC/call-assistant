/**
 * How many bookings a salon's website makes before it has to be rung instead.
 *
 * The booking page, and the chat on the salon's site, are open to anyone and
 * ask for no code or account, so without a limit one person could fill a
 * salon's diary in seconds with names and numbers they made up. Three limits,
 * asked in the same step that writes the booking (bookAppointment's `limit`),
 * so any number sent at once are counted one after another:
 *
 * - A number may have only so many bookings still to come.
 * - One connection may make only so many for a salon, then one now and again.
 * - A salon takes only so many an hour, and a day, from numbers it has never
 *   seen. More for a bigger team. This is the one that holds when the others
 *   are got round with new numbers and addresses.
 *
 * A client the salon knows (one who has rung, been added at the desk, or had
 * a visit marked as done) is held only to the first, so a salon under attack
 * still takes its regulars.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { bookedByMessageNote } from "@/lib/booked-by";
import type { Tx } from "@/lib/booking-number";
import type { LimitReached } from "@/lib/booking/diary";
import { notifyKikai } from "@/lib/notify";
import { pushToUsers } from "@/lib/push";
import { rateLimit } from "@/lib/rate-limit";

/** Online bookings one number may have still to come: a parent and three children. */
export const MAX_UPCOMING_PER_NUMBER = 4;

/** From one connection, for one salon: this many at once, then one every half hour. */
const PER_NETWORK = { tokens: 4, refillPerSecond: 1 / (30 * 60) };

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * A booking made on the website: on the booking page, or by its chat, which
 * is the receptionist's ("voice", as Insights counts it) and says so in the notes.
 */
const ON_THE_WEBSITE: Prisma.AppointmentWhereInput = {
  OR: [{ source: "website" }, { source: "voice", notes: { contains: bookedByMessageNote("website") } }],
};

/** Online bookings a salon takes from numbers it does not know, by the size of its team. */
export function newNumberLimits(team: number): { hour: number; day: number } {
  return { hour: Math.max(10, team * 5), day: Math.max(25, team * 12) };
}

interface OnlineBooker {
  organizationId: string;
  /** E.164. */
  phone: string;
  /** The client card it goes on: in a chat, not always one with that number. */
  leadId: string;
  /** Where the request came from (rate-limit.ts), or null when it cannot be told. */
  network: string | null;
  /** How many people the salon takes bookings for. */
  team: number;
}

/**
 * The limit this booking would go over, or null when it may be made. Asked
 * inside the booking's own transaction, and last: a place on the connection's
 * limit is used up only by a booking about to be written.
 */
export async function onlineLimit(tx: Tx, b: OnlineBooker, now: Date = new Date()): Promise<LimitReached | null> {
  const { organizationId, phone, leadId } = b;
  // One at a time per salon, or several sent together would each count the
  // same bookings and all get in.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('online-limit'), hashtext(${organizationId}))`;

  const upcoming = await tx.appointment.count({
    where: {
      organizationId,
      ...ON_THE_WEBSITE,
      status: "booked",
      startsAt: { gt: now },
      lead: { OR: [{ phone }, { id: leadId }] },
    },
  });
  if (upcoming >= MAX_UPCOMING_PER_NUMBER) return "number";

  // Counted whatever has become of them since: cancelling a made-up booking
  // must not make room for the next one.
  const recent = await tx.appointment.findMany({
    where: { organizationId, ...ON_THE_WEBSITE, createdAt: { gt: new Date(now.getTime() - DAY_MS) } },
    select: { createdAt: true, lead: { select: { phone: true } } },
  });
  const known = await knownNumbers(tx, organizationId, [phone, ...recent.map((r) => r.lead.phone)]);
  if (known.has(phone)) return null;

  const fresh = recent.filter((r) => !r.lead.phone || !known.has(r.lead.phone));
  const lastHour = fresh.filter((r) => r.createdAt.getTime() > now.getTime() - HOUR_MS).length;
  const max = newNumberLimits(b.team);
  if (fresh.length >= max.day || lastHour >= max.hour) return "salon";

  if (b.network && !rateLimit("book-made", `${organizationId}:${b.network}`, PER_NETWORK).allowed) return "network";
  return null;
}

/**
 * Which of these numbers the salon knows: one on a client who did not come
 * from the website, or who has had a visit marked as done. A number typed on
 * the website makes a card of its own, which says nothing, and neither does a
 * booking whose time has passed: a made-up one nobody noticed looks the same.
 */
async function knownNumbers(
  tx: Tx,
  organizationId: string,
  phones: (string | null)[]
): Promise<Set<string>> {
  const asked = [...new Set(phones.filter((p): p is string => Boolean(p)))];
  const rows = await tx.lead.findMany({
    where: {
      organizationId,
      phone: { in: asked },
      anonymisedAt: null,
      OR: [
        { source: { not: "website" } },
        { appointments: { some: { status: "completed" } } },
      ],
    },
    select: { phone: true },
  });
  return new Set(rows.flatMap((r) => (r.phone ? [r.phone] : [])));
}

/**
 * Tell the salon, and Kikai, that its page has stopped taking new numbers:
 * either a very good day or somebody filling the diary, and a person has to
 * look to say which. Once a day for a salon. Never throws.
 */
export async function warnOfLimit(organizationId: string, team: number): Promise<void> {
  if (!rateLimit("book-limit-warning", organizationId, { tokens: 1, refillPerSecond: 1 / 86_400 }).allowed) return;
  const max = newNumberLimits(team);
  console.warn(`[ONLINE BOOKING] ${organizationId} has reached its limit for new numbers (${max.hour} an hour, ${max.day} a day)`);
  try {
    const [org, users] = await Promise.all([
      prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } }),
      prisma.user.findMany({ where: { organizationId }, select: { id: true } }),
    ]);
    await Promise.all([
      pushToUsers(
        users.map((u) => u.id),
        {
          title: "A lot of online bookings from new numbers",
          body: "New clients are asked to ring you for now. Check the diary for any bookings that look wrong.",
          url: "/calendar",
          tag: "online-limit",
        }
      ),
      notifyKikai({
        subject: `Online booking limit reached: ${org?.name ?? organizationId}`,
        lines: [
          `${org?.name ?? "A salon"} has had ${max.hour} online bookings in an hour, or ${max.day} in a day, from numbers it does not know.`,
          "New numbers are told to ring the salon until that eases. Clients it knows can still book.",
          "If they look made up, cancel them in the salon's diary.",
        ],
        button: "Open the salon in Admin",
        url: `${process.env.AUTH_URL?.replace(/\/+$/, "") ?? ""}/admin/organizations/${organizationId}`,
      }),
    ]);
  } catch (err) {
    console.error("[ONLINE BOOKING] Could not warn of the limit:", err);
  }
}
