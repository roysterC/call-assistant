/**
 * One website photo (src/lib/photos), for Settings › Website & booking and Settings › Team.
 *
 *   PATCH { serviceGroup?, alt? }   a work photo's group tag and description
 *   DELETE                          remove it, and its files (staff: their own team photo)
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { removePhoto, updatePhoto } from "@/lib/photos";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";
import { prisma } from "@/lib/prisma";
import { ownTechnicianId } from "@/lib/team-access";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { serviceGroup?: unknown; alt?: unknown } | null;
  if (!body) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  const text = (v: unknown) => (v === null ? null : typeof v === "string" ? v : undefined);
  const ok = await updatePhoto(ctx.organizationId, id, { serviceGroup: text(body.serviceGroup), alt: text(body.alt) });
  if (ok) await refreshSalonPages(ctx.organizationId);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That photo isn't there any more." }, { status: 404 });
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const { id } = await params;
  // Staff: their own team photo only.
  if (ctx.role === "member") {
    const own = await ownTechnicianId(ctx.organizationId, ctx.userId);
    const photo = await prisma.sitePhoto.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { kind: true, technicianId: true } });
    if (!own || !photo || photo.kind !== "team" || photo.technicianId !== own) {
      return NextResponse.json({ error: "Only the salon's owner can do this.", code: "OWNER_ONLY" }, { status: 403 });
    }
  }
  const ok = await removePhoto(ctx.organizationId, id);
  if (ok) await refreshSalonPages(ctx.organizationId);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That photo isn't there any more." }, { status: 404 });
}
