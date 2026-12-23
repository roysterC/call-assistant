import { describe, expect, it } from "vitest";
import { paidAhead, shownDeposit } from "./summary";

describe("a booking's deposit on the diary", () => {
  it("shows the newest that counts, not one that ran out or was let off", () => {
    expect(shownDeposit([{ status: "expired" }, { status: "paid" }])).toEqual({ status: "paid" });
    expect(shownDeposit([{ status: "waived" }])).toBeNull();
    expect(shownDeposit(undefined)).toBeNull();
  });

  it("comes off the bill once paid, less anything given back", () => {
    expect(paidAhead([{ status: "paid", amountMinor: 3000, refundedMinor: 0 }])).toBe(3000);
    expect(paidAhead([{ status: "paid", amountMinor: 3000, refundedMinor: 1000 }])).toBe(2000);
    expect(paidAhead([{ status: "awaiting", amountMinor: 3000, refundedMinor: 0 }, { status: "refunded", amountMinor: 500, refundedMinor: 500 }])).toBe(0);
    expect(paidAhead(undefined)).toBe(0);
  });
});
