/**
 * The one shape each kind of photo has, and the arithmetic of cutting a
 * photo to it. Shared by the window where the owner frames a photo
 * (src/components/settings/photo-framer.tsx), the server that cuts it
 * (process.ts) and the pages that show it, so what was framed is what shows.
 *
 *   cover    3:1  the banner, edge to edge (a social media header's shape)
 *   profile  1:1  shown in a circle by the salon's name
 *   work     1:1  the gallery's tiles
 *   team     4:5  the website's team card; in the staff app the same photo is
 *                 a circle, cut a little above the middle (FACE_POSITION)
 */

export type PhotoKind = "cover" | "work" | "team" | "profile";

export const PHOTO_SHAPES: Record<PhotoKind, { w: number; h: number; minWidth: number; idealWidth: number }> = {
  // minWidth: the fewest of the photo's own pixels across the frame that
  // still look sharp where it shows biggest. idealWidth: what Settings
  // recommends, about the largest size saved (PHOTO_WIDTHS in process.ts).
  cover: { w: 3, h: 1, minWidth: 1200, idealWidth: 2400 },
  profile: { w: 1, h: 1, minWidth: 200, idealWidth: 500 },
  work: { w: 1, h: 1, minWidth: 500, idealWidth: 1400 },
  team: { w: 4, h: 5, minWidth: 240, idealWidth: 800 },
};

/** The uncut copy kept for framing again: its longer side, at most. */
export const SOURCE_MAX = 3000;

/** Where a 4:5 team photo is cut to a circle or square: a face is usually above the middle. */
export const FACE_POSITION = "object-[50%_30%]";

/**
 * The part of a photo that shows, as fractions of the photo the right way up:
 * its left and top edge, and its width. The height follows from the shape.
 */
export interface Crop {
  x: number;
  y: number;
  w: number;
}

/** The crop's height, as a fraction of the photo's. */
export function cropHeight(kind: PhotoKind, width: number, height: number, w: number): number {
  const s = PHOTO_SHAPES[kind];
  return (w * width * s.h) / (s.w * height);
}

/** The widest crop of the kind's shape that fits the photo, as a fraction of its width. */
export function widestCrop(kind: PhotoKind, width: number, height: number): number {
  const s = PHOTO_SHAPES[kind];
  return Math.min(1, (height * s.w) / (s.h * width));
}

/** The tightest crop that still looks sharp; the widest one when the photo is already too small. */
export function tightestCrop(kind: PhotoKind, width: number, height: number): number {
  const kept = width * Math.min(1, SOURCE_MAX / Math.max(width, height));
  return Math.min(widestCrop(kind, width, height), PHOTO_SHAPES[kind].minWidth / kept);
}

/** Whether a photo has the pixels for its kind at all. */
export function bigEnough(kind: PhotoKind, width: number, height: number): boolean {
  return Math.round(widestCrop(kind, width, height) * width) >= PHOTO_SHAPES[kind].minWidth;
}

/** The crop, brought inside the photo and between the tightest and the widest. */
export function clampCrop(kind: PhotoKind, width: number, height: number, c: Crop): Crop {
  const w = Math.min(widestCrop(kind, width, height), Math.max(tightestCrop(kind, width, height), c.w));
  const h = cropHeight(kind, width, height, w);
  const inside = (at: number, size: number) => Math.min(Math.max(0, 1 - size), Math.max(0, at));
  return { x: inside(c.x, w), y: inside(c.y, h), w };
}

/** Where a photo starts before anyone frames it: as much as fits, from the middle (a person, a little above it). */
export function defaultCrop(kind: PhotoKind, width: number, height: number): Crop {
  const w = widestCrop(kind, width, height);
  const h = cropHeight(kind, width, height, w);
  return { x: (1 - w) / 2, y: (1 - h) * (kind === "team" ? 0.3 : 0.5), w };
}

/** The same place in the photo, closer or further: zoomed about the frame's middle. */
export function zoomCrop(kind: PhotoKind, width: number, height: number, c: Crop, w: number): Crop {
  const next = clampCrop(kind, width, height, { ...c, w }).w;
  const h0 = cropHeight(kind, width, height, c.w);
  const h1 = cropHeight(kind, width, height, next);
  return clampCrop(kind, width, height, { x: c.x + (c.w - next) / 2, y: c.y + (h0 - h1) / 2, w: next });
}

/** A crop as sent or stored, or null if it isn't one. */
export function parseCrop(v: unknown): Crop | null {
  if (!v || typeof v !== "object") return null;
  const { x, y, w } = v as Record<string, unknown>;
  const ok = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
  return ok(x) && ok(y) && ok(w) && w > 0 ? { x, y, w } : null;
}
