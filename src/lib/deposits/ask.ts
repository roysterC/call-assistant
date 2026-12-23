/**
 * Whether a booking needs a deposit, and how much: the salon's settings
 * (./rules.ts) against who is booking and what. Asked before the booking is
 * made, so the client hears the amount and the terms first.
 */

import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { namesMatch } from "@/lib/client-name";
import { creditFor } from "./credit";
import {
  commissionOn,
  DEPOSIT_SELECT,
  depositFor,
  depositsLive,
  parseDepositSettings,
  payBy,
  type DepositService,
  type DepositSettings,
  type DepositTerms,
} from "./rules";

export interface DepositDue {
  amountMinor: number;
  commissionMinor: number;
  stripeAccountId: string;
  /** Unpaid by then, the booking is let go. */
  expiresAt: Date;
  terms: DepositTerms;
}

/** The salon's deposit settings and its Stripe account, or null when it is not asking for deposits. */
export async function liveDeposits(
  organizationId: string
): Promise<{ settings: DepositSettings; accountId: string; commissionBps: number } | null> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      stripeConnectAccountId: true,
      stripeConnectStatus: true,
      paymentCommissionBps: true,
      settings: { select: DEPOSIT_SELECT },
    },
  });
  if (!org?.settings?.depositsEnabled) return null;
  const settings = parseDepositSettings(org.settings);
  if (!depositsLive(settings, { accountId: org.stripeConnectAccountId, status: org.stripeConnectStatus })) return null;
  return { settings, accountId: org.stripeConnectAccountId!, commissionBps: org.paymentCommissionBps };
}

/** The deposit for a booking about to be made, or null when none is asked for. */
export async function depositDue(
  organizationId: string,
  b: {
    services: DepositService[];
    quotedPriceMinor?: number | null;
    startsAt: Date;
    phone: string;
    clientName: string;
    /** The client the chat is filed under, if any. */
    clientId?: string | null;
  },
  now: Date = new Date()
): Promise<DepositDue | null> {
  const live = await liveDeposits(organizationId);
  if (!live) return null;
  const { settings, accountId, commissionBps } = live;
  const amountMinor = depositFor(settings, b.services, b.quotedPriceMinor ?? null);
  if (amountMinor === 0) return null;
  const expiresAt = payBy(b.startsAt, settings.depositPayWithinMinutes, now);
  if (!expiresAt) return null;
  if (!(await isAsked(organizationId, settings, b, now))) return null;
  // What the salon owes them from last time goes on this visit instead.
  if (await creditFor(organizationId, b)) return null;
  return { terms: termsOf(settings), amountMinor, commissionMinor: commissionOn(amountMinor, commissionBps), stripeAccountId: accountId, expiresAt };
}

export function termsOf(s: DepositSettings): DepositTerms {
  return { kind: s.depositType, refundHours: s.depositRefundHours, lateAction: s.depositLateAction, policyText: s.depositPolicyText };
}

/**
 * Whether this client is one the salon asks.
 *
 * Looked up by number and name even when the number was only typed (a
 * booking made online, an Instagram chat). Such a booking never opens a
 * client's card (src/lib/client-identity.ts), but a regular who books online
 * should not pay "new clients only" deposits every visit. All it can tell
 * someone trying a stranger's name and number is whether a deposit is asked,
 * never why, and when none is, it is a real booking the stranger is texted.
 */
async function isAsked(
  organizationId: string,
  s: DepositSettings,
  b: { phone: string; clientName: string; clientId?: string | null },
  now: Date
): Promise<boolean> {
  if (s.depositWho === "everyone") return true;
  const cards = await prisma.lead.findMany({
    where: {
      organizationId,
      anonymisedAt: null,
      OR: [{ phone: b.phone }, { contactLead: { phone: b.phone } }, ...(b.clientId ? [{ id: b.clientId }] : [])],
    },
    select: { id: true, name: true },
  });
  if (s.depositWho === "past_no_show") {
    // Anyone booked through this number: it is the number that didn't turn up.
    const missed = await prisma.appointment.count({ where: { leadId: { in: cards.map((c) => c.id) }, status: "no_show" } });
    return missed > 0;
  }
  const own = cards.filter((c) => namesMatch(c.name, b.clientName)).map((c) => c.id);
  if (own.length === 0) return true;
  const visits = await prisma.appointment.count({
    where: { leadId: { in: own }, OR: [{ status: "completed" }, { status: "booked", startsAt: { lt: now } }] },
  });
  return visits === 0;
}

/** The deposit as a row, to be made in the same write as its booking. */
export function paymentRow<E extends Date | null>(
  organizationId: string,
  due: Omit<DepositDue, "stripeAccountId" | "expiresAt"> & { stripeAccountId: string | null; expiresAt: E }
) {
  return {
    organizationId,
    token: randomBytes(24).toString("base64url"),
    kind: due.terms.kind,
    amountMinor: due.amountMinor,
    commissionMinor: due.commissionMinor,
    stripeAccountId: due.stripeAccountId,
    expiresAt: due.expiresAt,
    refundHours: due.terms.refundHours,
    lateAction: due.terms.lateAction,
    policyText: due.terms.policyText,
  };
}
