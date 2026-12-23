/**
 * A booking's deposit as the salon's screens show it: the one that counts,
 * of any it has had. No database or Stripe, so the diary can use it.
 */

export const PAYMENT_SUMMARY_SELECT = {
  id: true,
  kind: true,
  status: true,
  method: true,
  amountMinor: true,
  refundedMinor: true,
  expiresAt: true,
  disputedAt: true,
  error: true,
  lateAction: true,
  linkError: true,
} as const;

/** As the API sends it. */
export interface PaymentSummary {
  id: string;
  status: string;
  method: string | null;
  amountMinor: number;
  /** Given back so far: part of it, while it is still "paid". */
  refundedMinor: number;
  expiresAt: string | null;
  disputedAt: string | null;
  error: string | null;
  /** What the terms do with it on a late cancellation: "keep" or "credit". */
  lateAction: string;
  /** "deposit", or "card": saved, to be charged amountMinor. */
  kind: string;
  /** Why the text with the link did not go; null once one has. */
  linkError: string | null;
}

/** The salon has the money: taken, kept, or owed to the client as credit. */
export const HELD = ["paid", "kept", "credit"];
export const canRefund = (p: { status: string }): boolean => HELD.includes(p.status);

/** Never paid and no longer asked for: nothing to show. */
const GONE = ["expired", "waived", "card_removed"];

/** The deposit to show, of a booking's payments with the newest first; null when none was asked for or paid. */
export function shownDeposit<T extends { status: string }>(payments: T[] | undefined | null): T | null {
  return payments?.find((p) => !GONE.includes(p.status)) ?? null;
}

/** What the client has already paid towards the visit: comes off the bill on the day. */
export function paidAhead(payments: { status: string; amountMinor: number; refundedMinor: number }[] | undefined | null): number {
  return (payments ?? []).filter((p) => p.status === "paid").reduce((n, p) => n + p.amountMinor - p.refundedMinor, 0);
}
