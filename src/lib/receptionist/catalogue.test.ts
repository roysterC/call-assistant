import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The reply catalogue: exactly what the receptionist's tools answer, word for
 * word and field for field, in each situation they meet on calls. Recorded in
 * __snapshots__/catalogue.test.ts.snap.
 *
 * A restructure must leave every entry as it was. A change that is meant to
 * alter a reply shows up here as a diff to read, then accept with
 * `npx vitest run -u src/lib/receptionist/catalogue.test.ts`.
 */

const db = vi.hoisted(() => ({
  lead: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), upsert: vi.fn(), update: vi.fn() },
  /** The client a number reaches, as a test sets it: what a look-up by number finds. */
  holder: vi.fn(),
  appointment: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), count: vi.fn() },
  organizationSettings: { findUnique: vi.fn() },
  /** Deposits (src/lib/deposits): none unless a case says so. */
  payment: { findMany: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })), findUniqueOrThrow: vi.fn(async () => ({ id: "pay-1" })) },
}));
// Look-ups by number go to db.holder; the lock a client is chosen under
// (client-identity.ts) is a transaction that runs straight through.
vi.mock("@/lib/prisma", () => {
  const prisma: Record<string, unknown> = {
    ...db,
    lead: {
      ...db.lead,
      findFirst: async (a: { where?: { phone?: string } }) =>
        a.where?.phone ? db.holder(a.where.phone) : db.lead.findFirst(a),
      findMany: async (a: { where?: { phone?: string } }) =>
        a.where?.phone ? [await db.holder(a.where.phone)].filter(Boolean) : db.lead.findMany(a),
    },
    $executeRaw: async () => 0,
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  return { prisma };
});

// Open Tuesdays 09:00-18:00 and Saturdays 08:30-17:00. Jo does everything;
// Marcus does blow dries only.
const salon = vi.hoisted(() => ({
  timeZone: "Europe/London",
  hours: [
    { day: 2, closed: false, open: "09:00", close: "18:00" },
    { day: 6, closed: false, open: "08:30", close: "17:00" },
  ],
  services: [
    { name: "Blow dry", durationMinutes: 45, requiresPatchTest: false, priceMinor: 3000 },
    { name: "Root tint", durationMinutes: 90, requiresPatchTest: true, priceMinor: 6500 },
  ],
  stylists: [
    { name: "Jo", workingDays: [2, 6], services: [], bookable: true },
    { name: "Marcus", workingDays: [2, 6], services: ["Blow dry"], bookable: true },
  ],
  free: [] as Array<{ start: string; end: string; stylistName: string }>,
  forwardSearch: true,
}));
const written = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/booking", async (original) => ({
  ...(await original<typeof import("@/lib/booking")>()),
  getSalonConfig: async () => salon,
  getBookingProvider: async () => ({
    id: "native",
    get capabilities() {
      return { readAvailability: true, forwardSearch: salon.forwardSearch, createBooking: true };
    },
    getAvailability: async (q: { stylistName?: string }) =>
      salon.free.filter((f) => !q.stylistName || f.stylistName === q.stylistName),
    createBooking: async () => ({}),
    cancelBooking: async () => ({}),
  }),
}));
vi.mock("@/lib/booking/diary", async (original) => ({
  ...(await original<typeof import("@/lib/booking/diary")>()),
  bookAppointment: async (_p: unknown, write: { startsAt: string }, record: unknown) => {
    written.push({ booked: { write, record } });
    return { ok: true, appointment: { id: "appt-new", bookingNumber: 1050, startsAt: new Date(write.startsAt) } };
  },
  moveAppointment: async (_p: unknown, _appt: unknown, move: { startsAt: Date; durationMinutes: number }) => {
    written.push({ moved: move });
    return {
      ok: true,
      appointment: { id: "appt-1", startsAt: move.startsAt, endsAt: new Date(move.startsAt.getTime() + move.durationMinutes * 60_000) },
      oldCleared: true,
    };
  },
}));
// The deposit asked for, when a case asks for one, and Stripe (src/lib/deposits, tested there).
const deposit = vi.hoisted(() => ({ due: null as unknown }));
vi.mock("@/lib/deposits/ask", async (original) => ({
  ...(await original<typeof import("@/lib/deposits/ask")>()),
  depositDue: async () => deposit.due,
  paymentRow: (organizationId: string, due: { amountMinor: number; expiresAt: Date; terms: { kind: string } }) => ({ organizationId, token: "tok", kind: due.terms.kind, amountMinor: due.amountMinor, expiresAt: due.expiresAt }),
}));
vi.mock("@/lib/deposits/payments", async (original) => ({
  ...(await original<typeof import("@/lib/deposits/payments")>()),
  openCheckout: async () => ({ ok: true, url: "https://stripe/1" }),
  payUrl: (token: string) => `https://pay/${token}`,
  refundPayment: async () => ({ ok: true }),
}));
const noticed = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/booking-notices", () => ({
  noticeNewBooking: async (_org: string, booking: unknown) => {
    noticed.push(booking);
  },
}));
const texts = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/lib/sms", async (original) => ({
  ...(await original<typeof import("@/lib/sms")>()),
  sendSms: texts.send,
  smsStatus: async () => ({ ready: true, sender: "Shogo", problem: null }),
}));

