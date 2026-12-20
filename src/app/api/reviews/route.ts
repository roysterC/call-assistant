/**
 * Clients' reviews of the salon, left on its website (src/lib/reviews.ts),
 * for the Reviews page.
 *
 *   GET                         → { reviews, count, average }
 *   PATCH { id, reply }         → set or change the salon's reply ("" takes it away)
 *   PATCH { id, report }        → report it to Kikai, with what is wrong with it
 *
 * Everyone at the salon can read them; the owner answers for the salon. A
 * review can never be edited or hidden by the salon.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { linkOrigin } from "@/lib/app-origin";
import { notifyKikai } from "@/lib/notify";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";
import { replyToReview, reportReview, salonReviews } from "@/lib/reviews";

export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const reviews = await salonReviews(ctx.organizationId);
  const shown = reviews.filter((r) => !r.hidden);
  const average = shown.length ? Math.round((shown.reduce((n, r) => n + r.rating, 0) / shown.length) * 10) / 10 : null;
  return NextResponse.json({ reviews, count: shown.length, average });
}

export async function PATCH(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  if ("reply" in (body ?? {})) {
    const user = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { name: true } }).catch(() => null);
    const res = await replyToReview(ctx.organizationId, id, body!.reply, user?.name?.trim() || "The salon");
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.error === "Not found" ? 404 : 400 });
    await refreshSalonPages(ctx.organizationId);
    return NextResponse.json({ ok: true });
  }

  if ("report" in (body ?? {})) {
    const res = await reportReview(ctx.organizationId, id, body!.report);
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
    const org = await prisma.organization.findUnique({ where: { id: ctx.organizationId }, select: { name: true } });
    await notifyKikai({
      subject: `Review reported: ${org?.name ?? ctx.organizationId}`,
      lines: [`${org?.name ?? "A salon"} reported a review (${id}).`, `Why: ${String(body!.report).trim().slice(0, 500)}`],
      button: "Open Admin",
      url: `${linkOrigin(req.nextUrl.origin)}/admin/organizations`,
    });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
}
