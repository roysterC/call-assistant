/**
 * One website photo (src/lib/photos), for Settings › Website & booking and Settings › Team.
 *
 *   PATCH { serviceGroup?, alt? }   a work photo's group tag and description
 *   PATCH { crop: { x, y, w } }     frame it again (staff: their own team photo)
 *                                   → the photo as stored
 *   DELETE                          remove it, and its files (staff: their own team photo)
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse, type TenantContext } from "@/lib/tenant";
import { refuseIfRestricted } from "@/lib/plan-access";
import { PhotoError, photosReady, recropPhoto, removePhoto, updatePhoto } from "@/lib/photos";
import { parseCrop } from "@/lib/photos/shape";
import { takePhotoTurn } from "@/lib/photos/upload-limit";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";
import { prisma } from "@/lib/prisma";
import { ownTechnicianId } from "@/lib/team-access";

type Ctx = { params: Promise<{ id: string }> };

const GONE = { error: "That photo isn't there any more." };
const ownerOnly = () => NextResponse.json({ error: "Only the salon's owner can do this.", code: "OWNER_ONLY" }, { status: 403 });

/** Whether this photo is the member of staff's own. */
async function isOwnPhoto(organizationId: string, userId: string, id: string): Promise<boolean> {
  const own = await ownTechnicianId(organizationId, userId);
  const photo = await prisma.sitePhoto.findFirst({ where: { id, organizationId }, select: { kind: true, technicianId: true } });
  return Boolean(own && photo && photo.kind === "team" && photo.technicianId === own);
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { serviceGroup?: unknown; alt?: unknown; crop?: unknown } | null;
  // Staff: framing their own team photo, nothing else.
  if (ctx.role === "member" && (body?.crop === undefined || !(await isOwnPhoto(ctx.organizationId, ctx.userId, id)))) return ownerOnly();
  if (!body) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  if (body.crop !== undefined) return recrop(ctx, id, body.crop);
  const text = (v: unknown) => (v === null ? null : typeof v === "string" ? v : undefined);
  const ok = await updatePhoto(ctx.organizationId, id, { serviceGroup: text(body.serviceGroup), alt: text(body.alt) });
  if (ok) await refreshSalonPages(ctx.organizationId);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json(GONE, { status: 404 });
}

async function recrop(ctx: TenantContext, id: string, sent: unknown) {
  const paused = await refuseIfRestricted(ctx.organizationId, ctx);
  if (paused) return paused;
  const crop = parseCrop(sent);
  if (!crop) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  if (!photosReady()) {
    return NextResponse.json({ error: "Photos can't be changed yet: Kikai is still setting up where they're kept." }, { status: 503 });
  }
  if (!takePhotoTurn(ctx.organizationId)) {
    return NextResponse.json({ error: "That's a lot of photos in an hour. Try again a little later." }, { status: 429 });
  }
  try {
    const photo = await recropPhoto(ctx.organizationId, id, crop);
    if (!photo) return NextResponse.json(GONE, { status: 404 });
    await refreshSalonPages(ctx.organizationId);
    return NextResponse.json(photo);
  } catch (e) {
    if (e instanceof PhotoError) return NextResponse.json({ error: e.message }, { status: 422 });
    console.error("[PHOTOS] framing failed:", e);
    return NextResponse.json({ error: "That photo couldn't be saved. Try again in a moment." }, { status: 502 });
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const { id } = await params;
  // Staff: their own team photo only.
  if (ctx.role === "member" && !(await isOwnPhoto(ctx.organizationId, ctx.userId, id))) return ownerOnly();
  const ok = await removePhoto(ctx.organizationId, id);
  if (ok) await refreshSalonPages(ctx.organizationId);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json(GONE, { status: 404 });
}
