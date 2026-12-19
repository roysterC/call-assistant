/**
 * A salon's website photos: its cover, its work (the gallery, each tagged
 * with a menu group if the owner likes) and its team. Settings › Website
 * adds and arranges them; the salon's pages show them (src/lib/online-booking).
 *
 * Files are processed (process.ts) and kept in R2 (storage.ts); a SitePhoto
 * row says where. A new photo is stored before anything it replaces is
 * removed, so a failure part-way never leaves the salon without one.
 */

import { prisma } from "@/lib/prisma";
import { processPhoto, PhotoError, type PhotoKind } from "./process";
import { deletePhoto, deleteSalonFolder, photoFileKey, photoFolder, photoUrl, putPhoto } from "./storage";

export { PhotoError, MAX_UPLOAD_BYTES, type PhotoKind } from "./process";
export { photosReady } from "./storage";

/** How many photos of their work a salon can show. */
export const MAX_WORK_PHOTOS = 24;

export interface ShownPhoto {
  id: string;
  kind: PhotoKind;
  technicianId: string | null;
  serviceGroup: string | null;
  alt: string | null;
  width: number;
  height: number;
  /** The largest size's address. */
  src: string;
  /** Every size, for srcset: "https://…/1400.webp 1400w, …". */
  srcSet: string;
}

type Row = {
  id: string;
  kind: string;
  technicianId: string | null;
  serviceGroup: string | null;
  /** The category it is tagged with, by id: its name now, so a rename keeps the tag. */
  category?: { name: string; archivedAt: Date | null } | null;
  alt: string | null;
  folder: string;
  widths: number[];
  width: number;
  height: number;
};

/** A row as the pages and Settings show it; null when storage isn't set up. */
export function shown(row: Row): ShownPhoto | null {
  const sizes = [...row.widths].sort((a, b) => b - a);
  const urls = sizes.map((w) => ({ w, url: photoUrl(photoFileKey(row.folder, `${w}.webp`)) }));
  if (urls.some((u) => !u.url)) return null;
  return {
    id: row.id,
    kind: row.kind as PhotoKind,
    technicianId: row.technicianId,
    serviceGroup: row.category ? (row.category.archivedAt ? null : row.category.name) : row.serviceGroup,
    alt: row.alt,
    width: row.width,
    height: row.height,
    src: urls[0].url!,
    srcSet: urls.map((u) => `${u.url} ${u.w}w`).join(", "),
  };
}

const SELECT = {
  id: true,
  kind: true,
  technicianId: true,
  serviceGroup: true,
  category: { select: { name: true, archivedAt: true } },
  alt: true,
  folder: true,
  widths: true,
  width: true,
  height: true,
} as const;

/** The live category of this name on the salon's price list, by id, or null. */
async function categoryIdFor(organizationId: string, name: string | null | undefined): Promise<string | null> {
  const n = name?.trim();
  if (!n) return null;
  const row = await prisma.serviceCategory.findFirst({
    where: { organizationId, archivedAt: null, name: { equals: n, mode: "insensitive" } },
    select: { id: true },
  });
  return row?.id ?? null;
}

