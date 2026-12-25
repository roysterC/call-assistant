/**
 * Salon services and stylists, parsed from `OrganizationSettings`.
 *
 * Stored as JSON rather than tables. One salon does not justify relational
 * integrity plus two CRUD screens, and `teamMembers` already establishes this
 * pattern in the settings UI. These become real tables the day we support
 * several salons with overlapping service catalogues.
 *
 * Service duration is the load-bearing field: it decides how much of a
 * stylist's day to block. Booking a three-hour balayage into a 45-minute gap
 * is the failure mode that matters, so duration comes from here and never
 * from the language model.
 */

import { parseColour } from "@/lib/colour";
import { formatMoneyShort } from "@/lib/money";

export interface SalonService {
  /**
   * Its permanent id (the Service row, src/lib/services.ts). Missing only on
   * a list read from the settings of a salon whose services are not in the
   * tables yet, or one being typed in an editor.
   */
  id?: string;
  /** Its category's id (ServiceCategory); null or missing for none. */
  categoryId?: string | null;
  name: string;
  durationMinutes: number;
  /** Colour work needs a skin test 48h ahead for clients we have not seen. */
  requiresPatchTest: boolean;
  /**
   * List price in pence, or null when the salon has not set one.
   *
   * A guide rather than a fixed figure: hair pricing moves with length and
   * thickness, which is why the agent is told not to quote. The desk records
   * what was actually taken on the appointment; this is what it starts from.
   */
  priceMinor: number | null;
  /**
   * Weeks after a visit for this that the client is due again, for the
   * rebooking text (src/lib/rebook.ts): 3 for an infill, 6 for a cut. Unset:
   * no rebooking text for it.
   */
  rebookWeeks?: number;
  /** What they are due for instead, when not this again: a new set's infill. */
  rebookAs?: string;
  /** Its category's diary colour, "#rrggbb" (service-colours.ts). Unset: grey. */
  colour?: string;
  /** What it is and what it includes, for clients: "Details" on the website. */
  description?: string;
  /** Its category's name ("Hair"), for grouping lists. Unset: none. */
  category?: string;
  /** False when clients cannot book it online. Missing: they can. */
  bookableOnline?: boolean;
  /** Not bookable online, but on the website with Enquire (a callback). */
  enquireOnline?: boolean;
  /** Its deposit (src/lib/deposits/rules.ts). Missing: the salon's rule. */
  depositRule?: string;
  /** Its own deposit in pence, when depositRule is "fixed". */
  depositFixedMinor?: number;
}

/** The weeks a rebooking text can be set to: a fortnight to six months. */
export const REBOOK_WEEKS_MIN = 1;
export const REBOOK_WEEKS_MAX = 26;

export interface Stylist {
  /**
   * Her permanent id (the Technician row, src/lib/technicians.ts). What her
   * bookings, blocked time and callbacks point at. Missing only on an entry
   * not yet saved through the settings API or the post-deploy backfill.
   */
  id?: string;
  name: string;
  email?: string;
  phone?: string;
  role?: string;
  /** Google Calendar id. Only needed when the salon's diary is Google. */
  googleCalendarId?: string;
  /**
   * Whether the stylist can be booked into at all. Set from the salon's diary
   * mode when the config is read (getSalonConfig): everyone on our own diary,
   * only stylists with a calendar on Google's. Unset means the Google rule,
   * which is what every stylist parsed without a diary mode gets.
   */
  bookable?: boolean;
  /**
   * The owner's switch: false for someone on the team who is not booked into
   * (a receptionist). Missing means she takes bookings.
   */
  takesBookings?: boolean;
  /**
   * The login she signs in with (a User id), null for none. Missing on a
   * list from before logins were linked: whatever is on her record stays.
   */
  userId?: string | null;
  /**
   * What they can open in Kikai: "owner" (everything) or "staff". Missing on
   * a list that does not say: theirs is left as it is.
   */
  access?: "owner" | "staff";
  /**
   * A line or two about her on the salon's website (Settings › Team), up to
   * BIO_MAX. Missing on a list that does not carry bios: hers is kept.
   */
  bio?: string;
  /** 0 = Sunday ... 6 = Saturday. Empty means "any day the salon is open". */
  workingDays: number[];
  /**
   * Her own start and finish on each day she works, by weekday ("0" Sunday
   * ... "6" Saturday), when they differ from the salon's. Missing: the
   * salon's hours. When set, its days are her working days, and she is
   * booked only where her hours and the salon's overlap (ownWindow).
   */
  ownHours?: OwnHours;
  /**
   * Service names this stylist performs. Empty means "all services", unless
   * doesAllServices says otherwise (use doesEverything to ask).
   */
  services: string[];
  /**
   * Whether she does every service, new ones included. Missing on a team
   * whose salon's services are not in the tables yet: then an empty
   * `services` means everything, as it always did.
   */
  doesAllServices?: boolean;
  /** The services she does, by id, when she does not do them all. */
  serviceIds?: string[];
}

