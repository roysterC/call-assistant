import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The tool handlers against a stand-in database and diary, for what the
 * simulated-caller stress test (scripts/receptionist-stress.ts) caught:
 * "caller_id" sent as the number to look up; a friend read, then allowed to
 * cancel, someone else's booking; times misread from UTC; "which stylist?"
 * for a slot two stylists could take; a mum's record renamed to her
 * daughter's; "fully booked" said of a day that had simply closed.
 */

const db = vi.hoisted(() => ({
  lead: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), upsert: vi.fn(), update: vi.fn() },
  /** The client a number reaches, as a test sets it: what a look-up by number finds. */
  holder: vi.fn(),
  appointment: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), count: vi.fn() },
  organizationSettings: { findUnique: vi.fn() },
  /** Deposits (src/lib/deposits/payments.ts, tested there): none unless a test says so. */
  payment: { findMany: vi.fn(), updateMany: vi.fn() },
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
// Saturdays 08:30 to 17:00, and a diary with nothing free, for the
// availability answers.
const salon = vi.hoisted(() => ({
  timeZone: "Europe/London",
  hours: [
    { day: 2, closed: false, open: "09:00", close: "18:00" },
    { day: 6, closed: false, open: "08:30", close: "17:00" },
  ],
  services: [
    { name: "Blow dry", durationMinutes: 45, requiresPatchTest: false, priceMinor: null },
    { name: "Root tint", durationMinutes: 90, requiresPatchTest: true, priceMinor: null },
  ],
  stylists: [
    { name: "Jo", workingDays: [2, 3, 4, 5, 6], services: [] },
    { name: "Marcus", workingDays: [2, 3, 4, 5, 6], services: [] },
  ],
  /** What the stand-in diary has free. Empty unless a test fills it. */
  free: [] as Array<{ start: string; end: string; stylistName: string }>,
  /** What the diary was asked, newest last. */
  asked: [] as Array<{ clientType?: string; searchDays?: number }>,
  /** Whether the stand-in diary can be read days ahead at once. */
  forwardSearch: false,
}));
const written = vi.hoisted(() => [] as Array<{ write: unknown; record: unknown }>);
vi.mock("@/lib/booking", async (original) => ({
  ...(await original<typeof import("@/lib/booking")>()),
  getSalonConfig: async () => salon,
  getBookingProvider: async () => ({
    id: "native",
    get capabilities() {
      return { readAvailability: true, forwardSearch: salon.forwardSearch, createBooking: true };
    },
    getAvailability: async (q: { stylistName?: string; clientType?: string }) => {
      salon.asked.push(q);
      return salon.free.filter((f) => !q.stylistName || f.stylistName === q.stylistName);
    },
    createBooking: async () => ({}),
  }),
}));
vi.mock("@/lib/booking/diary", async (original) => ({
  ...(await original<typeof import("@/lib/booking/diary")>()),
  bookAppointment: async (_provider: unknown, write: { startsAt: string }, record: unknown) => {
    written.push({ write, record });
    return { ok: true, appointment: { id: "appt-new", startsAt: new Date(write.startsAt) } };
  },
}));
const texts = vi.hoisted(() => ({ send: vi.fn(async () => ({ ok: false, configured: false, reason: "not in tests" })) }));
vi.mock("@/lib/sms", async (original) => ({
  ...(await original<typeof import("@/lib/sms")>()),
  sendSms: texts.send,
}));

import {
  handleCancelAppointment,
  handleBookAppointment,
  handleCheckAvailability,
  handleFindAppointment,
  runAction,
  handleSaveCustomerDetails,
  saysNotBooked,
} from "./actions";
import { lookupPhone, parseBookingNumber } from "./changes";
import { withCallerContext } from "./tools";

const SARAH = "+447700900715";
const OLIVIA = "+447700900714";
const CLAIRE = "+447700900721";

beforeEach(() => {
  vi.clearAllMocks();
  salon.free = [];
  salon.asked = [];
  salon.forwardSearch = false;
  written.length = 0;
  db.holder.mockImplementation(async (phone: string) =>
    phone === SARAH ? { id: "lead-sarah", name: "Sarah Friend", phone: SARAH } : null
  );
  // Nobody is reached through anybody's number unless a test says so.
  db.lead.findMany.mockResolvedValue([]);
  db.lead.create.mockImplementation(async ({ data }) => ({ id: `lead-${data.name}`, email: null, phone: null, ...data }));
  db.lead.update.mockImplementation(async ({ where, data }) => ({ id: where.id, email: null, ...data }));
  const sarahsBooking = {
    id: "appt-1",
    bookingNumber: 1043,
    startsAt: new Date(Date.now() + 3 * 86_400_000),
    serviceText: "Cut and finish",
    stylistName: "Jo",
    notes: null,
    googleEventId: null,
    lead: { id: "lead-sarah", name: "Sarah Friend", phone: SARAH, contactLead: null },
  };
  db.appointment.findMany.mockResolvedValue([sarahsBooking]);
  db.appointment.findFirst.mockImplementation(async ({ where }) => (where.bookingNumber === 1043 ? sarahsBooking : null));
  db.organizationSettings.findUnique.mockResolvedValue({ businessName: "Shogo", contactPhone: null });
  db.payment.findMany.mockResolvedValue([]);
  // Nobody has been in before unless a test says so.
  db.appointment.count.mockResolvedValue(0);
});