import {
  handleBookAppointment,
  handleCancelAppointment,
  handleCheckAvailability,
  handleRescheduleAppointment,
} from "./actions";

const SARAH = "+447700900715"; // a regular: her own number
const CLAIRE = "+447700900721"; // a mum, whose daughter Amy books on her phone
const NEW = "+447700900799"; // nobody the salon knows

/** A free slot, in the salon's clock. */
const slot = (local: string, stylistName = "Jo") => ({ start: new Date(`${local}+01:00`).toISOString(), end: "", stylistName });
// Tuesday 29 September and Saturday 3 October.
const tuesday = ["09:00", "10:00", "11:00", "12:30", "14:00", "15:30"].map((t) => slot(`2026-09-29T${t}:00`));
const saturday = ["08:30", "13:00"].map((t) => slot(`2026-10-03T${t}:00`));

let visits = 0;
let patchTest: Date | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  // Saturday 26 September 2026, ten in the morning.
  vi.setSystemTime(new Date("2026-09-26T10:00:00+01:00"));
  vi.clearAllMocks();
  salon.free = [...tuesday, ...saturday];
  salon.forwardSearch = true;
  salon.stylists[0].services = [];
  salon.stylists[1].workingDays = [2, 6];
  written.length = 0;
  noticed.length = 0;
  deposit.due = null;
  db.payment.findMany.mockResolvedValue([]);
  visits = 0;
  patchTest = null;
  texts.send.mockResolvedValue({ ok: true, configured: true });
  db.holder.mockImplementation(async (phone: string) => {
    if (phone === SARAH) return { id: "lead-sarah", name: "Sarah Friend", phone: SARAH, email: null, patchTestAt: patchTest };
    if (phone === CLAIRE) return { id: "lead-claire", name: "Claire Burns", phone: CLAIRE, email: null, patchTestAt: null };
    return null;
  });
  db.lead.findMany.mockResolvedValue([]);
  db.lead.create.mockImplementation(async ({ data }) => ({ id: `lead-${data.name}`, email: null, phone: null, ...data }));
  db.lead.update.mockImplementation(async ({ where, data }) => ({ id: where.id, email: null, ...data }));
  db.appointment.count.mockImplementation(async ({ where }) => (where.leadId === "lead-sarah" ? visits : 0));
  const sarahsBooking = {
    id: "appt-1",
    bookingNumber: 1043,
    status: "booked",
    startsAt: new Date("2026-09-29T09:00:00+01:00"),
    durationMinutes: 45,
    serviceText: "Blow dry",
    stylistName: "Jo",
    clientType: "returning",
    patchTestRequired: false,
    notes: null,
    googleEventId: null,
    googleCalendarId: null,
    createdAt: new Date("2026-09-20T12:00:00Z"),
    lead: { id: "lead-sarah", name: "Sarah Friend", phone: SARAH, contactLead: null, patchTestAt: null },
  };
  db.appointment.findMany.mockImplementation(async () => [sarahsBooking]);
  db.appointment.findFirst.mockImplementation(async ({ where }) => (where?.bookingNumber === 1043 ? sarahsBooking : null));
  db.appointment.update.mockImplementation(async ({ where, data }) => ({ id: where.id, ...data }));
  db.organizationSettings.findUnique.mockResolvedValue({ businessName: "Shogo", contactPhone: "020 7431 7546" });
});
afterEach(() => vi.useRealTimers());

type P = Record<string, unknown>;
const check = (p: P) => handleCheckAvailability("org", p as Parameters<typeof handleCheckAvailability>[1]);
const book = (p: P, opts?: Parameters<typeof handleBookAppointment>[2]) =>
  handleBookAppointment("org", { customerPhone: "", ...p } as Parameters<typeof handleBookAppointment>[1], opts);
