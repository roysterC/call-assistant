import { describe, expect, it } from "vitest";
import {
  commissionOn,
  DEPOSIT_DEFAULTS,
  depositFor,
  depositsLive,
  isLate,
  parseDepositSettings,
  payBy,
  policyLines,
  type DepositSettings,
} from "./rules";

const set = (o: Partial<DepositSettings> = {}): DepositSettings => ({ ...DEPOSIT_DEFAULTS, depositsEnabled: true, ...o });
const svc = (priceMinor: number | null, depositRule?: string, depositFixedMinor?: number) => ({ priceMinor, depositRule, depositFixedMinor });

describe("what a deposit comes to", () => {
  it("is a share of the price, or the flat amount once a visit", () => {
    const all = set({ depositAppliesTo: "all" });
    expect(depositFor(all, [svc(4000)])).toBe(1000);
    expect(depositFor(all, [svc(4000), svc(3000)])).toBe(1750);
    const flat = set({ depositAppliesTo: "all", depositMode: "fixed" });
    expect(depositFor(flat, [svc(4000)])).toBe(500);
    expect(depositFor(flat, [svc(4000), svc(3000)])).toBe(500);
  });

  it("asks only the services chosen, by default", () => {
    expect(depositFor(set(), [svc(4000)])).toBe(0);
    expect(depositFor(set(), [svc(4000, "always")])).toBe(1000);
    expect(depositFor(set(), [svc(4000, "always"), svc(3000)])).toBe(1000);
    expect(depositFor(set(), [svc(4000, "fixed", 1500)])).toBe(1500);
    // Its own amount never filled in: follows the salon's rule.
    expect(depositFor(set(), [svc(4000, "fixed")])).toBe(0);
  });

  it("never asks a service set to none", () => {
    expect(depositFor(set({ depositAppliesTo: "all" }), [svc(4000, "none")])).toBe(0);
    expect(depositFor(set({ depositAppliesTo: "all" }), [svc(4000, "none"), svc(2000)])).toBe(500);
  });

  it("goes by the visit's price when only dearer visits pay", () => {
    const over = set({ depositAppliesTo: "over_price", depositOverPriceMinor: 5000 });
    expect(depositFor(over, [svc(4000)])).toBe(0);
    expect(depositFor(over, [svc(4000), svc(2000)])).toBe(1500);
    expect(depositFor(over, [svc(4000)], 6000)).toBe(1500);
    expect(depositFor(over, [svc(null)])).toBe(0);
    // Switched to with no price filled in: nobody is asked, rather than everyone.
    expect(depositFor(set({ depositAppliesTo: "over_price" }), [svc(4000)])).toBe(0);
  });

  it("uses the flat amount, once, where there is no price to take a share of", () => {
    const all = set({ depositAppliesTo: "all" });
    expect(depositFor(all, [svc(null)])).toBe(500);
    expect(depositFor(all, [svc(null), svc(null), svc(4000)])).toBe(1500);
  });

  it("takes a price quoted in a chat as the visit's", () => {
    const all = set({ depositAppliesTo: "all" });
    expect(depositFor(all, [svc(4000)], 8000)).toBe(2000);
    expect(depositFor(all, [svc(null)], 8000)).toBe(2000);
    // £20 of the £80 is the service that asks for nothing.
    expect(depositFor(all, [svc(2000, "none"), svc(4000)], 8000)).toBe(1500);
  });

  it("is never more than the visit costs, nor too small to charge", () => {
    expect(depositFor(set(), [svc(1000, "fixed", 1500)])).toBe(1000);
    expect(depositFor(set({ depositAppliesTo: "all" }), [svc(100)])).toBe(0);
    expect(depositFor(set({ depositAppliesTo: "all", depositMode: "fixed" }), [svc(0)])).toBe(0);
  });
});

