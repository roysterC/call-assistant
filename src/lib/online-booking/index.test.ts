import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BookingProvider, TimeSlot } from "@/lib/booking/types";
import { parseBusinessHours } from "@/lib/business-hours";

const handleBookAppointment = vi.fn();
const findBooking = vi.fn();
const canText = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: { appointment: { findUnique: (...args: unknown[]) => findBooking(...args) } } }));
vi.mock("@/lib/sms", () => ({ canText: (...args: unknown[]) => canText(...args) }));
const openCheckout = vi.fn();
vi.mock("@/lib/deposits/payments", () => ({
  openCheckout: (...args: unknown[]) => openCheckout(...args),
  payUrl: (token: string) => `https://pay/${token}`,
}));
vi.mock("@/lib/receptionist/booking", () => ({
  handleBookAppointment: (...args: unknown[]) => handleBookAppointment(...args),
}));

const { alreadyBooked, bookOnline, buildPublicSalon, onlineAvailability } = await import("./index");

const TZ = "Europe/London";
const NOW = new Date("2026-11-11T10:00:00Z"); // Wednesday
const HOURS = parseBusinessHours(
  [2, 3, 4, 5, 6].map((day) => ({ day, closed: false, open: "09:00", close: "17:30" }))
);

let free: TimeSlot[] = [];
const getAvailability = vi.fn(async () => free);
const provider = {
  id: "native",
  capabilities: {
    readAvailability: true,
    createBooking: true,
    perStaffAvailability: true,
    forwardSearch: true,
    availabilityIsAdvisory: false,
  },
  getAvailability,
  createBooking: vi.fn(),
} as unknown as BookingProvider;

function online(
  over: {
    takesBookings?: boolean;
    maxDaysAhead?: number;
    stylistChoice?: boolean;
    stylists?: { name: string; bookable: boolean; workingDays: number[]; services: string[] }[];
  } = {}
) {
  const services = [
    { name: "Cut", durationMinutes: 60, requiresPatchTest: false, priceMinor: 4500 },
    { name: "Root colour", durationMinutes: 90, requiresPatchTest: true, priceMinor: 6000 },
    { name: "Consultation", durationMinutes: 15, requiresPatchTest: false, priceMinor: null, bookableOnline: false },
  ];
  const stylists = over.stylists ?? [
    { name: "Jo", bookable: true, workingDays: [] as number[], services: [] as string[] },
    { name: "Sam", bookable: true, workingDays: [] as number[], services: ["Cut"] },
  ];
  const salon = buildPublicSalon({
    slug: "maison-hair",
    name: "Maison Hair",
    phone: "01234 567890",
    timeZone: TZ,
    hours: HOURS,
    services,
    stylists,
    stylistChoice: over.stylistChoice ?? true,
    maxDaysAhead: over.maxDaysAhead ?? 56,
  });
  return {
    organizationId: "org1",
    salon,
    cfg: { services, stylists } as never,
    provider,
    takesBookings: over.takesBookings ?? true,
  };
}

const request = {
  service: "Cut",
  start: "2026-11-12T10:00:00.000Z",
  stylist: "Sam",
  name: "Sarah Jones",
  phone: "07700 900123",
};

beforeEach(() => {
  handleBookAppointment.mockReset();
  findBooking.mockReset().mockResolvedValue(null);
  canText.mockReset().mockResolvedValue(true);
  openCheckout.mockReset().mockResolvedValue({ ok: true, url: "https://stripe/1" });
  getAvailability.mockClear();
  free = [];
});

