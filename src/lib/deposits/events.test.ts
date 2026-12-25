import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Stripe's notices about salons' accounts: each only ever touches a payment made on the account it names. */

const calls = vi.hoisted(() => ({
  updateMany: vi.fn(async (q: unknown) => ({ count: q ? 1 : 0 })),
  settle: vi.fn(async () => true),
  refresh: vi.fn(async () => "active"),
  unlink: vi.fn(async () => {}),
  session: vi.fn(async (id: string) => ({ id })),
  charge: vi.fn(),
  org: "o1" as string | null,
}));
vi.mock("@/lib/prisma", () => ({ prisma: { payment: { updateMany: calls.updateMany } } }));
vi.mock("@/lib/stripe-billing", () => ({
  stripe: () => ({ checkout: { sessions: { retrieve: calls.session } }, charges: { retrieve: calls.charge } }),
}));
vi.mock("./payments", () => ({ settleSession: calls.settle }));
vi.mock("./connect", () => ({
  accountGone: () => false,
  refreshConnect: calls.refresh,
  salonOfAccount: async () => calls.org,
  unlinkAccount: calls.unlink,
}));

import { handleConnectEvent } from "./events";

const event = (type: string, object: Record<string, unknown> = { id: "x_1" }, account: string | undefined = "acct_1") =>
  ({ id: "evt_1", type, account, data: { object } }) as unknown as Stripe.Event;
const asked = () => calls.updateMany.mock.calls.at(-1)?.[0] as { where: Record<string, unknown>; data: Record<string, unknown> };

beforeEach(() => {
  vi.clearAllMocks();
  calls.org = "o1";
});

describe("a notice about a salon's account", () => {
  it("looks the payment page up on that account, and settles it", async () => {
    expect(await handleConnectEvent(event("checkout.session.completed", { id: "cs_1" }))).toBe("o1");
    expect(calls.session).toHaveBeenCalledWith("cs_1", {}, { stripeAccount: "acct_1" });
    expect(calls.settle).toHaveBeenCalledWith({ id: "cs_1" }, "acct_1");
  });

  it("settles a payment even after the salon unlinked the account", async () => {
    calls.org = null;
    await handleConnectEvent(event("checkout.session.completed", { id: "cs_1" }));
    expect(calls.settle).toHaveBeenCalled();
  });

  it("keeps up with whether it can take payments, and with it being unlinked", async () => {
    await handleConnectEvent(event("account.updated"));
    expect(calls.refresh).toHaveBeenCalledWith("o1");
    await handleConnectEvent(event("account.application.deauthorized"));
    expect(calls.unlink).toHaveBeenCalledWith("acct_1");
  });

  it("a refund made in the salon's dashboard shows as one; part of it back is still paid", async () => {
    calls.charge.mockResolvedValueOnce({ payment_intent: "pi_1", amount: 1000, amount_refunded: 1000 });
    await handleConnectEvent(event("charge.refunded", { id: "ch_1" }));
    expect(asked().where).toMatchObject({ paymentIntentId: "pi_1", stripeAccountId: "acct_1" });
    expect(asked().data).toMatchObject({ status: "refunded", refundedMinor: 1000 });
    calls.charge.mockResolvedValueOnce({ payment_intent: "pi_1", amount: 1000, amount_refunded: 400 });
    await handleConnectEvent(event("charge.refunded", { id: "ch_1" }));
    expect(asked().data).toEqual({ refundedMinor: 400 });
  });

  it("a dispute is marked, cleared when won, and money back to the client when lost", async () => {
    const d = { id: "dp_1", payment_intent: "pi_1", amount: 1000, created: 1_800_000_000 };
    await handleConnectEvent(event("charge.dispute.created", { ...d, status: "needs_response" }));
    expect(asked().data).toEqual({ disputedAt: new Date(1_800_000_000_000) });
    await handleConnectEvent(event("charge.dispute.closed", { ...d, status: "won" }));
    expect(asked().data).toEqual({ disputedAt: null });
    await handleConnectEvent(event("charge.dispute.closed", { ...d, status: "lost" }));
    expect(asked().data).toMatchObject({ status: "refunded", refundedMinor: 1000 });
  });

  it("without an account it is not for here", async () => {
    expect(await handleConnectEvent({ ...event("checkout.session.completed"), account: undefined } as Stripe.Event)).toBeNull();
    expect(calls.settle).not.toHaveBeenCalled();
  });
});
