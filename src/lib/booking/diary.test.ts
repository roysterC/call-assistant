/**
 * The diary's write step, against a stand-in database: what may follow what,
 * and that a calendar event never outlives the booking it was made for. The
 * locking itself needs a real Postgres and is not covered here.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BookingWrite, WritableProvider } from "./types";

const row = {
  id: "a1",
  organizationId: "org1",
  leadId: "l1",
  stylistName: "Jo",
  technicianId: "t1",
  serviceText: "Cut",
  durationMinutes: 60,
  startsAt: new Date("2026-11-12T10:00:00Z"),
  endsAt: new Date("2026-11-12T11:00:00Z"),
  status: "booked",
  googleEventId: null as string | null,
  googleCalendarId: null as string | null,
  lead: { id: "l1", name: "Sarah", phone: "+447700900123", email: null },
};

const db = {
  appt: { ...row },
  clash: null as null | { serviceText: string; lead: { name: string } },
  block: null as null | { stylistName: string | null },
  insert: vi.fn(),
  update: vi.fn(),
};

const tx = {
  $executeRaw: vi.fn<(...sql: unknown[]) => Promise<number>>(async () => 1),
  technician: { findFirst: vi.fn(async () => ({ id: "t1" })) },
  organizationSettings: { findUnique: vi.fn(async () => ({ timezone: "Europe/London" })) },
  timeBlock: {
    findMany: vi.fn(async () =>
      db.block ? [{ id: "b", repeat: null, startsAt: row.startsAt, endsAt: row.endsAt, technicianId: null, ...db.block }] : []
    ),
  },
  appointment: {
    findFirst: vi.fn(async (q: { where: { startsAt?: unknown; id?: unknown } }) => (q.where.startsAt ? db.clash : db.appt)),
    update: (...args: unknown[]) => db.update(...args),
  },
};
const transaction = vi.fn((fn: (t: typeof tx) => unknown) => fn(tx));
vi.mock("@/lib/prisma", () => ({
  prisma: { ...tx, $transaction: (fn: (t: typeof tx) => unknown) => transaction(fn) },
}));
vi.mock("@/lib/booking-number", () => ({ insertNumberedAppointment: (...args: unknown[]) => db.insert(...args) }));

const { bookAppointment, changeAppointmentStatus, moveAppointment, statusCanGo, takesChairAgain } = await import("./diary");

const createBooking = vi.fn();
const cancelBooking = vi.fn();
const hasBooking = vi.fn();
const google = { id: "google", capabilities: { createBooking: true }, createBooking, cancelBooking, hasBooking } as unknown as WritableProvider;
const native = { id: "native", capabilities: { createBooking: true }, createBooking } as unknown as WritableProvider;

const write: BookingWrite = {
  organizationId: "org1",
  startsAt: row.startsAt.toISOString(),
  durationMinutes: 60,
  serviceName: "Cut",
  stylistName: "Jo",
  clientName: "Sarah",
  clientPhone: "+447700900123",
};
const record = { organizationId: "org1", leadId: "l1", serviceText: "Cut", durationMinutes: 60, stylistName: "Jo" };
const event = { ok: true, ref: "ev1", calendarId: "cal1", startsAt: write.startsAt, endsAt: row.endsAt.toISOString() };

beforeEach(() => {
  db.appt = { ...row };
  db.clash = null;
  db.block = null;
  db.insert.mockReset().mockImplementation(async (_tx, data) => ({ id: "new", ...data }));
  db.update.mockReset().mockImplementation(async (q) => ({ ...db.appt, ...q.data }));
  createBooking.mockReset().mockResolvedValue(event);
  cancelBooking.mockReset().mockResolvedValue(undefined);
  hasBooking.mockReset().mockResolvedValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("what a booking's status may change to", () => {
  it("finishes a booking, and puts a finished one back first", () => {
    for (const done of ["cancelled", "completed", "no_show"]) {
      expect(statusCanGo("booked", done)).toBe(true);
      expect(statusCanGo(done, "booked")).toBe(true);
      expect(statusCanGo(done, done)).toBe(true);
    }
    expect(statusCanGo("cancelled", "completed")).toBe(false);
    expect(statusCanGo("no_show", "completed")).toBe(false);
    expect(statusCanGo("completed", "cancelled")).toBe(false);
    expect(statusCanGo("something old", "booked")).toBe(false);
  });

  it("knows which changes take the stylist's time again", () => {
    expect(takesChairAgain("cancelled", "booked")).toBe(true);
    expect(takesChairAgain("no_show", "booked")).toBe(true);
    expect(takesChairAgain("completed", "booked")).toBe(false);
    expect(takesChairAgain("booked", "completed")).toBe(false);
  });
});

describe("changeAppointmentStatus", () => {
  const where = { organizationId: "org1", id: "a1" };
  const undo = (opts = {}, provider = native) => changeAppointmentStatus(provider, where, "booked", {}, opts);

  it("does not put a no-show or a cancellation back over somebody else", async () => {
    db.clash = { serviceText: "Colour", lead: { name: "Priya" } };
    for (const status of ["no_show", "cancelled"]) {
      db.appt.status = status;
      expect(await undo()).toMatchObject({ ok: false, canOverride: true, reason: expect.stringContaining("Priya, Colour") });
    }
    expect(db.update).not.toHaveBeenCalled();
    // Unless the desk, told so, says to.
    expect(await undo({ anyway: true })).toMatchObject({ ok: true });
  });

  it("does not put one back into blocked time", async () => {
    db.appt.status = "no_show";
    db.block = { stylistName: null };
    expect(await undo()).toMatchObject({ ok: false, canOverride: true });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("refuses to complete a cancelled booking", async () => {
    db.appt.status = "cancelled";
    expect(await changeAppointmentStatus(null, where, "completed")).toMatchObject({
      ok: false,
      reason: "This booking is already marked as cancelled. Undo that first.",
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("gives a booking put back a calendar entry again when its own has gone", async () => {
    Object.assign(db.appt, { status: "cancelled", googleEventId: "old", googleCalendarId: "cal1" });
    expect(await undo({}, google)).toMatchObject({ ok: true });
    expect(createBooking).not.toHaveBeenCalled();

    hasBooking.mockResolvedValue(false);
    expect(await undo({}, google)).toMatchObject({ ok: true, appointment: { googleEventId: "ev1" } });

    createBooking.mockResolvedValue({ ok: false, conflict: true, reason: "busy" });
    expect(await undo({}, google)).toMatchObject({ ok: false, canOverride: true });
  });

  it("can still put one back when its calendar cannot be reached or written to, and says so", async () => {
    Object.assign(db.appt, { status: "no_show", googleEventId: "old", googleCalendarId: "cal1" });
    hasBooking.mockRejectedValue(new Error("no answer"));
    expect(await undo({}, google)).toMatchObject({ ok: false, canOverride: true, reason: expect.stringContaining("could not be reached") });
    expect(await undo({ anyway: true }, google)).toMatchObject({
      ok: true,
      appointment: { status: "booked", googleEventId: "old" },
      warning: expect.stringContaining("could not be reached"),
    });

    hasBooking.mockResolvedValue(false);
    createBooking.mockResolvedValue({ ok: false, reason: "No calendar configured" });
    expect(await undo({}, google)).toMatchObject({ ok: false, canOverride: true });
    expect(await undo({ anyway: true }, google)).toMatchObject({
      ok: true,
      appointment: { status: "booked", googleEventId: null, googleCalendarId: null },
      warning: expect.stringContaining("by hand"),
    });
  });

  it("waits for the stylist only when putting a booking back", async () => {
    // Her lock may be held for as long as Google takes over somebody else's booking.
    const locks = () => tx.$executeRaw.mock.calls.filter(([sql]) => String(sql).includes("advisory")).length;
    tx.$executeRaw.mockClear();
    for (const done of ["completed", "cancelled", "no_show"] as const) {
      expect(await changeAppointmentStatus(null, where, done)).toMatchObject({ ok: true });
    }
    expect(locks()).toBe(0);
    db.appt.status = "no_show";
    await undo();
    expect(locks()).toBe(1);
  });

  it("does not put back one cancelled by somebody else a moment ago without her lock", async () => {
    // Looked up as done, but cancelled by the time its row is held.
    tx.appointment.findFirst.mockResolvedValueOnce({ ...row, status: "completed" } as never);
    db.appt.status = "cancelled";
    expect(await undo()).toMatchObject({ ok: false, reason: expect.stringContaining("just been changed") });
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe("on a Google diary", () => {
  it("opens one transaction at a time for a salon, however many are booking", async () => {
    let answer = () => {};
    createBooking.mockImplementationOnce(() => new Promise((r) => (answer = () => r(event))));
    transaction.mockClear();
    const all = [1, 2, 3].map(() => bookAppointment(google, write, record));
    await vi.waitFor(() => expect(createBooking).toHaveBeenCalledTimes(1));
    expect(transaction).toHaveBeenCalledTimes(1);
    answer();
    expect((await Promise.all(all)).every((r) => r.ok)).toBe(true);
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it("takes the event off again when our own record is not written", async () => {
    db.insert.mockRejectedValue(new Error("db down"));
    await expect(bookAppointment(google, write, record)).rejects.toThrow("db down");
    expect(cancelBooking).toHaveBeenCalledWith("org1", "ev1", "cal1");
  });

  it("asks nothing of the calendar for a time we have just booked, or that is over a limit", async () => {
    expect(await bookAppointment(google, write, record, { limit: async () => "salon" })).toMatchObject({
      ok: false,
      limited: "salon",
    });
    db.clash = { serviceText: "Colour", lead: { name: "Priya" } };
    expect(await bookAppointment(google, write, record)).toMatchObject({ ok: false, conflict: true });
    expect(createBooking).not.toHaveBeenCalled();
  });

  it("releases the old time only once the move is recorded, and the new one if it is not", async () => {
    const appt = { ...row, googleEventId: "old", googleCalendarId: "cal0" };
    const move = { startsAt: row.startsAt, durationMinutes: 60, stylistName: "Jo", serviceName: "Cut" };
    db.update.mockRejectedValueOnce(new Error("db down"));
    await expect(moveAppointment(google, appt, move)).rejects.toThrow("db down");
    expect(cancelBooking.mock.calls).toEqual([["org1", "ev1", "cal1"]]);

    cancelBooking.mockClear();
    expect(await moveAppointment(google, appt, move)).toMatchObject({ ok: true, oldCleared: true });
    expect(cancelBooking.mock.calls).toEqual([["org1", "old", "cal0"]]);

    cancelBooking.mockRejectedValue(new Error("gone wrong"));
    expect(await moveAppointment(google, appt, move, { notes: "Moved" })).toMatchObject({ ok: true, oldCleared: false });
    expect(db.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { notes: expect.stringMatching(/^Moved — OLD CALENDAR ENTRY NOT REMOVED/) } })
    );
  });
});

describe("booking with a checkout key", () => {
  it("gives back the booking already made with it", async () => {
    expect(await bookAppointment(native, write, { ...record, onlineKey: "k" })).toMatchObject({
      ok: true,
      repeat: true,
      appointment: { id: "a1" },
    });
    expect(db.insert).not.toHaveBeenCalled();
  });
});