describe("onlineAvailability", () => {
  it("asks the engine for a week in one go, and for a new client's colour as new", async () => {
    await onlineAvailability(online(), { service: "root colour", from: "2026-11-12", newClient: true }, NOW);
    expect(getAvailability).toHaveBeenCalledWith(
      expect.objectContaining({
        date: "2026-11-12",
        serviceName: "Root colour",
        clientType: "new",
        searchDays: 7,
        maxDaysWithSlots: 7,
      })
    );
  });

  it("ignores a stylist who does not do the service, or when clients cannot choose", async () => {
    await onlineAvailability(online(), { service: "Root colour", stylist: "Sam" }, NOW);
    expect(getAvailability).toHaveBeenLastCalledWith(expect.objectContaining({ stylistName: undefined }));
    await onlineAvailability(online({ stylistChoice: false }), { service: "Cut", stylist: "Sam" }, NOW);
    expect(getAvailability).toHaveBeenLastCalledWith(expect.objectContaining({ stylistName: undefined }));
    await onlineAvailability(online(), { service: "Cut", stylist: "sam" }, NOW);
    expect(getAvailability).toHaveBeenLastCalledWith(expect.objectContaining({ stylistName: "Sam" }));
  });

  it("refuses a hidden service", async () => {
    const res = await onlineAvailability(online(), { service: "Consultation" }, NOW);
    expect(res).toMatchObject({ ok: false, status: 404 });
    expect(getAvailability).not.toHaveBeenCalled();
  });

  it("calls a day off, not full, when nobody who does it (or the one chosen) works then", async () => {
    const rota = online({
      stylists: [
        { name: "Jo", bookable: true, workingDays: [2, 4], services: [] }, // Tue, Thu; does everything
        { name: "Sam", bookable: true, workingDays: [], services: ["Cut"] }, // every day, cuts only
      ],
    });
    const statuses = async (q: { service: string; stylist?: string }) => {
      getAvailability.mockResolvedValueOnce([]);
      const res = await onlineAvailability(rota, q, NOW);
      return res.ok ? res.days.map((d) => d.status) : [];
    };
    // Wed 11 to Tue 17; the salon shuts Sunday and Monday.
    expect(await statuses({ service: "Root colour" })).toEqual(["off", "full", "off", "off", "closed", "closed", "full"]);
    expect(await statuses({ service: "Cut" })).toEqual(["full", "full", "full", "full", "closed", "closed", "full"]);
    expect(await statuses({ service: "Cut", stylist: "Jo" })).toEqual(["off", "full", "off", "off", "closed", "closed", "full"]);
  });

  it("offers the next week until the last bookable day", async () => {
    const a = await onlineAvailability(online({ maxDaysAhead: 10 }), { service: "Cut" }, NOW);
    expect(a).toMatchObject({ ok: true, from: "2026-11-11", next: "2026-11-18", lastDate: "2026-11-21" });
    const b = await onlineAvailability(online({ maxDaysAhead: 10 }), { service: "Cut", from: "2026-11-18" }, NOW);
    expect(b).toMatchObject({ ok: true, next: null });
  });
});

