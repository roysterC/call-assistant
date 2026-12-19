/**
 * A photo as uploaded, made ready for the web: checked, turned the right
 * way up, stripped of its metadata (a phone writes where it was taken), and
 * saved as WebP at the sizes the salon's pages use. The original is never
 * kept or shown.
 *
 * Phones send JPEG: an iPhone converts its HEIC photos when a browser
 * uploads them. HEIC sent as it is (a file copied from a Mac) can't be read
 * here, and says so.
 */

import sharp from "sharp";

export type PhotoKind = "cover" | "work" | "team";

/** Widths saved for each kind, largest first: the page picks one with srcset. */
export const PHOTO_WIDTHS: Record<PhotoKind, readonly number[]> = {
  cover: [1800, 900],
  work: [1400, 600],
  team: [800, 320],
};

/** The shortest side a photo needs to look sharp at its biggest. */
const MIN_SHORT_SIDE: Record<PhotoKind, number> = { cover: 700, work: 500, team: 300 };

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp"]);

export class PhotoError extends Error {}

export interface ProcessedPhoto {
  /** The largest saved size. */
  width: number;
  height: number;
  /** One file per width in PHOTO_WIDTHS (fewer for a small photo, never enlarged). */
  files: { name: string; width: number; data: Buffer }[];
}

export async function processPhoto(
  kind: PhotoKind,
  upload: { name: string; type: string; size: number; data: Buffer }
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
  if (Math.min(w, h) < MIN_SHORT_SIDE[kind]) {
    throw new PhotoError(`${upload.name} is too small to look sharp here. Use one at least ${MIN_SHORT_SIDE[kind]} pixels on its shorter side.`);
  }

  // Each size, capped at the photo's own width (never enlarged), once each.
  const widths = [...new Set(PHOTO_WIDTHS[kind].map((x) => Math.min(x, w)))];
  const files: ProcessedPhoto["files"] = [];
  for (const width of widths) {
    const data = await sharp(upload.data)
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    files.push({ name: `${width}.webp`, width, data });
  }
  const largest = files[0];
  return { width: largest.width, height: Math.round((h / w) * largest.width), files };
}
