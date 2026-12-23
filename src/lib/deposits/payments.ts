/**
 * Taking a deposit: Stripe's payment page for it, what happens once it is
 * paid, giving it back, and letting go of a booking nobody paid for.
 *
 * The money is charged on the salon's own Stripe account (./connect.ts), so
 * every call names it (`stripeAccount`).
 *
 * A booking waiting for its deposit is in the diary like any other, so no
 * one else can take the time; its Payment is "awaiting", and neither the
 * salon nor the client has been told it stands yet. Then exactly one of:
 *  - paid (settleSession): both are told;
 *  - not paid in time (releaseUnpaid, every five minutes): the time is freed
 *    and the client texted;
 *  - cancelled or changed first (closeUnpaid): nothing more is asked for.
 *
 * A payment can arrive after its booking has gone (Stripe's page was open
 * when the time ran out). It is refunded in full, never booked back in: the
 * time may be someone else's by then.
 *
 * Every change to a payment says which state it moves from, so of two
 * notices, or a notice and a page, only the first does anything.
 */

import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { bookingOrigin } from "@/lib/booking-host";
import { getBookingProvider } from "@/lib/booking";
import { loadBookingForTexts, tellSalon, textAboutBooking, textConfirmation, type BookingForTexts } from "@/lib/booking/confirm";
import { cardRemovedBody, depositRefundBody, depositReleasedBody } from "@/lib/sms";
import { stripe } from "@/lib/stripe-billing";
import { deleteCustomer, idOf, missing, onAccount, reasonOf, removeCard, removeCardsOf } from "./cards";
import { accountGone } from "./connect";
import { DEPOSIT_MIN_NOTICE_MS, policyLines, policyParagraph, type DepositTerms } from "./rules";
import { HELD } from "./summary";
import type { Payment } from "@/generated/prisma/client";

const HOUR = 60 * 60_000;
/** Stripe keeps a payment page open for 30 minutes at the least and 24 hours at the most; a minute inside each. */
const PAGE_MIN_MS = 31 * 60_000;
const PAGE_MAX_MS = 24 * HOUR - 60_000;

/** The client's link to a payment: on the booking address where there is one, else the app's. */
export function payUrl(token: string): string {
  let origin = bookingOrigin();
  if (!origin) {
    try {
      origin = new URL(process.env.AUTH_URL ?? "").origin;
    } catch {
      origin = "https://app.getkikai.com";
    }
  }
  return `${origin}/pay/${token}`;
}

export function termsOfPayment(p: Pick<Payment, "kind" | "refundHours" | "lateAction" | "policyText">): DepositTerms {
  return { kind: p.kind === "card" ? "card" : "deposit", refundHours: p.refundHours, lateAction: p.lateAction === "credit" ? "credit" : "keep", policyText: p.policyText };
}

const intentOf = (s: Stripe.Checkout.Session) => (typeof s.payment_intent === "string" ? s.payment_intent : (s.payment_intent?.id ?? null));

type CheckoutResult =
  | { ok: true; url: string }
  /** "paid" already; "closed": cancelled, let go or waived; "stripe": it would not open. */
  | { ok: false; reason: "paid" | "closed" | "stripe"; error?: string };

/**
 * Stripe's page for a payment still awaited: the one already open, or a new
 * one. Two made at the same moment: the second is closed again and the first
 * is given to both.
 */
