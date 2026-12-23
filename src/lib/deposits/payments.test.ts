import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The money: a deposit is settled once however often Stripe says so, one
 * that arrives too late goes back, and a booking nobody paid for is let go.
 * The database and Stripe are small stand-ins holding real state, so what is
 * checked is what each ends up saying.
 */

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  payments: [] as Record<string, unknown>[],
  appointment: {} as Record<string, unknown>,
  org: {} as Record<string, unknown>,
}));

const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([k, w]) => {
    const v = row[k];
    if (w && typeof w === "object" && !(w instanceof Date)) {
      const c = w as { in?: unknown[]; not?: unknown; lte?: Date; gt?: Date };
      if (c.in) return c.in.includes(v);
      if ("not" in c) return v !== c.not;
      if (c.lte) return v instanceof Date && v <= c.lte;
      if (c.gt) return v instanceof Date && v > c.gt;
    }
    return v === w;
  });

vi.mock("@/lib/prisma", () => {
  const find = (where: Row) => db.payments.find((p) => matches(p, where));
  const full = (p: Row | undefined) => (p ? { ...p, appointment: { ...db.appointment }, organization: { ...db.org } } : null);
  const prisma = {
    payment: {
      findUnique: async ({ where }: { where: Row }) => full(find(where)),
      findUniqueOrThrow: async ({ where }: { where: Row }) => full(find(where)),
      findMany: async ({ where }: { where: Row }) => db.payments.filter((p) => matches(p, where)).map(full),
      count: async ({ where }: { where: Row }) => db.payments.filter((p) => matches(p, where)).length,
      update: async ({ where, data }: { where: Row; data: Row }) => Object.assign(find(where)!, data),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = db.payments.filter((p) => matches(p, where));
        hit.forEach((p) => Object.assign(p, data));
        return { count: hit.length };
      },
    },
    appointment: {
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        if (!matches(db.appointment, where)) return { count: 0 };
        Object.assign(db.appointment, data);
        return { count: 1 };
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  return { prisma };
});

const told = vi.hoisted(() => ({ salon: vi.fn(), confirmed: vi.fn(), texts: [] as string[] }));
vi.mock("@/lib/booking/confirm", () => ({
  loadBookingForTexts: async () => ({ ...db.appointment }),
  tellSalon: told.salon,
  textConfirmation: async (_a: unknown, paid: number | null = null) => {
    told.confirmed(paid);
    db.appointment.confirmationSentAt = new Date();
    return { ok: true };
  },
  textAboutBooking: async (_a: unknown, body: (i: Row) => string) => {
    told.texts.push(
      body({ clientName: "Ana", forName: null, serviceName: "Cut", stylistName: "Jo", whenText: "Friday at 2pm", businessName: "Hue", contactPhone: null, bookingNumber: 7 })
    );
    return { ok: true };
  },
}));
vi.mock("@/lib/booking", () => ({ getBookingProvider: async () => ({}) }));

const api = vi.hoisted(() => ({
  sessions: new Map<string, Record<string, unknown>>(),
  create: vi.fn(),
  retrieve: vi.fn(),
  expire: vi.fn(),
  refund: vi.fn(),
  setup: vi.fn(),
  forget: vi.fn(),
}));
vi.mock("@/lib/stripe-billing", () => ({
  stripe: () => ({
    checkout: { sessions: { create: api.create, retrieve: api.retrieve, expire: api.expire } },
    refunds: { create: api.refund },
    setupIntents: { retrieve: api.setup },
    customers: { del: api.forget },
  }),
}));

import { checkPaid, closeSalonPages, closeUnpaid, movedUnpaid, openCheckout, refundPayment, releaseUnpaid, settleSession, waiveAndConfirm } from "./payments";

const NOW = new Date("2026-11-10T10:00:00Z");
const HOUR = 60 * 60_000;
const payment = () => db.payments[0];
const session = (over: Row = {}) =>
  ({ id: "cs_1", status: "complete", payment_status: "paid", payment_intent: "pi_1", metadata: { paymentId: "p1" }, url: null, ...over }) as unknown as Stripe.Checkout.Session;

beforeEach(() => {
  vi.clearAllMocks();
  told.texts.length = 0;
  api.sessions.clear();
  let n = 0;
  api.create.mockImplementation(async (p: Row) => {
    const s = { id: `cs_new${++n}`, status: "open", payment_status: "unpaid", url: `https://stripe/${n}`, metadata: p.metadata };
    api.sessions.set(s.id, s);
    return s;
  });
  api.retrieve.mockImplementation(async (id: string) => api.sessions.get(id));
  api.expire.mockImplementation(async (id: string) => Object.assign(api.sessions.get(id) ?? {}, { status: "expired", url: null }));
  api.refund.mockResolvedValue({ id: "re_1" });
  api.setup.mockResolvedValue({ id: "seti_1", payment_method: "pm_1" });
  api.forget.mockResolvedValue({});
  db.org = { stripeConnectAccountId: "acct_1", stripeConnectStatus: "active" };
  db.appointment = { id: "a1", organizationId: "o1", status: "booked", serviceText: "Cut", startsAt: new Date(NOW.getTime() + 72 * HOUR), notes: null, confirmationSentAt: null, confirmationError: null, googleEventId: null };
  db.payments = [
    { id: "p1", appointmentId: "a1", organizationId: "o1", token: "t".repeat(32), status: "awaiting", method: null, amountMinor: 1000, commissionMinor: 0, stripeAccountId: "acct_1", checkoutSessionId: null, paymentIntentId: null, expiresAt: new Date(NOW.getTime() + HOUR), refundHours: 48, lateAction: "keep", policyText: null, paidAt: null, toldAt: null, error: null },
  ];
});

describe("the payment page", () => {
  it("is on the salon's own account, for the deposit, with no share when there is none", async () => {
    expect(await openCheckout("p1", NOW)).toEqual({ ok: true, url: "https://stripe/1" });
    const [params, on] = api.create.mock.calls[0];
    expect(on).toEqual({ stripeAccount: "acct_1" });
    expect(params.line_items[0].price_data).toMatchObject({ currency: "gbp", unit_amount: 1000 });
    expect(params.payment_intent_data).not.toHaveProperty("application_fee_amount");
    expect(params.expires_at).toBe((NOW.getTime() + HOUR) / 1000);
    expect(payment().checkoutSessionId).toBe("cs_new1");
  });

  it("takes Kikai's share when there is one", async () => {
    payment().commissionMinor = 20;
    await openCheckout("p1", NOW);
    expect(api.create.mock.calls[0][0].payment_intent_data.application_fee_amount).toBe(20);
  });

  it("is the same page when opened again, and a new one once that has closed", async () => {
    await openCheckout("p1", NOW);
    expect(await openCheckout("p1", NOW)).toMatchObject({ url: "https://stripe/1" });
    expect(api.create).toHaveBeenCalledTimes(1);
    api.sessions.get("cs_new1")!.status = "expired";
    expect(await openCheckout("p1", NOW)).toMatchObject({ url: "https://stripe/2" });
  });

  it("does not open once paid, cancelled or out of time", async () => {
    expect(await openCheckout("p1", new Date(NOW.getTime() + 2 * HOUR))).toMatchObject({ ok: false, reason: "closed" });
    db.appointment.status = "cancelled";
    expect(await openCheckout("p1", NOW)).toMatchObject({ ok: false, reason: "closed" });
    payment().status = "paid";
    expect(await openCheckout("p1", NOW)).toMatchObject({ ok: false, reason: "paid" });
    expect(api.create).not.toHaveBeenCalled();
  });
});

describe("once paid", () => {
  it("the booking stands and both are told, once, however often Stripe says so", async () => {
    expect(await settleSession(session(), "acct_1")).toBe(true);
    expect(await settleSession(session(), "acct_1")).toBe(true);
    expect(payment()).toMatchObject({ status: "paid", method: "stripe", paymentIntentId: "pi_1" });
    expect(told.salon).toHaveBeenCalledTimes(1);
    expect(told.confirmed.mock.calls).toEqual([[1000]]);
    expect(api.refund).not.toHaveBeenCalled();
  });

  it("is still told to both when it was moved, with a text, before it was paid", async () => {
    db.appointment.confirmationSentAt = NOW;
    await settleSession(session(), "acct_1");
    expect(told.salon).toHaveBeenCalledTimes(1);
    expect(told.confirmed).toHaveBeenCalledWith(1000);
  });

  it("is not believed from another account, or before the money is in", async () => {
    expect(await settleSession(session(), "acct_other")).toBe(false);
    expect(await settleSession(session({ payment_status: "unpaid" }), "acct_1")).toBe(false);
    expect(payment().status).toBe("awaiting");
  });

  it("a second payment for the same booking goes back", async () => {
    await settleSession(session(), "acct_1");
    await settleSession(session({ id: "cs_2", payment_intent: "pi_2" }), "acct_1");
    expect(api.refund).toHaveBeenCalledTimes(1);
    expect(api.refund.mock.calls[0][0]).toMatchObject({ payment_intent: "pi_2" });
    expect(payment()).toMatchObject({ status: "paid", paymentIntentId: "pi_1" });
  });

  it("after the booking was let go, the money goes back and nothing is booked", async () => {
    payment().status = "expired";
    db.appointment.status = "cancelled";
    await settleSession(session(), "acct_1");
    expect(payment()).toMatchObject({ status: "refunded", refundedMinor: 1000 });
    expect(db.appointment.status).toBe("cancelled");
    expect(told.confirmed).not.toHaveBeenCalled();
    expect(told.texts).toHaveLength(1);
    expect(told.texts[0]).toContain("£10");
  });

  it("asks Stripe itself when the client comes back before the notice", async () => {
    payment().checkoutSessionId = "cs_1";
    api.sessions.set("cs_1", session() as unknown as Row);
    await checkPaid(payment() as never);
    expect(payment().status).toBe("paid");
  });
});

describe("a card saved instead", () => {
  const cardPage = (over: Row = {}) =>
    session({ mode: "setup", payment_status: "no_payment_required", payment_intent: null, setup_intent: "seti_1", customer: "cus_1", ...over });
  beforeEach(() => {
    Object.assign(payment(), { kind: "card", stripeCustomerId: null, paymentMethodId: null });
  });

  it("is asked for on a page that takes nothing", async () => {
    await openCheckout("p1", NOW);
    const [params, on] = api.create.mock.calls[0];
    expect(params).toMatchObject({ mode: "setup", customer_creation: "always" });
    expect(params).not.toHaveProperty("line_items");
    expect(params).not.toHaveProperty("payment_intent_data");
    expect(params.custom_text.submit.message).toContain("Nothing is taken now");
    expect(on).toEqual({ stripeAccount: "acct_1" });
  });

  it("books them in once, with no word of a deposit paid", async () => {
    expect(await settleSession(cardPage({ status: "open" }), "acct_1")).toBe(false);
    expect(await settleSession(cardPage(), "acct_other")).toBe(false);
    expect(payment().status).toBe("awaiting");
    expect(await settleSession(cardPage(), "acct_1")).toBe(true);
    expect(await settleSession(cardPage(), "acct_1")).toBe(true);
    expect(payment()).toMatchObject({ status: "saved", stripeCustomerId: "cus_1", paymentMethodId: "pm_1" });
    expect(told.confirmed).toHaveBeenCalledTimes(1);
    expect(told.confirmed).toHaveBeenCalledWith(null);
    expect(api.forget).not.toHaveBeenCalled();
  });

  it("a second one for the same booking is not kept", async () => {
    await settleSession(cardPage(), "acct_1");
    await settleSession(cardPage({ id: "cs_2", customer: "cus_2" }), "acct_1");
    expect(api.forget.mock.calls.map((c) => c[0])).toEqual(["cus_2"]);
    expect(payment().stripeCustomerId).toBe("cus_1");
  });

  it("after the booking was let go, is deleted, and they are told they are not booked in", async () => {
    payment().status = "expired";
    db.appointment.status = "cancelled";
    await settleSession(cardPage(), "acct_1");
    expect(payment().status).toBe("card_removed");
    expect(api.forget.mock.calls[0][0]).toBe("cus_1");
    expect(told.texts[0]).toMatch(/not booked in.*Nothing was taken/);
    expect(told.confirmed).not.toHaveBeenCalled();
  });

  it("never saved: the time is let go, in its own words", async () => {
    payment().expiresAt = new Date(NOW.getTime() - 1);
    expect((await releaseUnpaid(NOW)).released).toBe(1);
    expect(told.texts[0]).toContain("a card for your cut");
    expect(told.texts[0]).toContain("wasn't saved in time");
    expect(told.texts[0]).not.toContain("deposit");
    expect(db.appointment.notes).toContain("no card was saved in time");
  });
});

describe("a refund", () => {
  beforeEach(() => Object.assign(payment(), { status: "paid", method: "stripe", paymentIntentId: "pi_1", commissionMinor: 20 }));

  it("gives all of it back, Kikai's share too", async () => {
    expect(await refundPayment("p1")).toEqual({ ok: true });
    expect(api.refund.mock.calls[0]).toEqual([
      { payment_intent: "pi_1", refund_application_fee: true },
      { stripeAccount: "acct_1", idempotencyKey: "deposit-refund-pi_1" },
    ]);
    expect(payment().status).toBe("refunded");
    await refundPayment("p1");
    expect(api.refund).toHaveBeenCalledTimes(1);
  });

  it("Stripe refuses: still paid, with why", async () => {
    api.refund.mockRejectedValueOnce(new Error("Insufficient funds"));
    expect(await refundPayment("p1")).toEqual({ ok: false, error: "Insufficient funds" });
    expect(payment()).toMatchObject({ status: "paid", error: "Insufficient funds" });
  });

  it("one taken in person never goes to Stripe, and an unpaid one is refused", async () => {
    Object.assign(payment(), { method: "in_person", paymentIntentId: null });
    expect(await refundPayment("p1")).toEqual({ ok: true });
    expect(api.refund).not.toHaveBeenCalled();
    payment().status = "awaiting";
    expect(await refundPayment("p1")).toMatchObject({ ok: false });
  });
});

describe("not paid in time", () => {
  const LATE = new Date(NOW.getTime() + 2 * HOUR);

  it("leaves one that still has time", async () => {
    expect(await releaseUnpaid(NOW)).toMatchObject({ released: 0 });
    expect(db.appointment.status).toBe("booked");
  });

  it("closes the page, frees the time and texts the client", async () => {
    await openCheckout("p1", NOW);
    expect(await releaseUnpaid(LATE)).toEqual({ released: 1, paid: 0, waived: 0, failed: 0 });
    expect(api.sessions.get("cs_new1")!.status).toBe("expired");
    expect(payment().status).toBe("expired");
    expect(db.appointment.status).toBe("cancelled");
    expect(told.texts).toHaveLength(1);
    expect(await releaseUnpaid(LATE)).toMatchObject({ released: 0 });
  });

  it("paid a moment ago: the booking stands", async () => {
    payment().checkoutSessionId = "cs_1";
    api.sessions.set("cs_1", session() as unknown as Row);
    expect(await releaseUnpaid(LATE)).toMatchObject({ paid: 1, released: 0 });
    expect(db.appointment.status).toBe("booked");
    expect(told.confirmed).toHaveBeenCalledWith(1000);
  });

  it("paid while its page was being closed: the booking stands", async () => {
    await openCheckout("p1", NOW);
    api.expire.mockImplementationOnce(async (id: string) => {
      Object.assign(api.sessions.get(id)!, { status: "complete", payment_status: "paid", payment_intent: "pi_9" });
      throw new Error("already complete");
    });
    expect(await releaseUnpaid(LATE)).toMatchObject({ paid: 1 });
    expect(db.appointment.status).toBe("booked");
  });

  it("the salon's account stopped taking payments: the booking is kept without one", async () => {
    db.org.stripeConnectStatus = "restricted";
    expect(await releaseUnpaid(LATE)).toMatchObject({ waived: 1, released: 0 });
    expect(db.appointment.status).toBe("booked");
    expect(told.confirmed).toHaveBeenCalledWith(null);
  });

  it("Stripe not answering: held, and tried again", async () => {
    payment().checkoutSessionId = "cs_1";
    api.retrieve.mockRejectedValueOnce(new Error("timeout"));
    expect(await releaseUnpaid(LATE)).toMatchObject({ failed: 1 });
    expect(payment().status).toBe("awaiting");
    expect(db.appointment.status).toBe("booked");
  });
});

describe("no longer asked for", () => {
  it("cancelled first: the page closes and nothing more is due", async () => {
    await openCheckout("p1", NOW);
    await closeUnpaid("a1", "expired");
    expect(payment().status).toBe("expired");
    expect(api.expire).toHaveBeenCalledWith("cs_new1", {}, { stripeAccount: "acct_1" });
  });

  it("a salon being deleted has its pages closed first, and is kept if one was just paid", async () => {
    await openCheckout("p1", NOW);
    await closeSalonPages("o1");
    expect(api.sessions.get("cs_new1")!.status).toBe("expired");
    Object.assign(api.sessions.get("cs_new1")!, session() as unknown as Row);
    await expect(closeSalonPages("o1")).rejects.toThrow("just paid");
  });

  it("a salon being deleted has its clients' cards removed first, and is kept if one can't be", async () => {
    Object.assign(payment(), { kind: "card", status: "saved", stripeCustomerId: "cus_1", paymentMethodId: "pm_1" });
    api.forget.mockRejectedValueOnce(new Error("timed out"));
    await expect(closeSalonPages("o1")).rejects.toThrow(/card could not be removed/);
    await closeSalonPages("o1");
    expect(payment()).toMatchObject({ status: "card_removed", stripeCustomerId: null });
  });

  it("one moved while unpaid is to be paid before the new time, on a new page, and is let go only after that", async () => {
    await openCheckout("p1", NOW);
    payment().expiresAt = new Date(NOW.getTime() + 24 * HOUR);
    const soon = new Date(NOW.getTime() + 5 * HOUR);
    const due = await movedUnpaid("a1", soon, NOW);
    expect(due).toMatchObject({ amountMinor: 1000, payBy: new Date(NOW.getTime() + 4 * HOUR) });
    expect(due!.url).toContain(`/pay/${"t".repeat(32)}`);
    expect(api.sessions.get("cs_new1")!.status).toBe("expired");
    expect(await openCheckout("p1", NOW)).toEqual({ ok: true, url: "https://stripe/2" });
    // Its time already up: half an hour more, and nothing at all once paid.
    payment().expiresAt = new Date(NOW.getTime() - 1000);
    expect((await movedUnpaid("a1", soon, NOW))!.payBy).toEqual(new Date(NOW.getTime() + HOUR / 2));
    payment().status = "paid";
    expect(await movedUnpaid("a1", soon, NOW)).toBeNull();
  });

  it("leaves one already paid alone", async () => {
    payment().status = "paid";
    await closeUnpaid("a1", "expired");
    expect(payment().status).toBe("paid");
  });

  it("let off: confirmed like any booking, once", async () => {
    expect(await waiveAndConfirm(payment() as never)).toBe(true);
    expect(await waiveAndConfirm(payment() as never)).toBe(false);
    expect(told.confirmed).toHaveBeenCalledTimes(1);
  });
});
