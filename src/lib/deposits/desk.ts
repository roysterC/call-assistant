/**
 * What the desk can do about a booking's deposit, from the booking's card in
 * the diary: ask for one and text the link, text it again, note one paid in
 * person, let it go, give it back, or charge a saved card. Used by
 * src/app/api/appointments/[id]/deposit.
 */

import { prisma } from "@/lib/prisma";
import { getSalonConfig } from "@/lib/booking";
import { loadBookingForTexts, textAboutBooking } from "@/lib/booking/confirm";
import { describeAppointmentWhen, parseTimezone } from "@/lib/business-hours";
import { resolveBookedService } from "@/lib/salon-config";
import { depositAskBody, depositRefundBody, feeChargedBody } from "@/lib/sms";
import type { Payment, Prisma } from "@/generated/prisma/client";
import { chargeFee, removeCard } from "./cards";
import { liveDeposits, paymentRow, termsOf } from "./ask";
import { closePage, openCheckout, payUrl, refundPayment, tellBoth, waiveAndConfirm } from "./payments";
import { commissionOn, depositAmount, depositFor, DEPOSIT_MIN_MINOR, DEPOSIT_SELECT, parseDepositSettings, payBy, type DepositSettings } from "./rules";
import { HELD } from "./summary";

/** A client texted out of the blue may not look for hours: they get a day at least, visit allowing. */
const DESK_MIN_MINUTES = 24 * 60;
const deskPayBy = (startsAt: Date, settings: DepositSettings, now: Date) =>
  payBy(startsAt, Math.max(DESK_MIN_MINUTES, settings.depositPayWithinMinutes), now);

export type DeskResult =
  | { ok: true; textSent?: boolean; textError?: string | null; /** The client's link, to pass on by hand when the text did not go. */ url?: string }
  | { ok: false; status: number; error: string };

const no = (status: number, error: string): DeskResult => ({ ok: false, status, error });

async function bookingOf(organizationId: string, appointmentId: string) {
  const a = await prisma.appointment.findFirst({
    where: { id: appointmentId, organizationId },
    select: { id: true, status: true, startsAt: true, serviceText: true, quotedPriceMinor: true, amountMinor: true },
  });
  if (!a) return null;
  const payments = await prisma.payment.findMany({ where: { appointmentId, organizationId }, orderBy: { createdAt: "desc" } });
  const awaiting = payments.find((p) => p.status === "awaiting") ?? null;
  return { a, awaiting, saved: payments.find((p) => p.status === "saved") ?? null, held: payments.find((p) => HELD.includes(p.status)) ?? null };
}

/** What the salon's settings would ask for this booking, whoever the client is; null when no price says. */
export async function suggestedDeposit(
  organizationId: string,
  a: { serviceText: string; quotedPriceMinor: number | null },
  settings: DepositSettings
): Promise<number | null> {
  const cfg = await getSalonConfig(organizationId);
  const found = resolveBookedService(a.serviceText, cfg.services);
  // The person at the desk is asking: a service that would not by itself still does.
  const services = found.ok ? found.service.parts.map((s) => ({ ...s, depositRule: s.depositRule === "fixed" ? "fixed" : "always" })) : [];
  return depositFor(settings, services, a.quotedPriceMinor) || null;
}

/** Whether a deposit can be asked for on this booking now, and what it would come to. */
export async function deskView(organizationId: string, appointmentId: string) {
  const b = await bookingOf(organizationId, appointmentId);
  if (!b) return null;
  const live = await liveDeposits(organizationId);
  const canAsk = Boolean(live) && !b.awaiting && !b.saved && !b.held && b.a.status === "booked" && deskPayBy(b.a.startsAt, live!.settings, new Date()) !== null;
  return { canAsk, kind: live?.settings.depositType ?? "deposit", payBy: live ? deskPayBy(b.a.startsAt, live.settings, new Date()) : null, suggestedMinor: live ? await suggestedDeposit(organizationId, b.a, live.settings) : null };
}

