/**
 * The salon's website photos (src/lib/photos), for Settings › Website & booking and Settings › Team.
 *
 *   GET                       → { ready, cover, profile, work, team, maxWork }
 *   POST multipart: file, kind ("cover" | "profile" | "work" | "team"),
 *        technicianId (team), serviceGroup (work, optional),
 *        crop (the part to show, as JSON { x, y, w }: src/lib/photos/shape.ts;
 *        left out, the middle)
 *                             → the photo as stored
 *
 * The owner's (owners and admins). A member of staff sees them all (they are
 * on the salon's website anyway) and may add only their own team photo.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { refuseIfRestricted } from "@/lib/plan-access";
import { addPhoto, MAX_UPLOAD_BYTES, MAX_WORK_PHOTOS, PhotoError, photosReady, settingsPhotos, type PhotoKind } from "@/lib/photos";
import { parseCrop } from "@/lib/photos/shape";
import { takePhotoTurn } from "@/lib/photos/upload-limit";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";
import { ownTechnicianId } from "@/lib/team-access";

const KINDS: readonly PhotoKind[] = ["cover", "work", "team", "profile"];

export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  // The uncut copies only to whoever may frame them: staff, their own.
  const own = ctx.role === "member" ? await ownTechnicianId(ctx.organizationId, ctx.userId) : null;
  const photos = await settingsPhotos(
    ctx.organizationId,
    (p) => ctx.role !== "member" || (p.kind === "team" && own !== null && p.technicianId === own)
  );
  return NextResponse.json({ ready: photosReady(), maxWork: MAX_WORK_PHOTOS, ...photos });
}

export async function POST(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const paused = await refuseIfRestricted(ctx.organizationId, ctx);
  if (paused) return paused;
  if (!photosReady()) {
    return NextResponse.json({ error: "Photos can't be added yet: Kikai is still setting up where they're kept." }, { status: 503 });
  }

  // Refused before reading a body far bigger than any photo.
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_UPLOAD_BYTES + 64 * 1024) {
    return NextResponse.json({ error: "That photo is over 20 MB. Try a smaller copy, or a screenshot of it." }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "That photo didn't arrive. Try again." }, { status: 400 });
  }
  const file = form.get("file");
  const kind = String(form.get("kind") ?? "") as PhotoKind;
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a photo first." }, { status: 400 });
  if (!KINDS.includes(kind)) return NextResponse.json({ error: "Unknown kind of photo." }, { status: 400 });
  // Staff: their own photo on the team, nothing else.
  if (ctx.role === "member") {
    const own = await ownTechnicianId(ctx.organizationId, ctx.userId);
    if (kind !== "team" || !own || form.get("technicianId") !== own) {
      return NextResponse.json({ error: "Only the salon's owner can do this.", code: "OWNER_ONLY" }, { status: 403 });
    }
  }

  let crop: unknown = null;
  try {
    crop = JSON.parse(String(form.get("crop") ?? "null"));
  } catch {
    // Not one we can read: the middle of the photo.
  }
  if (!takePhotoTurn(ctx.organizationId)) {
    return NextResponse.json({ error: "That's a lot of photos in an hour. Try again a little later." }, { status: 429 });
  }

  try {
    const photo = await addPhoto(
      ctx.organizationId,
      {
        kind,
        technicianId: typeof form.get("technicianId") === "string" ? String(form.get("technicianId")) : null,
        serviceGroup: typeof form.get("serviceGroup") === "string" ? String(form.get("serviceGroup")) : null,
        crop: parseCrop(crop),
      },
      { name: file.name, type: file.type, size: file.size, data: Buffer.from(await file.arrayBuffer()) }
    );
    await refreshSalonPages(ctx.organizationId);
    return NextResponse.json(photo, { status: 201 });
  } catch (e) {
    if (e instanceof PhotoError) return NextResponse.json({ error: e.message }, { status: 422 });
    console.error("[PHOTOS] upload failed:", e);
    return NextResponse.json({ error: "That photo couldn't be saved. Try again in a moment." }, { status: 502 });
  }
}