/** Whether a stylist does every service on the list. */
export function doesEverything(stylist: Pick<Stylist, "services" | "doesAllServices">): boolean {
  return stylist.doesAllServices ?? stylist.services.length === 0;
}

/** Whether a stylist does this one service: by id where both have one, else by name. */
function doesOne(stylist: Stylist, service: Pick<SalonService, "id" | "name">): boolean {
  if (doesEverything(stylist)) return true;
  if (stylist.serviceIds && service.id) return stylist.serviceIds.includes(service.id);
  return stylist.services.some((name) => normalise(name) === normalise(service.name));
}


// -------------------------------------------------------------------------
// Parsing
// -------------------------------------------------------------------------

/**
 * Both parsers drop malformed entries rather than throwing. A single bad row
 * in settings must not take the phone line down; a missing service simply
 * cannot be booked, which the agent handles by taking a message.
 */
export function parseServices(raw: unknown): SalonService[] {
  if (!Array.isArray(raw)) return [];
  const out: SalonService[] = [];
  const seen = new Set<string>();

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;

    const name = String(e.name ?? "").trim();
    if (!name) continue;

    const key = name.toLowerCase();
    if (seen.has(key)) continue;

    const durationMinutes = Number(e.durationMinutes);
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) continue;
    // A single appointment longer than a working day is a data-entry error.
    if (durationMinutes > 12 * 60) continue;

    // A service may still carry the tidy-up minutes it was saved with. There
    // is no tidy-up any more: a booking blocks exactly its service's time, so
    // they are left behind here, and dropped from settings at the next save.

    // Null and zero are different facts: "not priced yet" must not total as
    // a free service, so only a real number becomes a price.
    // Number(null) is 0, so null and "" are caught before the conversion
    // rather than coming out as a free service.
    const priceRaw =
      e.priceMinor === null || e.priceMinor === "" ? NaN : Number(e.priceMinor);
    const priceMinor =
      Number.isFinite(priceRaw) && priceRaw >= 0 ? Math.round(priceRaw) : null;

    // Kept only when set, so a service without them reads as before.
    const weeks = Number(e.rebookWeeks);
    const rebookWeeks =
      Number.isInteger(weeks) && weeks >= REBOOK_WEEKS_MIN && weeks <= REBOOK_WEEKS_MAX ? weeks : undefined;
    const rebookAs = typeof e.rebookAs === "string" && e.rebookAs.trim() ? e.rebookAs.trim().slice(0, 120) : undefined;
    // Its group's diary colour (service-colours.ts); stored as `group`, a name, before colours were picked freely.
    const colour = parseColour(e.colour ?? e.group) ?? undefined;
    // Stored as `treatment` and `details` before services had categories.
    const rawCategory = e.category ?? e.treatment;
    const category = typeof rawCategory === "string" && rawCategory.trim() ? rawCategory.trim().slice(0, 80) : undefined;
    const rawDescription = e.description ?? e.details;
    const description = typeof rawDescription === "string" ? rawDescription.trim().replace(/\s+/g, " ").slice(0, 300) : "";

    seen.add(key);
    out.push({
      name,
      durationMinutes: Math.round(durationMinutes),
      requiresPatchTest: Boolean(e.requiresPatchTest),
      priceMinor,
      ...(rebookWeeks ? { rebookWeeks } : {}),
      ...(rebookWeeks && rebookAs ? { rebookAs } : {}),
      ...(colour ? { colour } : {}),
      ...(category ? { category } : {}),
      ...(description ? { description } : {}),
    });
  }

  return out;
}