describe("bookOnline", () => {
  it("says what deposit is needed, and on what terms, before booking anything", async () => {
    handleBookAppointment.mockResolvedValueOnce({
      success: false,
      depositNeeded: { amountMinor: 1000, terms: { refundHours: 24, lateAction: "keep", policyText: "Ring us if you're late." } },
    });
    const res = await bookOnline(online(), request, NOW);
    expect(res).toMatchObject({ ok: false, status: 402, code: "deposit", deposit: { amountMinor: 1000 } });
    if (res.ok || !res.deposit) throw new Error("no deposit");
    expect(res.deposit.policy).toHaveLength(4);
    expect(res.deposit.policy.at(-1)).toBe("Ring us if you're late.");
  });

  it("books with the deposit they agreed to, held until it is paid", async () => {
    const depositPending = { amountMinor: 1000, expiresAt: "2026-11-11T12:00:00.000Z", token: "t", payUrl: "u", checkoutUrl: "c" };
    handleBookAppointment.mockResolvedValueOnce({ success: true, bookingNumber: 5, service: "Cut", stylist: "Sam", textSent: false, depositPending });
    const res = await bookOnline(online(), { ...request, acceptDeposit: 1000 }, NOW);
    expect(handleBookAppointment).toHaveBeenLastCalledWith(
      "org1",
      expect.anything(),
      expect.objectContaining({ source: "website", deposit: { by: "page", acceptedMinor: 1000 } })
    );
    expect(res).toMatchObject({ ok: true, deposit: depositPending });
  });

  it("books through the receptionist's own path, as a website booking", async () => {
    handleBookAppointment.mockResolvedValue({
      success: true,
      bookingNumber: 1043,
      service: "Cut",
      stylist: "Sam",
    });
    const res = await bookOnline(online(), { ...request, notes: " Fringe only " }, NOW);
    expect(res).toMatchObject({ ok: true, bookingNumber: 1043, stylist: "Sam", texting: true });
    expect(handleBookAppointment).toHaveBeenCalledWith(
      "org1",
      {
        time: "2026-11-12T10:00:00.000Z",
        service: "Cut",
        stylist: "Sam",
        customerPhone: "+447700900123",
        customerName: "Sarah Jones",
        notes: "Fringe only",
      },
      {
        source: "website",
        cardSource: "website",
        deposit: { by: "page", acceptedMinor: null },
        limit: expect.any(Function),
        online: { key: null, later: expect.any(Function) },
      }
    );
  });

  it("does not say a text is coming when none can go", async () => {
    handleBookAppointment.mockResolvedValue({ success: true, bookingNumber: 1, service: "Cut", stylist: "Sam" });
    canText.mockResolvedValue(false);
    expect(await bookOnline(online(), request, NOW)).toMatchObject({ ok: true, texting: false });
    // Nor turns a booking that was made into a failure for not knowing.
    canText.mockRejectedValue(new Error("db"));
    expect(await bookOnline(online(), request, NOW)).toMatchObject({ ok: true, texting: false });
  });

  it("asks to ring the salon once there have been too many", async () => {
    for (const limited of ["number", "network", "salon"]) {
      handleBookAppointment.mockResolvedValue({ success: false, limited, message: "" });
      const res = await bookOnline(online(), request, NOW, { later: () => {} });
      expect(res).toMatchObject({ ok: false, status: 429, code: "limit" });
      expect(res.ok === false && res.error).toMatch(/01234 567890/);
      expect(res.ok === false && res.alternatives).toBeUndefined();
    }
  });

  it("says whether a colour client is new, so the skin-test rule is the phone's", async () => {
    handleBookAppointment.mockResolvedValue({ success: true, bookingNumber: 1, service: "Root colour", stylist: "Jo" });
    await bookOnline(online(), { ...request, service: "Root colour", stylist: "Jo", newClient: true }, NOW);
    expect(handleBookAppointment.mock.calls[0][1]).toMatchObject({ clientType: "new" });
    await bookOnline(online(), { ...request, service: "Root colour", stylist: "Jo" }, NOW);
    expect(handleBookAppointment.mock.calls[1][1]).toMatchObject({ clientType: "returning" });
  });

  it("checks name, number, service and time before the diary is touched", async () => {
    expect(await bookOnline(online(), { ...request, name: "  " }, NOW)).toMatchObject({ ok: false, code: "name" });
    expect(await bookOnline(online(), { ...request, phone: "12" }, NOW)).toMatchObject({ ok: false, code: "phone" });
    expect(await bookOnline(online(), { ...request, service: "Consultation" }, NOW)).toMatchObject({
      ok: false,
      code: "service",
    });
    expect(await bookOnline(online(), { ...request, start: "2026-11-10T10:00:00Z" }, NOW)).toMatchObject({
      ok: false,
      code: "time",
    });
    expect(
      await bookOnline(online({ maxDaysAhead: 7 }), { ...request, start: "2026-11-30T10:00:00Z" }, NOW)
    ).toMatchObject({ ok: false, code: "time" });
    expect(await bookOnline(online({ takesBookings: false }), request, NOW)).toMatchObject({
      ok: false,
      code: "closed",
    });
    expect(handleBookAppointment).not.toHaveBeenCalled();
  });

  it("offers the nearest free times when the slot has gone", async () => {
    handleBookAppointment.mockResolvedValue({ success: false, conflict: true, message: "Taken." });
    free = [
      { start: "2026-11-12T09:45:00.000Z", end: "", stylistName: "Sam" },
      { start: "2026-11-12T10:30:00.000Z", end: "", stylistName: "Sam" },
    ];
    const res = await bookOnline(online(), request, NOW);
    expect(res).toMatchObject({ ok: false, status: 409, code: "taken" });
    expect(res.ok === false && res.alternatives?.map((a) => a.start)).toEqual([
      "2026-11-12T09:45:00.000Z",
      "2026-11-12T10:30:00.000Z",
    ]);
  });

  it("explains the skin test when a new client's colour is too soon", async () => {
    handleBookAppointment.mockResolvedValue({ success: false, tooSoon: true, patchTestRequired: true, message: "" });
    const res = await bookOnline(online(), { ...request, service: "Root colour", stylist: "Jo", newClient: true }, NOW);
    expect(res).toMatchObject({ ok: false, code: "too_soon" });
    expect(res.ok === false && res.error).toMatch(/skin test/);
  });

  it("never tells the client they are booked when the diary failed", async () => {
    handleBookAppointment.mockResolvedValue({ success: false, conflict: false, message: "did not go through" });
    const res = await bookOnline(online(), request, NOW);
    expect(res).toMatchObject({ ok: false, code: "failed" });
    expect(res.ok === false && res.error).toMatch(/01234 567890/);
  });
});

