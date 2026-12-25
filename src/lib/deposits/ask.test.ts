import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEPOSIT_DEFAULTS } from "./rules";

/** Who is asked for a deposit, and when nobody is. */

const db = vi.hoisted(() => ({
  org: {} as Record<string, unknown>,
  leads: [] as { id: string; name: string | null }[],
  visits: 0,
  counted: [] as unknown[],
  credit: null as unknown,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    organization: { findUnique: async () => db.org },
    lead: { findMany: async () => db.leads },
    payment: { findMany: async () => (db.credit ? [db.credit] : []) },
    appointment: {
      count: async (q: unknown) => {
        db.counted.push(q);
        return db.visits;
      },
    },
  },
}));

import { depositDue, paymentRow } from "./ask";

const NOW = new Date("2026-11-10T10:00:00Z");
const booking = { services: [{ priceMinor: 4000 }], startsAt: new Date("2026-11-14T10:00:00Z"), phone: "+447700900123", clientName: "Ana Lopez" };
const settings = (over: Record<string, unknown> = {}) => {
  db.org = {
    stripeConnectAccountId: "acct_1",
    stripeConnectStatus: "active",
    paymentCommissionBps: 0,
    settings: { ...DEPOSIT_DEFAULTS, depositsEnabled: true, depositAppliesTo: "all", depositWho: "everyone", ...over },
  };
};

beforeEach(() => {
  settings();
  db.leads = [];
  db.visits = 0;
  db.counted = [];
});

describe("depositDue", () => {
  it("is the salon's share of the price, on its own account, with its terms", async () => {
    db.org.paymentCommissionBps = 200;
    expect(await depositDue("o1", booking, NOW)).toEqual({
      amountMinor: 1000,
      commissionMinor: 20,
      stripeAccountId: "acct_1",
      expiresAt: new Date("2026-11-10T11:00:00Z"),
      terms: { kind: "deposit", refundHours: 48, lateAction: "keep", policyText: null },
    });
  });

  it("is nothing while deposits are off, or Stripe cannot take payments", async () => {
    settings({ depositsEnabled: false });
    expect(await depositDue("o1", booking, NOW)).toBeNull();
    settings();
    db.org.stripeConnectStatus = "restricted";
    expect(await depositDue("o1", booking, NOW)).toBeNull();
    db.org.stripeConnectAccountId = null;
    expect(await depositDue("o1", booking, NOW)).toBeNull();
  });

  it("is nothing for a visit too soon to pay for", async () => {
    expect(await depositDue("o1", { ...booking, startsAt: new Date(NOW.getTime() + 20 * 60_000) }, NOW)).toBeNull();
  });

  it("new clients only: someone who has been is not asked, someone else on their number is", async () => {
    settings({ depositWho: "new" });
    expect(await depositDue("o1", booking, NOW)).not.toBeNull();
    db.leads = [{ id: "l1", name: "Ana Lopez" }];
    db.visits = 3;
    expect(await depositDue("o1", booking, NOW)).toBeNull();
    expect(await depositDue("o1", { ...booking, clientName: "Marco Bianchi" }, NOW)).not.toBeNull();
    // Booked before but never been: still new.
    db.visits = 0;
    expect(await depositDue("o1", booking, NOW)).not.toBeNull();
  });

  it("past no-shows only: by number, whoever is booking on it", async () => {
    settings({ depositWho: "past_no_show" });
    expect(await depositDue("o1", booking, NOW)).toBeNull();
    db.leads = [{ id: "l1", name: "Ana Lopez" }];
    db.visits = 1;
    expect(await depositDue("o1", { ...booking, clientName: "Marco Bianchi" }, NOW)).not.toBeNull();
    expect(db.counted.at(-1)).toEqual({ where: { leadId: { in: ["l1"] }, status: "no_show" } });
  });

  it("is nothing for someone the salon owes credit", async () => {
    db.leads = [{ id: "l1", name: "Ana Lopez" }];
    db.credit = { id: "p9" };
    expect(await depositDue("o1", booking, NOW)).toBeNull();
    db.credit = null;
    expect(await depositDue("o1", booking, NOW)).not.toBeNull();
  });

  it("is a card to save where the salon asks for that", async () => {
    settings({ depositType: "card" });
    const due = (await depositDue("o1", booking, NOW))!;
    expect(due).toMatchObject({ amountMinor: 1000, terms: { kind: "card" } });
    expect(paymentRow("o1", due).kind).toBe("card");
  });

  it("makes a link nobody can guess", async () => {
    const due = (await depositDue("o1", booking, NOW))!;
    const a = paymentRow("o1", due).token;
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(paymentRow("o1", due).token).not.toBe(a);
  });
});
