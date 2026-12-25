import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A saved card: charged once, only what was agreed, and gone when it is not needed. */

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ p: {} as Record<string, unknown>, old: null as unknown }));
const hit = (where: Row) =>
  Object.entries(where).every(([k, w]) => (w && typeof w === "object" ? (w as { in: unknown[] }).in.includes(db.p[k]) : db.p[k] === w));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    payment: {
      findUnique: async () => ({ ...db.p, appointment: { serviceText: "Balayage" } }),
      findMany: async (q: unknown) => {
        db.old = q;
        return [{ ...db.p }];
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        if (!hit(where)) return { count: 0 };
        Object.assign(db.p, data);
        return { count: 1 };
      },
    },
  },
}));
const api = vi.hoisted(() => ({ charge: vi.fn(), forget: vi.fn(), made: vi.fn() }));
vi.mock("@/lib/stripe-billing", () => ({ stripe: () => ({ paymentIntents: { create: api.charge, list: api.made }, customers: { del: api.forget } }) }));

import { chargeFee, removeCard, removeOldCards } from "./cards";

const declined = () => new Stripe.errors.StripeCardError({ message: "Your card was declined.", type: "card_error", code: "card_declined", statusCode: 402 } as never);
const keys = () => api.charge.mock.calls.map((c) => c[1].idempotencyKey);

beforeEach(() => {
  vi.clearAllMocks();
  api.charge.mockResolvedValue({ id: "pi_1", status: "succeeded" });
  api.forget.mockResolvedValue({});
  api.made.mockResolvedValue({ data: [] });
  db.p = { id: "p1", kind: "card", status: "saved", amountMinor: 2500, commissionMinor: 0, stripeAccountId: "acct_1", stripeCustomerId: "cus_1", paymentMethodId: "pm_1", chargeTries: 0, paymentIntentId: null, error: null };
});

describe("charging it", () => {
  it("takes what they agreed to, on the salon's own account, and then forgets the card", async () => {
    expect(await chargeFee("p1")).toEqual({ ok: true });
    const [params, on] = api.charge.mock.calls[0];
    expect(params).toMatchObject({ amount: 2500, currency: "gbp", customer: "cus_1", payment_method: "pm_1", off_session: true, confirm: true });
    expect(params).not.toHaveProperty("application_fee_amount");
    expect(on.stripeAccount).toBe("acct_1");
    expect(db.p).toMatchObject({ status: "kept", paymentIntentId: "pi_1", stripeCustomerId: null, paymentMethodId: null });
    expect(await chargeFee("p1")).toMatchObject({ ok: false });
    expect(api.charge).toHaveBeenCalledTimes(1);
  });

  it("takes Kikai's share when there is one", async () => {
    db.p.commissionMinor = 50;
    await chargeFee("p1");
    expect(api.charge.mock.calls[0][0].application_fee_amount).toBe(50);
  });

  it("refused by the bank: still saved, with why, and the next press is a new try", async () => {
    api.charge.mockRejectedValueOnce(declined());
    expect(await chargeFee("p1")).toEqual({ ok: false, error: "Your card was declined." });
    expect(db.p).toMatchObject({ status: "saved", error: "Your card was declined.", stripeCustomerId: "cus_1" });
    expect(await chargeFee("p1")).toEqual({ ok: true });
    expect(new Set(keys()).size).toBe(2);
  });

  it("no answer from Stripe: the next press repeats the same charge, so it can't be taken twice", async () => {
    api.charge.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timed out" } as never));
    expect(await chargeFee("p1")).toMatchObject({ ok: false });
    await chargeFee("p1");
    expect(new Set(keys()).size).toBe(1);
  });

  it("taken, but the answer was lost: the next press finds it, however much later", async () => {
    api.charge.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timed out" } as never));
    await chargeFee("p1");
    api.made.mockResolvedValue({ data: [{ id: "pi_0", status: "requires_payment_method" }, { id: "pi_lost", status: "succeeded" }] });
    expect(await chargeFee("p1")).toEqual({ ok: true });
    expect(api.made).toHaveBeenCalledWith({ customer: "cus_1", limit: 100 }, { stripeAccount: "acct_1" });
    expect(api.charge).toHaveBeenCalledTimes(1);
    expect(db.p).toMatchObject({ status: "kept", paymentIntentId: "pi_lost", error: null });
  });

  it("the server stopping half way still leaves word that one was tried", async () => {
    api.charge.mockImplementationOnce(async () => {
      expect(db.p.error).toMatch(/No answer/);
      return { id: "pi_1", status: "succeeded" };
    });
    await chargeFee("p1");
    expect(db.p.error).toBeNull();
  });

  it("never charges a deposit, nor a card let go", async () => {
    db.p.kind = "deposit";
    expect(await chargeFee("p1")).toMatchObject({ ok: false });
    Object.assign(db.p, { kind: "card", status: "card_removed" });
    expect(await chargeFee("p1")).toMatchObject({ ok: false });
    expect(api.charge).not.toHaveBeenCalled();
  });
});

describe("letting it go", () => {
  it("deletes it at Stripe", async () => {
    expect(await removeCard(db.p as never)).toBe(true);
    expect(api.forget).toHaveBeenCalledWith("cus_1", {}, { stripeAccount: "acct_1" });
    expect(db.p).toMatchObject({ status: "card_removed", stripeCustomerId: null });
  });

  it("is recorded as charged, not removed, when a lost charge turns out to have gone through", async () => {
    db.p.error = "timed out";
    api.made.mockResolvedValue({ data: [{ id: "pi_lost", status: "succeeded" }] });
    expect(await removeCard({ ...db.p } as never)).toBe(false);
    expect(db.p).toMatchObject({ status: "kept", paymentIntentId: "pi_lost" });
  });

  it("waits when Stripe can't say whether it was charged", async () => {
    db.p.error = "timed out";
    api.made.mockRejectedValue(new Error("timed out"));
    expect(await removeCard({ ...db.p } as never)).toBe(false);
    expect(db.p.status).toBe("saved");
    expect(api.forget).not.toHaveBeenCalled();
  });

  it("Stripe not answering: can no longer be charged, and is deleted on a later run", async () => {
    api.forget.mockRejectedValueOnce(new Error("timed out"));
    await removeCard(db.p as never);
    expect(db.p).toMatchObject({ status: "card_removed", stripeCustomerId: "cus_1" });
    await removeOldCards();
    expect(db.p.stripeCustomerId).toBeNull();
  });
});