describe("confirming again when the first answer was lost", () => {
  const KEY = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
  const made = {
    bookingNumber: 1043,
    startsAt: new Date(request.start),
    serviceText: "Cut",
    stylistName: "Sam",
    status: "booked",
    patchTestRequired: false,
    confirmationSentAt: null as Date | null,
    confirmationError: null as string | null,
    lead: { name: "Sarah Jones", phone: "+447700900123" },
    payments: [] as Record<string, unknown>[],
  };

  it("gives back the booking the first one made", async () => {
    findBooking.mockResolvedValue(made);
    const res = await alreadyBooked(online(), { ...request, key: KEY });
    expect(findBooking.mock.calls[0][0].where).toEqual({
      organizationId_onlineKey: { organizationId: "org1", onlineKey: KEY },
    });
    expect(res).toMatchObject({ ok: true, bookingNumber: 1043, start: request.start, stylist: "Sam", texting: true });
    expect(res).not.toHaveProperty("earlier");
  });

  it("says so when it is not what is on their screen now", async () => {
    findBooking.mockResolvedValue(made);
    for (const other of [{ start: "2026-11-12T12:00:00.000Z" }, { phone: "07700 900999" }, { service: "Root colour" }]) {
      expect(await alreadyBooked(online(), { ...request, ...other, key: KEY })).toMatchObject({
        ok: true,
        start: request.start,
        earlier: true,
      });
    }
  });

  it("does not say they are booked in when the salon has cancelled it since", async () => {
    findBooking.mockResolvedValue({ ...made, status: "cancelled" });
    expect(await alreadyBooked(online(), { ...request, key: KEY })).toMatchObject({ ok: false, code: "failed" });
  });

  describe("held for a deposit", () => {
    const asked = { id: "p1", kind: "deposit", status: "awaiting", amountMinor: 1000, token: "tok", expiresAt: new Date(NOW.getTime() + 3_600_000) };
    const again = (payment: Record<string, unknown>, status = "booked") => {
      findBooking.mockResolvedValue({ ...made, status, payments: [{ ...asked, ...payment }] });
      return alreadyBooked(online(), { ...request, key: KEY }, NOW);
    };

    it("gives the way to pay it again, never that they are booked in", async () => {
      expect(await again({})).toMatchObject({
        ok: true,
        deposit: { kind: "deposit", amountMinor: 1000, expiresAt: "2026-11-11T11:00:00.000Z", token: "tok", payUrl: "https://pay/tok", checkoutUrl: "https://stripe/1" },
      });
      expect(openCheckout).toHaveBeenCalledWith("p1", NOW);
      // Stripe not answering: our own page, which tries it again.
      openCheckout.mockResolvedValueOnce({ ok: false, reason: "stripe" });
      expect(await again({})).toMatchObject({ ok: true, deposit: { checkoutUrl: "https://pay/tok" } });
    });

    it("says they are booked in once it is paid, or let go by the salon", async () => {
      for (const status of ["paid", "saved", "waived"]) {
        const res = await again({ status });
        expect(res).toMatchObject({ ok: true, bookingNumber: 1043 });
        expect(res).not.toHaveProperty("deposit");
      }
      openCheckout.mockResolvedValueOnce({ ok: false, reason: "paid" });
      expect(await again({})).not.toHaveProperty("deposit");
    });

    it("not paid in time: says so, and doesn't blame the salon", async () => {
      const past = new Date(NOW.getTime() - 60_000);
      for (const res of [await again({ expiresAt: past }), await again({ expiresAt: past, status: "expired" }, "cancelled")]) {
        expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/deposit wasn't paid in time.*let go/) });
      }
      expect(openCheckout).not.toHaveBeenCalled();
      // Cancelled by the salon while there was still time to pay.
      expect(await again({ status: "expired" }, "cancelled")).toMatchObject({ ok: false, error: expect.stringMatching(/salon has cancelled/) });
    });
  });

  it("finds nothing without a proper key", async () => {
    for (const key of [undefined, null, "", "short", 12, { a: 1 }, `${KEY}'--`, "x".repeat(65)]) {
      expect(await alreadyBooked(online(), { ...request, key })).toBeNull();
    }
    expect(findBooking).not.toHaveBeenCalled();
  });

  it("answers a second press with the first one's booking, not that its time has gone", async () => {
    handleBookAppointment.mockResolvedValue({ success: false, notAvailable: true, message: "" });
    findBooking.mockResolvedValue(made);
    expect(await bookOnline(online(), { ...request, key: KEY }, NOW)).toMatchObject({ ok: true, bookingNumber: 1043 });
  });
});

