/**
 * A colour per service, so a glance at the diary says what kind of day it is.
 *
 * The colours are the salon's own: each group on its price list (Facials,
 * Waxing) has one, chosen with a colour picker in Settings → Services, and its
 * services wear it (SalonService.colour). A new group starts with the next of
 * DEFAULT_COLOURS, eight hues checked with the dataviz validator against the
 * white diary card (every pair at ΔE >= 15 for normal vision, each >= 3:1
 * against white), so a salon that never picks still has a readable diary.
 * Within a group, services differ by step (lighter, darker), so two services
 * of one group can still be told apart while a busy Saturday reads as
 * "mostly facials" from across the room.
 *
 * Any colour can be picked, so the block is made to work with it: the fill is
 * the colour at 18% over white, under dark text, and the edge (where the
 * colour actually reads at block size) is darkened until it clears 3:1
 * against white, so a pale yellow still shows. A service with no group, or a
 * booking whose service has since gone from the list, is grey.
 *
 * Emitted as inline styles rather than Tailwind classes on purpose: the
 * colours come from settings at runtime, and Tailwind only scans source for
 * literal class names.
 */

import { splitServiceText } from "@/lib/salon-config";

export interface ServiceTone {
  /** The group's colour ("#rrggbb"), or "other" for grey. */
  family: string;
  /** Block fill: a light, solid tint so the text above it stays legible. */
  fill: string;
  /** Block edge, where most of the colour identity actually reads. */
  border: string;
}

export { DEFAULT_COLOURS, OTHER_COLOUR, parseColour, nextGroupColour } from "@/lib/colour";
import { OTHER_COLOUR, parseColour } from "@/lib/colour";

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(c: number[]): string {
  return `#${c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("")}`;
}

/** `hex` mixed toward `to` by `share` (0 keeps it, 1 is `to`). */
function mix(hex: string, to: [number, number, number], share: number): string {
  const c = rgb(hex);
  return toHex(c.map((x, i) => x + (to[i] - x) * share));
}

const WHITE: [number, number, number] = [255, 255, 255];
const BLACK: [number, number, number] = [0, 0, 0];

/**
 * `hex` at `share` over white, as a solid colour. The card the diary sits on
 * is white, so this is what an 18% alpha fill looks like, minus the
 * gridlines showing through it.
 */
export function solidTint(hex: string, share = 0.18): string {
  return mix(hex, WHITE, 1 - share);
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast of `hex` against white. */
export function contrastOnWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

/** `hex`, darkened until it clears 3:1 against white: a block's edge must show. */
export function visibleEdge(hex: string): string {
  let out = hex;
  for (let i = 0; i < 20 && contrastOnWhite(out) < 3; i++) out = mix(out, BLACK, 0.08);
  return out;
}

/** A group's colour, then lighter and darker steps of it for its other services. */
export function stepsOf(hex: string): string[] {
  return [hex, mix(hex, WHITE, 0.25), mix(hex, BLACK, 0.2), mix(hex, WHITE, 0.45)];
}

/**
 * A booking the receptionist took that this person has not opened yet, in
 * the diary and on its pop-up. Magenta, because no default colour and
 * nothing in the app's own palette uses it, so "new" never reads as a kind
 * of service. The chip's white text on the deep step clears 4.5:1.
 */
export const NEW_BOOKING = {
  fill: solidTint("#d63384"),
  border: "#d63384",
  chip: "#b02a6b",
} as const;

function tone(family: string, hex: string): ServiceTone {
  return { family, fill: solidTint(hex), border: `${visibleEdge(hex)}b3` };
}

const GREY: ServiceTone = tone("other", OTHER_COLOUR);

export interface ServiceLike {
  name: string;
  /** Its group's colour, "#rrggbb", if it has one. */
  colour?: string;
  /** Its group's name ("Facials"), to colour bookings under a name since changed. */
  treatment?: string;
}

/** Words too common in service names to say which service a booking was. */
const COMMON = new Set(
  "with and the for from full half mini express deluxe luxury standard basic short medium long new colour removal treatment treatments session".split(" ")
);

/** The distinctive words of a name: four letters or more, not common, singular. */
function keyWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length >= 4 && !COMMON.has(w))
    .map((w) => w.replace(/(sh|ch|x|z|ss)es$/, "$1").replace(/(?<!s)s$/, ""));
}

/** For each tone map, its services' and groups' words, for bookings under names since changed. */
const WORDS = new WeakMap<Map<string, ServiceTone>, Map<string, ServiceTone>>();

/**
 * Build the service -> colour map for one salon.
 *
 * Keyed on the lower-cased name, because an appointment stores the service as
 * text rather than a foreign key. Step order follows the configured service
 * list, so the mapping is stable across reloads.
 */
export function buildServiceTones(services: ServiceLike[]): Map<string, ServiceTone> {
  const seen = new Map<string, number>();
  const out = new Map<string, ServiceTone>();
  const words = new Map<string, ServiceTone>();
  for (const s of services) {
    const name = String(s?.name ?? "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (out.has(key)) continue;
    const colour = parseColour(s.colour);
    if (!colour) {
      out.set(key, GREY);
      continue;
    }
    const index = seen.get(colour) ?? 0;
    seen.set(colour, index + 1);
    const steps = stepsOf(colour);
    out.set(key, tone(colour, steps[index % steps.length]));
    // A word first seen in a group's name or a service's stands for its colour.
    for (const w of [...keyWords(s.treatment ?? ""), ...keyWords(name)]) if (!words.has(w)) words.set(w, tone(colour, colour));
  }
  WORDS.set(out, words);
  return out;
}

/** Tone for one appointment's service text, falling back to grey. */
export function toneFor(serviceText: string, tones: Map<string, ServiceTone>): ServiceTone {
  const text = String(serviceText ?? "").trim();
  const hit = tones.get(text.toLowerCase());
  if (hit) return hit;
  // An appointment covering several services is coloured by the longest of
  // them, which is the one `combineServices` puts first.
  const parts = splitServiceText(text);
  if (parts.length > 1) {
    const lead = tones.get(parts[0].toLowerCase());
    if (lead) return lead;
  }
  // A service since renamed or deleted still has bookings in the diary; grey
  // for all of them turned a diary grey at once after a new price list. So a
  // booking takes the colour of the group or service that shares its most
  // telling word ("Gel manicure" → a "Manicures" group), longest word first.
  const words = WORDS.get(tones);
  if (words) {
    for (const w of keyWords(parts[0] ?? text).sort((a, b) => b.length - a.length)) {
      const hit = words.get(w);
      if (hit) return hit;
    }
  }
  return GREY;
}

/** The diary's legend: the salon's groups that have a name, each with its colour, in price-list order. */
export function groupLegend(
  menu: { treatments: Array<{ name: string; colour?: string }> } | null | undefined
): Array<{ name: string; colour: string }> {
  return (menu?.treatments ?? [])
    .filter((t) => t.name.trim())
    .map((t) => ({ name: t.name.trim(), colour: parseColour(t.colour) ?? OTHER_COLOUR }));
}
