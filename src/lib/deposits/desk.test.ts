import { beforeEach, describe, expect, it, vi } from "vitest";

/** The desk's buttons on a booking's deposit: each only does what the booking allows, and says why when it can't. */

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ payments: [] as Record<string, unknown>[], a: null as Record<string, unknown> | null }));
const hit = (p: Row, where: Row) =>
  Object.entries(where).every(([k, w]) => (w && typeof w === "object" ? (w as { in: unknown[] }).in.includes(p[k]) : p[k] === w));
vi.mock("@/lib/prisma", () => {
  const prisma: Row = {
    appointment: {
      findFirst: async ({ where }: { where: Row }) => (db.a && hit(db.a, where) ? { ...db.a } : null),
      update: async ({ data }: { data: Row }) => Object.assign(db.a!, data),
    },
    organizationSettings: { findUnique: async () => ({}) },
    payment: {
      findMany: async ({ where }: { where: Row }) => db.payments.filter((p) => hit(p, where)),
      count: async ({ where }: { where: Row }) => db.payments.filter((p) => hit(p, where)).length,
      create: async ({ data }: { data: Row }) => {
        const p = { id: `p${db.payments.length + 1}`, status: "awaiting", method: "stripe", refundedMinor: 0, toldAt: null, ...data };
        db.payments.push(p);
        return p;
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hits = db.payments.filter((p) => hit(p, where));
        hits.forEach((p) => Object.assign(p, data));
        return { count: hits.length };
      },
    },
    $executeRaw: async () => 0,
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  return { prisma };
});
vi.mock("@/lib/booking", () => ({
  getSalonConfig: async () => ({ services: [{ name: "Cut", durationMinutes: 45, priceMinor: 6000, requiresPatchTest: false, depositRule: "none" }] }),
}));
const texts = vi.hoisted(() => ({ sent: [] as string[], result: { ok: true } as { ok: boolean; reason?: string } }));
vi.mock("@/lib/booking/confirm", () => ({
  loadBookingForTexts: async () => ({ organization: { settings: { timezone: "Europe/London" } } }),
  textAboutBooking: async (_a: unknown, body: (i: Row) => string) => {
    texts.sent.push(body({ clientName: "Ana", forName: null, serviceName: "Cut", stylistName: "Jo", whenText: "Friday at 2pm", businessName: "Hue", contactPhone: null, bookingNumber: 7 }));
    return texts.result;
  },
}));
const live = vi.hoisted(() => ({ on: true }));
vi.mock("./ask", async (original) => ({
  ...(await original<typeof import("./ask")>()),
  liveDeposits: async () => (live.on ? { settings: rules.parseDepositSettings({ depositsEnabled: true }), accountId: "acct_1", commissionBps: 0 } : null),
}));
const pay = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn(), refund: vi.fn(), waive: vi.fn(), told: vi.fn() }));
vi.mock("./payments", () => ({
  openCheckout: pay.open,
  closePage: pay.close,
  refundPayment: pay.refund,
  waiveAndConfirm: pay.waive,
  tellBoth: pay.told,
  payUrl: (t: string) => `https://pay/${t}`,
}));

const card = vi.hoisted(() => ({ charge: vi.fn(), remove: vi.fn() }));
vi.mock("./cards", () => ({ chargeFee: card.charge, removeCard: card.remove }));

import { askForDeposit, chargeCard, deskView, dropCard, paidInPerson, refundDeposit, resendLink, waiveDeposit } from "./desk";
import * as rules from "./rules";

const HOUR = 3_600_000;

beforeEach(() => {
  vi.clearAllMocks();
  live.on = true;
  db.payments = [];
  db.a = { id: "a1", organizationId: "o1", status: "booked", startsAt: new Date(Date.now() + 100 * HOUR), serviceText: "Cut", quotedPriceMinor: null, amountMinor: null };
  texts.sent = [];
  texts.result = { ok: true };
  pay.open.mockResolvedValue({ ok: true, url: "https://stripe/1" });
  pay.refund.mockResolvedValue({ ok: true });
  card.charge.mockResolvedValue({ ok: true });
  card.remove.mockResolvedValue(true);
  pay.waive.mockResolvedValue(true);
});

