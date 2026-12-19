/**
 * What the public booking pages may know about a salon, and the rules for the
 * settings that shape them.
 *
 * Plain code, no database: the site, the booking flow, the API and Settings
 * all build from the same functions, so the site can never offer a service
 * the API would refuse, and nothing private (stylists' emails, phone numbers,
 * calendar ids, keys) is ever handed to a browser.
 */

import { staffWordsOf } from "@/lib/staff-word";
import type { BusinessHours } from "@/lib/business-hours";
import {
  isBookable,
  stylistsForService,
  type SalonService,
  type Stylist,
} from "@/lib/salon-config";

/** How far ahead clients can book online, in days: a day to a year. */
const ONLINE_DAYS_AHEAD_MIN = 1;
const ONLINE_DAYS_AHEAD_MAX = 365;
const ONLINE_DAYS_AHEAD_DEFAULT = 56;

export const SITE_HEADLINE_MAX = 120;
export const SITE_ABOUT_MAX = 600;
export const SITE_ADDRESS_MAX = 200;

/** The brand colour when the salon has not chosen one. */
export const DEFAULT_BRAND_COLOR = "#9d3b5e";

export interface PublicService {
  name: string;
  durationMinutes: number;
  /** List price in pence, or null when the salon has set none. */
  priceMinor: number | null;
  /** New clients need a skin test 48 hours before (colour). */
  requiresPatchTest: boolean;
  /** Who can do it, when clients may choose; empty otherwise. */
  stylists: string[];
  /** The menu treatment it is under ("Acrylic"), to head the list with. */
  treatment?: string;
  /** What it includes, in the salon's words: opened under "Details". */
  details?: string;
  /**
   * Who can do it, as numbers that stand for people and say nothing about
   * them: enough for the page to tell which treatments one person can do
   * together in one visit, even where clients don't see who works there.
   */
  doers: number[];
}

interface PublicStylist {
  name: string;
  role: string | null;
}

/** One of the salon's own photos, as stored (src/lib/photos): every size, for srcset. */
export interface PublicPhoto {
  src: string;
  srcSet: string;
  width: number;
  height: number;
  /** The owner's description, if they gave one. */
  alt: string | null;
}

/** Someone on the team as the page shows them: whether or not clients can pick them. */
export interface PublicTeamMember {
  name: string;
  role: string | null;
  bio: string | null;
  photo: PublicPhoto | null;
}

/** What the page needs of the salon's photos (salonPhotos in src/lib/photos). */
export interface SalonPhotosInput {
  cover: PublicPhoto | null;
  work: Array<PublicPhoto & { serviceGroup: string | null }>;
  /** By technician id. */
  team: Record<string, PublicPhoto>;
}

export interface PublicSalon {
  slug: string;
  name: string;
  headline: string | null;
  about: string | null;
  address: string | null;
  phone: string | null;
  brandColor: string;
  timeZone: string;
  hours: BusinessHours;
  /** Whether a client may pick who they see, or only "anyone". */
  stylistChoice: boolean;
  maxDaysAhead: number;
  services: PublicService[];
  /** Empty when clients may not choose. */
  stylists: PublicStylist[];
  /** Everyone clients may see, with their photo and bio, whether or not they can be picked. */
  team: PublicTeamMember[];
  /** The salon's cover photo, if it has one. */
  cover: PublicPhoto | null;
  /** Its gallery, in order. `group` is a menu group the photo is tagged with, if that group is on the page. */
  work: Array<PublicPhoto & { group: string | null }>;
  /** What the salon calls one of its team, and more than one: "therapist", "therapists". */
  staff: { one: string; many: string };
}

/** "#RRGGBB" lower-cased, or null for anything else. */
export function parseBrandColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(v) ? v : null;
}

export function parseDaysAhead(raw: unknown): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return ONLINE_DAYS_AHEAD_DEFAULT;
  return Math.min(ONLINE_DAYS_AHEAD_MAX, Math.max(ONLINE_DAYS_AHEAD_MIN, Math.round(n)));
}

/** Trimmed text up to `max` characters; null when blank or not text. */
export function parseSiteText(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.replace(/\r\n/g, "\n").trim().slice(0, max);
  return v ? v : null;
}

