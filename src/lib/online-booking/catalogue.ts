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
import { siteModeOf, type SiteMode } from "@/lib/catalogue";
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
  /** The category it is under ("Hair"), to head the list with. */
  category?: string;
  /** What it includes, in the salon's words: opened under "Details". */
  description?: string;
  /**
   * Who can do it, as numbers that stand for people and say nothing about
   * them: enough for the page to tell which treatments one person can do
   * together in one visit, even where clients don't see who works there.
   */
  doers: number[];
  /**
   * How the price list offers it (Settings › Services): "book" online,
   * "enquire" (a short form that becomes a callback), or "none" (listed
   * with its price, booked by calling).
   */
  mode: SiteMode;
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
  profile?: PublicPhoto | null;
  work: Array<PublicPhoto & { serviceGroup: string | null }>;
  /** By technician id. */
  team: Record<string, PublicPhoto>;
}

/** A review as the page shows it (src/lib/reviews.ts). */
export interface PublicReview {
  id: string;
  rating: number;
  text: string;
  /** First name and initial: "Sarah K." */
  name: string;
  /** ISO time it was left. */
  at: string;
  /** The visit it was matched to, or null. */
  visit: { service: string | null; with: string | null } | null;
  reply: string | null;
}

/** The rating shows by the salon's name from this many reviews. */
export const RATING_FROM = 3;

export interface PublicReviews {
  count: number;
  /** To one decimal; null with no reviews. */
  average: number | null;
  /** The newest first. */
  latest: PublicReview[];
}

export interface PublicSalon {
  slug: string;
  name: string;
  about: string | null;
  address: string | null;
  phone: string | null;
  brandColor: string;
  timeZone: string;
  hours: BusinessHours;
  /** Whether a client may pick who they see, or only "anyone". */
  stylistChoice: boolean;
  maxDaysAhead: number;
  /** What can be booked online: the booking flow's list. */
  services: PublicService[];
  /**
   * The whole price list, in the salon's order: what can be booked, what can
   * be enquired about, and what is only listed (mode on each).
   */
  menu: PublicService[];
  /** Empty when clients may not choose. */
  stylists: PublicStylist[];
  /** Everyone clients may see, with their photo and bio, whether or not they can be picked. */
  team: PublicTeamMember[];
  /** The salon's banner, if it has one. */
  cover: PublicPhoto | null;
  /** Its profile picture (square), if it has one. */
  profile: PublicPhoto | null;
  /** Its reviews (src/lib/reviews.ts); none when not loaded. */
  reviews: PublicReviews;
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

/**
 * The services clients can book online: bookable online, and somebody bookable
 * does them. A service nobody can be booked for would only ever show "no
 * times", so it is left off rather than offered.
 */
export function onlineServices(
  services: SalonService[],
  stylists: Stylist[]
): SalonService[] {
  return services.filter((s) => s.bookableOnline !== false && stylistsForService(s, stylists).length > 0);
}

/** The salon as the public pages see it. */
export function buildPublicSalon(input: {
  slug: string;
  name: string;
  about?: string | null;
  address?: string | null;
  phone?: string | null;
  brandColor?: string | null;
  timeZone: string;
  hours: BusinessHours;
  services: SalonService[];
  stylists: Stylist[];
  stylistChoice: boolean;
  maxDaysAhead: number;
  /** The salon's own word for its team, if set. */
  staffWord?: string | null;
  /** Its website photos; none when it has none or they could not be read. */
  photos?: SalonPhotosInput | null;
  reviews?: PublicReviews | null;
}): PublicSalon {
  const bookable = input.stylists.filter(isBookable);
  const services = onlineServices(input.services, bookable);
  const choice = input.stylistChoice && bookable.length > 1;
  // Only people who do something that can be booked online.
  const onPage = bookable.filter((p) => services.some((s) => stylistsForService(s, [p]).length > 0));
  const photo = (p: PublicPhoto): PublicPhoto => ({ src: p.src, srcSet: p.srcSet, width: p.width, height: p.height, alt: p.alt ?? null });
  // On the price list: what can be booked, and what is enquired about or only
  // listed. Bookable online but nobody can be booked for it: left off.
  const listed = input.services.filter((s) => services.includes(s) || siteModeOf(s) !== "book");
  const groups = new Set(listed.map((s) => s.category?.trim().toLowerCase()).filter(Boolean));
  const publicService = (s: SalonService, mode: SiteMode): PublicService => ({
    name: s.name,
    durationMinutes: s.durationMinutes,
    priceMinor: s.priceMinor,
    requiresPatchTest: s.requiresPatchTest,
    stylists: choice && mode === "book" ? stylistsForService(s, bookable).map((p) => p.name) : [],
    ...(s.category ? { category: s.category } : {}),
    ...(s.description ? { description: s.description } : {}),
    doers: mode === "book" ? bookable.flatMap((p, i) => (stylistsForService(s, [p]).length > 0 ? [i] : [])) : [],
    mode,
  });

  return {
    staff: staffWordsOf(input.staffWord),
    slug: input.slug,
    name: input.name,
    about: input.about ?? null,
    address: input.address ?? null,
    phone: input.phone ?? null,
    brandColor: parseBrandColor(input.brandColor) ?? DEFAULT_BRAND_COLOR,
    timeZone: input.timeZone,
    hours: input.hours,
    stylistChoice: choice,
    maxDaysAhead: parseDaysAhead(input.maxDaysAhead),
    services: services.map((s) => publicService(s, "book")),
    menu: listed.map((s) => publicService(s, services.includes(s) ? "book" : siteModeOf(s))),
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
    profile: input.photos?.profile ? photo(input.photos.profile) : null,
    reviews: input.reviews ?? { count: 0, average: null, latest: [] },
    work: (input.photos?.work ?? []).map((w) => {
      // A tag naming a group no longer on the page (renamed, hidden) links nowhere.
      const tag = w.serviceGroup?.trim();
      const group = tag && groups.has(tag.toLowerCase()) ? listed.find((s) => s.category?.trim().toLowerCase() === tag.toLowerCase())!.category!.trim() : null;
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
