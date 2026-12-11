/**
 * A salon's price list as the salon thinks of it: its groups (Facials,
 * Waxing, Acrylic…), each with the treatments in it and their lengths and
 * prices, the finishes they come in (gel colour, French tip) and the extras
 * that can go on them (a removal, hot stones). Each group has a colour of the
 * salon's choosing, which its treatments wear in the diary
 * (service-colours.ts). Stored as `OrganizationSettings.menu`. (In the code a
 * group is a "treatment" and its treatments are its "kinds", the names they
 * had when the price list was nails only.)
 *
 * Everything that books reads the flat list instead (`services`, parsed by
 * parseServices): the phone, the chats, online booking, the diary, rebooking
 * and sales all work in service names, and an appointment stores its
 * services as text. So the menu is the source and the flat list is made from
 * it on every save (flattenMenu): one service per kind and finish, named the
 * way it is said ("Acrylic infill, French tip"), and one per extra, marked
 * as an extra so it is only ever booked on top of a treatment.
 *
 * A salon with no menu saved (one set up before menus, or whose list was
 * last written as a flat list) is shown one made from its services
 * (menuFromServices): each service a kind of its own, under the heading it was
 * made from, with the same names, so saving it changes nothing that books.
 */

import { nextGroupColour, parseColour } from "@/lib/colour";
import { parseServices, REBOOK_WEEKS_MAX, REBOOK_WEEKS_MIN, type SalonService } from "@/lib/salon-config";

/** What a group typed without a name is called (the screens name it in the reader's language first). */
export const UNNAMED_GROUP = "Services";

/** One kind of a treatment, with its own length and price: "Full set", "Infill". */
export interface MenuKind {
  /** In full, as it is booked: "Acrylic infill". */
  name: string;
  durationMinutes: number;
  /** From-price in pence for the first finish; null until the salon sets one. */
  priceMinor: number | null;
  rebookWeeks?: number;
  /** Another kind of the same treatment they are due for instead: a full set's infill. */
  rebookAs?: string;
  requiresPatchTest?: boolean;
  /**
   * What it includes, in the salon's words, for clients: opened under
   * "Details" on the salon's website and in booking. Up to DETAILS_MAX.
   */
  details?: string;
}

/** A finish the client picks one of. The first is what the price includes. */
interface MenuFinish {
  name: string;
  /** Added to the kind's price, in pence. Always 0 for the first. */
  priceMinor: number;
  /** Added to the kind's length. Always 0 for the first. */
  minutes: number;
}

export interface MenuTreatment {
  id: string;
  /** A heading: "Acrylic". The kinds carry the names that are booked. */
  name: string;
  /** Its diary colour, "#rrggbb", chosen by the salon (service-colours.ts); unset is grey. */
  colour?: string;
  kinds: MenuKind[];
  finishes: MenuFinish[];
  /** Ids of the extras that can go on it. */
  extras: string[];
}

/** Something added to a treatment, never booked alone: nail art, a removal. */
export interface MenuExtra {
  id: string;
  name: string;
  /** What it covers, for the desk and the bots: "Marble, chrome, charms". */
  note?: string;
  durationMinutes: number;
  priceMinor: number | null;
  /** Priced from a photo of the design: the price is a starting point. */
  photo?: boolean;
}

export interface SalonMenu {
  treatments: MenuTreatment[];
  extras: MenuExtra[];
}

const NAME_MAX = 80;
const NOTE_MAX = 160;
/** How long a treatment's details can be: a short paragraph. */
export const DETAILS_MAX = 300;
const ID_RE = /^[a-z0-9-]{1,40}$/;

