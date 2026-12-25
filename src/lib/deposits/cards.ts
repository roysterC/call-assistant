/**
 * A card kept instead of a deposit (Payment.kind "card"): nothing is taken
 * when the client books. They save a card on Stripe's page, on the salon's
 * own account, and if they cancel too late or don't come, someone at the
 * salon may charge it the amount they agreed to. Never by itself: a person
 * presses the button (../../app/api/appointments/[id]/deposit).
 *
 * The card number never reaches us: Stripe keeps it, under a customer made
 * for this one booking, and deleting that customer removes the card.
 *
 * "saved": there to be charged. "kept": charged. "card_removed": gone, or
 * going (removeOldCards tries again if Stripe did not answer).
 */

import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe-billing";
import type { Payment } from "@/generated/prisma/client";
import { accountGone } from "./connect";

export const onAccount = (p: Pick<Payment, "stripeAccountId">) => ({ stripeAccount: p.stripeAccountId ?? undefined });
/** Stripe has never heard of it: made in test mode, say, before the live key went in. */
export const missing = (e: unknown) => e instanceof Stripe.errors.StripeError && e.code === "resource_missing";
export const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
export const idOf = (v: string | { id: string } | null | undefined): string | null => (typeof v === "string" ? v : (v?.id ?? null));

const DAY = 24 * 60 * 60_000;
/** Told to the client in the terms (rules.ts): a card is not kept longer than this after the visit. */
const KEEP_MS = 7 * DAY;

type ChargeResult = { ok: true } | { ok: false; error: string };

/** Noted before Stripe is asked, and replaced by its answer: still there, the answer was lost. */
const NO_ANSWER = "No answer from Stripe about the last charge.";

/**
 * A charge Stripe made whose answer never reached us, now recorded. The
 * customer is this booking's alone, so any payment by it is this fee. Only
 * looked for once a charge has been tried (`error`). Throws if Stripe does
 * not answer.
 */
async function foundCharged(p: Payment): Promise<boolean> {
  if (!p.error || !p.stripeCustomerId) return false;
  let made: Stripe.PaymentIntent[];
  try {
    made = (await stripe().paymentIntents.list({ customer: p.stripeCustomerId, limit: 100 }, onAccount(p))).data;
  } catch (e) {
    if (missing(e) || accountGone(e)) return false;
    throw e;
  }
  const paid = made.find((i) => i.status === "succeeded");
  if (paid) await recordCharged(p, paid.id);
  return Boolean(paid);
}

/** The money is in, whatever else has changed meanwhile. */
async function recordCharged(p: Payment, paymentIntentId: string): Promise<void> {
  await prisma.payment.updateMany({
    where: { id: p.id, status: { in: ["saved", "card_removed"] } },
    data: { status: "kept", paymentIntentId, paidAt: new Date(), error: null },
  });
  await forgetCard(p);
}

/**
 * Charge the saved card what the client agreed to. Pressed twice, or tried
 * again after Stripe's answer was lost, it is charged once: Stripe is asked
 * what it has already taken, and given the same key until it has definitely
 * said no.
 */
export async function chargeFee(paymentId: string): Promise<ChargeResult> {
  const p = await prisma.payment.findUnique({ where: { id: paymentId }, include: { appointment: { select: { serviceText: true } } } });
  if (!p || p.kind !== "card" || p.status !== "saved" || !p.stripeCustomerId || !p.paymentMethodId) {
    return { ok: false, error: "There is no saved card to charge." };
  }
  let intent: Stripe.PaymentIntent;
  try {
    if (await foundCharged(p)) return { ok: true };
    await prisma.payment.updateMany({ where: { id: p.id, status: "saved" }, data: { error: NO_ANSWER } });
    intent = await stripe().paymentIntents.create(
      {
        amount: p.amountMinor,
        currency: "gbp",
        customer: p.stripeCustomerId,
        payment_method: p.paymentMethodId,
        // The client is not here to approve it: their bank says yes or no.
        off_session: true,
        confirm: true,
        description: `Late cancellation or missed visit: ${p.appointment.serviceText}`.slice(0, 500),
        metadata: { paymentId: p.id },
        ...(p.commissionMinor > 0 ? { application_fee_amount: p.commissionMinor } : {}),
      },
      { ...onAccount(p), idempotencyKey: `deposit-fee-${p.id}-${p.chargeTries}` }
    );
  } catch (e) {
    console.error(`[DEPOSITS] Fee on ${p.id} not charged:`, e);
    const error = reasonOf(e);
    // A plain no: the next try is a new one. Anything less sure (no answer,
    // Stripe's own trouble, a try still running) keeps the key.
    const no = e instanceof Stripe.errors.StripeError && e.statusCode !== undefined && e.statusCode < 500 && ![409, 429].includes(e.statusCode);
    await prisma.payment.updateMany({
      where: { id: p.id, status: "saved", chargeTries: p.chargeTries },
      data: { error, ...(no ? { chargeTries: p.chargeTries + 1 } : {}) },
    });
    return { ok: false, error };
  }
  if (intent.status !== "succeeded") {
    const error = "Their bank has not approved it.";
    await prisma.payment.updateMany({ where: { id: p.id, status: "saved", chargeTries: p.chargeTries }, data: { error, chargeTries: p.chargeTries + 1 } });
    return { ok: false, error };
  }
  await recordCharged(p, intent.id);
  return { ok: true };
}