describe("lookupPhone", () => {
  it("uses caller ID when the model sends a placeholder instead of a number", () => {
    expect(lookupPhone("caller_id", SARAH)).toEqual({ ok: true, e164: SARAH, source: "callerId" });
    expect(lookupPhone("the number I'm ringing from", SARAH)).toMatchObject({ e164: SARAH });
    expect(lookupPhone(undefined, SARAH)).toMatchObject({ e164: SARAH });
  });

  it("uses a number that was actually said, and asks again for one that will not parse", () => {
    expect(lookupPhone("07700 900714", SARAH)).toEqual({ ok: true, e164: OLIVIA, source: "given" });
    expect(lookupPhone("0770", SARAH).ok).toBe(false);
  });

  it("has nothing to fall back to when caller ID is withheld", () => {
    expect(lookupPhone("this number", undefined).ok).toBe(false);
  });
});

describe("a booking is managed only from its own number", () => {
  const noDetails = (r: unknown) => {
    expect(r).toMatchObject({ found: false, notFromItsNumber: true });
    expect(JSON.stringify(r)).not.toMatch(/Sarah|Cut and finish|Jo\b|1043/);
  };

  it("finds the client's own booking from her number, even when the model sends 'caller_id'", async () => {
    const r = await handleFindAppointment("org", { customerPhone: "caller_id", callerNumber: SARAH });
    expect(r).toMatchObject({ found: true, service: "Cut and finish", stylist: "Jo" });
  });

  it("says a booking still waiting for its deposit is only held", async () => {
    db.payment.findMany.mockResolvedValue([{ id: "p1", amountMinor: 3000, expiresAt: new Date(Date.now() + 3_600_000), token: "t" }]);
    const r = await handleFindAppointment("org", { callerNumber: SARAH });
    expect(r).toMatchObject({ found: true, confirmed: false, depositUnpaid: { amount: "£30" } });
    expect(String(r.message)).toContain("NOT confirmed");
  });

  it("cancels for the client ringing from her own number", async () => {
    const r = await handleCancelAppointment("org", { callerNumber: SARAH });
    expect(r).toMatchObject({ success: true });
    expect(db.appointment.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "appt-1" }, data: expect.objectContaining({ status: "cancelled" }) })
    );
  });

  it("tells someone on another phone nothing, whatever name they give, and cancels nothing", async () => {
    for (const callerName of [undefined, "Olivia Hart", "Sarah", "Sarah Friend"]) {
      noDetails(await handleFindAppointment("org", { customerPhone: "07700 900 715", callerNumber: OLIVIA, callerName }));
      noDetails(await handleCancelAppointment("org", { customerPhone: "07700 900 715", callerNumber: OLIVIA, callerName }));
    }
    expect(db.appointment.update).not.toHaveBeenCalled();
  });

  it("tells a chat with no number of its own nothing (the website, Instagram, Messenger)", async () => {
    noDetails(await handleFindAppointment("org", { customerPhone: "07700 900 715", callerName: "Sarah Friend" }));
    noDetails(await handleCancelAppointment("org", { bookingNumber: "1043", bookingName: "Sarah Friend" }));
    expect(db.appointment.update).not.toHaveBeenCalled();
  });

  it("says the same whether or not there is a booking, so it gives nothing away", async () => {
    const onSarahs = await handleFindAppointment("org", { customerPhone: SARAH, callerNumber: OLIVIA });
    const onNobodys = await handleFindAppointment("org", { customerPhone: "07700 900 999", callerNumber: OLIVIA });
    expect(onSarahs).toEqual(onNobodys);
  });

  it("does not take a caller's number from the model, only from the line", () => {
    expect(withCallerContext("cancel_appointment", { callerNumber: SARAH }, null)).not.toHaveProperty("callerNumber");
    expect(withCallerContext("cancel_appointment", { callerNumber: SARAH }, OLIVIA)).toMatchObject({ callerNumber: OLIVIA });
  });
});