const text = (v: unknown, max = NAME_MAX) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
const minutesOf = (v: unknown, min: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= 12 * 60 ? n : null;
};
const penceOf = (v: unknown) => {
  if (v === null || v === "" || v === undefined) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/**
 * A stored menu, checked as the booking code needs it: anything malformed is
 * dropped rather than thrown, as parseServices does. Null when there is no
 * menu at all, so the caller falls back to the flat list.
 */
export function parseMenu(raw: unknown): SalonMenu | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as SalonMenu).treatments)) return null;
  const r = raw as { treatments: unknown[]; extras?: unknown };

  const extras: MenuExtra[] = [];
  for (const e of Array.isArray(r.extras) ? r.extras : []) {
    if (!e || typeof e !== "object") continue;
    const x = e as Record<string, unknown>;
    const id = String(x.id ?? "");
    const name = text(x.name);
    const durationMinutes = minutesOf(x.durationMinutes, 0);
    if (!ID_RE.test(id) || !name || durationMinutes === null || extras.some((o) => o.id === id)) continue;
    const note = text(x.note, NOTE_MAX);
    extras.push({
      id,
      name,
      ...(note ? { note } : {}),
      durationMinutes,
      priceMinor: penceOf(x.priceMinor),
      ...(x.photo === true ? { photo: true } : {}),
    });
  }

  const treatments: MenuTreatment[] = [];
  for (const t of r.treatments) {
    if (!t || typeof t !== "object") continue;
    const x = t as Record<string, unknown>;
    const id = String(x.id ?? "");
    if (!ID_RE.test(id) || treatments.some((o) => o.id === id)) continue;

    const kinds: MenuKind[] = [];
    for (const k of Array.isArray(x.kinds) ? x.kinds : []) {
      if (!k || typeof k !== "object") continue;
      const y = k as Record<string, unknown>;
      const kname = text(y.name);
      const durationMinutes = minutesOf(y.durationMinutes, 1);
      if (!kname || durationMinutes === null || kinds.some((o) => o.name.toLowerCase() === kname.toLowerCase())) continue;
      const weeks = Number(y.rebookWeeks);
      const rebookWeeks = Number.isInteger(weeks) && weeks >= REBOOK_WEEKS_MIN && weeks <= REBOOK_WEEKS_MAX ? weeks : undefined;
      const rebookAs = rebookWeeks ? text(y.rebookAs) : "";
      const details = text(y.details, DETAILS_MAX);
      kinds.push({
        name: kname,
        durationMinutes,
        priceMinor: penceOf(y.priceMinor),
        ...(rebookWeeks ? { rebookWeeks } : {}),
        ...(rebookAs ? { rebookAs } : {}),
        ...(y.requiresPatchTest === true ? { requiresPatchTest: true } : {}),
        ...(details ? { details } : {}),
      });
    }
    // A group with treatments but no name is named, not dropped with them:
    // its treatments were typed, and losing them without a word is worse.
    const name = text(x.name) || (kinds.length ? UNNAMED_GROUP : "");
    if (!name) continue;

    // A rebook pointing at a kind since removed points at nothing.
    for (const k of kinds) {
      if (k.rebookAs && !kinds.some((o) => o.name.toLowerCase() === k.rebookAs!.toLowerCase())) delete k.rebookAs;
    }

    const finishes: MenuFinish[] = [];
    for (const f of Array.isArray(x.finishes) ? x.finishes : []) {
      if (!f || typeof f !== "object") continue;
      const y = f as Record<string, unknown>;
      const fname = text(y.name);
      if (!fname || finishes.some((o) => o.name.toLowerCase() === fname.toLowerCase())) continue;
      const first = finishes.length === 0;
      finishes.push({
        name: fname,
        priceMinor: first ? 0 : (penceOf(y.priceMinor) ?? 0),
        minutes: first ? 0 : (minutesOf(y.minutes, 0) ?? 0),
      });
    }

    // Stored as `group` (a name) before colours were picked freely.
    const colour = parseColour(x.colour ?? x.group);
    const on = Array.isArray(x.extras) ? x.extras.map(String) : [];
    treatments.push({
      id,
      name,
      ...(colour ? { colour } : {}),
      kinds,
      finishes,
      extras: extras.filter((e) => on.includes(e.id)).map((e) => e.id),
    });
  }

  return { treatments: withColours(treatments), extras };
}

/**
 * Every group with a colour: one that never had one (added before colours
 * were stored) takes the next default that no group, before or after it, has.
 */
function withColours(treatments: MenuTreatment[]): MenuTreatment[] {
  const taken = treatments.map((t) => t.colour);
  return treatments.map((t) => {
    if (t.colour) return t;
    const colour = nextGroupColour(taken);
    taken.push(colour);
    return { ...t, colour };
  });
}

/**
 * A finish as it reads after a comma: "Acrylic infill, gel colour". Its first
 * letter is lowered unless it starts a name or an abbreviation ("French tip",
 * "BIAB", "OPI").
 */