export async function openCheckout(paymentId: string, now: Date = new Date()): Promise<CheckoutResult> {
  const p = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { appointment: { select: { status: true, serviceText: true, startsAt: true } } },
  });
  if (!p || p.status !== "awaiting" || p.appointment.status !== "booked") return { ok: false, reason: p?.status === "paid" ? "paid" : "closed" };
  if (p.expiresAt && p.expiresAt <= now) return { ok: false, reason: "closed" };

  try {
    if (p.checkoutSessionId) {
      const open = await sessionOf(p);
      if (open?.status === "open" && open.url) return { ok: true, url: open.url };
      if (open && (await settleSession(open, p.stripeAccountId))) return { ok: false, reason: "paid" };
    }
    const until = Math.min(Math.max(p.expiresAt?.getTime() ?? Infinity, now.getTime() + PAGE_MIN_MS), now.getTime() + PAGE_MAX_MS);
    const back = payUrl(p.token);
    const made = await stripe().checkout.sessions.create(
      {
        ...(p.kind === "card" ? saveCardPage(p) : payPage(p)),
        // Cards, and Apple Pay and Google Pay with them. Nothing that takes
        // days to clear: the time is only held while the page is open.
        allowed_payment_method_types: ["card"],
        metadata: { paymentId: p.id },
        custom_text: { submit: { message: policyParagraph(termsOfPayment(p), p.appointment.startsAt, now, p.amountMinor) } },
        expires_at: Math.floor(until / 1000),
        success_url: `${back}?paid=1`,
        cancel_url: back,
        locale: "en-GB",
      },
      onAccount(p)
    );
    const kept = await prisma.payment.updateMany({
      where: { id: p.id, status: "awaiting", checkoutSessionId: p.checkoutSessionId },
      data: { checkoutSessionId: made.id, error: null },
    });
    if (kept.count === 1 && made.url) return { ok: true, url: made.url };
    await stripe().checkout.sessions.expire(made.id, {}, onAccount(p));
    const first = await prisma.payment.findUnique({ where: { id: p.id } });
    const other = first?.status === "awaiting" ? await sessionOf(first) : null;
    return other?.url ? { ok: true, url: other.url } : { ok: false, reason: first?.status === "paid" ? "paid" : "closed" };
  } catch (e) {
    console.error(`[DEPOSITS] No payment page for ${paymentId}:`, e);
    return { ok: false, reason: "stripe", error: reasonOf(e) };
  }
}

type ForPage = Payment & { appointment: { serviceText: string } };

/** Stripe's page takes the deposit. */
function payPage(p: ForPage) {
  return {
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: { currency: "gbp", unit_amount: p.amountMinor, product_data: { name: `Deposit: ${p.appointment.serviceText}`.slice(0, 250) } },
      },
    ],
    payment_intent_data: {
      description: `Deposit: ${p.appointment.serviceText}`.slice(0, 500),
      metadata: { paymentId: p.id },
      ...(p.commissionMinor > 0 ? { application_fee_amount: p.commissionMinor } : {}),
    },
  } satisfies Partial<Stripe.Checkout.SessionCreateParams>;
}

/** Stripe's page saves a card, under a customer of its own, and takes nothing (./cards.ts). */
function saveCardPage(p: ForPage) {
  return {
    mode: "setup",
    customer_creation: "always",
    setup_intent_data: { description: `Card for: ${p.appointment.serviceText}`.slice(0, 500), metadata: { paymentId: p.id } },
  } satisfies Partial<Stripe.Checkout.SessionCreateParams>;
}

