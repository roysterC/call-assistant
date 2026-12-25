/**
 * A salon's website photos: its banner (kind "cover"), its profile picture
 * (kind "profile", the round one from its socials), its work (the
 * gallery, each tagged with a menu group if the owner likes) and its team.
 * Settings › Website & booking and Settings › Team add and arrange them; the salon's pages show them (src/lib/online-booking).
 *
 * Files are processed (process.ts) and kept in R2 (storage.ts); a SitePhoto
 * row says where. Each kind has one shape (shape.ts), cut where the owner
 * framed it. The uncut copy it is framed again from sits in a folder of its
 * own: the public pages never name it, as it can show what was cut away.
 * A new photo is stored before anything it replaces is
 * removed, so a failure part-way never leaves the salon without one.
 */

import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { processPhoto, PhotoError, type PhotoKind, type ProcessedPhoto } from "./process";
import { parseCrop, type Crop } from "./shape";
import { deletePhoto, deleteSalonFolder, getPhoto, photoFileKey, photoFolder, photoUrl, putPhoto } from "./storage";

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

/** A photo for whoever may change it: with the uncut copy to frame it from. */
export interface EditablePhoto extends ShownPhoto {
  /** The uncut copy's address; a photo from before there was one, its largest size. */
  original: string;
  /** The part of it that shows; null when it was never framed. */
  crop: Crop | null;
}

type Row = {
  id: string;
  kind: string;
  technicianId: string | null;
  /** The category it is tagged with, by id: its name now, so a rename keeps the tag. */
  category?: { name: string; archivedAt: Date | null } | null;
  alt: string | null;
  folder: string;
  widths: number[];
  width: number;
  height: number;
  sourceFolder: string | null;
  sourceWidth: number | null;
  crop: unknown;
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
    serviceGroup: row.category && !row.category.archivedAt ? row.category.name : null,
    alt: row.alt,
    width: row.width,
    height: row.height,
    src: urls[0].url!,
    srcSet: urls.map((u) => `${u.url} ${u.w}w`).join(", "),
  };
}

/** The same, with what framing it again needs. Never for the public pages. */
export function editable(row: Row): EditablePhoto | null {
  const photo = shown(row);
  if (!photo) return null;
  const original = row.sourceFolder && row.sourceWidth ? photoUrl(photoFileKey(row.sourceFolder, `${row.sourceWidth}.webp`)) : null;
  return { ...photo, original: original ?? photo.src, crop: original ? parseCrop(row.crop) : null };
}

const SELECT = {
  id: true,
  kind: true,
  technicianId: true,
  category: { select: { name: true, archivedAt: true } },
  alt: true,
  folder: true,
  widths: true,
  width: true,
  height: true,
  sourceFolder: true,
  sourceWidth: true,
  crop: true,
} as const;

/** Where a photo's files are, to remove them. */
const FILES = { folder: true, widths: true, sourceFolder: true, sourceWidth: true } as const;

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

/** All of a salon's photos, in gallery order, as its pages show them. */
export async function salonPhotos(organizationId: string) {
  return arrange((await photoRows(organizationId)).map(shown));
}

/** The same for Settings: each photo `mayEdit` allows comes with its uncut copy. */
export async function settingsPhotos(organizationId: string, mayEdit: (p: { kind: string; technicianId: string | null }) => boolean) {
  const rows = await photoRows(organizationId);
  return arrange<ShownPhoto | EditablePhoto>(rows.map((r) => (mayEdit(r) ? editable(r) : shown(r))));
}

/** The team's faces, for the staff app: whose, and their photo. */
export async function teamFaces(organizationId: string) {
  const rows = await prisma.sitePhoto.findMany({
    where: { organizationId, kind: "team", technician: { archivedAt: null } },
    select: { ...SELECT, technician: { select: { id: true, name: true, userId: true } } },
  });
  return rows.flatMap((r) => {
    const photo = shown(r);
    return photo && r.technician ? [{ ...r.technician, src: photo.src, srcSet: photo.srcSet }] : [];
  });
}

