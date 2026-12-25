/**
 * What becomes of a deposit when its visit does not go ahead: one rule,
 * whoever cancels and wherever from (the diary, the phone, a chat, the
 * diary's assistant).
 *
 *  - The salon cancels: the client gets it back in full.
 *  - The client cancels in time: back in full.
 *  - The client cancels late, or does not come: kept, or put towards their
 *    next visit, by the terms they paid under (never today's settings).
 *  - The desk may choose otherwise as it cancels.
 *
 * A saved card (./cards.ts) follows the same rule: removed, or left for the
 * salon to charge, which only a person does.
 *
 * Nothing here throws: the booking has already changed when it is called. A
 * refund Stripe will not make is noted on the payment and filed as a
 * callback, so someone at the salon gives it back by hand.
 */

import { prisma } from "@/lib/prisma";
import { noticeNewCallback } from "@/lib/callback-notices";
import { formatMoneyShort } from "@/lib/money";
import { technicianFields } from "@/lib/technicians";
import type { Payment } from "@/generated/prisma/client";
import { removeCard } from "./cards";
import { closeUnpaid, refundPayment } from "./payments";
import { isLate } from "./rules";

/**
 * "refund_due": the salon hands it back itself, as it was paid at the desk or
 * Stripe would not. "fee_due": their saved card can be charged.
 * "card_removed": it can't, and is gone.
 */
export type DepositFate = { as: "refunded" | "refund_due" | "kept" | "credit" | "fee_due" | "card_removed"; amountMinor: number };

/** Whether it costs the client something. */
export const costsThem = (f: DepositFate): boolean => ["kept", "credit", "fee_due"].includes(f.as);

/** Who is calling it off, which decides the rule. */
type By = "client" | "salon";
/** The desk's own choice, over the rule. "keep" is as the terms say: kept, or credit. */
export type DepositChoice = "refund" | "keep";

const left = (p: Pick<Payment, "amountMinor" | "refundedMinor">) => Math.max(0, p.amountMinor - p.refundedMinor);
const forfeited = (p: Pick<Payment, "lateAction">): "kept" | "credit" => (p.lateAction === "credit" ? "credit" : "kept");

function fateOf(p: Payment, startsAt: Date, by: By, choice: DepositChoice | null, now: Date): DepositFate {
  const refund = choice ? choice === "refund" : by === "salon" || !(p.movedLate || isLate(startsAt, p.refundHours, now));
  if (p.kind === "card" && p.status === "saved") return { as: refund ? "card_removed" : "fee_due", amountMinor: p.amountMinor };
  return { as: refund ? (p.method === "in_person" ? "refund_due" : "refunded") : forfeited(p), amountMinor: left(p) };
}

/** What holds the booking: a deposit paid, or a card saved. */
async function paidOn(appointmentId: string): Promise<Payment | null> {
  const [p] = await prisma.payment.findMany({ where: { appointmentId, status: { in: ["paid", "saved"] } } });
  return p ?? null;
}

/** What cancelling now would do with the deposit, to say before it is done. Null when none is paid. */
export async function ifCancelled(appointment: { id: string; startsAt: Date }, by: By, now: Date = new Date()): Promise<DepositFate | null> {
  const p = await paidOn(appointment.id);
  return p ? fateOf(p, appointment.startsAt, by, null, now) : null;
}

/** The booking has been cancelled: its deposit is refunded, kept or credited, and an unpaid one is no longer asked for. */
export async function depositOnCancel(
  appointment: { id: string; startsAt: Date },
  by: By,
  choice: DepositChoice | null = null,
  now: Date = new Date()
): Promise<DepositFate | null> {
  await closeUnpaid(appointment.id, "expired");
  try {
    const p = await paidOn(appointment.id);
    if (!p) return null;
    const fate = fateOf(p, appointment.startsAt, by, choice, now);
    if (fate.as === "fee_due") {
      // The desk knows, as it chose to keep the card. A client who rang does
      // it with nobody there to see.
      if (by === "client") {
        await fileForSalon(p, "fee_due", [
          `CANCELLED TOO LATE: you can charge their saved card ${formatMoneyShort(p.amountMinor)}, for up to a week. Open the cancelled booking in the diary and press Charge.`,
        ]);
      }
      return fate;
    }
    if (fate.as === "card_removed") return (await removeCard(p)) ? fate : null;
    if (fate.as === "kept" || fate.as === "credit") {
      const kept = await prisma.payment.updateMany({ where: { id: p.id, status: "paid" }, data: { status: fate.as } });
      return kept.count ? fate : null;
    }
    const back = await refundPayment(p.id);
    if (back.ok) return fate;
    await fileForSalon(p, "refund_due", [
      `DEPOSIT TO GIVE BACK: ${formatMoneyShort(left(p))}. The refund did not go through, so please make it in your Stripe account.`,
      `Stripe said: ${back.error}`,
    ]);
    return { ...fate, as: "refund_due" };
  } catch (e) {
    console.error(`[DEPOSITS] Could not settle the deposit of the cancelled booking ${appointment.id}:`, e);
    return null;
  }
}