/** All of a salon's photos, in gallery order. */
export async function salonPhotos(organizationId: string) {
  const rows = await prisma.sitePhoto.findMany({
    where: { organizationId },
    select: SELECT,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  const all = rows.map(shown).filter((p): p is ShownPhoto => p !== null);
  return {
    cover: all.find((p) => p.kind === "cover") ?? null,
    work: all.filter((p) => p.kind === "work"),
    team: Object.fromEntries(all.filter((p) => p.kind === "team" && p.technicianId).map((p) => [p.technicianId!, p])),
  };
}

async function removeFiles(row: { folder: string; widths: number[] }) {
  await Promise.all(row.widths.map((w) => deletePhoto(photoFileKey(row.folder, `${w}.webp`))));
}

/**
 * Add a photo. A cover replaces the salon's cover; a team photo replaces that
 * person's. Work photos go at the end of the gallery, up to MAX_WORK_PHOTOS.
 */
export async function addPhoto(
  organizationId: string,
  input: { kind: PhotoKind; technicianId?: string | null; serviceGroup?: string | null },
  upload: { name: string; type: string; size: number; data: Buffer }
): Promise<ShownPhoto> {
  if (input.kind === "team") {
    const person = input.technicianId
      ? await prisma.technician.findFirst({ where: { id: input.technicianId, organizationId, archivedAt: null }, select: { id: true } })
      : null;
    if (!person) throw new PhotoError("That person isn't on your team.");
  }
  let sortOrder = 0;
  if (input.kind === "work") {
    const count = await prisma.sitePhoto.count({ where: { organizationId, kind: "work" } });
    if (count >= MAX_WORK_PHOTOS) {
      throw new PhotoError(`You have ${MAX_WORK_PHOTOS} photos of your work, the most there's room for. Remove one to add another.`);
    }
    const last = await prisma.sitePhoto.findFirst({ where: { organizationId, kind: "work" }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
    sortOrder = (last?.sortOrder ?? -1) + 1;
  }

  const photo = await processPhoto(input.kind, upload);
  const folder = photoFolder(organizationId);
  const stored: number[] = [];
  try {
    for (const f of photo.files) {
      await putPhoto(photoFileKey(folder, f.name), f.data, "image/webp");
      stored.push(f.width);
    }
  } catch (e) {
    await removeFiles({ folder, widths: stored }).catch(() => {});
    throw e;
  }

  const replaced =
    input.kind === "work"
      ? []
      : await prisma.sitePhoto.findMany({
          where: { organizationId, kind: input.kind, ...(input.kind === "team" ? { technicianId: input.technicianId } : {}) },
          select: { id: true, folder: true, widths: true },
        });
  const categoryId = input.kind === "work" ? await categoryIdFor(organizationId, input.serviceGroup) : null;
  const row = await prisma.$transaction(async (tx) => {
    if (replaced.length) await tx.sitePhoto.deleteMany({ where: { id: { in: replaced.map((r) => r.id) } } });
    return tx.sitePhoto.create({
      data: {
        organizationId,
        kind: input.kind,
        technicianId: input.kind === "team" ? input.technicianId! : null,
        serviceGroup: input.kind === "work" ? input.serviceGroup?.trim() || null : null,
        categoryId,
        folder,
        widths: photo.files.map((f) => f.width),
        width: photo.width,
        height: photo.height,
        sortOrder,
      },
      select: SELECT,
    });
  });
  // The old files last: a failure here only leaves unused files behind.
  for (const r of replaced) await removeFiles(r).catch(() => {});
  return shown(row)!;
}

/** Remove one of the salon's photos, and its files. */
export async function removePhoto(organizationId: string, id: string): Promise<boolean> {
  const row = await prisma.sitePhoto.findFirst({ where: { id, organizationId }, select: { id: true, folder: true, widths: true } });
  if (!row) return false;
  await prisma.sitePhoto.delete({ where: { id: row.id } });
  await removeFiles(row).catch(() => {});
  return true;
}

/** A work photo's group tag and description. Null clears either. */
export async function updatePhoto(
  organizationId: string,
  id: string,
  change: { serviceGroup?: string | null; alt?: string | null }
): Promise<boolean> {
  const data: { serviceGroup?: string | null; categoryId?: string | null; alt?: string | null } = {};
  if (change.serviceGroup !== undefined) {
    data.serviceGroup = change.serviceGroup?.trim().slice(0, 80) || null;
    data.categoryId = await categoryIdFor(organizationId, data.serviceGroup);
  }
  if (change.alt !== undefined) data.alt = change.alt?.trim().slice(0, 200) || null;
  const res = await prisma.sitePhoto.updateMany({ where: { id, organizationId, kind: "work" }, data });
  return res.count === 1;
}

/** The gallery in a new order: every work photo's id, once, as it should show. */
export async function reorderWork(organizationId: string, ids: string[]): Promise<boolean> {
  const rows = await prisma.sitePhoto.findMany({ where: { organizationId, kind: "work" }, select: { id: true } });
  const have = new Set(rows.map((r) => r.id));
  if (ids.length !== have.size || new Set(ids).size !== ids.length || ids.some((id) => !have.has(id))) return false;
  await prisma.$transaction(ids.map((id, i) => prisma.sitePhoto.update({ where: { id }, data: { sortOrder: i } })));
  return true;
}

/**
 * A deleted salon's photo files, every one (its rows went with it). Run once
 * the salon is gone, so a delete that fails never leaves a live salon without
 * its photos. Never throws: a failure is logged and handed back, and leaves
 * only unused files.
 */
export async function deleteSalonPhotos(organizationId: string): Promise<{ removed: number; error: string | null }> {
  try {
    return { removed: await deleteSalonFolder(organizationId), error: null };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[PHOTOS] files of deleted salon ${organizationId} not removed:`, error);
    return { removed: 0, error };
  }
}