function finishWords(name: string): string {
  const first = name.split(" ")[0];
  if (first.length > 1 && first === first.toUpperCase()) return name;
  if (/^(French|Japanese|Russian)\b/.test(name)) return name;
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/** The name a kind is booked under in a finish: "Acrylic infill, French tip". */
export function bookedName(kind: Pick<MenuKind, "name">, finish?: Pick<MenuFinish, "name"> | null): string {
  return finish ? `${kind.name}, ${finishWords(finish.name)}` : kind.name;
}

/** Where a booked name comes from on the menu. */
export type MenuPlace =
  | { type: "treatment"; treatmentId: string; kind: number; finish: number }
  | { type: "extra"; extraId: string };

/**
 * The flat list everything books from, and where on the menu each came from.
 * A name made twice (two treatments with the same kind and finish) is kept
 * once, as parseServices would.
 */
export function flattenMenuWithPlaces(menu: SalonMenu): { services: SalonService[]; places: Map<string, MenuPlace> } {
  const services: SalonService[] = [];
  const places = new Map<string, MenuPlace>();
  const add = (s: SalonService, place: MenuPlace) => {
    const key = s.name.toLowerCase();
    if (places.has(key)) return;
    places.set(key, place);
    services.push(s);
  };

  for (const t of menu.treatments) {
    const finishes: (MenuFinish | null)[] = t.finishes.length ? t.finishes : [null];
    t.kinds.forEach((k, ki) => {
      finishes.forEach((f, fi) => {
        const rebookKind = k.rebookAs ? t.kinds.find((o) => o.name.toLowerCase() === k.rebookAs!.toLowerCase()) : undefined;
        add(
          {
            name: bookedName(k, f),
            durationMinutes: k.durationMinutes + (f?.minutes ?? 0),
            requiresPatchTest: Boolean(k.requiresPatchTest),
            priceMinor: k.priceMinor === null ? null : k.priceMinor + (f?.priceMinor ?? 0),
            ...(k.rebookWeeks ? { rebookWeeks: k.rebookWeeks } : {}),
            ...(k.rebookWeeks && rebookKind ? { rebookAs: bookedName(rebookKind, f) } : {}),
            ...(t.colour ? { colour: t.colour } : {}),
            ...(k.details ? { details: k.details } : {}),
            treatment: t.name,
          },
          { type: "treatment", treatmentId: t.id, kind: ki, finish: f ? fi : -1 }
        );
      });
    });
  }

  for (const e of menu.extras) {
    add(
      {
        name: e.name,
        durationMinutes: Math.max(e.durationMinutes, 1),
        requiresPatchTest: false,
        priceMinor: e.priceMinor,
        extra: true,
        ...(e.photo ? { photoQuote: true } : {}),
      },
      { type: "extra", extraId: e.id }
    );
  }

  return { services: parseServices(services), places };
}

/** The flat list everything books from: see the header. */
export function flattenMenu(menu: SalonMenu): SalonService[] {
  return flattenMenuWithPlaces(menu).services;
}

/**
 * A menu made from a flat list (see the header): every service a kind of its
 * own under the heading it was made from (or "Treatments"), no finishes, so
 * flattening it gives back the same names, lengths and prices. Services
 * marked as extras stay extras.
 */
export function menuFromServices(services: SalonService[]): SalonMenu {
  const extras: MenuExtra[] = [];
  const groups = new Map<string, { kinds: MenuKind[]; colour?: string }>();
  for (const s of services) {
    if (s.extra) {
      extras.push({
        id: uniqueId(slug(s.name) || "extra", extras.map((e) => e.id)),
        name: s.name,
        durationMinutes: s.durationMinutes,
        priceMinor: s.priceMinor,
        ...(s.photoQuote ? { photo: true } : {}),
      });
      continue;
    }
    const heading = s.treatment?.trim() || "Treatments";
    const g = groups.get(heading) ?? { kinds: [], ...(s.colour ? { colour: s.colour } : {}) };
    g.kinds.push({
      name: s.name,
      durationMinutes: s.durationMinutes,
      priceMinor: s.priceMinor,
      ...(s.rebookWeeks ? { rebookWeeks: s.rebookWeeks } : {}),
      ...(s.rebookWeeks && s.rebookAs ? { rebookAs: s.rebookAs } : {}),
      ...(s.requiresPatchTest ? { requiresPatchTest: true } : {}),
      ...(s.details ? { details: s.details } : {}),
    });
    groups.set(heading, g);
  }

  const treatments: MenuTreatment[] = [];
  for (const [name, g] of groups) {
    // A rebook into another group's service cannot be said within one group.
    for (const k of g.kinds) if (k.rebookAs && !g.kinds.some((o) => o.name === k.rebookAs)) delete k.rebookAs;
    treatments.push({
      id: uniqueId(name, treatments.map((t) => t.id)),
      name,
      ...(g.colour ? { colour: g.colour } : {}),
      kinds: g.kinds,
      finishes: [],
      extras: [],
    });
  }
  return { treatments: withColours(treatments), extras };
}

/** The salon's menu: the one it saved, else one made from its services. */
export function menuOf(settings: { menu?: unknown; services?: unknown } | null | undefined): SalonMenu {
  return parseMenu(settings?.menu) ?? menuFromServices(parseServices(settings?.services));
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);
}