const move = (p: P) => handleRescheduleAppointment("org", p as unknown as Parameters<typeof handleRescheduleAppointment>[1]);
const cancel = (p: P) => handleCancelAppointment("org", p as Parameters<typeof handleCancelAppointment>[1]);

/** The reply, and anything written or texted on the way: all of it is the behaviour. */
async function record(run: () => Promise<unknown>) {
  const reply = await run();
  return {
    reply,
    written: [...written],
    texted: texts.send.mock.calls.map((c) => c.slice(1)),
    noticed: [...noticed],
  };
}

const NINA = { time: "2026-09-29T10:00:00+01:00", service: "blow dry", customerName: "Nina New", callerNumber: NEW };
const monday = () => vi.setSystemTime(new Date("2026-09-28T10:00:00+01:00"));
/** Her booking's payment, found only when it is asked for by its status. */
function paid(over: Record<string, unknown> = {}) {
  const p = {
    id: "pay-1", appointmentId: "appt-1", organizationId: "org", token: "tok", status: "paid", method: "stripe", amountMinor: 3000, refundedMinor: 0,
    refundHours: 48, lateAction: "keep", movedLate: false, checkoutSessionId: null, expiresAt: new Date("2026-09-26T11:00:00+01:00"), ...over,
  };
  db.payment.findMany.mockImplementation(async ({ where }) => ((where.status.in ?? [where.status]).includes(p.status) ? [p] : []));
}
const due = (kind = "deposit") =>
  (deposit.due = {
    amountMinor: 1000, commissionMinor: 0, stripeAccountId: "acct_1", expiresAt: new Date("2026-09-26T11:00:00+01:00"),
    terms: { kind, refundHours: 48, lateAction: "keep", policyText: null },
  });