async function sessionOf(p: Pick<Payment, "checkoutSessionId" | "stripeAccountId">): Promise<Stripe.Checkout.Session | null> {
  if (!p.checkoutSessionId) return null;
  try {
    return await stripe().checkout.sessions.retrieve(p.checkoutSessionId, {}, onAccount(p));
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

/**
 * Stripe's payment page is finished with: if it was paid, the booking
 * stands. True when it was. Said by Stripe's notice, by the page the client
 * comes back to, and by releaseUnpaid, in any order and any number of times.
 */
export async function settleSession(session: Stripe.Checkout.Session, accountId: string | null): Promise<boolean> {
  if (session.mode === "setup") return settleCard(session, accountId);
  const intent = intentOf(session);
  if (session.payment_status !== "paid" || !intent) return false;
  const p = await prisma.payment.findUnique({ where: { id: session.metadata?.paymentId ?? "" } });
  // The account is part of the claim: a salon can put any note it likes on
  // a payment of its own.
  if (!p || p.stripeAccountId !== accountId) return false;

  const paid = await prisma.payment.updateMany({
    where: { id: p.id, status: { in: ["awaiting", "expired", "waived"] } },
    data: { status: "paid", method: "stripe", paymentIntentId: intent, paidAt: new Date(), error: null },
  });
  if (paid.count === 0) {
    const again = await prisma.payment.findUniqueOrThrow({ where: { id: p.id } });
    if (again.paymentIntentId !== intent) {
      // Paid twice, on two pages, or already paid at the desk: this one goes back.
      await refundIntent(again, intent);
      return true;
    }
    // Seen before. If telling everyone was cut short (a restart), finish it.
    if (again.status !== "paid" || !again.paidAt || Date.now() - again.paidAt.getTime() < 60_000) return true;
  }
  await afterPaid(p.id);
  return true;
}

/** Paid: both told, or, if the booking has gone meanwhile, the money goes back. */
async function afterPaid(paymentId: string): Promise<void> {
  const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  const a = await loadBookingForTexts(p.appointmentId);
  if (!a) return;
  // Cancelled, or over without it (marked done or a no-show as they paid).
  if (a.status !== "booked") {
    if (p.kind === "card") {
      const mine = await removeCard(p);
      if (mine && a.status === "cancelled") await textAboutBooking(a, cardRemovedBody);
      return;
    }
    const back = await refundPayment(p.id);
    // Stripe sends its notice again, and this is tried again.
    if (!back.ok) throw new Error(`Refund of a late deposit failed: ${back.error}`);
    await textAboutBooking(a, (i) => depositRefundBody({ ...i, amountMinor: p.amountMinor, late: a.status === "cancelled" }));
    return;
  }
  if (p.toldAt) return;
  await tellBoth(p, a, p.kind === "card" ? null : p.amountMinor);
}

/**
 * The booking stands: the salon and the client are told, and that they were
 * is noted here. The booking's own confirmationSentAt will not do: moving it
 * while it waited sent a text too.
 */
export async function tellBoth({ id: paymentId, byDesk }: Pick<Payment, "id" | "byDesk">, a: BookingForTexts, paidMinor: number | null): Promise<void> {
  if (!byDesk) void tellSalon(a);
  await textConfirmation(a, paidMinor);
  await prisma.payment.update({ where: { id: paymentId }, data: { toldAt: new Date() } });
}

/** The same for a page that saved a card. */
async function settleCard(session: Stripe.Checkout.Session, accountId: string | null): Promise<boolean> {
  const customer = idOf(session.customer);
  const setup = idOf(session.setup_intent);
  if (session.status !== "complete" || !customer || !setup) return false;
  const p = await prisma.payment.findUnique({ where: { id: session.metadata?.paymentId ?? "" } });
  if (!p || p.stripeAccountId !== accountId || p.kind !== "card") return false;

  if (["awaiting", "expired", "waived"].includes(p.status)) {
    const card = idOf((await stripe().setupIntents.retrieve(setup, {}, onAccount(p))).payment_method);
    if (!card) return false;
    const saved = await prisma.payment.updateMany({
      where: { id: p.id, status: { in: ["awaiting", "expired", "waived"] } },
      data: { status: "saved", method: "stripe", stripeCustomerId: customer, paymentMethodId: card, paidAt: new Date(), error: null },
    });
    if (saved.count === 1) {
      await afterPaid(p.id);
      return true;
    }
  }
  const again = await prisma.payment.findUniqueOrThrow({ where: { id: p.id } });
  // Saved twice, on two pages, or no longer wanted: this one is not kept.
  if (again.stripeCustomerId !== customer) await deleteCustomer(customer, p);
  // Seen before. If telling everyone was cut short (a restart), finish it.
  else if (again.status === "saved" && again.paidAt && Date.now() - again.paidAt.getTime() >= 60_000) await afterPaid(p.id);
  return true;
}

/** What Stripe says of a payment still awaited, asked for by the page the client comes back to. */
export async function checkPaid(p: Pick<Payment, "status" | "checkoutSessionId" | "stripeAccountId">): Promise<void> {
  if (p.status !== "awaiting" || !p.checkoutSessionId) return;
  try {
    const s = await sessionOf(p);
    if (s) await settleSession(s, p.stripeAccountId);
  } catch (e) {
    // Stripe's own notice will say so soon.
    console.error("[DEPOSITS] Could not check a payment:", e);
  }
}

type RefundResult = { ok: true } | { ok: false; error: string };

async function refundIntent(p: Payment, intent: string): Promise<void> {
  try {
    await stripe().refunds.create(
      {
        payment_intent: intent,
        // Kikai's share goes back too.
        ...(p.commissionMinor > 0 ? { refund_application_fee: true } : {}),
      },
      { ...onAccount(p), idempotencyKey: `deposit-refund-${intent}` }
    );
  } catch (e) {
    if (e instanceof Stripe.errors.StripeError && e.code === "charge_already_refunded") return;
    throw e;
  }
}

/**
 * Give a deposit back in full. One taken at the desk is only marked: the
 * salon hands the money over. If Stripe will not, why is kept on the payment
 * for the salon to see, and it can be tried again.
 */
export async function refundPayment(paymentId: string): Promise<RefundResult> {
  const p = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!p) return { ok: false, error: "No such payment." };
  if (p.status === "refunded") return { ok: true };
  if (!HELD.includes(p.status)) return { ok: false, error: "This deposit has not been paid." };
  if (p.method === "stripe" && p.paymentIntentId) {
    try {
      await refundIntent(p, p.paymentIntentId);
    } catch (e) {
      console.error(`[DEPOSITS] Refund of ${p.id} failed:`, e);
      await prisma.payment.update({ where: { id: p.id }, data: { error: reasonOf(e) } });
      return { ok: false, error: reasonOf(e) };
    }
  }
  await prisma.payment.updateMany({
    where: { id: p.id, status: { in: HELD } },
    data: { status: "refunded", refundedAt: new Date(), refundedMinor: p.amountMinor, error: null },
  });
  return { ok: true };
}

/** Close Stripe's page for a payment, if it has one open. */
export async function closePage(p: Pick<Payment, "id" | "checkoutSessionId" | "stripeAccountId">): Promise<void> {
  if (!p.checkoutSessionId) return;
  await stripe()
    .checkout.sessions.expire(p.checkoutSessionId, {}, onAccount(p))
    .catch((e) => console.warn(`[DEPOSITS] Payment page of ${p.id} not closed:`, reasonOf(e)));
}

/** A deposit still to be paid on a booking: how much, by when, and the client's link. */
export interface UnpaidDeposit {
  /** "deposit" to pay, or "card" to save. */
  kind: string;
  amountMinor: number;
  payBy: Date;
  url: string;
}

const unpaidFrom = (p: Payment): UnpaidDeposit | null =>
  p.expiresAt && { kind: p.kind, amountMinor: p.amountMinor, payBy: p.expiresAt, url: payUrl(p.token) };

/** What is still to be paid on a booking, or null when it stands as it is. */
export async function unpaidOn(appointmentId: string): Promise<UnpaidDeposit | null> {
  const [p] = await prisma.payment.findMany({ where: { appointmentId, status: "awaiting" } });
  return p ? unpaidFrom(p) : null;
}

/**
 * A booking still waiting for its deposit has been moved: the time to pay
 * ends no later than an hour before the new time, with half an hour at least
 * from now, and Stripe's page is closed, as it states the terms for the old
 * time (the link opens a new one). What is to be paid, for the text about
 * the move; null when nothing is. Never throws: the booking has moved.
 */
export async function movedUnpaid(appointmentId: string, startsAt: Date, now: Date = new Date()): Promise<UnpaidDeposit | null> {
  try {
    const [p] = await prisma.payment.findMany({ where: { appointmentId, status: "awaiting" } });
    if (!p?.expiresAt) return null;
    const expiresAt = new Date(Math.max(now.getTime() + DEPOSIT_MIN_NOTICE_MS, Math.min(p.expiresAt.getTime(), startsAt.getTime() - HOUR)));
    const kept = await prisma.payment.updateMany({ where: { id: p.id, status: "awaiting" }, data: { expiresAt } });
    if (kept.count === 0) return null;
    await closePage(p);
    return unpaidFrom({ ...p, expiresAt });
  } catch (e) {
    console.error(`[DEPOSITS] Could not look at the deposit of the moved booking ${appointmentId}:`, e);
    return null;
  }
}

/**
 * The salon is about to be deleted: every payment page still open is closed
 * first, or a client could pay one with nothing left here to book or refund,
 * and saved cards are removed. Throws when Stripe will not, so the salon is
 * kept.
 */
export async function closeSalonPages(organizationId: string): Promise<void> {
  const open = await prisma.payment.findMany({ where: { organizationId, status: "awaiting" } });
  for (const p of open) {
    let s: Stripe.Checkout.Session | null;
    try {
      s = await sessionOf(p);
      if (s?.status === "open") s = await stripe().checkout.sessions.expire(s.id, {}, onAccount(p)).catch(() => sessionOf(p));
    } catch (e) {
      // The salon unlinked its account: its pages went with it.
      if (accountGone(e)) continue;
      throw e;
    }
    if (s && (await settleSession(s, p.stripeAccountId))) throw new Error("a client has just paid a deposit; look at that booking first");
    if (s?.status === "open") throw new Error("a client's payment page would not close");
  }
  // Once its rows are gone, nothing knows of a card left at Stripe.
  if ((await removeCardsOf({ organizationId })) > 0) throw new Error("a client's saved card could not be removed from Stripe");
}

/**
 * Nothing more is asked for on this booking: it was cancelled ("expired"),
 * or the salon let the deposit go ("waived"). Its payment page is closed. A
 * client who pays in that same moment is refunded, or kept as paid, by
 * settleSession. Never throws: the change it follows has been made.
 */
export async function closeUnpaid(appointmentId: string, as: "expired" | "waived"): Promise<void> {
  try {
    const open = await prisma.payment.findMany({ where: { appointmentId, status: "awaiting" } });
    for (const p of open) {
      const closed = await prisma.payment.updateMany({ where: { id: p.id, status: "awaiting" }, data: { status: as } });
      if (closed.count) await closePage(p);
    }
  } catch (e) {
    console.error(`[DEPOSITS] Could not close the unpaid deposit on ${appointmentId}:`, e);
  }
}

/** The deposit is let go and the booking stands without it: both told, as for any booking. */
export async function waiveAndConfirm(p: Pick<Payment, "id" | "appointmentId" | "byDesk">, why: string | null = null): Promise<boolean> {
  const waived = await prisma.payment.updateMany({ where: { id: p.id, status: "awaiting" }, data: { status: "waived", error: why } });
  if (waived.count === 0) return false;
  const a = await loadBookingForTexts(p.appointmentId);
  if (a?.status === "booked") await tellBoth(p, a, null);
  return true;
}

export interface ReleaseCount {
  released: number;
  paid: number;
  waived: number;
  failed: number;
}

/**
 * Let go of every booking whose time to pay has run out. Stripe is asked
 * first: one paid a moment ago stands. A salon whose Stripe account has
 * stopped taking payments has its clients' bookings kept, not lost: they
 * could not have paid.
 */
export async function releaseUnpaid(now: Date = new Date()): Promise<ReleaseCount> {
  const count: ReleaseCount = { released: 0, paid: 0, waived: 0, failed: 0 };
  const due = await prisma.payment.findMany({
    where: { status: "awaiting", expiresAt: { lte: now } },
    orderBy: { expiresAt: "asc" },
    take: 200,
    include: { organization: { select: { stripeConnectAccountId: true, stripeConnectStatus: true } } },
  });
  for (const p of due) {
    try {
      count[await releaseOne(p, now)] += 1;
    } catch (e) {
      // Stripe not answering: the time stays held, and this is tried again in five minutes.
      count.failed += 1;
      console.error(`[DEPOSITS] Could not let go of ${p.id}:`, e);
    }
  }
  return count;
}

async function releaseOne(
  p: Payment & { organization: { stripeConnectAccountId: string | null; stripeConnectStatus: string | null } },
  now: Date
): Promise<"released" | "paid" | "waived"> {
  const able = p.organization.stripeConnectStatus === "active" && p.organization.stripeConnectAccountId === p.stripeAccountId;
  try {
    const s = await sessionOf(p);
    if (s?.status === "open") {
      // Closed first, so it cannot be paid while the time is being freed.
      const shut = await stripe().checkout.sessions.expire(s.id, {}, onAccount(p)).catch(() => sessionOf(p));
      if (shut && (await settleSession(shut, p.stripeAccountId))) return "paid";
    } else if (s && (await settleSession(s, p.stripeAccountId))) return "paid";
  } catch (e) {
    if (!accountGone(e)) throw e;
    await waiveAndConfirm(p, "The salon's Stripe account could not take payments.");
    return "waived";
  }
  if (!able) {
    await waiveAndConfirm(p, "The salon's Stripe account could not take payments.");
    return "waived";
  }

  const a = await loadBookingForTexts(p.appointmentId);
  // Together, so a payment arriving now finds the booking gone and is refunded.
  const freed = await prisma.$transaction(async (tx) => {
    // Moved since it was read: it has longer to pay.
    const mine = await tx.payment.updateMany({ where: { id: p.id, status: "awaiting", expiresAt: { lte: now } }, data: { status: "expired" } });
    if (mine.count === 0) return false;
    // Already begun, or changed at the desk: the salon has it in hand.
    const cancelled = await tx.appointment.updateMany({
      where: { id: p.appointmentId, status: "booked", startsAt: { gt: now } },
      data: { status: "cancelled", notes: [a?.notes, p.kind === "card" ? "Let go: no card was saved in time" : "Let go: the deposit was not paid in time"].filter(Boolean).join("\n") },
    });
    return cancelled.count === 1;
  });
  if (!freed || !a) return "released";
  await clearCalendar(a);
  await textAboutBooking(a, (i) => depositReleasedBody({ ...i, kind: p.kind }));
  return "released";
}

/** Take a cancelled booking out of the stylist's Google Calendar, if the salon's diary is there. */
export async function clearCalendar(a: {
  id: string;
  organizationId: string;
  googleEventId: string | null;
  googleCalendarId: string | null;
}): Promise<boolean> {
  if (!a.googleEventId) return true;
  try {
    const provider = await getBookingProvider(a.organizationId);
    await provider.cancelBooking?.(a.organizationId, a.googleEventId, a.googleCalendarId ?? undefined);
    return true;
  } catch (e) {
    console.error(`[DEPOSITS] Calendar entry of ${a.id} not removed:`, e);
    return false;
  }
}

/** Where a payment stands, as the client's page says it. */
export type PayState = "awaiting" | "saved" | "paid" | "booked" | "released" | "refunded" | "kept" | "credit" | "cancelled";

function stateOf(p: { status: string; expiresAt: Date | null }, appointmentStatus: string, now: Date): PayState {
  if (p.status === "refunded") return "refunded";
  if (p.status === "kept" || p.status === "credit") return p.status;
  // Put back in the diary by the salon since: it stands without a deposit.
  if (p.status === "expired" && (appointmentStatus === "booked" || appointmentStatus === "completed")) return "booked";
  if (p.status === "expired" || (p.status === "awaiting" && p.expiresAt && p.expiresAt <= now)) return "released";
  if (appointmentStatus === "cancelled") return "cancelled";
  if (p.status === "awaiting" || p.status === "saved") return p.status;
  return p.status === "waived" || p.status === "card_removed" ? "booked" : "paid";
}

/** Links are 32 characters of base64url. */
export const isPayToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{32}$/.test(t);

/** What the client with the link may see of their payment and the booking it is for. */
export async function payView(token: string, now: Date = new Date()) {
  if (!isPayToken(token)) return null;
  const p = await prisma.payment.findUnique({
    where: { token },
    include: {
      appointment: { select: { status: true, serviceText: true, stylistName: true, startsAt: true, durationMinutes: true, bookingNumber: true, confirmationError: true } },
      organization: {
        select: {
          name: true,
          slug: true,
          settings: { select: { businessName: true, contactPhone: true, timezone: true, siteBrandColor: true, siteAddress: true, onlineBookingEnabled: true } },
        },
      },
    },
  });
  if (!p) return null;
  const { appointment: a, organization: o } = p;
  return {
    payment: p,
    view: {
      state: stateOf(p, a.status, now),
      kind: p.kind,
      amountMinor: p.amountMinor,
      expiresAt: p.expiresAt?.toISOString() ?? null,
      policy: [...policyLines(termsOfPayment(p), a.startsAt, now, p.amountMinor), ...(p.policyText ? [p.policyText] : [])],
      /** Gone or on its way, unless we know it failed. */
      textSent: !a.confirmationError,
      service: a.serviceText,
      stylist: a.stylistName,
      start: a.startsAt.toISOString(),
      durationMinutes: a.durationMinutes,
      bookingNumber: a.bookingNumber,
      salon: {
        name: o.settings?.businessName?.trim() || o.name,
        slug: o.slug,
        phone: o.settings?.contactPhone ?? null,
        address: o.settings?.siteAddress ?? null,
        timeZone: o.settings?.timezone || "Europe/London",
        brandColor: o.settings?.siteBrandColor ?? null,
        /** Clients can book online, so there is a page to send them to. */
        booksOnline: o.settings?.onlineBookingEnabled ?? false,
      },
    },
  };
}
export type PayView = NonNullable<Awaited<ReturnType<typeof payView>>>["view"];
