/**
 * Stripe's notices about salons' own accounts (deposits): from
 * src/app/api/stripe/connect-webhook, by way of the notice log
 * (src/lib/stripe-events.ts), which handles each once. Every notice names
 * the account it is about, and only a payment made on that same account is
 * ever changed by it.
 */

import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe-billing";
import { accountGone, refreshConnect, salonOfAccount, unlinkAccount } from "./connect";
import { settleSession } from "./payments";
import { HELD } from "./summary";

const idOf = (v: string | { id: string } | null | undefined): string | null => (typeof v === "string" ? v : (v?.id ?? null));

/** Act on one. Returns the salon it was for, if it is one of ours. */
export async function handleConnectEvent(event: Stripe.Event): Promise<string | null> {
  const account = event.account;
  if (!account) return null;
  const organizationId = await salonOfAccount(account);
  const type = event.type as string;

  if (type === "account.updated" && organizationId) {
    // As Stripe has it now: notices come late and out of order.
    await refreshConnect(organizationId);
  } else if (type === "account.application.deauthorized") {
    await unlinkAccount(account);
  } else if (type === "checkout.session.completed") {
    const id = (event.data.object as Stripe.Checkout.Session).id;
    // Ours, or a sale of the salon's own on the same account: not looked at.
    const session = await stripe().checkout.sessions.retrieve(id, {}, { stripeAccount: account });
    await settleSession(session, account);
  } else if (type === "charge.refunded") {
    await refunded(event.data.object as Stripe.Charge, account);
  } else if (type.startsWith("charge.dispute.")) {
    await disputed(event.data.object as Stripe.Dispute, account);
  }
  return organizationId;
}

/** Given back in the salon's own Stripe dashboard, or by us: the diary says so either way. */
async function refunded(from: Stripe.Charge, account: string): Promise<void> {
  let charge = from;
  try {
    charge = await stripe().charges.retrieve(from.id, {}, { stripeAccount: account });
  } catch (e) {
    if (!accountGone(e)) throw e;
  }
  const intent = idOf(charge.payment_intent);
  if (!intent) return;
  const full = charge.amount_refunded >= charge.amount;
  await prisma.payment.updateMany({
    where: { paymentIntentId: intent, stripeAccountId: account, ...(full ? { status: { in: HELD } } : {}) },
    data: { refundedMinor: charge.amount_refunded, ...(full ? { status: "refunded", refundedAt: new Date(), error: null } : {}) },
  });
}

/** The client's bank is taking the money back: noted, and settled when Stripe says who won. */
async function disputed(d: Stripe.Dispute, account: string): Promise<void> {
  const intent = idOf(d.payment_intent);
  if (!intent) return;
  const where = { paymentIntentId: intent, stripeAccountId: account };
  if (d.status === "won" || d.status === "warning_closed") {
    await prisma.payment.updateMany({ where, data: { disputedAt: null } });
  } else if (d.status === "lost") {
    // The client has it back. disputedAt stays, to say how.
    await prisma.payment.updateMany({
      where: { ...where, status: { not: "refunded" } },
      data: { status: "refunded", refundedAt: new Date(), refundedMinor: d.amount },
    });
  } else {
    await prisma.payment.updateMany({ where: { ...where, disputedAt: null }, data: { disputedAt: new Date(d.created * 1000) } });
  }
}