/** Ask for a deposit on a booking already in the diary, and text the client the link. */
export async function askForDeposit(organizationId: string, appointmentId: string, amount: unknown, now: Date = new Date()): Promise<DeskResult> {
  const b = await bookingOf(organizationId, appointmentId);
  if (!b) return no(404, "That booking was not found.");
  if (b.a.status !== "booked") return no(409, "This booking isn't in the diary any more.");
  if (b.awaiting || b.saved || b.held) return no(409, "This booking already has a deposit.");
  const live = await liveDeposits(organizationId);
  if (!live) return no(409, "Deposits are off, or your Stripe account can't take payments. See Settings, Deposits.");
  const expiresAt = deskPayBy(b.a.startsAt, live.settings, now);
  if (!expiresAt) return no(409, "This visit is too soon to ask for a deposit.");
  const amountMinor = checkedAmount(amount);
  if (!amountMinor) return no(400, "The deposit must be between 30p and £500.");

  const row = paymentRow(organizationId, {
    amountMinor,
    commissionMinor: commissionOn(amountMinor, live.commissionBps),
    stripeAccountId: live.accountId,
    expiresAt,
    terms: termsOf(live.settings),
  });
  const p = await addPayment(appointmentId, { ...row, byDesk: true });
  if (!p) return no(409, "This booking already has a deposit.");
  const page = await openCheckout(p.id, now);
  if (!page.ok) {
    await prisma.payment.updateMany({ where: { id: p.id, status: "awaiting" }, data: { status: "waived", error: page.error ?? null } });
    return no(502, `Stripe wouldn't open a payment page${page.error ? `: ${page.error}` : "."}`);
  }
  return textLink(p);
}

/** Text the client the link to a deposit still unpaid, again. */
export async function resendLink(organizationId: string, appointmentId: string): Promise<DeskResult> {
  const b = await bookingOf(organizationId, appointmentId);
  if (!b?.awaiting) return no(409, "There is no deposit waiting to be paid.");
  return textLink(b.awaiting);
}

async function textLink(p: Payment): Promise<DeskResult> {
  const url = payUrl(p.token);
  const a = await loadBookingForTexts(p.appointmentId);
  if (!a || !p.expiresAt) return no(404, "That booking was not found.");
  const byText = describeAppointmentWhen(p.expiresAt, parseTimezone(a.organization.settings?.timezone));
  const sms = await textAboutBooking(a, (i) => depositAskBody({ ...i, kind: p.kind, amountMinor: p.amountMinor, byText, url }));
  // Kept on the card until a text goes: a client who never heard of it would
  // lose the booking when the time to pay runs out.
  await prisma.payment.updateMany({ where: { id: p.id }, data: { linkError: sms.ok ? null : sms.reason } });
  return { ok: true, url, textSent: sms.ok, textError: sms.ok ? null : sms.reason };
}

/**
 * The client gave it to the desk (cash, a bank transfer, the card machine).
 * One still waiting to be paid online is settled by it, and its page closed.
 */
export async function paidInPerson(organizationId: string, appointmentId: string, amount: unknown): Promise<DeskResult> {
  const b = await bookingOf(organizationId, appointmentId);
  if (!b) return no(404, "That booking was not found.");
  if (b.held) return no(409, "This booking's deposit is already paid.");
  if (b.a.status !== "booked") return no(409, "This booking isn't in the diary any more.");
  if (b.saved) return no(409, "This booking has a card saved instead.");
  if (b.awaiting) {
    const p = b.awaiting;
    const paid = await prisma.payment.updateMany({
      where: { id: p.id, status: "awaiting" },
      data: { kind: "deposit", status: "paid", method: "in_person", paidAt: new Date(), linkError: null, error: null },
    });
    if (paid.count === 0) return no(409, "This deposit has just been paid or cancelled. Open the booking again.");
    // Its share stays noted: if the page was paid this very moment, that
    // payment is refunded, share and all (settleSession).
    await closePage(p);
    const a = await loadBookingForTexts(appointmentId);
    if (a && !p.toldAt) await tellBoth(p, a, p.amountMinor);
    return { ok: true };
  }
  const amountMinor = checkedAmount(amount);
  if (!amountMinor) return no(400, "The deposit must be between 30p and £500.");
  const settings = await prisma.organizationSettings.findUnique({ where: { organizationId }, select: DEPOSIT_SELECT });
  const now = new Date();
  const row = paymentRow(organizationId, {
    amountMinor,
    commissionMinor: 0,
    stripeAccountId: null,
    expiresAt: null,
    terms: { ...termsOf(parseDepositSettings(settings)), kind: "deposit" },
  });
  const p = await addPayment(appointmentId, { ...row, status: "paid", method: "in_person", paidAt: now, toldAt: now, byDesk: true });
  return p ? { ok: true } : no(409, "This booking already has a deposit.");
}

