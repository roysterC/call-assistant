/**
 * Stripe's notices (src/app/api/stripe/webhook), each kept once by its id in
 * StripeEvent before it is acted on:
 *
 *  - one Stripe sends again after it was handled is skipped ("duplicate");
 *  - one that failed is tried again when Stripe sends it again (it retries
 *    for days), or when Kikai replays it from Admin (replayEvent);
 *  - one still being handled when it comes again is answered "busy", and
 *    Stripe sends it later; one stuck "processing" for five minutes (a
 *    restart mid-way) is taken over;
 *  - Kikai has a record of what Stripe said, when, and about which salon.
 *
 * Handling one twice changes nothing anyway (each reads Stripe's current
 * state rather than the notice's); the log makes that a rule, not a hope.
 */

import type Stripe from "stripe";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { applySubscription, checkoutDone, invoiceFailed, invoicePaid, stripe } from "@/lib/stripe-billing";
import { isOverdue, recordInvoice } from "@/lib/stripe-invoices";
import { handleConnectEvent } from "@/lib/deposits/events";

const STUCK_MS = 5 * 60 * 1000;

type Outcome = "done" | "duplicate" | "busy";

/** What a notice is about: its subscription, invoice or Checkout page. */
function objectIdOf(event: Stripe.Event): string | null {
  const obj = event.data.object as { id?: unknown };
  return typeof obj.id === "string" ? obj.id : null;
}

/**
 * What is kept of a notice. One about a salon's own Stripe account carries
 * its client's name, email and card details: only which it was is kept, and
 * a replay asks Stripe for the rest.
 */
function keptOf(event: Stripe.Event): unknown {
  if (!event.account) return event;
  return { id: event.id, type: event.type, account: event.account, created: event.created, data: { object: { id: objectIdOf(event) } } };
}

/** Take the notice for handling: false when it was handled, or is being handled now. */
async function claim(event: Stripe.Event, force = false): Promise<"new" | "again" | "duplicate" | "busy"> {
  try {
    await prisma.stripeEvent.create({
      data: {
        id: event.id,
        type: event.type,
        objectId: objectIdOf(event),
        status: "processing",
        payload: keptOf(event) as Prisma.InputJsonValue,
      },
    });
    return "new";
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
  }
  const taken = await prisma.stripeEvent.updateMany({
    where: {
      id: event.id,
      OR: [
        { status: "failed" },
        { status: "processing", attemptedAt: { lt: new Date(Date.now() - STUCK_MS) } },
        ...(force ? [{ status: "done" }] : []),
      ],
    },
    data: { status: "processing", attempts: { increment: 1 }, attemptedAt: new Date(), error: null },
  });
  if (taken.count === 1) return "again";
  const row = await prisma.stripeEvent.findUnique({ where: { id: event.id }, select: { status: true } });
  return row?.status === "done" ? "duplicate" : "busy";
}

/** Act on one notice. Returns the salon it was for, if any. */
async function handleEvent(event: Stripe.Event): Promise<string | null> {
  const type = event.type as string;
  // From a salon's own account: its deposits, never Kikai's billing.
  if (event.account) return handleConnectEvent(event);
  if (type === "checkout.session.completed") {
    return checkoutDone(event.data.object as Stripe.Checkout.Session);
  }
  if (type.startsWith("customer.subscription.")) {
    // As Stripe has it now: notices come late and out of order.
    return applySubscription(event.data.object as Stripe.Subscription, { fresh: true });
  }
  if (type.startsWith("invoice.")) {
    const kept = await recordInvoice(event.data.object as Stripe.Invoice, { fresh: true });
    if (!kept) return null;
    const { organizationId: orgId, invoice: inv } = kept;
    // Failed, by the notice; noted only if still unpaid now: a failure
    // arriving after the invoice was paid must not bring the warning back.
    if (type === "invoice.payment_failed" && inv.status === "open" && inv.amount_remaining > 0) await invoiceFailed(inv);
    // Paid: the warning goes, unless another invoice is still owed (an old
    // "paid" arriving after a newer failure must not hide it).
    if (type === "invoice.paid") {
      const owed = await prisma.billingInvoice.findMany({
        where: { organizationId: orgId, status: "open" },
        select: { status: true, amountRemaining: true, attemptCount: true, dueAt: true },
      });
      if (!owed.some((i) => isOverdue(i))) await invoicePaid(inv);
    }
    return orgId;
  }
  return null;
}

/**
 * Keep, then act on, one notice. Throws when acting on it failed, after
 * noting why, so the webhook answers 500 and Stripe sends it again.
 */
export async function processEvent(event: Stripe.Event, opts: { force?: boolean } = {}): Promise<Outcome> {
  const claimed = await claim(event, opts.force);
  if (claimed === "duplicate" || claimed === "busy") return claimed;
  try {
    const organizationId = await handleEvent(event);
    await prisma.stripeEvent.update({
      where: { id: event.id },
      data: { status: "done", processedAt: new Date(), organizationId },
    });
    return "done";
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await prisma.stripeEvent
      .update({ where: { id: event.id }, data: { status: "failed", error: error.slice(0, 2000) } })
      .catch(() => {});
    throw e;
  }
}

/**
 * Kikai's "try again" on a notice from Admin: Stripe's own copy if it still
 * has it (it keeps them 30 days), else ours.
 */
export async function replayEvent(id: string): Promise<{ ok: true; outcome: Outcome } | { ok: false; error: string }> {
  const row = await prisma.stripeEvent.findUnique({ where: { id } });
  if (!row) return { ok: false, error: "No such notice." };
  let event: Stripe.Event;
  try {
    const account = (row.payload as { account?: unknown } | null)?.account;
    event = await stripe().events.retrieve(id, {}, typeof account === "string" ? { stripeAccount: account } : {});
    // Stripe leaves the account off when asked as the account itself.
    if (typeof account === "string") event = { ...event, account };
  } catch {
    event = row.payload as unknown as Stripe.Event;
  }
  try {
    return { ok: true, outcome: await processEvent(event, { force: true }) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