describe("by booking number", () => {
  it("reads the number however the model sent it", () => {
    expect(parseBookingNumber("1043")).toBe(1043);
    expect(parseBookingNumber("booking 1043")).toBe(1043);
    expect(parseBookingNumber("#10 43")).toBe(1043);
    expect(parseBookingNumber("the one on her text")).toBeNull();
    expect(parseBookingNumber(undefined)).toBeNull();
  });

  it("picks the booking out on the client's own number", async () => {
    const r = await handleFindAppointment("org", { bookingNumber: "1043", callerNumber: SARAH });
    expect(r).toMatchObject({ found: true, bookingNumber: 1043, service: "Cut and finish" });
  });

  it("does not open a booking on someone else's number, with the right name or not", async () => {
    for (const bookingName of [undefined, "Sarah Friend", "Nina Ward"]) {
      const r = await handleCancelAppointment("org", { bookingNumber: "1043", bookingName, callerNumber: OLIVIA });
      expect(r).toMatchObject({ success: false, found: false });
      expect(JSON.stringify(r)).not.toMatch(/Sarah|Cut and finish|Jo\b/);
    }
    expect(db.appointment.update).not.toHaveBeenCalled();
    expect(texts.send).not.toHaveBeenCalled();
  });

  it("lets the number a child is reached through manage her booking", async () => {
    const amys = {
      id: "appt-2",
      bookingNumber: 1044,
      startsAt: new Date(Date.now() + 3 * 86_400_000),
      serviceText: "Cut and finish",
      stylistName: "Jo",
      notes: null,
      googleEventId: null,
      lead: { id: "lead-amy", name: "Amy Burns", phone: null, contactLead: { name: "Claire Burns", phone: CLAIRE } },
    };
    db.appointment.findFirst.mockResolvedValue(amys);
    expect(await handleFindAppointment("org", { bookingNumber: "1044", callerNumber: CLAIRE })).toMatchObject({
      found: true,
      clientName: "Amy Burns",
    });
    expect(await handleFindAppointment("org", { bookingNumber: "1044", callerNumber: OLIVIA })).toMatchObject({ found: false });
  });

  it("finds nothing for a number that is not a booking, and changes nothing", async () => {
    const r = await handleCancelAppointment("org", { bookingNumber: "9999", callerNumber: SARAH });
    expect(r).toMatchObject({ success: false, found: false });
    expect(db.appointment.update).not.toHaveBeenCalled();
  });
});

describe("saysNotBooked", () => {
  it("puts the refusal first on a failed booking, once", () => {
    const r = saysNotBooked({ success: false, message: "Which stylist is that with?" });
    expect(r.message).toBe("NOT booked. Which stylist is that with?");
    expect(saysNotBooked(r).message).toBe(r.message);
  });

  it("leaves a successful booking alone", () => {
    expect(saysNotBooked({ success: true, message: "Booked." })).toEqual({ success: true, message: "Booked." });
  });
});

describe("save_customer_details for someone else's number", () => {
  it("leaves the client's name alone and says who the message is from", async () => {
    const r = await handleSaveCustomerDetails("org", {
      name: "Olivia Hart",
      phone: "07700 900715",
      callerNumber: SARAH,
      issue: "Sarah is ill, cancel Friday",
    });
    expect(r.message).toMatch(/^That number is Sarah Friend's, not Olivia Hart's: saved as a message/);
    const { where, data } = db.lead.update.mock.calls[0][0];
    expect(where).toEqual({ id: "lead-sarah" });
    expect(data).not.toHaveProperty("name");
    expect(data.issue).toBe("From Olivia Hart: Sarah is ill, cancel Friday");
  });

  it("still updates the name when it is the same person saying more of it", async () => {
    db.holder.mockResolvedValue({ id: "lead-sarah", name: "Sarah" });
    await handleSaveCustomerDetails("org", { name: "Sarah Friend", phone: "07700 900715", callerNumber: SARAH });
    expect(db.lead.update.mock.calls[0][0].data.name).toBe("Sarah Friend");
  });

  it("never gives her an email said on the phone in place of hers", async () => {
    db.holder.mockResolvedValue({ id: "lead-sarah", name: "Sarah Friend", email: "sarah@example.com" });
    await handleSaveCustomerDetails("org", { name: "Sarah Friend", email: "m@evil.test", callerNumber: SARAH });
    expect(db.lead.update.mock.calls[0][0].data).not.toHaveProperty("email");
  });

  it("files details given with a number only said on a new record, not hers", async () => {
    await handleSaveCustomerDetails("org", { name: "Olivia Hart", phone: "07700 900715", issue: "Cancel Friday" });
    expect(db.lead.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ name: "Olivia Hart", phone: SARAH, possibleDuplicateOfId: "lead-sarah" }),
    });
    expect(db.lead.update).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: "lead-sarah" } }));
  });
});

