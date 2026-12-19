import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { gettingStartedFor, patchPrefs, type CardPrefs } from "@/lib/getting-started";

/** This person's Getting started card: its steps, and whether they hid it. Null when there is none. */
export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  return NextResponse.json({ gettingStarted: await gettingStartedFor(ctx) });
}

/**
 * Hide or show the card again ({ hidden }), put it away for good from the
 * bell ({ gone: true }, or false to undo it), or tick a step only the person can tell is done
 * ({ phone: true } for Kikai on their phone, { linkCopied: true }, and the
 * owner's { justMe: true }: nobody else to add to the team).
 */
export async function PUT(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (typeof body.hidden !== "boolean" && typeof body.gone !== "boolean" && body.phone !== true && body.linkCopied !== true && body.justMe !== true) {
    return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  }
  const now = new Date().toISOString();
  const set: CardPrefs = {};
  const keepFirst: CardPrefs = {};
  if (body.hidden === true) set.hiddenAt = now;
  if (body.gone === true) keepFirst.goneAt = now;
  // Ticked once: the first time is the one kept.
  if (body.phone === true) keepFirst.phoneAt = now;
  if (body.linkCopied === true) keepFirst.linkCopiedAt = now;
  if (body.justMe === true && ctx.role === "admin") keepFirst.justMeAt = now;
  // Undone from the toast: shown again, the hide or the stop taken back.
  const remove: (keyof CardPrefs)[] = [];
  if (body.hidden === false) remove.push("hiddenAt");
  if (body.gone === false) remove.push("goneAt");
  await patchPrefs(ctx.userId, { set, keepFirst, remove });
  return NextResponse.json({ gettingStarted: await gettingStartedFor(ctx) });
}