describe("the settings", () => {
  it("fall back to the defaults for anything not understood", () => {
    expect(parseDepositSettings(null)).toEqual(DEPOSIT_DEFAULTS);
    expect(
      parseDepositSettings({ depositsEnabled: "yes", depositPercent: 400, depositFixedMinor: "lots", depositWho: "x", depositRefundHours: 7, depositPayWithinMinutes: null })
    ).toEqual(DEPOSIT_DEFAULTS);
    expect(parseDepositSettings({ depositRefundHours: 72, depositPayWithinMinutes: 1440, depositPolicyText: "  Be kind " })).toMatchObject({
      depositRefundHours: 72,
      depositPayWithinMinutes: 1440,
      depositPolicyText: "Be kind",
    });
  });

  it("bring an amount to the least or most a deposit can be", () => {
    expect(parseDepositSettings({ depositFixedMinor: 60_000 }).depositFixedMinor).toBe(50_000);
    expect(parseDepositSettings({ depositFixedMinor: 5 }).depositFixedMinor).toBe(30);
    expect(parseDepositSettings({ depositFixedMinor: 0 }).depositFixedMinor).toBe(500);
  });

  it("ask for nothing until Stripe can take a payment", () => {
    const on = { depositsEnabled: true };
    expect(depositsLive(on, { accountId: "acct_1", status: "active" })).toBe(true);
    expect(depositsLive(on, { accountId: "acct_1", status: "restricted" })).toBe(false);
    expect(depositsLive(on, { accountId: null, status: null })).toBe(false);
    expect(depositsLive({ depositsEnabled: false }, { accountId: "acct_1", status: "active" })).toBe(false);
  });
});

describe("the time to pay", () => {
  const now = new Date("2026-11-11T10:00:00Z");
  const at = (iso: string) => new Date(iso);
  it("is the salon's, ending an hour before the visit at the latest", () => {
    expect(payBy(at("2026-11-13T10:00:00Z"), 60, now)).toEqual(at("2026-11-11T11:00:00Z"));
    expect(payBy(at("2026-11-11T15:00:00Z"), 1440, now)).toEqual(at("2026-11-11T14:00:00Z"));
  });
  it("is half an hour at least, and not asked for sooner than that", () => {
    expect(payBy(at("2026-11-11T11:00:00Z"), 60, now)).toEqual(at("2026-11-11T10:30:00Z"));
    expect(payBy(at("2026-11-11T10:20:00Z"), 30, now)).toBeNull();
  });
});

describe("the terms", () => {
  const now = new Date("2026-11-11T10:00:00Z");
  const terms = { kind: "deposit" as const, refundHours: 48, lateAction: "keep" as const, policyText: null };
  it("count a cancellation exactly on the line as in time", () => {
    expect(isLate(new Date("2026-11-13T10:00:00Z"), 48, now)).toBe(false);
    expect(isLate(new Date("2026-11-13T09:59:00Z"), 48, now)).toBe(true);
  });
  it("promise no refund to a visit already too close for one", () => {
    expect(policyLines(terms, new Date("2026-11-20T10:00:00Z"), now, 1000).join(" ")).toContain("Cancel 48 hours or more before and you get it back");
    const soon = policyLines({ ...terms, lateAction: "credit" }, new Date("2026-11-12T10:00:00Z"), now, 1000).join(" ");
    expect(soon).not.toContain("hours or more before");
    expect(soon).toContain("credit towards your next visit");
  });
  it("say of a card that nothing is taken now, and the most it can be charged", () => {
    const card = { ...terms, kind: "card" as const };
    const far = policyLines(card, new Date("2026-11-20T10:00:00Z"), now, 2500).join(" ");
    expect(far).toContain("Nothing is taken now");
    expect(far).toContain("Cancel 48 hours or more before and you pay nothing");
    expect(far).toContain("charge your card £25");
    const soon = policyLines(card, new Date("2026-11-12T10:00:00Z"), now, 2500).join(" ");
    expect(soon).not.toContain("hours or more before");
    expect(soon).toContain("less than 48 hours away");
  });
});

describe("Kikai's share", () => {
  it("is rounded down, capped, and nothing by default", () => {
    expect(commissionOn(1000, 0)).toBe(0);
    expect(commissionOn(999, 150)).toBe(14);
    expect(commissionOn(1000, 9000)).toBe(200);
    expect(commissionOn(1000, NaN)).toBe(0);
  });
});