/** Service names, trimmed, without blanks or repeats. */
export function parseHiddenServices(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const name = v.trim().slice(0, 200);
    if (name && !out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

/** Whether `service` is hidden from online booking. Names compare ignoring case. */
export function isHiddenOnline(service: string, hidden: string[]): boolean {
  const s = service.trim().toLowerCase();
  return hidden.some((h) => h.trim().toLowerCase() === s);
}

/**
 * The services clients can book online: not hidden, and somebody bookable
 * does them. A service nobody can be booked for would only ever show "no
 * times", so it is left off rather than offered.
 */
export function onlineServices(
  services: SalonService[],
  stylists: Stylist[],
  hidden: string[]
): SalonService[] {
  return services.filter(
    // An extra (nail art, a removal) goes on top of a treatment, never alone.
    (s) => !s.extra && s.bookableOnline !== false && !isHiddenOnline(s.name, hidden) && stylistsForService(s, stylists).length > 0
  );
}

/** The salon as the public pages see it. */
export function buildPublicSalon(input: {
  slug: string;
  name: string;
  headline?: string | null;
  about?: string | null;
  address?: string | null;
  phone?: string | null;
  brandColor?: string | null;
  timeZone: string;
  hours: BusinessHours;
  services: SalonService[];
  stylists: Stylist[];
  hiddenServices: string[];
  stylistChoice: boolean;
  maxDaysAhead: number;
  /** The salon's own word for its team, if set. */
  staffWord?: string | null;
  /** Its website photos; none when it has none or they could not be read. */
  photos?: SalonPhotosInput | null;
}): PublicSalon {
  const bookable = input.stylists.filter(isBookable);
  const services = onlineServices(input.services, bookable, input.hiddenServices);
  const choice = input.stylistChoice && bookable.length > 1;
  // Only people who do something that can be booked online.
  const onPage = bookable.filter((p) => services.some((s) => stylistsForService(s, [p]).length > 0));
  const photo = (p: PublicPhoto): PublicPhoto => ({ src: p.src, srcSet: p.srcSet, width: p.width, height: p.height, alt: p.alt ?? null });
  const groups = new Set(services.map((s) => s.treatment?.trim().toLowerCase()).filter(Boolean));

  return {
    staff: staffWordsOf(input.staffWord),
    slug: input.slug,
    name: input.name,
    headline: input.headline ?? null,
    about: input.about ?? null,
    address: input.address ?? null,
    phone: input.phone ?? null,
    brandColor: parseBrandColor(input.brandColor) ?? DEFAULT_BRAND_COLOR,
    timeZone: input.timeZone,
    hours: input.hours,
    stylistChoice: choice,
    maxDaysAhead: parseDaysAhead(input.maxDaysAhead),
    services: services.map((s) => ({
      name: s.name,
      durationMinutes: s.durationMinutes,
      priceMinor: s.priceMinor,
      requiresPatchTest: s.requiresPatchTest,
      stylists: choice ? stylistsForService(s, bookable).map((p) => p.name) : [],
      ...(s.treatment ? { treatment: s.treatment } : {}),
      ...(s.details ? { details: s.details } : {}),
      doers: bookable.flatMap((p, i) => (stylistsForService(s, [p]).length > 0 ? [i] : [])),
    })),
    stylists: choice ? onPage.map((p) => ({ name: p.name, role: p.role?.trim() || null })) : [],
    // Everyone who can be booked online, and anyone else the owner has
    // given a photo or a bio (an owner who doesn't do treatments herself).
    team: input.stylists
      .map((p) => {
        const face = p.id ? input.photos?.team[p.id] : undefined;
        const member = { name: p.name, role: p.role?.trim() || null, bio: p.bio?.trim() || null, photo: face ? photo(face) : null };
        return onPage.includes(p) || member.photo || member.bio ? member : null;
      })
      .filter((m): m is PublicTeamMember => m !== null),
    cover: input.photos?.cover ? photo(input.photos.cover) : null,
    work: (input.photos?.work ?? []).map((w) => {
      // A tag naming a group no longer on the page (renamed, hidden) links nowhere.
      const tag = w.serviceGroup?.trim();
      const group = tag && groups.has(tag.toLowerCase()) ? services.find((s) => s.treatment?.trim().toLowerCase() === tag.toLowerCase())!.treatment!.trim() : null;
      return { ...photo(w), group };
    }),
  };
}

/** The most treatments one online booking can hold, done one after another by one person. */
export const MAX_PER_VISIT = 4;

/** Whether one person can do all of these, one after another. */
export function canDoTogether(services: Pick<PublicService, "doers">[]): boolean {
  if (services.length === 0) return false;
  return services[0].doers.some((d) => services.every((s) => s.doers.includes(d)));
}

type Picked =
  | {
      ok: true;
      services: PublicService[];
      /** As the diary takes it: "Gel manicure + Gel pedicure" (src/lib/salon-config.ts, combineServices). */
      name: string;
      requiresPatchTest: boolean;
      /** Who clients may pick for all of them; empty when they can't pick. */
      stylists: string[];
    }
  | { ok: false; code: "service" | "together"; error: string };

/**
 * The treatments a client chose for one visit: one name, or a list of up to
 * MAX_PER_VISIT, each on the public list, none twice, and one person able to
 * do them all.
 */
export function pickPublicServices(salon: PublicSalon, raw: unknown): Picked {
  const names = (Array.isArray(raw) ? raw : [raw]).filter((n): n is string => typeof n === "string" && n.trim() !== "");
  if (names.length === 0 || names.length > MAX_PER_VISIT) {
    return { ok: false, code: "service", error: "That service cannot be booked online." };
  }
  const services: PublicService[] = [];
  for (const n of names) {
    const found = findPublicService(salon, n);
    if (!found) return { ok: false, code: "service", error: "That service cannot be booked online." };
    if (!services.includes(found)) services.push(found);
  }
  if (!canDoTogether(services)) {
    return { ok: false, code: "together", error: "Nobody here does all of those in one visit. Please book them separately." };
  }
  return {
    ok: true,
    services,
    name: services.map((x) => x.name).join(" + "),
    requiresPatchTest: services.some((x) => x.requiresPatchTest),
    stylists: services[0].stylists.filter((p) => services.every((x) => x.stylists.includes(p))),
  };
}

/** A service on the public list, matched by name ignoring case. */
export function findPublicService(salon: PublicSalon, name: unknown): PublicService | null {
  if (typeof name !== "string") return null;
  const n = name.trim().toLowerCase();
  return salon.services.find((s) => s.name.toLowerCase() === n) ?? null;
}
