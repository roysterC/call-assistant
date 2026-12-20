import type { Prisma } from "@/generated/prisma/client";
import { pageIsUp } from "@/lib/online-booking/page-up";
import { NextRequest, NextResponse, after } from "next/server";
import { notifyKikai } from "@/lib/notify";
import { linkOrigin } from "@/lib/app-origin";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { staffWordsOf } from "@/lib/staff-word";
import { bookingReadiness, missingText } from "@/lib/booking/readiness";
import { ONBOARDING_STEPS, type OnboardingStep } from "@/lib/onboarding";
import { freeSlug, slugMadeFrom } from "@/lib/signup";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";
import { putOwnerOnTeam } from "@/lib/team-access";
import { afterTeamChange } from "@/lib/stripe-billing";
import { loadCatalogue } from "@/lib/services";

/**
 * A salon's owner setting it up (src/app/(crm)/onboarding). Hours, services and
 * team are saved through /api/settings like anywhere else; this is for what
 * only onboarding does: naming the salon, and finishing.
 */

async function readOrg(organizationId: string) {
  return prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      name: true,
      slug: true,
      needsOnboarding: true,
      onboardingStep: true,
      settings: { select: { staffWord: true, onlineBookingEnabled: true, websiteEnabled: true } },
    },
  });
}

/** Where the salon stands, for the page: staff see it is being set up. */
export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const org = await readOrg(ctx.organizationId);
  if (!org) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });
  const [user, settings] = await Promise.all([
    ctx.userId === "dev-user" ? null : prisma.user.findUnique({ where: { id: ctx.userId }, select: { name: true } }),
    prisma.organizationSettings.findUnique({ where: { organizationId: ctx.organizationId }, select: { voiceEnabled: true } }),
  ]);
  return NextResponse.json({
    needsOnboarding: org.needsOnboarding,
    isOwner: ctx.role !== "member",
    /** Theirs, to offer adding themselves to the team. */
    ownerName: user?.name ?? null,
    /** Their login, so the team entry "Add me" makes is linked to it (one person, billed once). */
    ownerUserId: ctx.userId === "dev-user" ? null : ctx.userId,
    /** The last step they reached, to come back to. */
    step: org.onboardingStep,
    /** Whether the phone receptionist is already on, for "what's next". */
    voiceEnabled: Boolean(settings?.voiceEnabled),
    name: org.name,
    staff: staffWordsOf(org.settings?.staffWord).one,
  });
}

/** { name?, ownerName?, reached? }, only while onboarding. */
export async function PUT(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const org = await readOrg(ctx.organizationId);
  if (!org) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });
  if (!org.needsOnboarding) {
    return NextResponse.json({ error: "Your salon is already set up. Change it in Settings." }, { status: 409 });
  }

  const orgData: Prisma.OrganizationUpdateInput = {};
  const settingsData: Prisma.OrganizationSettingsUpdateInput = {};

  // Where they have got to, for Kikai to see in Admin and for coming back.
  if (body.reached !== undefined) {
    if (!ONBOARDING_STEPS.includes(body.reached as OnboardingStep)) {
      return NextResponse.json({ error: "Unknown step." }, { status: 400 });
    }
    orgData.onboardingStep = body.reached as string;
  }

  if (body.name !== undefined) {
    const name = String(body.name).trim().slice(0, 100);
    if (!name) return NextResponse.json({ error: "Enter your salon's name.", code: "name" }, { status: 400 });
    orgData.name = name;
    settingsData.businessName = name;
    // Renamed before the booking page is live: its address follows the new
    // name, so the link the owner shares says what the salon is called. Once
    // live, it stays (links already given out must keep working).
    // Only an address made from the old name moves: one Kikai chose in Admin stays.
    if (!pageIsUp(org.settings) && slugMadeFrom(org.slug, org.name) && !slugMadeFrom(org.slug, name)) {
      orgData.slug = await freeSlug(name);
    }
  }

  // The owner's own name, asked with the salon's when they signed up themselves.
  let ownerName: string | null = null;
  if (body.ownerName !== undefined) {
    ownerName = String(body.ownerName).trim().replace(/\s+/g, " ").slice(0, 100);
    if (!ownerName) return NextResponse.json({ error: "Enter your name.", code: "ownerName" }, { status: 400 });
  }

  await prisma.$transaction([
    prisma.organization.update({ where: { id: ctx.organizationId }, data: orgData }),
    ...(ownerName && !ctx.isSuperAdmin ? [prisma.user.update({ where: { id: ctx.userId }, data: { name: ownerName } })] : []),
    ...(Object.keys(settingsData).length
      ? [prisma.organizationSettings.update({ where: { organizationId: ctx.organizationId }, data: settingsData })]
      : []),
  ]);
  // A new name (and with it, maybe, a new address): the old address's page goes too.
  await refreshSalonPages(ctx.organizationId, [org.slug]);
  return NextResponse.json({ ok: true });
}

/** Finish: the owner goes on the team; refused while the diary could not take a booking. */
export async function POST(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  // Onboarding no longer asks for the team: the owner is on it from here,
  // and Getting started asks for the rest (src/lib/team-access.ts).
  let ownerAdded = false;
  if (!ctx.isSuperAdmin) {
    const current = await readOrg(ctx.organizationId);
    if (current?.needsOnboarding) ownerAdded = await putOwnerOnTeam(ctx.organizationId, ctx.userId);
  }
  const [org, settings, catalogue] = await Promise.all([
    readOrg(ctx.organizationId),
    prisma.organizationSettings.findUnique({
      where: { organizationId: ctx.organizationId },
      select: { teamMembers: true, businessHours: true, diaryProvider: true },
    }),
    loadCatalogue(prisma, ctx.organizationId),
  ]);
  if (!org) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });
  const staff = staffWordsOf(org.settings?.staffWord);
  const readiness = bookingReadiness({
    services: catalogue.services,
    teamMembers: settings?.teamMembers,
    businessHours: settings?.businessHours,
    diaryProvider: settings?.diaryProvider,
    staff,
  });
  if (!readiness.ready) {
    return NextResponse.json(
      { error: `Your diary can't take bookings yet: ${missingText(readiness)}.`, missing: readiness.missing },
      { status: 409 }
    );
  }
  await prisma.organization.update({
    where: { id: ctx.organizationId },
    data: { needsOnboarding: false, onboardingStep: "done" },
  });
  // On the team now: one person to bill (src/lib/plan.ts).
  if (ownerAdded) after(() => afterTeamChange(ctx.organizationId));
  // The team is on its website too.
  if (ownerAdded) await refreshSalonPages(ctx.organizationId);
  if (org.needsOnboarding && !ctx.isSuperAdmin) {
    const origin = linkOrigin(req.nextUrl.origin);
    const counts = {
      services: catalogue.services.length,
      team: Array.isArray(settings?.teamMembers) ? settings.teamMembers.length : 0,
    };
    after(() =>
      notifyKikai({
        subject: `${org.name} finished setting up`,
        lines: [
          `The owner of ${org.name} finished onboarding: ${counts.services} services and ${counts.team} on the team so far, and the diary can take bookings.`,
          "Next from you: their phone line and receptionist, if they're having them.",
        ],
        button: "Open the salon in Admin",
        url: `${origin}/admin/organizations/${ctx.organizationId}`,
      })
    );
  }
  return NextResponse.json({ ok: true });
}
