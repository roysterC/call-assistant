/**
 * A group's colour as stored: "#rrggbb", chosen by the salon with a colour
 * picker (service-colours.ts says how the diary uses it). Kept apart, with no
 * imports, so the price list's parser (salon-config.ts) can read colours
 * without pulling in the diary's code.
 */

/** The colours a new group starts with, in turn. Any other can be picked. */
export const DEFAULT_COLOURS = ["#3f88d4", "#c47726", "#2f9455", "#b27ae8", "#7c4003", "#035787", "#256201", "#81237c"] as const;

/** Grey: no group, or nothing known. */
export const OTHER_COLOUR = "#7a8a86";

const HEX = /^#[0-9a-f]{6}$/;

/**
 * Colours stored by name before colours were picked freely (Dec 2026): the
 * nail families and the eight named swatches. Read as the colour they were.
 */
const OLD_NAMES: Record<string, string> = {
  manicure: "#3f88d4",
  pedicure: "#c47726",
  enhancement: "#8a6fd4",
  nailart: "#2f9455",
  blue: "#3f88d4",
  orange: "#c47726",
  green: "#2f9455",
  violet: "#b27ae8",
  brown: "#7c4003",
  navy: "#035787",
  forest: "#256201",
  plum: "#81237c",
};

/** "#rrggbb" in lower case, from what was stored (an old name too), or null. */
export function parseColour(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  if (HEX.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${[...s.slice(1)].map((c) => c + c).join("")}`;
  return OLD_NAMES[s] ?? null;
}

/** The next colour for a new group: the first default no group has yet, else round again. */
export function nextGroupColour(taken: readonly (string | null | undefined)[]): string {
  const used = new Set(taken.map((c) => parseColour(c)).filter(Boolean));
  return DEFAULT_COLOURS.find((c) => !used.has(c)) ?? DEFAULT_COLOURS[taken.length % DEFAULT_COLOURS.length];
}

