import { beforeEach, describe, expect, it, vi } from "vitest";

/** What becomes of a deposit when its visit is off: who cancelled, how late, and the terms it was paid under. */

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ p: {} as Record<string, unknown>, callbacks: [] as Record<string, unknown>[] }));
const hits = (where: Row) =>
  Object.entries(where).every(([k, w]) => (w && typeof w === "object" ? (w as { in: unknown[] }).in.includes(db.p[k]) : db.p[k] === w));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    payment: {
      findMany: async ({ where }: { where: Row }) => (hits(where) ? [{ ...db.p }] : []),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        if (!hits(where)) return { count: 0 };
        Object.assign(db.p, data);
        return { count: 1 };
      },
    },
    appointment: { findUnique: async () => ({ leadId: "l1", stylistName: "Jo", serviceText: "Balayage", bookingNumber: 7, lead: { name: "Ana" } }) },
    callback: {
      create: async ({ data }: { data: Row }) => {
        db.callbacks.push(data);
        return { id: "c1", ...data };
      },
    },
  },
}));
vi.mock("@/lib/callback-notices", () => ({ noticeNewCallback: vi.fn() }));
vi.mock("@/lib/technicians", () => ({ technicianFields: async () => ({}) }));
const stripe = vi.hoisted(() => ({ refund: vi.fn(), close: vi.fn(), removeCard: vi.fn() }));
vi.mock("./cards", () => ({ removeCard: stripe.removeCard }));
vi.mock("./payments", () => ({ refundPayment: stripe.refund, closeUnpaid: stripe.close }));

import { depositOnCancel, depositOnClientMove, depositOnNoShow, depositRestored, ifCancelled } from "./after";

const NOW = new Date("2026-11-10T10:00:00Z");
const inHours = (h: number) => ({ id: "a1", startsAt: new Date(NOW.getTime() + h * 3_600_000) });

beforeEach(() => {
  vi.clearAllMocks();
  db.callbacks.length = 0;
  stripe.refund.mockResolvedValue({ ok: true });
  stripe.removeCard.mockResolvedValue(true);
  db.p = { id: "p1", appointmentId: "a1", organizationId: "o1", status: "paid", method: "stripe", amountMinor: 3000, refundedMinor: 0, refundHours: 48, lateAction: "keep", movedLate: false };
});

describe("a cancelled booking's deposit", () => {
  it("goes back when the salon cancels, however late", async () => {
    expect(await depositOnCancel(inHours(1), "salon", null, NOW)).toEqual({ as: "refunded", amountMinor: 3000 });
    expect(stripe.refund).toHaveBeenCalledWith("p1");
  });

  it("goes back when the client cancels in time, to the hour", async () => {
    expect((await depositOnCancel(inHours(48), "client", null, NOW))?.as).toBe("refunded");
  });

  it("is kept, or put towards the next visit, when the client cancels late", async () => {
    expect(await depositOnCancel(inHours(47), "client", null, NOW)).toEqual({ as: "kept", amountMinor: 3000 });
    expect(db.p.status).toBe("kept");
    expect(stripe.refund).not.toHaveBeenCalled();
    Object.assign(db.p, { status: "paid", lateAction: "credit" });
    expect((await depositOnCancel(inHours(47), "client", null, NOW))?.as).toBe("credit");
    expect(db.p.status).toBe("credit");
  });

  it("follows the desk's choice over the rule", async () => {
    expect((await depositOnCancel(inHours(100), "salon", "keep", NOW))?.as).toBe("kept");
    db.p.status = "paid";
    expect((await depositOnCancel(inHours(1), "client", "refund", NOW))?.as).toBe("refunded");
  });

  it("is for the salon to hand back when it was paid in person, or Stripe won't: filed when Stripe won't", async () => {
    db.p.method = "in_person";
    expect((await depositOnCancel(inHours(100), "client", null, NOW))?.as).toBe("refund_due");
    expect(db.callbacks).toHaveLength(0);
    db.p.method = "stripe";
    stripe.refund.mockResolvedValue({ ok: false, error: "Insufficient funds" });
    expect((await depositOnCancel(inHours(100), "client", null, NOW))?.as).toBe("refund_due");
    expect(String(db.callbacks[0].notes)).toMatch(/£30[\s\S]*Insufficient funds/);
  });

  it("counts only what is left of one partly refunded, and says nothing where none was paid", async () => {
    db.p.refundedMinor = 1000;
    expect((await ifCancelled(inHours(100), "client", NOW))?.amountMinor).toBe(2000);
    db.p.status = "awaiting";
    expect(await depositOnCancel(inHours(100), "client", null, NOW)).toBeNull();
    expect(stripe.close).toHaveBeenCalledWith("a1", "expired");
  });
});

describe("a saved card", () => {
  beforeEach(() => Object.assign(db.p, { kind: "card", status: "saved" }));

  it("is let go when they cancel in time, or the salon cancels", async () => {
    expect((await depositOnCancel(inHours(48), "client", null, NOW))?.as).toBe("card_removed");
    expect((await depositOnCancel(inHours(1), "salon", null, NOW))?.as).toBe("card_removed");
    expect(stripe.removeCard).toHaveBeenCalledTimes(2);
  });

  it("is left for the salon to charge when they cancel late or don't come: never by itself", async () => {
    expect(await depositOnCancel(inHours(47), "client", null, NOW)).toEqual({ as: "fee_due", amountMinor: 3000 });
    // The salon hears of it: nobody there saw it happen.
    expect(db.callbacks).toHaveLength(1);
    expect(String(db.callbacks[0].notes)).toMatch(/charge their saved card £30/);
    await depositOnNoShow("a1");
    expect(db.p.status).toBe("saved");
    expect(stripe.removeCard).not.toHaveBeenCalled();
    expect(stripe.refund).not.toHaveBeenCalled();
  });

  it("can still be charged after a late move", async () => {
    expect(await depositOnClientMove(inHours(24), inHours(700).startsAt, NOW)).toEqual({ kind: "card", amountMinor: 3000, refundable: false });
    expect((await depositOnCancel(inHours(700), "client", null, NOW))?.as).toBe("fee_due");
  });
});

describe("moving a paid booking", () => {
  it("when it was too late to cancel does not win the refund back", async () => {
    expect(await depositOnClientMove(inHours(24), inHours(700).startsAt, NOW)).toEqual({ kind: "deposit", amountMinor: 3000, refundable: false });
    expect((await depositOnCancel(inHours(700), "client", null, NOW))?.as).toBe("kept");
  });

  it("in time leaves it refundable, unless the new time is itself too close", async () => {
    expect((await depositOnClientMove(inHours(100), inHours(200).startsAt, NOW))?.refundable).toBe(true);
    expect((await depositOnClientMove(inHours(100), inHours(20).startsAt, NOW))?.refundable).toBe(false);
    expect(db.p.movedLate).toBe(false);
  });
});

it("a no-show's deposit is kept, and counts again when the no-show is undone; a refunded one does not", async () => {
  await depositOnNoShow("a1");
  expect(db.p.status).toBe("kept");
  await depositRestored("a1");
  expect(db.p.status).toBe("paid");
  db.p.status = "refunded";
  await depositRestored("a1");
  expect(db.p.status).toBe("refunded");
});