/** The client did not come: kept or credited, as agreed. A saved card waits for someone to charge it. */
export async function depositOnNoShow(appointmentId: string): Promise<void> {
  await closeUnpaid(appointmentId, "expired");
  try {
    const p = await paidOn(appointmentId);
    if (p) await prisma.payment.updateMany({ where: { id: p.id, status: "paid" }, data: { status: forfeited(p) } });
  } catch (e) {
    console.error(`[DEPOSITS] Could not keep the deposit of the missed booking ${appointmentId}:`, e);
  }
}

/** Not cancelled or missed after all: a deposit kept for that counts towards the visit again. One refunded stays refunded. */
export async function depositRestored(appointmentId: string): Promise<void> {
  try {
    await prisma.payment.updateMany({ where: { appointmentId, status: { in: ["kept", "credit"] } }, data: { status: "paid" } });
  } catch (e) {
    console.error(`[DEPOSITS] Could not restore the deposit of ${appointmentId}:`, e);
  }
}

/**
 * The client has moved a paid booking. Moved when it was already too late to
 * cancel, the deposit goes with it but is no longer refundable: or moving to
 * next month and cancelling from there would undo the rule. What it is now,
 * to tell them; null when none is paid.
 */
export async function depositOnClientMove(
  appointment: { id: string; startsAt: Date },
  newStartsAt: Date,
  now: Date = new Date()
): Promise<{ kind: string; amountMinor: number; refundable: boolean } | null> {
  try {
    const p = await paidOn(appointment.id);
    if (!p) return null;
    const late = p.movedLate || isLate(appointment.startsAt, p.refundHours, now);
    if (late && !p.movedLate) await prisma.payment.updateMany({ where: { id: p.id }, data: { movedLate: true } });
    return { kind: p.status === "saved" ? "card" : "deposit", amountMinor: left(p), refundable: !late && !isLate(newStartsAt, p.refundHours, now) };
  } catch (e) {
    console.error(`[DEPOSITS] Could not look at the deposit of the moved booking ${appointment.id}:`, e);
    return null;
  }
}

/** Something about the money for a person to do: on the salon's callback list, first line first. */
async function fileForSalon(p: Payment, kind: "refund_due" | "fee_due", [first, ...rest]: string[]): Promise<void> {
  const a = await prisma.appointment.findUnique({
    where: { id: p.appointmentId },
    select: { leadId: true, stylistName: true, serviceText: true, bookingNumber: true, lead: { select: { name: true } } },
  });
  if (!a) return;
  const notes = [
    first,
    `For the cancelled booking${a.bookingNumber ? ` ${a.bookingNumber}` : ""}: ${a.serviceText}`,
    ...rest,
  ].join("\n");
  const callback = await prisma.callback.create({
    data: {
      organizationId: p.organizationId,
      leadId: a.leadId,
      assignedTo: a.stylistName,
      ...(await technicianFields(prisma, p.organizationId, a.stylistName)),
      scheduledAt: new Date(),
      notes,
    },
  });
  void noticeNewCallback(p.organizationId, { id: callback.id, kind, clientName: a.lead.name, notes });
}

/** What happened to it, for the receptionist to say: "Their £30 deposit is being refunded...". */
export function fateSentence(f: DepositFate, tense: "will" | "has"): string {
  const amount = formatMoneyShort(f.amountMinor);
  switch (f.as) {
    case "refunded":
      return tense === "will"
        ? `their ${amount} deposit would be refunded in full`
        : `their ${amount} deposit is being refunded, which can take 5 to 10 days`;
    case "refund_due":
      return `the salon will give their ${amount} deposit back`;
    case "credit":
      return tense === "will"
        ? `it cannot be refunded now: their ${amount} deposit would be kept as credit towards their next visit`
        : `their ${amount} deposit is kept as credit towards their next visit`;
    case "fee_due":
      return tense === "will"
        ? `it is too late to cancel for nothing: the salon could charge the card they saved ${amount}`
        : `the salon can charge the card they saved ${amount}, as they agreed`;
    case "card_removed":
      return tense === "will" ? "it costs them nothing" : "nothing is charged to their card";
    case "kept":
      return tense === "will"
        ? `it is too late for a refund: they would lose their ${amount} deposit`
        : `the ${amount} deposit is not refunded`;
  }
}