describe("check_availability: what is offered", () => {
  // Saturday morning; the salon's Tuesday (29th) and Saturday (3rd) ahead.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-26T10:00:00+01:00"));
    salon.forwardSearch = true;
  });
  afterEach(() => vi.useRealTimers());
  const slot = (iso: string, stylistName = "Jo") => ({ start: new Date(iso).toISOString(), end: "", stylistName });
  type Answer = { available: boolean; exact?: boolean; options: Array<{ day: string; time: string; stylist?: string }>; message: string };
  const ask = (p: Record<string, unknown>) =>
    handleCheckAvailability("org", { service: "blow dry", ...p } as Parameters<typeof handleCheckAvailability>[1]) as unknown as Promise<Answer>;

  it("gives staff every free time on the day, with who is free, not a caller's two", async () => {
    salon.free = [
      slot("2026-09-29T10:00:00+01:00", "Jo"),
      slot("2026-09-29T10:00:00+01:00", "Marcus"),
      slot("2026-09-29T11:00:00+01:00", "Jo"),
      slot("2026-09-29T14:00:00+01:00", "Jo"),
      slot("2026-09-29T15:30:00+01:00", "Marcus"),
    ];
    const r = await ask({ date: "Tuesday", forStaff: true });
    expect(r.options).toHaveLength(5);
    expect(r.options.every((o) => o.stylist)).toBe(true);
    expect(r.message).toBe("Free on Tuesday: Jo at 10am, 11am and 2pm; Marcus at 10am and half past 3.");
    expect(r.message).not.toMatch(/Do not name a stylist|Offer these two/);
  });

  it("tells staff when the day is empty, and gives them the next day that is not", async () => {
    salon.free = [slot("2026-10-03T09:00:00+01:00", "Jo")];
    const r = await ask({ date: "Tuesday", forStaff: true });
    expect(r.message).toBe("Nothing free on Tuesday. Free on Saturday the 3rd: Jo at 9am.");
  });

  it("offers the time they asked for alone when it is free, without a stylist's name", async () => {
    salon.free = [slot("2026-09-29T10:00:00+01:00"), slot("2026-09-29T14:00:00+01:00", "Marcus")];
    const r = await ask({ date: "Tuesday", time: "2pm" });
    expect(r).toMatchObject({ available: true, exact: true });
    expect(r.options).toHaveLength(1);
    expect(r.options[0]).toMatchObject({ day: "Tuesday", time: "2pm" });
    expect(r.options[0]).not.toHaveProperty("stylist");
    expect(r.message).toMatch(/^2pm on Tuesday is free, and it is the time they asked for\./);
    expect(r.message).toMatch(/do not ask whether to book it first/);
    expect(r.message).not.toMatch(/Marcus|Jo\b/);
  });

  it("offers two choices, each with its day, never an open question or a list", async () => {
    salon.free = ["10:00", "11:00", "12:30", "14:00", "15:30"].map((t) => slot(`2026-09-29T${t}:00+01:00`));
    const r = await ask({ date: "Tuesday" });
    expect(r.options.map((o) => `${o.day} ${o.time}`)).toEqual(["Tuesday 10am", "Tuesday half past 12"]);
    expect(r.message).toMatch(/Offer these two, each with its day, and nothing else: Tuesday at 10am, or at half past 12\./);
    expect(r.message).toMatch(/Do not name a stylist/);
    expect(r.message).not.toMatch(/what time would suit/);
  });

  it("names the stylist when the caller asked for one", async () => {
    salon.free = [slot("2026-09-29T10:00:00+01:00"), slot("2026-09-29T14:00:00+01:00")];
    const r = await ask({ date: "Tuesday", stylist: "Jo" });
    expect(r.options[0]).toMatchObject({ stylist: "Jo" });
    expect(r.message).not.toMatch(/Do not name a stylist/);
  });

  it("says why the day they named is out, then offers the next two, on their own days", async () => {
    // Nothing Tuesday; Saturday the 3rd has two.
    salon.free = [slot("2026-10-03T09:00:00+01:00"), slot("2026-10-03T13:00:00+01:00")];
    const r = await ask({ date: "Tuesday" });
    expect(r.available).toBe(false);
    // The reason first (here, the stand-in salon has nobody on for it), then the two.
    expect(r.message).toMatch(/^Nobody who does blow dry works Tuesday .* Offer these two, each with its day/);
    expect(r.message).toMatch(/Saturday the 3rd at 9am, or at 1pm\./);
  });

  it("looks two weeks ahead, asks whether they can wait, and a month ahead only once they can", async () => {
    salon.free = [];
    const first = await ask({ date: "Tuesday" });
    expect(salon.asked.at(-1)).toMatchObject({ searchDays: 14 });
    expect(first.message).toMatch(/Nothing free for blow dry in the next two weeks\. Say so, and ask whether they could wait longer/);
    expect(first.message).toMatch(/lookFurther true/);

    const further = await ask({ date: "Tuesday", lookFurther: true });
    expect(salon.asked.at(-1)).toMatchObject({ searchDays: 31 });
    expect(further.message).toMatch(/Nothing free for blow dry in the next month\. Say so, and take a message/);
  });
});