/** How long a team member's bio on the salon's website can be. */
export const BIO_MAX = 140;

/** A team member's own hours: a start and finish ("HH:MM") by weekday ("0"-"6"). */
export type OwnHours = Partial<Record<string, { open: string; close: string }>>;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Own hours as saved, or undefined for "the salon's hours": only real
 * weekdays, real times, and a finish after the start. Nothing left (or
 * nothing sent) is the salon's hours, never "works no days".
 */
export function parseOwnHours(raw: unknown): OwnHours | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: OwnHours = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = Number(k);
    if (!Number.isInteger(d) || d < 0 || d > 6 || !v || typeof v !== "object") continue;
    const open = String((v as Record<string, unknown>).open ?? "");
    const close = String((v as Record<string, unknown>).close ?? "");
    if (!HHMM.test(open) || !HHMM.test(close) || close <= open) continue;
    out[String(d)] = { open, close };
  }
  return Object.keys(out).length ? out : undefined;
}

/** The weekdays own hours cover, in order. */
export function daysOf(hours: OwnHours): number[] {
  return Object.keys(hours).map(Number).sort((a, b) => a - b);
}

/**
 * When she can be booked on a weekday, as wall-clock times: the salon's hours
 * cut to her own where she has them. Null when either is closed then, or the
 * two don't overlap.
 */
export function ownWindow(
  stylist: Pick<Stylist, "ownHours">,
  weekday: number,
  salon: { open: string; close: string } | null
): { open: string; close: string } | null {
  if (!salon) return null;
  const mine = stylist.ownHours?.[String(weekday)];
  if (!stylist.ownHours) return salon;
  if (!mine) return null;
  const open = mine.open > salon.open ? mine.open : salon.open;
  const close = mine.close < salon.close ? mine.close : salon.close;
  return open < close ? { open, close } : null;
}

export function parseStylists(raw: unknown): Stylist[] {
  if (!Array.isArray(raw)) return [];
  const out: Stylist[] = [];
  const seen = new Set<string>();

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;

    const name = String(e.name ?? "").trim();
    if (!name) continue;

    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const workingDays = Array.isArray(e.workingDays)
      ? Array.from(
          new Set(
            e.workingDays
              .map((d) => Number(d))
              .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
          )
        ).sort()
      : [];

    const services = Array.isArray(e.services)
      ? e.services.map((s) => String(s).trim()).filter(Boolean)
      : [];

    const googleCalendarId = String(e.googleCalendarId ?? "").trim();
    const ownHours = parseOwnHours(e.ownHours);

    const id = typeof e.id === "string" && e.id.trim() ? e.id.trim() : undefined;
    out.push({
      ...(id ? { id } : {}),
      name,
      email: String(e.email ?? "").trim() || undefined,
      phone: String(e.phone ?? "").trim() || undefined,
      role: String(e.role ?? "").trim() || undefined,
      googleCalendarId: googleCalendarId || undefined,
      ...(e.takesBookings === false ? { takesBookings: false } : {}),
      ...("userId" in e ? { userId: typeof e.userId === "string" && e.userId.trim() ? e.userId.trim() : null } : {}),
      ...(e.access === "owner" || e.access === "staff" ? { access: e.access } : {}),
      ...(typeof e.bio === "string" ? { bio: e.bio.trim().replace(/\s+/g, " ").slice(0, BIO_MAX) } : {}),
      workingDays: ownHours ? daysOf(ownHours) : workingDays,
      ...(ownHours ? { ownHours } : {}),
      services,
      ...(typeof e.doesAllServices === "boolean" ? { doesAllServices: e.doesAllServices } : {}),
      ...(Array.isArray(e.serviceIds)
        ? { serviceIds: [...new Set(e.serviceIds.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64))] }
        : {}),
    });
  }

  return out;
}

