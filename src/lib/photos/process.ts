/**
 * A photo as uploaded, made ready for the web: checked, turned the right
 * way up, stripped of its metadata (a phone writes where it was taken), and
 * cut to its kind's shape (shape.ts) where the owner framed it, and saved as
 * WebP at the sizes the salon's pages use. An uncut copy, also stripped, is
 * made beside them so it can be framed again; the original is never kept.
 *
 * Phones send JPEG: an iPhone converts its HEIC photos when a browser
 * uploads them. HEIC sent as it is (a file copied from a Mac) can't be read
 * here, and says so.
 */

import sharp from "sharp";
import { bigEnough, clampCrop, cropHeight, defaultCrop, PHOTO_SHAPES, SOURCE_MAX, type Crop, type PhotoKind } from "./shape";

export type { PhotoKind } from "./shape";

/** Widths saved for each kind, largest first: the page picks one with srcset. The banner spans the screen. */
export const PHOTO_WIDTHS: Record<PhotoKind, readonly number[]> = {
  cover: [2400, 1200, 640],
  work: [1400, 600],
  team: [800, 320, 120],
  profile: [480, 160],
};

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp"]);

export class PhotoError extends Error {}

export interface ProcessedPhoto {
  /** The largest saved size. */
  width: number;
  height: number;
  /** One file per width in PHOTO_WIDTHS (fewer for a small photo, never enlarged). */
  files: { name: string; width: number; data: Buffer }[];
  /** The whole photo, uncut, at most SOURCE_MAX on its longer side: what it is framed again from. */
  source: { name: string; width: number; data: Buffer };
  /** The part of it the files show. */
  crop: Crop;
}

export async function processPhoto(
  kind: PhotoKind,
  upload: { name: string; type: string; size: number; data: Buffer },
  /** What the owner framed; null for the middle of it. */
  framed: Crop | null = null,
  /** `again`: our own stored copy, framed again. It was big enough once, so it isn't refused now. */
  opts: { again?: boolean } = {}
): Promise<ProcessedPhoto> {
  if (upload.size > MAX_UPLOAD_BYTES) {
    throw new PhotoError(`${upload.name} is over 20 MB. Try a smaller copy, or a screenshot of it.`);
  }
  if (/\.hei[cf]$/i.test(upload.name) || /heic|heif/i.test(upload.type)) {
    throw new PhotoError(`${upload.name} is a HEIC photo. Upload it from your phone, which sends it as a JPEG, or save it as a JPEG first.`);
  }
  if (!ACCEPTED.has(upload.type)) {
    throw new PhotoError(`${upload.name} isn't a photo we can use. Use a JPEG, PNG or WebP.`);
  }

  let meta: sharp.Metadata;
  try {
    meta = await sharp(upload.data).metadata();
  } catch {
    throw new PhotoError(`${upload.name} couldn't be opened. It may be damaged; try saving it again.`);
  }
  // The sides as seen, after turning it the way the camera said.
  const turned = (meta.orientation ?? 1) >= 5;
  const w = (turned ? meta.height : meta.width) ?? 0;
  const h = (turned ? meta.width : meta.height) ?? 0;
  const shape = PHOTO_SHAPES[kind];
  if (!w || !h || (!opts.again && !bigEnough(kind, w, h))) {
    const needs = `${shape.minWidth} x ${Math.round((shape.minWidth * shape.h) / shape.w)} pixels`;
    throw new PhotoError(`${upload.name} is too small to look sharp here. Use one at least ${needs}.`);
  }

  // The framed part in whole pixels, inside the photo whatever the rounding.
  const crop = clampCrop(kind, w, h, framed ?? defaultCrop(kind, w, h));
  const width = Math.max(1, Math.min(w, Math.round(crop.w * w)));
  const height = Math.max(1, Math.min(h, Math.round(cropHeight(kind, w, h, crop.w) * h)));
  const left = Math.min(w - width, Math.round(crop.x * w));
  const top = Math.min(h - height, Math.round(crop.y * h));

  // Each size, capped at the framed part's own width (never enlarged), once each.
  const widths = [...new Set(PHOTO_WIDTHS[kind].map((x) => Math.min(x, width)))];
  const heightAt = (x: number) => Math.max(1, Math.round((x * shape.h) / shape.w));
  const files: ProcessedPhoto["files"] = [];
  for (const x of widths) {
    const data = await sharp(upload.data)
      .rotate()
      .extract({ left, top, width, height })
      .resize({ width: x, height: heightAt(x), fit: "fill" })
      .webp({ quality: 80 })
      .toBuffer();
    files.push({ name: `${x}.webp`, width: x, data });
  }
  const whole = await sharp(upload.data)
    .rotate()
    .resize({ width: SOURCE_MAX, height: SOURCE_MAX, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88 })
    .toBuffer({ resolveWithObject: true });
  return {
    width: files[0].width,
    height: heightAt(files[0].width),
    files,
    source: { name: `${whole.info.width}.webp`, width: whole.info.width, data: whole.data },
    crop,
  };
}