function photoRows(organizationId: string) {
  return prisma.sitePhoto.findMany({
    where: { organizationId },
    select: SELECT,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
}

function arrange<P extends ShownPhoto>(photos: (P | null)[]) {
  const all = photos.filter((p): p is P => p !== null);
  return {
    cover: all.find((p) => p.kind === "cover") ?? null,
    profile: all.find((p) => p.kind === "profile") ?? null,
    work: all.filter((p) => p.kind === "work"),
    team: Object.fromEntries(all.filter((p) => p.kind === "team" && p.technicianId).map((p) => [p.technicianId!, p])),
  };
}

type Files = { folder: string; widths: number[]; sourceFolder?: string | null; sourceWidth?: number | null };

async function removeFiles(row: Files) {
  const keys = row.widths.map((w) => photoFileKey(row.folder, `${w}.webp`));
  if (row.sourceFolder && row.sourceWidth) keys.push(photoFileKey(row.sourceFolder, `${row.sourceWidth}.webp`));
  await Promise.all(keys.map((k) => deletePhoto(k)));
}

/** Store a processed photo's files, all or none. `keepSource`: the uncut copy already stored stays. */
async function storeFiles(organizationId: string, photo: ProcessedPhoto, keepSource?: { sourceFolder: string; sourceWidth: number }) {
  const folder = photoFolder(organizationId);
  const sourceFolder = keepSource?.sourceFolder ?? photoFolder(organizationId);
  const files = photo.files.map((f) => ({ key: photoFileKey(folder, f.name), data: f.data }));
  if (!keepSource) files.push({ key: photoFileKey(sourceFolder, photo.source.name), data: photo.source.data });
  const stored: string[] = [];
  try {
    for (const f of files) {
      await putPhoto(f.key, f.data, "image/webp");
      stored.push(f.key);
    }
  } catch (e) {
    await Promise.all(stored.map((k) => deletePhoto(k))).catch(() => {});
    throw e;
  }
  return {
    folder,
    widths: photo.files.map((f) => f.width),
    width: photo.width,
    height: photo.height,
    sourceFolder,
    sourceWidth: keepSource?.sourceWidth ?? photo.source.width,
    crop: { ...photo.crop } as Prisma.InputJsonObject,
  };
}

/**
 * Add a photo. A cover replaces the salon's cover; a team photo replaces that
 * person's. Work photos go at the end of the gallery, up to MAX_WORK_PHOTOS.
 */
export async function addPhoto(
  organizationId: string,
  input: { kind: PhotoKind; technicianId?: string | null; serviceGroup?: string | null; crop?: Crop | null },
  upload: { name: string; type: string; size: number; data: Buffer }
): Promise<EditablePhoto> {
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

  const photo = await processPhoto(input.kind, upload, input.crop ?? null);
  const files = await storeFiles(organizationId, photo);

  const replaced =
    input.kind === "work"
      ? []
      : await prisma.sitePhoto.findMany({
          where: { organizationId, kind: input.kind, ...(input.kind === "team" ? { technicianId: input.technicianId } : {}) },
          select: { id: true, ...FILES },
        });
  const categoryId = input.kind === "work" ? await categoryIdFor(organizationId, input.serviceGroup) : null;
  const row = await prisma.$transaction(async (tx) => {
    if (replaced.length) await tx.sitePhoto.deleteMany({ where: { id: { in: replaced.map((r) => r.id) } } });
    return tx.sitePhoto.create({
      data: {
        organizationId,
        kind: input.kind,
        technicianId: input.kind === "team" ? input.technicianId! : null,
        categoryId,
        ...files,
        sortOrder,
      },
      select: SELECT,
    });
  });
  // The old files last: a failure here only leaves unused files behind.
  for (const r of replaced) await removeFiles(r).catch(() => {});
  return editable(row)!;
}

/**
 * Frame a stored photo again, from its uncut copy (or, for one from before
 * those were kept, from its largest size, which then becomes its uncut copy).
 * It keeps its id, place and tag; its files are new, so no cache shows the
 * old framing. Null when the photo isn't there any more.
 */
export async function recropPhoto(organizationId: string, id: string, crop: Crop): Promise<EditablePhoto | null> {
  const row = await prisma.sitePhoto.findFirst({ where: { id, organizationId }, select: SELECT });
  if (!row) return null;
  const kept = row.sourceFolder && row.sourceWidth ? { sourceFolder: row.sourceFolder, sourceWidth: row.sourceWidth } : undefined;
  const data = await getPhoto(
    kept ? photoFileKey(kept.sourceFolder, `${kept.sourceWidth}.webp`) : photoFileKey(row.folder, `${Math.max(...row.widths)}.webp`)
  );
  const photo = await processPhoto(row.kind as PhotoKind, { name: "This photo", type: "image/webp", size: data.length, data }, crop, { again: true });
  const files = await storeFiles(organizationId, photo, kept);
  // Only if it is still as it was read: removed or framed elsewhere meanwhile, what was just stored goes.
  const res = await prisma.sitePhoto.updateMany({ where: { id, organizationId, folder: row.folder }, data: files });
  if (res.count !== 1) {
    await removeFiles(kept ? { folder: files.folder, widths: files.widths } : files).catch(() => {});
    return null;
  }
  await removeFiles({ folder: row.folder, widths: row.widths }).catch(() => {});
  return editable({ ...row, ...files });
}

/** Remove one of the salon's photos, and its files. */
export async function removePhoto(organizationId: string, id: string): Promise<boolean> {
  const row = await prisma.sitePhoto.findFirst({ where: { id, organizationId }, select: { id: true, ...FILES } });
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
  const data: { categoryId?: string | null; alt?: string | null } = {};
  if (change.serviceGroup !== undefined) data.categoryId = await categoryIdFor(organizationId, change.serviceGroup);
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
