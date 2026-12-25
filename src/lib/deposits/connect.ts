/**
 * A salon's own Stripe account, linked under Kikai's (Stripe Connect).
 *
 * The salon is the seller: a deposit is charged on its account, Stripe pays
 * it out to the salon's bank, and Stripe's fee, refunds and disputes are
 * between the two of them. The owner fills in Stripe's own form (who they
 * are, their bank) on Stripe's pages, so none of that is ever held here:
 * only the account's id and whether it can take payments.
 *
 * Both are on Organization (stripeConnectAccountId, stripeConnectStatus),
 * kept in step by Stripe's notices (src/app/api/stripe/connect-webhook) and
 * looked up again whenever the owner opens Settings › Deposits.
 */

import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe-billing";
import type { ConnectStatus } from "./rules";

export function connectStatusOf(a: Pick<Stripe.Account, "charges_enabled" | "details_submitted">): ConnectStatus {
  if (a.charges_enabled) return "active";
  return a.details_submitted ? "restricted" : "pending";
}

/** Stripe saying the account is not ours to use (the salon unlinked it, or it was closed). */
export function accountGone(e: unknown): boolean {
  return e instanceof Stripe.errors.StripeError && (e.code === "account_invalid" || e.type === "StripePermissionError");
}

/** Where the owner fills in Stripe's form: a link that works once, soon. Makes the account the first time. */
export async function startConnect(organizationId: string, origin: string): Promise<string> {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { name: true, stripeConnectAccountId: true, settings: { select: { businessName: true } } },
  });
  let accountId = org.stripeConnectAccountId;
  if (accountId) {
    // One the salon has since unlinked in Stripe is no use: start again.
    const status = await refreshConnect(organizationId);
    if (!status) accountId = null;
  }
  if (!accountId) {
    const made = await stripe().accounts.create({
      country: "GB",
      // The salon has its own full Stripe dashboard, pays Stripe's fee, and
      // answers to Stripe for refunds and disputes. Kikai carries none of it.
      controller: {
        fees: { payer: "account" },
        losses: { payments: "stripe" },
        requirement_collection: "stripe",
        stripe_dashboard: { type: "full" },
      },
      business_profile: { name: org.settings?.businessName?.trim() || org.name },
      metadata: { organizationId },
    });
    // Two taps at once: the first account made is the one kept.
    await prisma.organization.updateMany({
      where: { id: organizationId, stripeConnectAccountId: null },
      data: { stripeConnectAccountId: made.id, stripeConnectStatus: "pending" },
    });
    const now = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { stripeConnectAccountId: true } });
    accountId = now.stripeConnectAccountId ?? made.id;
  }
  const link = await stripe().accountLinks.create({
    account: accountId,
    type: "account_onboarding",
    // Expired, or opened twice: back to Settings, whose button makes another.
    refresh_url: `${origin}/settings?stripe=again#deposits`,
    return_url: `${origin}/settings?stripe=done#deposits`,
  });
  return link.url;
}

/** Ask Stripe where the account stands, and keep the answer. Null when there is none any more. */
export async function refreshConnect(organizationId: string): Promise<ConnectStatus | null> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { stripeConnectAccountId: true } });
  if (!org?.stripeConnectAccountId) return null;
  try {
    return await recordAccount(await stripe().accounts.retrieve(org.stripeConnectAccountId), organizationId);
  } catch (e) {
    if (!accountGone(e)) throw e;
    await unlinkAccount(org.stripeConnectAccountId);
    return null;
  }
}

async function recordAccount(a: Stripe.Account, organizationId: string): Promise<ConnectStatus> {
  const status = connectStatusOf(a);
  await prisma.organization.updateMany({
    where: { id: organizationId, stripeConnectAccountId: a.id },
    data: { stripeConnectStatus: status },
  });
  return status;
}

/** The salon whose account this is, or null. */
export async function salonOfAccount(accountId: string): Promise<string | null> {
  const org = await prisma.organization.findUnique({ where: { stripeConnectAccountId: accountId }, select: { id: true } });
  return org?.id ?? null;
}

/**
 * The salon unlinked Kikai in Stripe: no more deposits can be asked for
 * until it is linked again. Payments already made keep the account's id.
 */
export async function unlinkAccount(accountId: string): Promise<void> {
  await prisma.organization.updateMany({
    where: { stripeConnectAccountId: accountId },
    data: { stripeConnectAccountId: null, stripeConnectStatus: null },
  });
}