/**
 * The card is not needed any more. False when it is not removed: it turns
 * out to have been charged, or that can't be told as Stripe does not answer.
 * Never throws: what is left, removeOldCards tries again.
 */
export async function removeCard(p: Payment): Promise<boolean> {
  try {
    if (await foundCharged(p)) return false;
  } catch (e) {
    console.error(`[DEPOSITS] Card of ${p.id} not removed, as a charge on it may have gone through:`, e);
    return false;
  }
  const mine = await prisma.payment.updateMany({ where: { id: p.id, status: "saved" }, data: { status: "card_removed", error: null } });
  if (mine.count === 0) return false;
  await forgetCard(p);
  return true;
}

async function forgetCard(p: Pick<Payment, "id" | "stripeCustomerId" | "stripeAccountId">): Promise<void> {
  if (!p.stripeCustomerId) return;
  try {
    await deleteCustomer(p.stripeCustomerId, p);
    await prisma.payment.updateMany({ where: { id: p.id, stripeCustomerId: p.stripeCustomerId }, data: { stripeCustomerId: null, paymentMethodId: null } });
  } catch (e) {
    console.error(`[DEPOSITS] Card of ${p.id} not removed yet:`, e);
  }
}

/** Gone already, or on an account the salon has unlinked, is as good as deleted: we can no longer use it. */
export async function deleteCustomer(customer: string, on: Pick<Payment, "stripeAccountId">): Promise<void> {
  try {
    await stripe().customers.del(customer, {}, onAccount(on));
  } catch (e) {
    if (!missing(e) && !accountGone(e)) throw e;
  }
}

/**
 * Cards no longer needed: a day after a visit that went ahead (so a "done"
 * pressed by mistake can be undone), a week after any other. And those
 * Stripe did not answer about before. How many were seen to.
 */
export async function removeOldCards(now: Date = new Date()): Promise<number> {
  const week = new Date(now.getTime() - KEEP_MS);
  const old = await prisma.payment.findMany({
    where: {
      kind: "card",
      OR: [
        { status: "saved", appointment: { status: "completed", startsAt: { lt: new Date(now.getTime() - DAY) } } },
        { status: "saved", appointment: { startsAt: { lt: week } } },
        { status: "saved", appointment: { status: "cancelled", updatedAt: { lt: week } } },
        { status: { notIn: ["saved", "awaiting"] }, stripeCustomerId: { not: null } },
      ],
    },
    orderBy: { updatedAt: "asc" },
    take: 100,
  });
  for (const p of old) {
    if (p.status === "saved") await removeCard(p);
    else await forgetCard(p);
  }
  return old.length;
}

/** A client, or a whole salon, is being deleted: their cards at Stripe go too. How many could not be removed. */
export async function removeCardsOf(of: { organizationId: string; leadId?: string }): Promise<number> {
  const where = { organizationId: of.organizationId, kind: "card", stripeCustomerId: { not: null }, ...(of.leadId ? { appointment: { leadId: of.leadId } } : {}) };
  for (const p of await prisma.payment.findMany({ where })) {
    if (p.status === "saved") await removeCard(p);
    else await forgetCard(p);
  }
  return prisma.payment.count({ where });
}
