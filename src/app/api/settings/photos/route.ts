/**
 * The salon's website photos (src/lib/photos), for Settings › Website & booking and Settings › Team.
 *
 *   GET                       → { ready, cover, profile, work, team, maxWork }
 *   POST multipart: file, kind ("cover" | "profile" | "work" | "team"),
 *        technicianId (team), serviceGroup (work, optional)
 *                             → the photo as stored
 *
 * The owner's (owners and admins). A member of staff sees them all (they are
 * on the salon's website anyway) and may add only their own team photo.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { refuseIfRestricted } from "@/lib/plan-access";
import { addPhoto, MAX_UPLOAD_BYTES, MAX_WORK_PHOTOS, PhotoError, photosReady, salonPhotos, type PhotoKind } from "@/lib/photos";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";
import { ownTechnicianId } from "@/lib/team-access";

const KINDS: readonly PhotoKind[] = ["cover", "work", "team", "profile"];

/** Plenty for an owner adding a gallery; more is a loop or a misuse. */
const PER_HOUR = 120;
const g = globalThis as unknown as { __photoUploads?: Map<string, number[]> };
const recent: Map<string, number[]> = (g.__photoUploads ??= new Map());

export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  return NextResponse.json({ ready: photosReady(), maxWork: MAX_WORK_PHOTOS, ...(await salonPhotos(ctx.organizationId)) });
}

export async function POST(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const paused = await refuseIfRestricted(ctx.organizationId, ctx);
  if (paused) return paused;
  if (!photosReady()) {
    return NextResponse.json({ error: "Photos can't be added yet: Kikai is still setting up where they're kept." }, { status: 503 });
  }

  const now = Date.now();
  const times = (recent.get(ctx.organizationId) ?? []).filter((t) => now - t < 60 * 60_000);
  if (times.length >= PER_HOUR) {
    return NextResponse.json({ error: "That's a lot of photos in an hour. Try again a little later." }, { status: 429 });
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

  try {
    times.push(now);
    recent.set(ctx.organizationId, times);
    const photo = await addPhoto(
      ctx.organizationId,
      {
        kind,
        technicianId: typeof form.get("technicianId") === "string" ? String(form.get("technicianId")) : null,
        serviceGroup: typeof form.get("serviceGroup") === "string" ? String(form.get("serviceGroup")) : null,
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