describe("check_availability late on a Saturday", () => {
  // Saturday 26 September 2026, twenty past five: the salon closed at five.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-26T17:20:00+01:00"));
  });
  afterEach(() => vi.useRealTimers());

  it("says the day is over, not that it is booked up", async () => {
    const r = (await handleCheckAvailability("org", { date: "today", service: "blow dry" })) as { message: string };
    expect(r.message).toMatch(/too late in the day/);
    expect(r.message).not.toMatch(/Nothing free/);
  });

  it("says 'Saturday' was taken as a week today", async () => {
    const r = (await handleCheckAvailability("org", { date: "Saturday", service: "blow dry" })) as {
      date: string;
      message: string;
    };
    expect(r.date).toBe("2026-10-03");
    expect(r.message).toMatch(/^Today is Saturday, so "Saturday" was taken as a week today/);
  });

  it("tells the agent when the caller has a patch test on record, and not otherwise", async () => {
    salon.free = [{ start: "2026-09-29T12:15:00.000Z", end: "", stylistName: "Jo" }];
    const ask = () =>
      handleCheckAvailability("org", { date: "Tuesday", service: "root tint", callerNumber: SARAH }) as Promise<{
        patchTestOnRecord?: string;
        message: string;
      }>;

    const untested = await ask();
    expect(untested.patchTestOnRecord).toBeUndefined();
    expect(untested.message).not.toMatch(/patch test on record/);

    db.holder.mockResolvedValue({ id: "lead-sarah", name: "Sarah Friend", phone: SARAH, patchTestAt: new Date("2026-09-01T12:00:00Z") });
    const tested = await ask();
    expect(tested.patchTestOnRecord).toBe("1 September 2026");
    // Booked as returning without a word about it: nothing to say to the caller.
    expect(tested.message).not.toMatch(/patch test/);
  });

  it("checks a caller with a patch test on record as returning, so colour has no 48-hour wait", async () => {
    // Nothing free, so the answer comes from the lead-time rules alone.
    const ask = () =>
      handleCheckAvailability("org", { date: "Tuesday", service: "root tint", callerNumber: SARAH }) as Promise<{
        patchTestRequired?: boolean;
      }>;
    expect((await ask()).patchTestRequired).toBe(true);
    db.holder.mockResolvedValue({ id: "lead-sarah", name: "Sarah Friend", phone: SARAH, patchTestAt: new Date("2026-09-01T12:00:00Z") });
    expect((await ask()).patchTestRequired).toBeUndefined();
  });

  it("adds nothing when the day named is not today's", async () => {
    const r = (await handleCheckAvailability("org", { date: "Tuesday", service: "blow dry" })) as { message: string };
    expect(r.message).not.toMatch(/Today is/);
  });
});

describe("what the model sends", () => {
  it("answers a number where text was expected, rather than crashing", async () => {
    // The stress test found `service: 123` crashing on .trim(). Numbers are
    // turned into text before any handler sees them.
    const r = (await runAction("check_availability", "org", { date: "Tuesday", service: 123 })) as {
      message: string;
    };
    expect(r.message).toMatch(/"123"/);
  });
});

