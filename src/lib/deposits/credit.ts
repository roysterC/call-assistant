/**
 * A deposit kept as credit goes on the client's next booking, whichever way
 * it is made and whatever it is for: the payment itself moves to it, and
 * counts as that visit's deposit. No other is asked for, more or less. A
 * visit that costs less than the credit leaves it for a later one, or the
 * client would lose the rest.
 *
 * It can't be turned back into money by cancelling the next visit in good
 * time (movedLate): it goes back to being credit. If the salon cancels, it
 * is refunded like any deposit.
 */

import { prisma } from "@/lib/prisma";
import { getSalonConfig } from "@/lib/booking";
import { namesMatch } from "@/lib/client-name";
import { resolveBookedService } from "@/lib/salon-config";
import type { Payment } from "@/generated/prisma/client";
import { HELD } from "./summary";

const left = (p: Pick<Payment, "amountMinor" | "refundedMinor">) => Math.max(0, p.amountMinor - p.refundedMinor);

/** What the visit costs, as far as anyone knows. */
async function priceOf(organizationId: string, a: { serviceText: string; quotedPriceMinor: number | null }): Promise<number | null> {
  if (a.quotedPriceMinor !== null) return a.quotedPriceMinor;
  const found = resolveBookedService(a.serviceText, (await getSalonConfig(organizationId)).services);
  if (!found.ok) return null;
  const prices = found.service.parts.map((s) => s.priceMinor ?? null);
  return prices.includes(null) ? null : prices.reduce<number>((n, p) => n + (p ?? 0), 0);
}

/**
 * The oldest credit of the client who is booking. By number and name, as a
 * booking made online never opens a client's card (./ask.ts, isAsked);
 * someone else's booking in their name is one they are texted about.
 */
export async function creditFor(
  organizationId: string,
  who: { phone: string | null; clientName: string | null; /** Their own card, where it is known for sure. */ leadId?: string | null }
): Promise<Payment | null> {
  return (await creditsFor(organizationId, who))[0] ?? null;
}

async function creditsFor(organizationId: string, who: Parameters<typeof creditFor>[1]): Promise<Payment[]> {
  const or = [...(who.phone ? [{ phone: who.phone }, { contactLead: { phone: who.phone } }] : []), ...(who.leadId ? [{ id: who.leadId }] : [])];
  if (or.length === 0) return [];
  const cards = await prisma.lead.findMany({ where: { organizationId, anonymisedAt: null, OR: or }, select: { id: true, name: true } });
  const own = cards.filter((c) => c.id === who.leadId || (who.clientName && namesMatch(c.name, who.clientName))).map((c) => c.id);
  if (own.length === 0) return [];
  return prisma.payment.findMany({
    where: { organizationId, status: "credit", appointment: { leadId: { in: own } } },
    orderBy: { createdAt: "asc" },
  });
}

/** A booking has just been made: the client's credit, if they have any, goes on it. How much, in pence. Never throws. */
export async function spendCredit(appointmentId: string): Promise<number | null> {
  try {
    const a = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: {
        organizationId: true,
        serviceText: true,
        quotedPriceMinor: true,
        lead: { select: { id: true, name: true, phone: true, contactLead: { select: { phone: true } } } },
        payments: { where: { status: { in: ["awaiting", "saved", ...HELD] } }, select: { id: true } },
      },
    });
    if (!a || a.payments.length > 0) return null;
    const credits = await creditsFor(a.organizationId, { phone: a.lead.phone ?? a.lead.contactLead?.phone ?? null, clientName: a.lead.name, leadId: a.lead.id });
    if (credits.length === 0) return null;
    const price = await priceOf(a.organizationId, a);
    const p = credits.find((c) => price === null || left(c) <= price);
    if (!p) return null;
    const mine = await prisma.payment.updateMany({
      where: { id: p.id, status: "credit", appointmentId: p.appointmentId },
      data: { status: "paid", appointmentId, creditFrom: p.appointmentId, movedLate: true },
    });
    return mine.count === 1 ? left(p) : null;
  } catch (e) {
    console.error(`[DEPOSITS] Could not put a credit on ${appointmentId}:`, e);
    return null;
  }
}