describe("asking for a deposit from the desk", () => {
  it("suggests what the settings make it, even on a service that is not asked by itself", async () => {
    expect(await deskView("o1", "a1")).toMatchObject({ canAsk: true, suggestedMinor: 1500 });
  });

  it("texts the client a link, and gives them a day", async () => {
    expect(await askForDeposit("o1", "a1", 1500)).toMatchObject({ ok: true, textSent: true });
    const p = db.payments[0] as { expiresAt: Date; byDesk: boolean; token: string };
    expect(p.byDesk).toBe(true);
    expect(Math.round((p.expiresAt.getTime() - Date.now()) / HOUR)).toBe(24);
    expect(texts.sent[0]).toContain(`£15 deposit`);
    expect(texts.sent[0]).toContain(`https://pay/${p.token}`);
  });

  it("hands the link over when the text would not go", async () => {
    texts.result = { ok: false, reason: "Landline" };
    const r = await askForDeposit("o1", "a1", 1500);
    expect(r).toMatchObject({ ok: true, textSent: false, textError: "Landline", url: expect.stringContaining("https://pay/") });
    // Still on the card once it is closed and opened again, until a text goes.
    expect(db.payments[0].linkError).toBe("Landline");
    texts.result = { ok: true };
    await resendLink("o1", "a1");
    expect(db.payments[0].linkError).toBeNull();
  });

  it("leaves the booking as it was when Stripe will not open a page", async () => {
    pay.open.mockResolvedValue({ ok: false, error: "Account restricted" });
    expect(await askForDeposit("o1", "a1", 1500)).toMatchObject({ ok: false, status: 502 });
    expect(db.payments[0].status).toBe("waived");
    expect(texts.sent).toHaveLength(0);
  });

  it.each([
    ["another salon's booking", () => (db.a!.organizationId = "o2"), 404],
    ["one that is cancelled", () => (db.a!.status = "cancelled"), 409],
    ["one with a deposit already", () => db.payments.push({ id: "p1", appointmentId: "a1", organizationId: "o1", status: "paid" }), 409],
    ["a visit about to start", () => (db.a!.startsAt = new Date(Date.now() + 10 * 60_000)), 409],
    ["a salon with deposits off", () => (live.on = false), 409],
  ])("refuses %s", async (_what, set, status) => {
    set();
    expect(await askForDeposit("o1", "a1", 1500)).toMatchObject({ ok: false, status });
    expect(pay.open).not.toHaveBeenCalled();
  });

  it.each([0, 29, 50_001, 12.5, "1500", null])("refuses %s as an amount", async (amount) => {
    expect(await askForDeposit("o1", "a1", amount)).toMatchObject({ ok: false, status: 400 });
    expect(db.payments).toHaveLength(0);
  });
});

describe("a deposit waiting to be paid", () => {
  beforeEach(() => {
    db.payments = [{ id: "p1", appointmentId: "a1", organizationId: "o1", status: "awaiting", method: "stripe", token: "tok", amountMinor: 1500, commissionMinor: 15, refundedMinor: 0, toldAt: null, expiresAt: new Date(Date.now() + HOUR) }];
  });

  it("can have its link texted again", async () => {
    expect(await resendLink("o1", "a1")).toMatchObject({ ok: true, textSent: true });
    expect(texts.sent[0]).toContain("https://pay/tok");
  });

  it("is settled by cash at the desk: the page is closed and the booking confirmed", async () => {
    expect(await paidInPerson("o1", "a1", undefined)).toEqual({ ok: true });
    expect(db.payments[0]).toMatchObject({ status: "paid", method: "in_person", commissionMinor: 15 });
    expect(pay.close).toHaveBeenCalled();
    expect(pay.told).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }), expect.anything(), 1500);
  });

  it("can be let go, unless it was paid that moment", async () => {
    expect(await waiveDeposit("o1", "a1")).toEqual({ ok: true });
    expect(pay.close).toHaveBeenCalled();
    pay.waive.mockResolvedValue(false);
    pay.close.mockClear();
    expect(await waiveDeposit("o1", "a1")).toMatchObject({ ok: false, status: 409 });
    expect(pay.close).not.toHaveBeenCalled();
  });
});