describe("book_appointment", () => {
  // Saturday morning; Jo and Marcus both free at quarter past one on Tuesday.
  const quarterPastOne = "2026-09-29T12:15:00.000Z";
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-26T10:00:00+01:00"));
    salon.free = ["Jo", "Marcus"].map((stylistName) => ({ start: quarterPastOne, end: "", stylistName }));
  });
  afterEach(() => vi.useRealTimers());

  it("takes the time the caller heard, and gives it back with the day, in the salon's clock", async () => {
    const r = (await handleBookAppointment("org", {
      date: "Tuesday",
      time: "2026-09-29T13:15:00+01:00",
      service: "blow dry",
      customerPhone: "07700 900714",
      customerName: "Olivia Hart",
    })) as { success: boolean; startsAt: string; stylist: string; message: string };
    expect(r.success).toBe(true);
    expect(r.startsAt).toBe("2026-09-29T13:15:00+01:00");
    expect(r.message).toMatch(/on Tuesday at quarter past 1/);
    // Two free and none named: the one check_availability offered, Jo, not "which stylist?".
    expect(r.stylist).toBe("Jo");
  });

  it("checked only, for the read-back: says what would be booked, and writes and texts nothing", async () => {
    const r = await handleBookAppointment(
      "org",
      {
        date: "Tuesday",
        time: "2026-09-29T13:15:00+01:00",
        service: "blow dry",
        customerPhone: "",
        customerName: "Olivia Hart",
        callerNumber: OLIVIA,
      },
      { dryRun: true }
    );
    expect(r).toMatchObject({
      success: true,
      ready: true,
      service: "Blow dry",
      // Who check_availability offered it with, worked out as the booking would.
      stylist: "Jo",
      startsAt: "2026-09-29T13:15:00+01:00",
      when: "Tuesday 29 September at quarter past 1",
      clientName: "Olivia Hart",
      phone: OLIVIA,
      usedCallerId: true,
      patchTestRequired: false,
    });
    expect(written).toHaveLength(0);
    expect(db.lead.create).not.toHaveBeenCalled();
    expect(db.lead.update).not.toHaveBeenCalled();
    expect(texts.send).not.toHaveBeenCalled();
  });

  it("checked only, still refuses what the booking would refuse", async () => {
    const r = await handleBookAppointment(
      "org",
      { time: quarterPastOne, service: "root tint", stylist: "Jo", customerPhone: "07700 900714", customerName: "Grace Hill" },
      { dryRun: true }
    );
    expect(r).toMatchObject({ success: false, needsClientType: true });
  });

  it("on caller ID, says the text is on its way to this phone, without asking whether the number is right", async () => {
    texts.send.mockResolvedValueOnce({ ok: true, configured: true } as never);
    const r = (await handleBookAppointment("org", {
      date: "Tuesday",
      time: "2026-09-29T13:15:00+01:00",
      service: "blow dry",
      customerPhone: "", // "the one I'm ringing from"
      customerName: "Olivia Hart",
      callerNumber: "+447700900714",
    })) as { success: boolean; usedCallerId: boolean; textSent: boolean; message: string };
    expect(r).toMatchObject({ success: true, usedCallerId: true, textSent: true });
    expect(r.message).toMatch(/a text is on its way/);
    expect(r.message).toMatch(/do not read the number out or ask whether it is right/);
    // The digits are not handed over, so there is nothing to read out.
    expect(r.message).not.toMatch(/900|714/);
  });

  it("when the text could not be sent, promises none, guesses no reason, and still does not read the number out", async () => {
    const r = (await handleBookAppointment("org", {
      date: "Tuesday",
      time: "2026-09-29T13:15:00+01:00",
      service: "blow dry",
      customerPhone: "", // "the one I'm ringing from"
      customerName: "Olivia Hart",
      callerNumber: "+442074317546",
    })) as { success: boolean; textSent: boolean; message: string };
    expect(r).toMatchObject({ success: true, textSent: false });
    expect(r.message).toMatch(/Do NOT promise a text/);
    expect(r.message).toMatch(/that it is booked/);
    expect(r.message).toMatch(/do not read the number out/);
    // A failure on our side is not the caller's phone being a landline.
    expect(r.message).not.toMatch(/landline/);
    expect(r.message).not.toMatch(/431|7546/);
  });

  it("books a daughter on her mum's phone as her own client, reached through her mum's number", async () => {
    db.holder.mockResolvedValue({ id: "lead-claire", name: "Claire Burns", phone: CLAIRE, email: null });
    const r = (await handleBookAppointment("org", {
      time: quarterPastOne,
      service: "blow dry",
      stylist: "Jo",
      customerPhone: "07700 900721",
      callerNumber: CLAIRE,
      customerName: "Amy Burns",
    })) as { success: boolean; message: string };
    expect(r.success).toBe(true);
    // Her own record, linked; her mum's left as it was.
    expect(db.lead.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ name: "Amy Burns", contactLeadId: "lead-claire" }),
    });
    expect(db.lead.update).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: "lead-claire" } }));
    expect(written[0].record).toMatchObject({ leadId: "lead-Amy Burns" });
    expect(written[0].write).toMatchObject({ clientName: "Amy Burns" });
    expect(r.message).toMatch(/for Amy Burns/);
    // The text goes to her mum, and greets her mum.
    expect(texts.send).toHaveBeenCalledWith("org", CLAIRE, expect.stringMatching(/^Hi Claire Burns, Amy is booked in/));
  });

  it("books her on the same record next time, and her mum on her own", async () => {
    db.holder.mockResolvedValue({ id: "lead-claire", name: "Claire Burns", phone: CLAIRE, email: null });
    db.lead.findMany.mockResolvedValue([{ id: "lead-amy", name: "Amy Burns", phone: null, email: null }]);
    const book = (customerName: string) =>
      handleBookAppointment("org", {
        time: quarterPastOne,
        service: "blow dry",
        stylist: "Jo",
        customerPhone: "07700 900721",
        callerNumber: CLAIRE,
        customerName,
      });
    await book("Amy");
    await book("Claire Burns");
    expect(db.lead.create).not.toHaveBeenCalled();
    expect(written.map((w) => (w.record as { leadId: string }).leadId)).toEqual(["lead-amy", "lead-claire"]);
  });

  it("fills in a surname for the same person rather than making a second record", async () => {
    db.holder.mockResolvedValue({ id: "lead-sarah", name: "Sarah", phone: SARAH, email: null });
    await handleBookAppointment("org", {
      time: quarterPastOne,
      service: "blow dry",
      stylist: "Jo",
      customerPhone: "07700 900715",
      callerNumber: SARAH,
      customerName: "Sarah Friend",
    });
    expect(db.lead.update).toHaveBeenCalledWith({ where: { id: "lead-sarah" }, data: { name: "Sarah Friend" } });
    expect(db.lead.create).not.toHaveBeenCalled();
  });

  describe("on a number only said, not rung from", () => {
    // Someone ringing from another phone, or a chat: the number they give
    // proves nothing (client-identity.ts).
    const bookAs = (customerName: string, extra: Record<string, unknown> = {}) =>
      handleBookAppointment("org", {
        time: quarterPastOne,
        service: "blow dry",
        stylist: "Jo",
        customerPhone: "07700 900715",
        customerName,
        ...extra,
      } as Parameters<typeof handleBookAppointment>[1]) as Promise<{ success: boolean }>;

    it("books on a new record marked as possibly the client with it, never on hers", async () => {
      const r = await bookAs("Sarah Friend", { callerNumber: OLIVIA });
      expect(r.success).toBe(true);
      expect(db.lead.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ name: "Sarah Friend", phone: SARAH, possibleDuplicateOfId: "lead-sarah" }),
      });
      expect(written[0].record).toMatchObject({ leadId: "lead-Sarah Friend" });
      expect(db.lead.update).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: "lead-sarah" } }));
    });

    it("reads nothing off her record: not her visits, nor her patch test", async () => {
      db.holder.mockResolvedValue({ id: "lead-sarah", name: "Sarah Friend", phone: SARAH, patchTestAt: new Date("2026-09-01T12:00:00Z") });
      db.appointment.count.mockResolvedValue(3);
      const r = (await handleBookAppointment("org", {
        time: quarterPastOne,
        service: "root tint",
        stylist: "Jo",
        customerPhone: "07700 900715",
        customerName: "Sarah Friend",
      })) as { success: boolean; needsClientType?: boolean };
      // Not known to be returning: asked, as anyone new would be.
      expect(r).toMatchObject({ success: false, needsClientType: true });
    });

    it("books a chat's own client as them", async () => {
      db.lead.findFirst.mockResolvedValue({ id: "lead-chat", name: "Sarah Friend", phone: null, email: null });
      await bookAs("Sarah", { clientId: "lead-chat" });
      expect(written[0].record).toMatchObject({ leadId: "lead-chat" });
      expect(db.lead.create).not.toHaveBeenCalled();
    });
  });

  it("will not book colour without knowing whether they have had it here before", async () => {
    const r = (await handleBookAppointment("org", {
      time: quarterPastOne,
      service: "root tint",
      stylist: "Jo",
      customerPhone: "07700 900714",
      customerName: "Grace Hill",
    })) as { success: boolean; needsClientType?: boolean };
    expect(r).toMatchObject({ success: false, needsClientType: true });
    expect(written).toHaveLength(0);
  });

  it("will not book a new client's colour before the salon has been open 48 hours to do the skin test", async () => {
    // Saturday half five, shut Sunday and Monday: Tuesday is too soon.
    vi.setSystemTime(new Date("2026-09-26T17:30:00+01:00"));
    const r = (await handleBookAppointment("org", {
      time: quarterPastOne,
      service: "root tint",
      stylist: "Jo",
      clientType: "new",
      customerPhone: "07700 900714",
      customerName: "Priya Shah",
    })) as { success: boolean; tooSoon?: boolean };
    expect(r).toMatchObject({ success: false, tooSoon: true });
    expect(written).toHaveLength(0);
  });

  describe("a client who has been before, on the same name and number", () => {
    // Sarah Friend, the number's own client, with a visit on her record.
    const visited = (...leadIds: string[]) =>
      db.appointment.count.mockImplementation(async ({ where }) => (leadIds.includes(where.leadId) ? 1 : 0));
    const book = (extra: Record<string, unknown>) =>
      handleBookAppointment("org", {
        time: quarterPastOne,
        stylist: "Jo",
        customerPhone: "",
        callerNumber: SARAH,
        customerName: "Sarah Friend",
        service: "blow dry",
        ...extra,
      } as Parameters<typeof handleBookAppointment>[1]) as Promise<{ success: boolean; patchTestRequired?: boolean; message: string }>;

    it("is booked as returning without anyone asking", async () => {
      visited("lead-sarah");
      const r = await book({});
      expect(r.success).toBe(true);
      expect(written[0].record).toMatchObject({ leadId: "lead-sarah", clientType: "returning" });
    });

    it("is returning even when a no was misheard", async () => {
      visited("lead-sarah");
      await book({ clientType: "new" });
      expect(written[0].record).toMatchObject({ clientType: "returning" });
    });

    it("gets colour booked without being asked, and with no skin test", async () => {
      visited("lead-sarah");
      const r = await book({ service: "root tint" });
      expect(r).toMatchObject({ success: true, patchTestRequired: false });
      expect(written[0].record).toMatchObject({ clientType: "returning", patchTestRequired: false });
      expect(r.message).not.toMatch(/skin/);
    });

    it("counts only visits that happened: done, or booked for a time now past", async () => {
      visited("lead-sarah");
      await book({});
      expect(db.appointment.count).toHaveBeenCalledWith({
        where: {
          leadId: "lead-sarah",
          OR: [{ status: "completed" }, { status: "booked", startsAt: { lt: expect.any(Date) } }],
        },
      });
    });

    it("is not returning on the number alone: another name there is not them", async () => {
      visited("lead-sarah");
      await book({ customerName: "Amy Friend" });
      expect(written[0].record).toMatchObject({ clientType: "unknown" });
    });

    it("does not make a daughter returning on her mum's visits, so her colour still needs asking", async () => {
      visited("lead-sarah");
      const r = await book({ customerName: "Amy Friend", service: "root tint" });
      expect(r).toMatchObject({ success: false, needsClientType: true });
      expect(r.message).toMatch(/no visit or patch test on record for Amy Friend/);
      expect(written).toHaveLength(0);
    });

    it("asks the diary for colour times as a returning client, which a new client's skin test would hold back", async () => {
      visited("lead-sarah");
      const ask = (extra: Record<string, unknown>) =>
        handleCheckAvailability("org", {
          date: "Tuesday",
          service: "root tint",
          callerNumber: SARAH,
          ...extra,
        } as Parameters<typeof handleCheckAvailability>[1]);

      await ask({ customerName: "Sarah Friend" });
      expect(salon.asked.at(-1)).toMatchObject({ clientType: "returning" });

      // Without a name nothing says who it is for, so it is not assumed.
      await ask({});
      expect(salon.asked.at(-1)).toMatchObject({ clientType: "unknown" });

      // Nor for someone else on her number.
      await ask({ customerName: "Amy Friend" });
      expect(salon.asked.at(-1)).toMatchObject({ clientType: "unknown" });
    });

    it("is not returning with no visit on the record", async () => {
      await book({});
      expect(written[0].record).toMatchObject({ leadId: "lead-sarah", clientType: "unknown" });
    });
  });

  it("books colour for a client with a patch test on record, without asking or the 48-hour wait", async () => {
    // Saturday half five: too soon for a new client's colour on Tuesday.
    vi.setSystemTime(new Date("2026-09-26T17:30:00+01:00"));
    db.holder.mockResolvedValue({
      id: "lead-sarah",
      name: "Sarah Friend",
      phone: SARAH,
      email: null,
      patchTestAt: new Date("2026-09-01T12:00:00Z"),
    });
    const r = (await handleBookAppointment("org", {
      time: quarterPastOne,
      service: "root tint",
      stylist: "Jo",
      customerPhone: "07700 900715",
      callerNumber: SARAH,
      customerName: "Sarah Friend",
    })) as { success: boolean; patchTestRequired?: boolean; patchTestOnRecord?: string; message: string };
    expect(r).toMatchObject({ success: true, patchTestRequired: false, patchTestOnRecord: "1 September 2026" });
    expect(r.message).not.toMatch(/skin test/);
    expect(written[0].record).toMatchObject({ patchTestRequired: false });
  });

  it("does not count a mum's patch test for her daughter on the same phone", async () => {
    db.holder.mockResolvedValue({
      id: "lead-claire",
      name: "Claire Burns",
      phone: CLAIRE,
      email: null,
      patchTestAt: new Date("2026-09-01T12:00:00Z"),
    });
    const r = (await handleBookAppointment("org", {
      time: quarterPastOne,
      service: "root tint",
      stylist: "Jo",
      customerPhone: "07700 900721",
      customerName: "Amy Burns",
    })) as { success: boolean; needsClientType?: boolean };
    expect(r).toMatchObject({ success: false, needsClientType: true });
    expect(written).toHaveLength(0);
  });

  it("starts a refused booking with NOT booked, through the tool router", async () => {
    const { runAction } = await import("./actions");
    const r = (await runAction("book_appointment", "org", {
      time: "2026-09-29T15:00:00+01:00",
      service: "blow dry",
      stylist: "Jo",
      customerPhone: "07700 900714",
      customerName: "Olivia Hart",
    })) as { success: boolean; message: string };
    expect(r.success).toBe(false);
    expect(r.message).toMatch(/^NOT booked\. /);
  });
});

