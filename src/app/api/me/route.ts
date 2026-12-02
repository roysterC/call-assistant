/**
 * Who is signed in and what they may do, for the screens to shape themselves
 * around. Advisory only: every API route enforces access itself, so a screen
 * that got this wrong would show an error, not someone else's data.
 */

import { businessTypesOf, PROFILES } from "@/lib/business-types";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { isClock, isLang } from "@/lib/i18n";
import { cleanStaffWord } from "@/lib/staff-word";

export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  const user =
    ctx.userId === "dev-user"
      ? null
      : await prisma.user.findUnique({
          where: { id: ctx.userId },
          select: { name: true, email: true, language: true, clock: true },
        });

  // The salon's trade, for the diary's colours and the services editor.
  const org = await prisma.organization.findUnique({
    where: { id: ctx.organizationId },
    select: { businessType: true, alsoOffers: true, settings: { select: { staffWord: true } } },
  });
  const types = businessTypesOf(org?.businessType, org?.alsoOffers);

  return NextResponse.json({
    role: ctx.role,
    businessType: types[0],
    businessTypes: types,
    skinTests: types.some((t) => PROFILES[t].skinTestFor.length > 0),
    // What the salon calls its team (staff-word.ts): null for its trade's word.
    staffWord: cleanStaffWord(org?.settings?.staffWord),
    name: user?.name ?? null,
    email: user?.email ?? null,
    language: user?.language ?? null,
    clock: user?.clock ?? null,
  });
}

/**
 * PUT { language?, clock? }: the language this person reads the CRM in, and
 * the clock (12- or 24-hour) they read its times on.
 */
export async function PUT(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const body = ((await req.json().catch(() => null)) ?? {}) as { language?: unknown; clock?: unknown };
  const data: { language?: string; clock?: string } = {};
  if (body.language !== undefined) {
    if (!isLang(body.language)) return NextResponse.json({ error: "Unknown language." }, { status: 400 });
    data.language = body.language;
  }
  if (body.clock !== undefined) {
    if (!isClock(body.clock)) return NextResponse.json({ error: "Unknown clock." }, { status: 400 });
    data.clock = body.clock;
  }
  if (Object.keys(data).length === 0) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  // The local dev bypass has no user record to keep it on.
  if (ctx.userId !== "dev-user") {
    await prisma.user.update({ where: { id: ctx.userId }, data });
  }
  return NextResponse.json({ ok: true, ...data });
}