it("notes a deposit paid at the desk, with no Stripe account needed", async () => {
  live.on = false;
  expect(await paidInPerson("o1", "a1", 2000)).toEqual({ ok: true });
  expect(db.payments[0]).toMatchObject({ status: "paid", method: "in_person", amountMinor: 2000, stripeAccountId: null });
  expect(texts.sent).toHaveLength(0);
});

describe("a saved card", () => {
  beforeEach(() => {
    db.payments = [{ id: "p1", appointmentId: "a1", organizationId: "o1", kind: "card", status: "saved", method: "stripe", amountMinor: 2500, refundedMinor: 0 }];
  });

  it("is charged only once the visit was missed or cancelled, and they are told", async () => {
    for (const status of ["booked", "completed"]) {
      db.a!.status = status;
      expect(await chargeCard("o1", "a1")).toMatchObject({ ok: false, status: 409 });
    }
    expect(card.charge).not.toHaveBeenCalled();
    db.a!.status = "no_show";
    expect(await chargeCard("o1", "a1")).toMatchObject({ ok: true, textSent: true });
    expect(card.charge).toHaveBeenCalledWith("p1");
    expect(texts.sent[0]).toContain("£25 has been charged to your card");
  });

  it("says why when the bank refuses, and texts nobody", async () => {
    db.a!.status = "no_show";
    card.charge.mockResolvedValue({ ok: false, error: "Your card was declined." });
    expect(await chargeCard("o1", "a1")).toMatchObject({ ok: false, status: 502, error: expect.stringContaining("Your card was declined.") });
    expect(texts.sent).toHaveLength(0);
  });

  it("can be let go, stands in for a deposit, and is not another salon's to charge", async () => {
    expect((await deskView("o1", "a1"))?.canAsk).toBe(false);
    expect(await askForDeposit("o1", "a1", 1500)).toMatchObject({ ok: false, status: 409 });
    expect(await dropCard("o1", "a1")).toEqual({ ok: true });
    db.a!.status = "no_show";
    expect(await chargeCard("o2", "a1")).toMatchObject({ ok: false });
  });
});

describe("giving one back", () => {
  beforeEach(() => {
    db.payments = [{ id: "p1", appointmentId: "a1", organizationId: "o1", status: "kept", method: "stripe", amountMinor: 3000, refundedMinor: 1000 }];
  });

  it("refunds what is left, kept or not, and texts them", async () => {
    expect(await refundDeposit("o1", "a1")).toMatchObject({ ok: true, textSent: true });
    expect(pay.refund).toHaveBeenCalledWith("p1");
    expect(texts.sent[0]).toContain("£20");
  });

  it("comes off what a finished visit took", async () => {
    Object.assign(db.a!, { status: "completed", amountMinor: 12000 });
    await refundDeposit("o1", "a1");
    expect(db.a!.amountMinor).toBe(10000);
  });

  it("says what Stripe said when it will not, and texts nobody", async () => {
    pay.refund.mockResolvedValue({ ok: false, error: "Insufficient funds" });
    expect(await refundDeposit("o1", "a1")).toMatchObject({ ok: false, status: 502, error: expect.stringContaining("Insufficient funds") });
    expect(texts.sent).toHaveLength(0);
  });
});
