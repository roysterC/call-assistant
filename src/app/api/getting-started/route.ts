import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { gettingStartedFor, readPrefs, type CardPrefs } from "@/lib/getting-started";

/** This person's Getting started card: its steps, and whether they hid it. Null when there is none. */
export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  return NextResponse.json({ gettingStarted: await gettingStartedFor(ctx) });
}

/**
 * Hide or show the card again ({ hidden }), put it away for good from the
 * bell ({ gone: true }), or tick a step only the person can tell is done
 * ({ phone: true } for Kikai on their phone, { linkCopied: true }).
 */
export async function PUT(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const user = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { gettingStarted: true } });
  if (!user) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const prefs: CardPrefs = readPrefs(user.gettingStarted);
  if (typeof body.hidden !== "boolean" && body.gone !== true && body.phone !== true && body.linkCopied !== true) {
    return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  }
  const now = new Date().toISOString();
  if (body.hidden === true) prefs.hiddenAt = now;
  if (body.hidden === false) delete prefs.hiddenAt;
  if (body.gone === true) prefs.goneAt ??= now;
  // Ticked once: the first time is the one kept.
  if (body.phone === true) prefs.phoneAt ??= now;
  if (body.linkCopied === true) prefs.linkCopiedAt ??= now;
  await prisma.user.update({ where: { id: ctx.userId }, data: { gettingStarted: { ...prefs } } });
  return NextResponse.json({ gettingStarted: await gettingStartedFor(ctx) });
}