const cases: Array<[string, () => Promise<unknown>, (() => void)?]> = [
  // --- check_availability ---
  ["check: no service named", () => check({ date: "Tuesday" })],
  ["check: a service the salon does not list", () => check({ date: "Tuesday", service: "balayage" })],
  ["check: a stylist who is not here", () => check({ date: "Tuesday", service: "blow dry", stylist: "Joe" })],
  ["check: a stylist who does not do the service", () => check({ date: "Tuesday", service: "root tint", stylist: "Marcus" })],
  ["check: no day named", () => check({ service: "blow dry" })],
  ["check: a day in the past", () => check({ date: "2020-01-01", service: "blow dry" })],
  ["check: a day with plenty free", () => check({ date: "Tuesday", service: "blow dry" })],
  ["check: the time asked for is free", () => check({ date: "Tuesday", service: "blow dry", time: "2pm" })],
  ["check: one time asked for as a narrow window, free", () => check({ date: "Tuesday", service: "blow dry", after: "14:00", before: "14:30" })],
  ["check: a window wider than an hour stays a window", () => check({ date: "Tuesday", service: "blow dry", after: "13:00", before: "16:00" })],
  ["check: the time asked for is taken", () => check({ date: "Tuesday", service: "blow dry", time: "1pm" })],
  ["check: the time asked for is after closing", () => check({ date: "Tuesday", service: "blow dry", time: "7pm" })],
  ["check: the time asked for runs past closing", () => check({ date: "Tuesday", service: "blow dry", time: "5:30pm" })],
  ["check: the time asked for is before opening", () => check({ date: "Tuesday", service: "blow dry", time: "8am" })],
  ["check: an afternoon", () => check({ date: "Tuesday", service: "blow dry", timeOfDay: "afternoon" })],
  ["check: after six, which has nothing", () => check({ date: "Tuesday", service: "blow dry", after: "18:00" })],
  ["check: a closed day", () => check({ date: "Monday", service: "blow dry" })],
  ["check: the soonest", () => check({ prefer: "earliest", service: "blow dry" })],
  ["check: a named stylist", () => check({ date: "Tuesday", service: "blow dry", stylist: "Jo" })],
  ["check: 'Saturday' said on a Saturday", () => check({ date: "Saturday", service: "blow dry" })],
  ["check: too late today", () => check({ date: "today", service: "blow dry" }), () => vi.setSystemTime(new Date("2026-09-26T17:20:00+01:00"))],
  ["check: nothing in two weeks", () => check({ date: "Tuesday", service: "blow dry" }), () => (salon.free = [])],
  ["check: a day nobody who does it works", () => check({ date: "Tuesday", service: "blow dry" }), () => {
    salon.free = [...saturday];
    salon.stylists[1].workingDays = [6];
    salon.stylists[0].services = ["Root tint"];
  }],
  ["check: nothing in a month either", () => check({ date: "Tuesday", service: "blow dry", lookFurther: true }), () => (salon.free = [])],
  ["check: a diary read one day at a time, empty", () => check({ date: "Tuesday", service: "blow dry" }), () => ((salon.forwardSearch = false), (salon.free = []))],
  ["check: staff asking", () => check({ date: "Tuesday", service: "blow dry", forStaff: true })],
  ["check: colour for someone new, inside the skin-test wait", () => check({ date: "Tuesday", service: "root tint", clientType: "new" })],
  ["check: colour for someone new, the day they named inside the skin-test wait", () => check({ date: "Tuesday", service: "root tint", clientType: "new" }), () => {
    vi.setSystemTime(new Date("2026-09-26T17:30:00+01:00"));
    salon.free = [...saturday];
  }],
  ["check: colour for a regular found on her record", () => check({ date: "Tuesday", service: "root tint", customerName: "Sarah Friend", callerNumber: SARAH }), () => (visits = 2)],
  ["check: colour for someone with a patch test on record", () => check({ date: "Tuesday", service: "root tint", callerNumber: SARAH }), () => (patchTest = new Date("2026-09-01T12:00:00Z"))],

  // --- book_appointment ---
  ["book: on caller ID, text sent", () => book({ time: "2026-09-29T10:00:00+01:00", service: "blow dry", customerName: "Sarah Friend", callerNumber: SARAH })],
  ["book: on caller ID, text not sent", () => book({ time: "2026-09-29T10:00:00+01:00", service: "blow dry", customerName: "Sarah Friend", callerNumber: SARAH }), () => texts.send.mockResolvedValue({ ok: false, configured: true, reason: "landline" })],
  ["book: a number read out", () => book({ time: "2026-09-29T10:00:00+01:00", service: "blow dry", customerName: "Nina New", customerPhone: "07700 900799" })],
  ["book: no name", () => book({ time: "2026-09-29T10:00:00+01:00", service: "blow dry", callerNumber: NEW })],
  ["book: a number that will not parse", () => book({ time: "2026-09-29T10:00:00+01:00", service: "blow dry", customerName: "Nina New", customerPhone: "0770" })],
  ["book: a stylist who is not here", () => book({ time: "2026-09-29T10:00:00+01:00", service: "blow dry", stylist: "Joe", customerName: "Nina New", callerNumber: NEW })],
  ["book: no stylist named, worked out from the slot", () => book({ time: "2026-09-29T14:00:00+01:00", service: "blow dry", customerName: "Nina New", callerNumber: NEW })],
  ["book: a time the diary did not offer", () => book({ time: "2026-09-29T13:00:00+01:00", service: "blow dry", stylist: "Jo", customerName: "Nina New", callerNumber: NEW })],
  ["book: colour, client type unknown", () => book({ time: "2026-09-29T10:00:00+01:00", service: "root tint", customerName: "Nina New", callerNumber: NEW })],
  ["book: colour for someone new, too soon", () => book({ time: "2026-09-29T10:00:00+01:00", service: "root tint", clientType: "new", customerName: "Nina New", callerNumber: NEW }), () => vi.setSystemTime(new Date("2026-09-26T17:30:00+01:00"))],
  ["book: colour for someone new, far enough ahead", () => book({ time: "2026-10-03T13:00:00+01:00", service: "root tint", clientType: "new", customerName: "Nina New", callerNumber: NEW })],
  ["book: a regular, returning from her record", () => book({ time: "2026-09-29T10:00:00+01:00", service: "root tint", customerName: "Sarah Friend", callerNumber: SARAH }), () => (visits = 3)],
  ["book: a patch test on record", () => book({ time: "2026-09-29T10:00:00+01:00", service: "root tint", customerName: "Sarah Friend", callerNumber: SARAH }), () => (patchTest = new Date("2026-09-01T12:00:00Z"))],
  ["book: a daughter on her mum's phone", () => book({ time: "2026-09-29T10:00:00+01:00", service: "blow dry", customerName: "Amy Burns", callerNumber: CLAIRE })],
  ["book: checked only, for the read-back", () => book({ time: "2026-09-29T14:00:00+01:00", service: "blow dry", customerName: "Nina New", callerNumber: NEW }, { dryRun: true })],
  ["book: checked only, a new colour client", () => book({ time: "2026-10-03T13:00:00+01:00", service: "root tint", clientType: "new", customerName: "Nina New", callerNumber: NEW }, { dryRun: true })],

  // --- reschedule_appointment and cancel_appointment ---
  ["move: her own booking, to a free time", () => move({ date: "Tuesday", time: "2026-09-29T14:00:00+01:00", callerNumber: SARAH })],
  ["move: to a time the diary did not offer (moves leave clashes to the diary's write)", () => move({ date: "Tuesday", time: "2026-09-29T13:00:00+01:00", stylist: "Jo", callerNumber: SARAH })],
  ["move: someone else's booking", () => move({ date: "Tuesday", time: "2026-09-29T14:00:00+01:00", callerNumber: NEW, bookingNumber: "1043" })],
  ["cancel: her own booking", () => cancel({ callerNumber: SARAH })],
  // Paid £30 on terms of 48 hours; it is Saturday and her booking is Tuesday at 9.
  ["cancel: in time, with a deposit paid", () => cancel({ callerNumber: SARAH }), () => paid()],
  ["cancel: too late, with a deposit paid: told first", () => cancel({ callerNumber: SARAH }), () => (paid(), monday())],
  ["cancel: too late, told, and still wants to", () => cancel({ callerNumber: SARAH, depositTold: true }), () => (paid(), monday())],
  ["cancel: too late, told, where the salon gives credit", () => cancel({ callerNumber: SARAH, depositTold: true }), () => (paid({ lateAction: "credit" }), monday())],
  ["cancel: far off now, but moved when it was too late to cancel", () => cancel({ callerNumber: SARAH }), () => paid({ movedLate: true })],
  ["cancel: in time, with a card saved", () => cancel({ callerNumber: SARAH }), () => paid({ kind: "card", status: "saved" })],
  ["cancel: too late, with a card saved: told first", () => cancel({ callerNumber: SARAH }), () => (paid({ kind: "card", status: "saved" }), monday())],
  ["cancel: too late, told the card can be charged", () => cancel({ callerNumber: SARAH, depositTold: true }), () => (paid({ kind: "card", status: "saved" }), monday())],
  ["move: too late to cancel, with a card saved", () => move({ date: "Tuesday", time: "2026-09-29T14:00:00+01:00", callerNumber: SARAH }), () => (paid({ kind: "card", status: "saved" }), monday())],
  ["move: with the card still to save", () => move({ date: "Tuesday", time: "2026-09-29T14:00:00+01:00", callerNumber: SARAH }), () => paid({ kind: "card", status: "awaiting" })],
  ["book: a card is needed, for the read-back", () => book(NINA, { dryRun: true, deposit: { by: "text", acceptedMinor: null } }), () => due("card")],
  ["book: the card agreed, its link texted", () => book(NINA, { deposit: { by: "text", acceptedMinor: 1000 } }), () => due("card")],
  ["move: too late to cancel, with a deposit paid", () => move({ date: "Tuesday", time: "2026-09-29T14:00:00+01:00", callerNumber: SARAH }), () => (paid(), monday())],
  ["move: with the deposit still to pay", () => move({ date: "Tuesday", time: "2026-09-29T14:00:00+01:00", callerNumber: SARAH }), () => paid({ status: "awaiting" })],
  ["book: a deposit is due, for the read-back", () => book(NINA, { dryRun: true, deposit: { by: "text", acceptedMinor: null } }), () => due()],
  ["book: a deposit is due that was never read back", () => book(NINA, { deposit: { by: "text", acceptedMinor: null } }), () => due()],
  ["book: the deposit agreed, its link texted", () => book(NINA, { deposit: { by: "text", acceptedMinor: 1000 } }), () => due()],
  ["book: the deposit agreed, but the text would not go: booked without", () => book(NINA, { deposit: { by: "text", acceptedMinor: 1000 } }), () => (due(), texts.send.mockResolvedValueOnce({ ok: false, configured: true, reason: "Unreachable" }))],
  ["book: the deposit agreed in a chat", () => book(NINA, { deposit: { by: "chat", acceptedMinor: 1000 } }), () => due()],
  ["book: a landline cannot be sent a link, so no deposit", () => book({ ...NINA, callerNumber: "+442079460123" }, { dryRun: true, deposit: { by: "text", acceptedMinor: null } }), () => due()],
  ["cancel: someone else's booking", () => cancel({ callerNumber: NEW, bookingNumber: "1043" })],
];

describe("the reply catalogue", () => {
  it.each(cases)("%s", async (_name, run, setUp) => {
    setUp?.();
    expect(await record(run)).toMatchSnapshot();
  });
});
