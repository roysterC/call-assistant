import { beforeEach, expect, it, vi } from "vitest";

/** Credit from a visit they missed goes on their next booking, once, and on nobody else's. */

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ credit: null as Record<string, unknown> | null, leads: [] as Record<string, unknown>[], a: {} as Record<string, unknown>, asked: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    lead: { findMany: async () => db.leads },
    appointment: { findUnique: async () => db.a },
    payment: {
      findMany: async (q: unknown) => {
        db.asked(q);
        return db.credit?.status === "credit" ? [{ ...db.credit }] : [];
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        if (db.credit?.status !== where.status) return { count: 0 };
        Object.assign(db.credit!, data);
        return { count: 1 };
      },
    },
  },
}));

vi.mock("@/lib/booking", () => ({
  getSalonConfig: async () => ({
    services: [
      { name: "Cut", durationMinutes: 45, priceMinor: 6000, requiresPatchTest: false },
      { name: "Fringe trim", durationMinutes: 15, priceMinor: 1000, requiresPatchTest: false },
      { name: "Colour", durationMinutes: 90, priceMinor: null, requiresPatchTest: false },
    ],
  }),
}));

import { creditFor, spendCredit } from "./credit";

beforeEach(() => {
  db.asked.mockClear();
  db.credit = { id: "p1", appointmentId: "missed", status: "credit", amountMinor: 3000, refundedMinor: 500 };
  db.leads = [{ id: "l1", name: "Ana Lopez" }];
  db.a = { organizationId: "o1", serviceText: "Cut", quotedPriceMinor: null, lead: { id: "l1", name: "Ana Lopez", phone: "+447700900123", contactLead: null }, payments: [] };
});

it("goes on the new booking, counts as its deposit, and can't be cashed in by cancelling it", async () => {
  expect(await spendCredit("next")).toBe(2500);
  expect(db.credit).toMatchObject({ status: "paid", appointmentId: "next", creditFrom: "missed", movedLate: true });
  expect(await spendCredit("another")).toBeNull();
});

it("waits for a visit that costs as much as it, where the price is known", async () => {
  db.a.serviceText = "Fringe trim";
  expect(await spendCredit("next")).toBeNull();
  expect(db.credit!.status).toBe("credit");
  db.a.quotedPriceMinor = 2500;
  expect(await spendCredit("next")).toBe(2500);
});

it("goes on a visit with no price", async () => {
  db.a.serviceText = "Colour";
  expect(await spendCredit("next")).toBe(2500);
});

it("is left alone by a booking that has a deposit or a card of its own", async () => {
  db.a.payments = [{ id: "p2" }];
  expect(await spendCredit("next")).toBeNull();
  expect(db.credit!.status).toBe("credit");
});

it("is not someone else's on the same number", async () => {
  expect(await creditFor("o1", { phone: "+447700900123", clientName: "Marco Bianchi" })).toBeNull();
  expect(db.asked).not.toHaveBeenCalled();
  expect(await creditFor("o1", { phone: "+447700900123", clientName: "Ana" })).not.toBeNull();
  expect(db.asked.mock.calls[0][0].where).toMatchObject({ organizationId: "o1", status: "credit", appointment: { leadId: { in: ["l1"] } } });
});