/** `base`, or `base-2`, `base-3`… whichever is not taken. */
export function uniqueId(base: string, taken: string[]): string {
  const b = slug(base) || "item";
  if (!taken.includes(b)) return b;
  for (let n = 2; ; n++) if (!taken.includes(`${b}-${n}`)) return `${b}-${n}`;
}

/**
 * Names the menu would book under more than once: two treatments making
 * "Infill, colour". Only the first would be bookable, so the editor says so.
 */
export function clashingNames(menu: SalonMenu): string[] {
  const seen = new Map<string, number>();
  const all = [
    // A row or finish not named yet books nothing: ", gel" is no name.
    ...menu.treatments.flatMap((t) => {
      const finishes = t.finishes.filter((f) => f.name.trim());
      return t.kinds
        .filter((k) => k.name.trim())
        .flatMap((k) => (finishes.length ? finishes : [null]).map((f) => bookedName(k, f)));
    }),
    ...menu.extras.map((e) => e.name),
  ];
  // Compared as the server keeps them (trimmed, single spaces, any case), and
  // blank ones left out: a row not filled in yet is dropped, not a clash.
  const key = (n: string) => n.trim().replace(/\s+/g, " ").toLowerCase();
  const named = all.filter((n) => key(n));
  for (const n of named) seen.set(key(n), (seen.get(key(n)) ?? 0) + 1);
  return named.filter((n, i) => seen.get(key(n))! > 1 && named.findIndex((o) => key(o) === key(n)) === i).map((n) => n.trim());
}

/**
 * The clashes among plain services alone (groups without finishes, no
 * extras): the ones a list showing only those rows can mark and fix.
 */
export function plainClashes(menu: SalonMenu): string[] {
  return clashingNames({ ...menu, treatments: menu.treatments.filter((t) => !t.finishes.length), extras: [] });
}

/**
 * Services read from a photo of a price list (price-import.ts), added to the
 * menu: a name the menu already books as a plain service takes the new
 * length and price; anything else becomes a service of its own under the
 * heading it was under on the price list (Facials), a group made for it with
 * the next colour if there is none.
 */
export function addServicesToMenu(menu: SalonMenu, services: SalonService[]): SalonMenu {
  const next = structuredClone(menu);
  const { places } = flattenMenuWithPlaces(next);
  for (const s of services) {
    const place = places.get(s.name.toLowerCase());
    if (place?.type === "treatment" && place.finish === -1) {
      const k = next.treatments.find((t) => t.id === place.treatmentId)!.kinds[place.kind];
      k.durationMinutes = s.durationMinutes;
      if (s.priceMinor !== null) k.priceMinor = s.priceMinor;
      continue;
    }
    if (place) continue;
    const heading = s.treatment?.trim() || "Other";
    let g = next.treatments.find((x) => x.name.trim().toLowerCase() === heading.toLowerCase() && x.finishes.length === 0);
    if (!g) {
      g = {
        id: uniqueId(slug(heading) || "group", next.treatments.map((x) => x.id)),
        name: heading,
        colour: nextGroupColour(next.treatments.map((x) => x.colour)),
        kinds: [],
        finishes: [],
        extras: [],
      };
      next.treatments.push(g);
    }
    g.kinds.push({
      name: s.name,
      durationMinutes: s.durationMinutes,
      priceMinor: s.priceMinor,
      ...(s.requiresPatchTest ? { requiresPatchTest: true } : {}),
    });
    places.set(s.name.toLowerCase(), { type: "treatment", treatmentId: g.id, kind: g.kinds.length - 1, finish: -1 });
  }
  return next;
}
