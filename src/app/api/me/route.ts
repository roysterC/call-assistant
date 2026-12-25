/**
 * Who is signed in and what they may do, for the screens to shape themselves
 * around. Advisory only: every API route enforces access itself, so a screen
 * that got this wrong would show an error, not someone else's data.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { isClock, isLang } from "@/lib/i18n";
import { teamFaces } from "@/lib/photos";
import { staffKindOf } from "@/lib/staff-word";

export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  const user =
    ctx.userId === "dev-user"
      ? null
      : await prisma.user.findUnique({
          where: { id: ctx.userId },
          select: { name: true, email: true, language: true, clock: true, passwordHash: true },
        });

  // What the salon calls its team, for every screen's phrases.
  const settings = await prisma.organizationSettings.findUnique({
    where: { organizationId: ctx.organizationId },
    select: { staffWord: true },
  });

  // The team's photos, for their pictures across the app. Without them it shows initials.
  const faces = await teamFaces(ctx.organizationId).catch((e) => {
    console.error("[ME] team photos unavailable:", e);
    return [];
  });
  const mine = faces.find((f) => f.userId === ctx.userId);

  return NextResponse.json({
    teamFaces: faces.map(({ id, name, src, srcSet }) => ({ id, name, src, srcSet })),
    photo: mine ? { src: mine.src, srcSet: mine.srcSet } : null,
    role: ctx.role,
    // What the salon calls its team (staff-word.ts): "therapist", "team"…
    staffWord: staffKindOf(settings?.staffWord),
    name: user?.name ?? null,
    email: user?.email ?? null,
    language: user?.language ?? null,
    clock: user?.clock ?? null,
    // False for a login made with Google: Account offers to set one.
    hasPassword: user ? Boolean(user.passwordHash) : true,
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