describe("several treatments in one visit", () => {
  const rota = () =>
    online({
      stylists: [
        { name: "Jo", bookable: true, workingDays: [], services: ["Cut", "Root colour"] },
        { name: "Sam", bookable: true, workingDays: [], services: ["Cut"] },
      ],
    });

  it("asks for one appointment of both, with only those who do both", async () => {
    const res = await onlineAvailability(rota(), { service: ["Cut", "root colour"], stylist: "Sam", from: "2026-11-12" }, NOW);
    expect(res.ok).toBe(true);
    // Sam doesn't colour: not someone to pick for both.
    expect(getAvailability).toHaveBeenLastCalledWith(
      expect.objectContaining({ serviceName: "Cut + Root colour", stylistName: undefined, clientType: "returning" })
    );
    await onlineAvailability(rota(), { service: ["Cut", "Root colour"], stylist: "Jo" }, NOW);
    expect(getAvailability).toHaveBeenLastCalledWith(expect.objectContaining({ stylistName: "Jo" }));
  });

  it("knows its own booking when Confirm is pressed again, in whatever order they were picked", async () => {
    findBooking.mockResolvedValue({
      bookingNumber: 7,
      startsAt: new Date(request.start),
      // As the diary wrote it.
      serviceText: "Root colour + Cut",
      stylistName: "Jo",
      status: "booked",
      patchTestRequired: false,
      confirmationSentAt: null,
      confirmationError: null,
      lead: { name: "Sarah Jones", phone: "+447700900123" },
      payments: [],
    });
    for (const service of [["Cut", "Root colour"], ["Root colour", "Cut"]]) {
      const res = await alreadyBooked(rota(), { ...request, service, key: "a1b2c3d4e5f60718293a4b5c6d7e8f90" });
      expect(res).toMatchObject({ ok: true, bookingNumber: 7 });
      expect(res).not.toHaveProperty("earlier");
    }
  });

  it("books them as one appointment", async () => {
    handleBookAppointment.mockResolvedValue({ success: true, bookingNumber: 7, service: "Root colour + Cut", stylist: "Jo" });
    const res = await bookOnline(rota(), { ...request, service: ["Cut", "Root colour"], stylist: "Jo", newClient: true }, NOW);
    expect(res).toMatchObject({ ok: true, service: "Root colour + Cut", stylist: "Jo" });
    expect(handleBookAppointment).toHaveBeenCalledWith(
      "org1",
      expect.objectContaining({ service: "Cut + Root colour", stylist: "Jo", clientType: "new" }),
      expect.objectContaining({ source: "website", deposit: { by: "page", acceptedMinor: null } })
    );
  });

  it("refuses more than four, the same twice, a hidden one, or ones nobody does together", async () => {
    const two = online({
      stylists: [
        { name: "Jo", bookable: true, workingDays: [], services: ["Root colour"] },
        { name: "Sam", bookable: true, workingDays: [], services: ["Cut"] },
      ],
    });
    expect(await onlineAvailability(two, { service: ["Cut", "Root colour"] }, NOW)).toMatchObject({ ok: false, status: 409 });
    expect(await onlineAvailability(rota(), { service: ["Cut", "Consultation"] }, NOW)).toMatchObject({ ok: false, status: 404 });
    expect(await onlineAvailability(rota(), { service: ["Cut", "Cut", "Cut", "Cut", "Cut"] }, NOW)).toMatchObject({ ok: false });
    // The same one twice is just the one.
    await onlineAvailability(rota(), { service: ["Cut", "cut"] }, NOW);
    expect(getAvailability).toHaveBeenLastCalledWith(expect.objectContaining({ serviceName: "Cut" }));
    expect(await bookOnline(two, { ...request, service: ["Cut", "Root colour"] }, NOW)).toMatchObject({ ok: false, code: "service" });
    expect(handleBookAppointment).not.toHaveBeenCalled();
  });

  it("tells the page who can do what without naming anyone", () => {
    const s = online({ stylistChoice: false }).salon;
    expect(s.services.map((x) => [x.name, x.stylists, x.doers])).toEqual([
      ["Cut", [], [0, 1]],
      ["Root colour", [], [0]],
    ]);
  });
});
