import { NextRequest, NextResponse, after } from "next/server";
import { linkOrigin } from "@/lib/app-origin";
import { notifyKikai } from "@/lib/notify";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { billingSummary } from "@/lib/billing";
import { loadPlan, loadPrices } from "@/lib/plan-access";
import { changedAddons, endingAddons, forSale, isAddon, SELF_SERVE_ADDONS, type Addon } from "@/lib/plan";
import { BillingBusyError, paidUntil, syncLinesNow, withBillingLock } from "@/lib/stripe-billing";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";

const ADDON_NAME: Record<Addon, string> = {
  assistant: "the personal assistant",
  receptionist: "the phone receptionist",
  chatReplies: "AI chat replies",
  chatBooking: "booking by message",
  rebookTexts: "rebooking texts",
};

/**
 * The owner adds or removes an add-on: { addon, on }. Added to the plan at
 * once and billed from today (Stripe works out the part-month), once there
 * is a card. The receptionist, which Kikai sets up first, is a request:
 * Kikai adds it to the plan in Admin when its number is ready.
 *
 * Add-ons are billed by the month, so one taken off keeps working to the end
 * of the month (or trial) already paid for (addonsEnding), with no refund;
 * put back before then, it carries on and is charged from the next month.
 */
export async function POST(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  const body = (await req.json().catch(() => null)) as { addon?: unknown; on?: unknown } | null;
  const addon = body?.addon;
  if (!isAddon(addon) || typeof body?.on !== "boolean") {
    return NextResponse.json({ error: "Unknown add-on." }, { status: 400 });
  }
  const on = body.on;
  const plan = await loadPlan(ctx.organizationId);
  const org = await prisma.organization.findUnique({
    where: { id: ctx.organizationId },
    select: { addons: true, addonRequests: true, addonsEnding: true },
  });
  if (!plan || !org) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (on) {
    if (plan.access === "restricted") {
      return NextResponse.json({ error: "Update your card first: your plan is paused.", code: "plan_restricted" }, { status: 402 });
    }
    const { prices } = await loadPrices();
    // Taken off this month and still working: putting it back is always allowed.
    const ending = endingAddons(org.addonsEnding);
    const putBack = changedAddons(org.addons.filter(isAddon), addon, true)
      .filter((a) => !org.addons.includes(a))
      .every((a) => ending[a] !== undefined);
    if (!putBack && !forSale(prices, addon)) {
      return NextResponse.json({ error: "This add-on is not available yet." }, { status: 409 });
    }
    // Set up by Kikai first (or a salon Kikai does not bill): asked for.
    if (!SELF_SERVE_ADDONS.includes(addon) || plan.status === "free") {
      if (!org.addonRequests.includes(addon)) {
        const salon = await prisma.organization.update({
          where: { id: ctx.organizationId },
          data: { addonRequests: { push: addon } },
          select: { name: true },
        });
        const origin = linkOrigin(req.nextUrl.origin);
        after(() =>
          notifyKikai({
            subject: `${salon.name} asked for ${ADDON_NAME[addon]}`,
            lines: [`${salon.name} asked to add ${ADDON_NAME[addon]} to their plan. Set it up, then add it to their plan in Admin.`],
            button: "Open the salon in Admin",
            url: `${origin}/admin/organizations/${ctx.organizationId}`,
          })
        );
      }
      return NextResponse.json({ ...(await billingSummary(ctx.organizationId)), requested: addon });
    }
    if (!plan.hasCard) {
      return NextResponse.json({ error: "Add a card first: add-ons are billed monthly.", code: "card_needed" }, { status: 409 });
    }
  }

  // Read, change and bill as one, holding the salon's billing lease: no
  // other change (Admin, the team, another tab) can come between, so an undo
  // puts back exactly what this one changed.
  try {
    await withBillingLock(ctx.organizationId, async () => {
      const now = await prisma.organization.findUnique({
        where: { id: ctx.organizationId },
        select: { addons: true, addonRequests: true, addonsEnding: true },
      });
      if (!now) throw new Error("No such salon");
      const before = now.addons.filter(isAddon);
      const after = changedAddons(before, addon, on);
      const ending = endingAddons(now.addonsEnding);
      // Paid for this month already: no part-month charge or refund.
      let prorate = true;
      if (on) {
        const added = after.filter((a) => !before.includes(a));
        if (added.length && added.every((a) => ending[a] !== undefined)) prorate = false;
        for (const a of added) delete ending[a];
      } else {
        const removed = before.filter((a) => !after.includes(a));
        // Working to the end of the paid month, when there is one.
        const until = plan.hasCard && plan.billed ? await paidUntil(ctx.organizationId) : null;
        if (until && until.getTime() > Date.now()) {
          for (const a of removed) ending[a] = until.toISOString();
          prorate = false;
        } else {
          for (const a of removed) delete ending[a];
        }
      }
      await prisma.organization.update({
        where: { id: ctx.organizationId },
        data: {
          addons: after,
          addonsEnding: ending,
          ...(on ? {} : { addonRequests: now.addonRequests.filter((a) => a !== addon) }),
        },
      });
      try {
        await syncLinesNow(ctx.organizationId, { prorate });
      } catch (e) {
        // Put it back: the plan never says what Stripe is not charging for.
        await prisma.organization.update({
          where: { id: ctx.organizationId },
          data: { addons: now.addons, addonRequests: now.addonRequests, addonsEnding: now.addonsEnding ?? {} },
        });
        throw e;
      }
    });
  } catch (e) {
    if (e instanceof BillingBusyError) {
      return NextResponse.json({ error: "Another change to your plan is still being made, so nothing changed. Try again in a moment.", code: "busy" }, { status: 409 });
    }
    console.error("[BILLING] add-on change:", e);
    return NextResponse.json({ error: "Could not reach Stripe, so nothing changed. Try again in a minute." }, { status: 502 });
  }
  // Website chat is an add-on (salon-chat.ts): on or off, the page shows it.
  await refreshSalonPages(ctx.organizationId);
  return NextResponse.json(await billingSummary(ctx.organizationId));
}