describe("a number and the clients reached through it", () => {
  const soon = (days: number) => new Date(Date.now() + days * 86_400_000);
  const claireLead = { id: "lead-claire", name: "Claire Burns", phone: CLAIRE, contactLead: null };
  const amyLead = { id: "lead-amy", name: "Amy Burns", phone: null, contactLead: { name: "Claire Burns", phone: CLAIRE } };
  const booking = (id: string, lead: typeof claireLead | typeof amyLead, days: number) => ({
    id,
    bookingNumber: null,
    startsAt: soon(days),
    serviceText: "Cut and finish",
    stylistName: "Jo",
    notes: null,
    googleEventId: null,
    lead,
  });

  beforeEach(() => {
    db.holder.mockResolvedValue({ id: "lead-claire", name: "Claire Burns" });
    db.lead.findMany.mockResolvedValue([{ id: "lead-amy", name: "Amy Burns" }]);
    db.appointment.findMany.mockImplementation(async ({ where }) =>
      [booking("appt-claire", claireLead, 2), booking("appt-amy", amyLead, 3)].filter((a) => where.leadId.in.includes(a.lead.id))
    );
  });

  it("lists everyone's bookings for a call from the number, saying whose each is", async () => {
    const r = (await handleFindAppointment("org", { callerNumber: CLAIRE })) as {
      ambiguous: boolean;
      appointments: Array<{ for: string }>;
    };
    expect(r.ambiguous).toBe(true);
    expect(r.appointments.map((a) => a.for)).toEqual(["Claire Burns", "Amy Burns"]);
  });

  it("tells the daughter on another phone nothing, as anyone else: only her mum's number manages it", async () => {
    for (const callerName of ["Amy Burns", "Olivia Hart"]) {
      const r = await handleFindAppointment("org", { customerPhone: "07700 900721", callerNumber: OLIVIA, callerName });
      expect(r).toMatchObject({ found: false, notFromItsNumber: true });
    }
  });

  it("texts the mum, greeting her, when the daughter's booking is cancelled", async () => {
    const r = await handleCancelAppointment("org", { callerNumber: CLAIRE, appointmentId: "appt-amy" });
    expect(r).toMatchObject({ success: true });
    expect(texts.send).toHaveBeenCalledWith("org", CLAIRE, expect.stringMatching(/^Hi Claire Burns, Amy's appointment/));
  });
});