// -------------------------------------------------------------------------
// Matching
//
// The agent hears "a half head of highlights with Jo" down a phone line, so
// these resolve loosely-spoken text against configured names. Deliberately
// conservative: an ambiguous match returns null and the agent asks rather
// than guessing, because guessing wrong books the wrong duration.
// -------------------------------------------------------------------------

function normalise(s: string): string {
  return s
    .toLowerCase()
    // "Men's" is "mens", as a caller says it and a transcript spells it,
    // rather than "men s", which "mens cut" could never match.
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS = new Set([
  "a", "an", "and", "the", "of", "for", "with", "please", "my", "some",
]);

function tokens(s: string): string[] {
  return normalise(s)
    .split(" ")
    .filter((t) => t && !STOPWORDS.has(t));
}

/** How callers say it, onto the words service names use. */
const SAYS_AS: Record<string, string> = {
  haircut: "cut",
  haircuts: "cut",
  trim: "cut",
  kids: "childrens",
  kid: "childrens",
  child: "childrens",
  children: "childrens",
  gents: "mens",
  man: "mens",
  men: "mens",
  womens: "ladies",
  color: "colour",
  blowdry: "blow",
};

/** Words that say nothing about which service: "hair", "done", "a". */
const VAGUE_FILLER = new Set(["hair", "done", "new", "sorted", "service", "treatment", "please"]);

function sameWord(a: string, b: string): boolean {
  return a === b || a === `${b}s` || b === `${a}s`;
}

/**
 * The services a vague request could mean: every service whose name has all
 * the words asked for. "blow dry" is the three wash-and-blow-dries, "cut" is
 * every cut, "highlights" is top, half and full head.
 *
 * For telling the receptionist what to ask, never for booking: a booking
 * still needs one service named outright, so a request that could be any of
 * three is asked about rather than guessed.
 */
export function servicesLike(spoken: string | undefined, services: SalonService[]): SalonService[] {
  const want = tokens(spoken ?? "")
    .map((t) => SAYS_AS[t] ?? t)
    .filter((t) => !SERVICE_FILLER.has(t) && !VAGUE_FILLER.has(t));
  if (want.length === 0) return [];
  return services.filter((s) => {
    const have = tokens(s.name);
    return want.every((w) => have.some((h) => sameWord(h, w)));
  });
}

/**
 * Several services booked back to back as one appointment.
 *
 * Shaped like a `SalonService` so that every call site reading `name`,
 * `durationMinutes` or `requiresPatchTest` keeps working unchanged — the
 * combination is just a service whose length is the sum of its parts.
 */
export interface CombinedService extends SalonService {
  parts: SalonService[];
}

/** How a combined service reads in the diary, and how it is split back up. */
const SERVICE_JOINER = " + ";

/**
 * Words that turn up around a service name and are not themselves a service.
 *
 * Deliberately generous. A false "I did not understand that" sends the agent
 * off asking a pointless question mid-call — which is exactly what the first
 * version of this code did to a caller who asked for a cut and finish. A
 * genuine second service is a noun phrase; a stray "for me" is not worth
 * interrogating.
 */
const SERVICE_FILLER = new Set([
  "a", "an", "and", "the", "of", "for", "with", "please", "my", "some",
  "also", "plus", "just", "only", "want", "wants", "wanted", "would", "like",
  "need", "needs", "get", "getting", "have", "having", "do", "doing", "book",
  "booking", "appointment", "appointments", "session", "too", "as", "well",
  "me", "i", "im", "thanks", "thank", "you", "to", "in", "on", "at", "it",
  "that", "this", "then", "or", "can", "could",
]);

/** Split a stored `serviceText` back into the names that made it. */
export function splitServiceText(text: string): string[] {
  return String(text ?? "")
    .split(SERVICE_JOINER)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Resolve spoken text to every service it names.
 *
 * A caller who asks for "a haircut and to dye my hair" wants two things, and
 * booking only one of them is how a stylist ends up with a two hour slot for
 * two and a half hours of work.
 *
 * Done by scanning the phrase for service names, longest first, blanking each
 * as it is found — not by splitting on "and" and matching the pieces. The
 * splitting version shipped and was wrong within the hour: `matchService` is
 * fuzzy, so "finish" alone resolves to "Cut and finish" while "cut" stays
 * ambiguous, and the phrase "cut and finish" therefore came apart into one
 * match and one complaint. A live caller was asked whether they wanted "a cut
 * and finish, or just a cut". Scanning for whole names sidesteps the question:
 * a service name either appears in the phrase or it does not.
 *
 * Unmatched words are returned rather than dropped, so the caller can be asked
 * about the half that was not understood.
 */
export function matchServices(
  spoken: string | undefined,
  services: SalonService[]
): { matched: SalonService[]; unmatched: string[] } {
  const raw = (spoken ?? "").trim();
  if (!raw) return { matched: [], unmatched: [] };

  // Longest name first, so "Cut and finish" claims its words before "Gents
  // cut" can match the "cut" sitting inside them.
  const byLength = [...services]
    .map((s) => ({ service: s, key: normalise(s.name) }))
    .filter((e) => e.key.length > 0)
    .sort((a, b) => b.key.length - a.key.length);

  // Padded at both ends so ` ${name} ` gives whole-word matching without a
  // regex — "cut" must not match inside "haircut".
  let remaining = ` ${normalise(raw)} `;
  const matched: SalonService[] = [];

  for (const { service, key } of byLength) {
    let at = remaining.indexOf(` ${key} `);
    if (at === -1) continue;
    matched.push(service);
    // Blank every occurrence, so a service said twice is booked once and its
    // words cannot be read back as something left over.
    while (at !== -1) {
      remaining =
        remaining.slice(0, at + 1) + remaining.slice(at + 1 + key.length);
      at = remaining.indexOf(` ${key} `);
    }
  }

  if (matched.length === 0) {
    // Nothing named outright. Fall back to the fuzzy single-service match, so
    // "highlights" and the like behave exactly as they always did.
    const fuzzy = matchService(raw, services);
    return fuzzy
      ? { matched: [fuzzy], unmatched: [] }
      : { matched: [], unmatched: [raw] };
  }

  const leftover = normalise(remaining)
    .split(" ")
    .filter((t) => t && !SERVICE_FILLER.has(t));

  return {
    matched,
    unmatched: leftover.length > 0 ? [leftover.join(" ")] : [],
  };
}

/** Fold several services into the one appointment they will be booked as. */
export function combineServices(parts: SalonService[]): CombinedService {
  if (parts.length === 1) return { ...parts[0], parts: [parts[0]] };

  // Longest first, so the diary label leads with the main job and the colour
  // coding follows the work that fills most of the slot.
  const ordered = [...parts].sort(
    (a, b) => b.durationMinutes - a.durationMinutes
  );

  return {
    name: ordered.map((p) => p.name).join(SERVICE_JOINER),
    // Back to back in one slot, so the times add up.
    durationMinutes: ordered.reduce((n, p) => n + p.durationMinutes, 0),
    // Any colour in the mix brings its patch-test rule with it.
    requiresPatchTest: ordered.some((p) => p.requiresPatchTest),
    // A total is only a total when every part of it has a price. Adding up
    // the ones that do would quote the caller less than the appointment costs.
    priceMinor: ordered.every((p) => p.priceMinor !== null)
      ? ordered.reduce((n, p) => n + (p.priceMinor ?? 0), 0)
      : null,
    parts: ordered,
  };
}

/**
 * Services picked from the list at the desk, as the one appointment they make.
 *
 * Each must be on the list exactly: fuzzy matching is for what a caller says,
 * not for a value chosen from a list, where a near miss means the list and
 * the catalogue have drifted and guessing would book the wrong length.
 */
export function servicesPicked(
  names: string[],
  services: SalonService[]
): { ok: true; service: CombinedService } | { ok: false; missing: string } {
  const parts: SalonService[] = [];
  for (const name of names) {
    const found = services.find(
      (s) => s.name.toLowerCase() === name.trim().toLowerCase()
    );
    if (!found) return { ok: false, missing: name };
    parts.push(found);
  }
  if (parts.length === 0) return { ok: false, missing: "" };
  return { ok: true, service: combineServices(parts) };
}

/**
 * Resolve spoken text to the single service an appointment will be booked as,
 * or say what could not be understood.
 *
 * Shared by availability, booking and rescheduling so the three cannot come to
 * different conclusions about how long the same request takes.
 */
export function resolveBookedService(
  spoken: string | undefined,
  services: SalonService[]
):
  | { ok: true; service: CombinedService }
  | { ok: false; matched: SalonService[]; unmatched: string[] } {
  const { matched, unmatched } = matchServices(spoken, services);
  if (matched.length === 0 || unmatched.length > 0) {
    return { ok: false, matched, unmatched };
  }
  return { ok: true, service: combineServices(matched) };
}

/**
 * Resolve spoken text to a configured service.
 *
 * Exact match, then containment either way, then best token overlap — but a
 * token-overlap win must be unique and cover MORE than half the service's own
 * tokens.
 *
 * Strictly more than half, not at least: "beard trim" shares one word with
 * "Fringe trim", which is exactly half of it, and that was enough to book
 * someone a fifteen-minute fringe trim when they asked for a beard. One word
 * in common — and it is always a common word, "cut", "trim", "colour" — is
 * not evidence. Returning null makes the agent ask, which costs a sentence;
 * guessing costs the wrong appointment at the wrong length.
 */
export function matchService(
  spoken: string | undefined,
  services: SalonService[]
): SalonService | null {
  if (!spoken) return null;
  const want = normalise(spoken);
  if (!want) return null;

  const exact = services.find((s) => normalise(s.name) === want);
  if (exact) return exact;

  const contained = services.filter((s) => {
    const n = normalise(s.name);
    return n.includes(want) || want.includes(n);
  });
  if (contained.length === 1) return contained[0];

  const wantTokens = new Set(tokens(spoken));
  let best: { service: SalonService; score: number } | null = null;
  let tied = false;

  for (const s of services) {
    const serviceTokens = tokens(s.name);
    if (serviceTokens.length === 0) continue;
    const hits = serviceTokens.filter((t) => wantTokens.has(t)).length;
    if (hits === 0) continue;
    const score = hits / serviceTokens.length;
    if (!best || score > best.score) {
      best = { service: s, score };
      tied = false;
    } else if (best && score === best.score) {
      tied = true;
    }
  }

  if (!best || tied || best.score <= 0.5) return null;
  return best.service;
}

/** Resolve a spoken first name to a configured stylist. */
export function matchStylist(
  spoken: string | undefined,
  stylists: Stylist[]
): Stylist | null {
  if (!spoken) return null;
  const want = normalise(spoken);
  if (!want) return null;

  const exact = stylists.find((s) => normalise(s.name) === want);
  if (exact) return exact;

  // First-name match, which is how callers actually refer to stylists.
  const byFirstName = stylists.filter(
    (s) => normalise(s.name).split(" ")[0] === want.split(" ")[0]
  );
  if (byFirstName.length === 1) return byFirstName[0];

  return null;
}

/** Whether a stylist can be booked into. See `Stylist.bookable`. */
export function isBookable(stylist: Stylist): boolean {
  return stylist.bookable ?? Boolean(stylist.googleCalendarId);
}

/** Stylists who can perform `service` and are bookable at all. */
export function stylistsForService(
  service: SalonService | CombinedService,
  stylists: Stylist[]
): Stylist[] {
  // Several services in one appointment (combineServices): one person does
  // the lot, so only someone who does every part. Matched on the combined
  // name, only those set to "all services" ever qualified.
  const parts = "parts" in service && service.parts.length > 1 ? service.parts : [service];
  return stylists.filter((s) => isBookable(s) && parts.every((part) => doesOne(s, part)));
}

/**
 * Drop working days the salon is shut on.
 *
 * Booking already refuses a closed day, so this changes nothing about what
 * can be booked. What it changes is what the agent *says*: the team
 * description is generated from these lists, and "Jo works Tue, Wed, Thu" on
 * a salon that shuts Thursdays is a caller being told to ring back for a day
 * that does not exist.
 *
 * A stylist whose every day is closed keeps their list untouched. Pruning it
 * to [] would read as "any day the salon is open", which is the opposite of
 * what the data says — and turning "works none of our open days" into "works
 * all of them" is the one direction that must never happen silently.
 */
export function constrainWorkingDays(
  stylists: Stylist[],
  openDays: number[]
): Stylist[] {
  // Hours unconfigured — constraining against nothing would close everyone.
  if (openDays.length === 0) return stylists;

  return stylists.map((s) => {
    if (s.ownHours) {
      // Her own hours on a day the salon now shuts go. None left is kept as
      // it was, as with days below: never quietly "every open day".
      const left = parseOwnHours(Object.fromEntries(Object.entries(s.ownHours).filter(([d]) => openDays.includes(Number(d)))));
      if (!left || Object.keys(left).length === Object.keys(s.ownHours).length) return s;
      return { ...s, ownHours: left, workingDays: daysOf(left) };
    }
    if (s.workingDays.length === 0) return s; // already "any open day"
    const kept = s.workingDays.filter((d) => openDays.includes(d));
    if (kept.length === 0 || kept.length === s.workingDays.length) return s;
    return { ...s, workingDays: kept };
  });
}

export function stylistWorksOn(stylist: Stylist, weekday: number): boolean {
  if (stylist.workingDays.length === 0) return true;
  return stylist.workingDays.includes(weekday);
}

/**
 * Whether anyone who performs `service` is rostered on `weekday` at all.
 *
 * Distinct from "nothing free": a day with no eligible stylist is not busy,
 * it is unstaffed for that service, and it will be unstaffed next week too.
 * A caller told Saturday is full rings back about the Saturday after and
 * hears the same thing forever, so the agent has to be able to tell the two
 * apart. Ignores the diary entirely — this is a roster question.
 *
 * Says nothing about whether the salon is open that day; check the hours
 * first, because shut beats unstaffed as an explanation.
 */
export function serviceIsStaffedOn(
  service: SalonService,
  stylists: Stylist[],
  weekday: number
): boolean {
  return stylistsForService(service, stylists).some((s) =>
    stylistWorksOn(s, weekday)
  );
}

/**
 * Service catalogue for the bots, generated from the same config. The price is
 * the starting figure set in Settings; services without one are listed bare.
 */
export function describeServicesForPrompt(services: SalonService[]): string {
  if (services.length === 0) return "No services are configured.";
  const line = (s: SalonService) => {
      const hours = Math.floor(s.durationMinutes / 60);
      const mins = s.durationMinutes % 60;
      const dur =
        hours > 0
          ? mins > 0
            ? `${hours}h ${mins}m`
            : `${hours}h`
          : `${mins} minutes`;
      const patch = s.requiresPatchTest ? " (patch test for new clients)" : "";
      const price = s.priceMinor !== null ? `, from ${formatMoneyShort(s.priceMinor)}` : "";
      return `- ${s.name} — about ${dur}${price}${patch}`;
  };
  return services.map(line).join("\n");
}

const DAY_NAMES_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The team, for the voice prompt.
 *
 * Generated rather than written by hand, so removing someone in settings
 * removes them from what the agent says. A stylist who has left but is still
 * named in a hand-written prompt gets offered to callers, and the booking then
 * fails — which is how a roster change turns into a bad phone call weeks later.
 *
 * Bookable and unbookable are listed separately and deliberately. A stylist
 * who cannot be booked (on a Google diary, one with no calendar) can still be
 * asked for by name, and the agent needs to know
 * that taking a message is the right answer rather than discovering mid-call
 * that it cannot book them.
 */
export function describeTeamForPrompt(
  stylists: Stylist[],
  services: SalonService[]
): string {
  if (stylists.length === 0) return "No stylists are configured.";

  const describeDays = (s: Stylist) =>
    s.ownHours
      ? daysOf(s.ownHours)
          .map((d) => `${DAY_NAMES_SHORT[d]} ${s.ownHours![String(d)]!.open}-${s.ownHours![String(d)]!.close}`)
          .join(", ")
      : s.workingDays.length === 0
        ? "any day the salon is open"
        : s.workingDays.map((d) => DAY_NAMES_SHORT[d]).join(", ");

  const describeServices = (s: Stylist) => {
    if (doesEverything(s)) return "everything";
    // Only name services that still exist — a stylist listed against a
    // service that was deleted would have the agent offering it.
    const live = s.services.filter((name) =>
      services.some((sv) => sv.name.toLowerCase() === name.toLowerCase())
    );
    // A list of names all since deleted: on a team from before the tables
    // that read as everything; one whose services are by id does nothing.
    if (live.length > 0) return live.join(", ");
    return s.doesAllServices === false ? "nothing that can be booked" : "everything";
  };

  const bookable = stylists.filter(isBookable);
  const unbookable = stylists.filter((s) => !isBookable(s));

  const lines: string[] = [];

  for (const s of bookable) {
    const role = s.role ? ` — ${s.role}` : "";
    lines.push(
      `- **${s.name}**${role}. Works ${describeDays(s)}. Does ${describeServices(s)}.`
    );
  }

  if (unbookable.length > 0) {
    lines.push("");
    lines.push(
      `${unbookable.map((s) => s.name).join(", ")} also work here but cannot ` +
        "be booked over the phone. If a caller asks for one of them, take a " +
        "message and say the salon will ring back to arrange it."
    );
  }

  if (bookable.length === 0) {
    return (
      "Nobody can currently be booked by phone. Take the request and say the " +
      "salon will ring back to confirm."
    );
  }

  return lines.join("\n");
}

/** Whether a stylist performs a given service (doesEverything, else by id or name). */
export function stylistDoesService(
  stylist: Stylist,
  service: SalonService
): boolean {
  return doesOne(stylist, service);
}

/** Shortest and longest a quoted length can be, in minutes. */
const QUOTED_MINUTES_MIN = 15;
const QUOTED_MINUTES_MAX = 480;

/**
 * The service as long as a quote said, when the salon quoted a time for a
 * design (src/lib/quotes.ts): "3D flowers, about 2 hours" books 2 hours of
 * the diary, not the service's usual hour. Anything not a sensible length
 * leaves the service as it is.
 */
export function withQuotedMinutes<T extends { durationMinutes: number }>(service: T, minutes: unknown): T {
  const m = typeof minutes === "string" ? Number(minutes) : minutes;
  if (typeof m !== "number" || !Number.isFinite(m)) return service;
  const rounded = Math.round(m / 5) * 5;
  if (rounded < QUOTED_MINUTES_MIN || rounded > QUOTED_MINUTES_MAX) return service;
  return { ...service, durationMinutes: rounded };
}
