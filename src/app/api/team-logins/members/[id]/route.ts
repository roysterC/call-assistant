import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { inviteMember } from "@/lib/team-access";
import { linkOrigin } from "@/lib/app-origin";
import { rateLimit } from "@/lib/rate-limit";
import { refuseIfRestricted } from "@/lib/plan-access";

/**
 * One team member's invitation, from their drawer (Settings → Team), for the
 * owner: { delivery: "email" } sends it again (a new link; the old one stops
 * working), { delivery: "link" } returns a link, once, to pass on by text or
 * WhatsApp. A link passed on proves nothing about the address, so the login
 * made from it does not count as a confirmed email.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  const paused = await refuseIfRestricted(ctx.organizationId, ctx);
  if (paused) return paused;
  const { allowed } = rateLimit("team-invite", ctx.organizationId, { tokens: 20, refillPerSecond: 1 / 180 });
  if (!allowed) return NextResponse.json({ error: "Too many invitations at once. Try again later.", code: "tooMany" }, { status: 429 });
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const r = await inviteMember({
    organizationId: ctx.organizationId,
    technicianId: (await params).id,
    delivery: body.delivery === "link" ? "link" : "email",
    origin: linkOrigin(req.nextUrl.origin),
    createdById: ctx.isSuperAdmin ? null : ctx.userId,
    language: body.language,
  });
  if (!r.ok) return NextResponse.json({ error: r.error, code: r.code }, { status: r.status });
  return NextResponse.json(r.link ? { link: r.link } : { ok: true });
}