/** The booking stands without it. */
export async function waiveDeposit(organizationId: string, appointmentId: string): Promise<DeskResult> {
  const b = await bookingOf(organizationId, appointmentId);
  if (!b?.awaiting) return no(409, "There is no deposit waiting to be paid.");
  if (!(await waiveAndConfirm(b.awaiting))) return no(409, "This deposit has just been paid or cancelled. Open the booking again.");
  await closePage(b.awaiting);
  return { ok: true };
}

/** Give back what was paid, whatever the terms say: the visit is on or off as it was. */
export async function refundDeposit(organizationId: string, appointmentId: string): Promise<DeskResult> {
  const b = await bookingOf(organizationId, appointmentId);
  if (!b?.held) return no(409, "There is no deposit to give back.");
  const p = b.held;
  const back = await refundPayment(p.id);
  if (!back.ok) return no(502, `Stripe wouldn't refund it: ${back.error}`);
  const givenBack = Math.max(0, p.amountMinor - p.refundedMinor);
  // Done, with the deposit in the amount recorded: it was not taken after all.
  if (b.a.status === "completed" && b.a.amountMinor !== null) {
    await prisma.appointment.update({ where: { id: appointmentId }, data: { amountMinor: Math.max(0, b.a.amountMinor - givenBack) } });
  }
  // Handed back in person, they know.
  if (p.method !== "stripe") return { ok: true };
  const a = await loadBookingForTexts(appointmentId);
  const sms = a ? await textAboutBooking(a, (i) => depositRefundBody({ ...i, amountMinor: givenBack, fee: p.kind === "card" })) : null;
  return { ok: true, textSent: sms?.ok ?? false, textError: sms && !sms.ok ? sms.reason : null };
}

/**
 * Charge the card they saved, for a visit they missed or cancelled too late.
 * Only then: while the booking stands, nothing is owed.
 */
export async function chargeCard(organizationId: string, appointmentId: string): Promise<DeskResult> {
  const b = await bookingOf(organizationId, appointmentId);
  if (!b?.saved) return no(409, "There is no saved card to charge.");
  if (b.a.status !== "no_show" && b.a.status !== "cancelled") return no(409, "Mark the visit as a no-show, or cancel it, first.");
  const p = b.saved;
  const charged = await chargeFee(p.id);
  if (!charged.ok) return no(502, `The card wasn't charged: ${charged.error}`);
  const a = await loadBookingForTexts(appointmentId);
  const sms = a ? await textAboutBooking(a, (i) => feeChargedBody({ ...i, amountMinor: p.amountMinor })) : null;
  return { ok: true, textSent: sms?.ok ?? false, textError: sms && !sms.ok ? sms.reason : null };
}

/** Let them off: their card is removed, and nothing can be charged. */
export async function dropCard(organizationId: string, appointmentId: string): Promise<DeskResult> {
  const b = await bookingOf(organizationId, appointmentId);
  if (!b?.saved) return no(409, "There is no saved card on this booking.");
  return (await removeCard(b.saved)) ? { ok: true } : no(409, "This has just changed. Open the booking again.");
}

/** Add it, unless someone else at the desk just has: one at a time per booking. */
async function addPayment(appointmentId: string, data: Omit<Prisma.PaymentUncheckedCreateInput, "appointmentId">): Promise<Payment | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "ca_appointments" WHERE id = ${appointmentId} FOR UPDATE`;
    const live = await tx.payment.count({ where: { appointmentId, status: { in: ["awaiting", "saved", ...HELD] } } });
    return live ? null : tx.payment.create({ data: { ...data, appointmentId } });
  });
}

/** An amount typed at the desk, as sent: refused, not adjusted, when it is out of range. */
function checkedAmount(v: unknown): number | null {
  const n = typeof v === "number" && Number.isInteger(v) && v >= DEPOSIT_MIN_MINOR ? depositAmount(v) : null;
  return n === v ? n : null;
}
