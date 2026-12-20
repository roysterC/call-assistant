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

/**
 * "cover" is the salon's banner, across the top of its page (stored under
 * its old name, so the covers salons already chose became their banners).
 * "profile" is its profile picture, the round one it uses on its socials:
 * saved square, cut from the middle.
 */
export type PhotoKind = "cover" | "work" | "team" | "profile";

/** Widths saved for each kind, largest first: the page picks one with srcset. The banner spans the screen. */
export const PHOTO_WIDTHS: Record<PhotoKind, readonly number[]> = {
  cover: [2400, 1200, 640],
  work: [1400, 600],
  team: [800, 320],
  profile: [480, 160],
};

/**
 * The smallest a photo can be and still look sharp at its biggest: its
 * shorter side, and its longer. A banner is often long and low (1500 x 500,
 * a social media header), so it is held to its width more than its height.
 */
const MIN_SIDES: Record<PhotoKind, { short: number; long: number }> = {
  cover: { short: 400, long: 1200 },
  work: { short: 500, long: 500 },
  team: { short: 300, long: 300 },
  profile: { short: 200, long: 200 },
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
  const min = MIN_SIDES[kind];
  if (Math.min(w, h) < min.short) {
    throw new PhotoError(`${upload.name} is too small to look sharp here. Use one at least ${min.short} pixels on its shorter side.`);
  }
  if (Math.max(w, h) < min.long) {
    throw new PhotoError(`${upload.name} is too small to look sharp across a screen. Use one at least ${min.long} pixels wide.`);
  }

  // Each size, capped at the photo's own width (never enlarged), once each.
  // A profile picture is square, so its own width is its shorter side.
  const square = kind === "profile";
  const own = square ? Math.min(w, h) : w;
  const widths = [...new Set(PHOTO_WIDTHS[kind].map((x) => Math.min(x, own)))];
  const files: ProcessedPhoto["files"] = [];
  for (const width of widths) {
    const data = await sharp(upload.data)
      .rotate()
      .resize(square ? { width, height: width, fit: "cover", position: "centre" } : { width, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    files.push({ name: `${width}.webp`, width, data });
  }
  const largest = files[0];
  return { width: largest.width, height: square ? largest.width : Math.round((h / w) * largest.width), files };
}
