/**
 * A salon's price list as Settings edits it: its categories, and its
 * services, each in one category or none. The rows are the Service and
 * ServiceCategory tables (src/lib/services.ts); this is their shape on the
 * wire and the checks both ends make, kept free of server code so the
 * editor can use it too.
 *
 * Ids: a row already saved carries its id. One added in the editor carries
 * a temporary id (newId) until it is saved, so a service can name a new
 * category, a rebooking target or a technician can name a new service, all
 * in one save. The server makes rows for ids it does not know, and never
 * takes another salon's.
 */

import { parseColour } from "./colour";
import { depositAmount, serviceDepositRule, type ServiceDepositRule } from "./deposits/rules";
import { REBOOK_WEEKS_MAX, REBOOK_WEEKS_MIN, type SalonService } from "./salon-config";

export interface CatalogueCategory {
  id: string;
  name: string;
  /** "#rrggbb", its services' colour in the diary; null for grey. */
  colour: string | null;
}

export interface CatalogueService {
  id: string;
  /** Its category's id; null for none. */
  categoryId: string | null;
  name: string;
  durationMinutes: number;
  /** From-price in pence; null until the salon sets one. */
  priceMinor: number | null;
  requiresPatchTest: boolean;
  /** What it is and what it includes, for clients (DESCRIPTION_MAX). */
  description: string;
  /** Whether clients can book it online (Settings › Website & booking). */
  bookableOnline: boolean;
  /** Not bookable online, but clients can enquire about it from the website. */
  enquireOnline: boolean;
  /** Weeks until the client is due again, for rebooking texts; null for none. */
  rebookWeeks: number | null;
  /** The service they are due for instead, by id; null for this one again. */
  rebookServiceId: string | null;
  /**
   * Its deposit (src/lib/deposits/rules.ts): "salon" for the salon's rule.
   * Missing on a list from a page older than deposits: what is saved stays.
   */
  depositRule?: ServiceDepositRule;
  /** Its own deposit in pence, for "fixed". */
  depositFixedMinor?: number | null;
}

export interface Catalogue {
  categories: CatalogueCategory[];
  services: CatalogueService[];
}

export const NAME_MAX = 80;
/** How long a service's description can be: a short paragraph. */
export const DESCRIPTION_MAX = 300;
export const MINUTES_MAX = 12 * 60;
/** The most services one price list holds. */
export const SERVICES_MAX = 400;
export const CATEGORIES_MAX = 60;

const ID_RE = /^[A-Za-z0-9_:-]{1,64}$/;
const NEW_PREFIX = "new:";

let seq = 0;
/** A temporary id for a row added in the editor, until it is saved. */
export function newId(): string {
  seq += 1;
  return `${NEW_PREFIX}${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Whether an id is a temporary one from the editor. */
export function isNewId(id: string): boolean {
  return id.startsWith(NEW_PREFIX);
}

/** A name as it is kept: trimmed, single spaces, at most NAME_MAX. */
export function cleanName(v: unknown): string {
  return typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, NAME_MAX) : "";
}

/** How two names are compared: as kept, any case. */
export function nameKey(name: string): string {
  return cleanName(name).toLowerCase();
}

const penceOf = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** A service's deposit as it is saved: "fixed" only with an amount to ask for. */
function cleanDeposit(rule: unknown, fixed: unknown): { depositRule: ServiceDepositRule; depositFixedMinor: number | null } {
  const depositRule = serviceDepositRule(rule);
  const amount = depositRule === "fixed" ? depositAmount(fixed) : null;
  return { depositRule: depositRule === "fixed" && amount === null ? "always" : depositRule, depositFixedMinor: amount };
}

/** Why a price list cannot be saved, for the editor and the API to say. */
export type CatalogueProblem =
  | { code: "duplicateService"; name: string }
  | { code: "duplicateCategory"; name: string }
  | { code: "tooMany" };

/**
 * A price list sent to be saved, checked as the booking code needs it:
 * rows without a name or a sensible length are dropped (an empty row left
 * in the editor), everything else is trimmed and bounded. Two services or
 * two categories with one name are a problem to show, not to guess at: the
 * phone books by name.
 */
export function parseCatalogue(raw: unknown): { ok: true; catalogue: Catalogue } | { ok: false; problem: CatalogueProblem } {
  const r = (raw && typeof raw === "object" ? raw : {}) as { categories?: unknown; services?: unknown };
  const rawCategories = Array.isArray(r.categories) ? r.categories : [];
  const rawServices = Array.isArray(r.services) ? r.services : [];
  if (rawCategories.length > CATEGORIES_MAX || rawServices.length > SERVICES_MAX) return { ok: false, problem: { code: "tooMany" } };

  const categories: CatalogueCategory[] = [];
  for (const c of rawCategories) {
    if (!c || typeof c !== "object") continue;
    const x = c as Record<string, unknown>;
    const id = typeof x.id === "string" && ID_RE.test(x.id) ? x.id : null;
    const name = cleanName(x.name);
    if (!id || !name || categories.some((o) => o.id === id)) continue;
    if (categories.some((o) => nameKey(o.name) === nameKey(name))) return { ok: false, problem: { code: "duplicateCategory", name } };
    categories.push({ id, name, colour: parseColour(x.colour) });
  }
  const categoryIds = new Set(categories.map((c) => c.id));

  const services: CatalogueService[] = [];
  for (const s of rawServices) {
    if (!s || typeof s !== "object") continue;
    const x = s as Record<string, unknown>;
    const id = typeof x.id === "string" && ID_RE.test(x.id) ? x.id : null;
    const name = cleanName(x.name);
    const minutes = Math.round(Number(x.durationMinutes));
    if (!id || !name || services.some((o) => o.id === id)) continue;
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > MINUTES_MAX) continue;
    if (services.some((o) => nameKey(o.name) === nameKey(name))) return { ok: false, problem: { code: "duplicateService", name } };
    const weeks = Number(x.rebookWeeks);
    const rebookWeeks = Number.isInteger(weeks) && weeks >= REBOOK_WEEKS_MIN && weeks <= REBOOK_WEEKS_MAX ? weeks : null;
    const categoryId = typeof x.categoryId === "string" && categoryIds.has(x.categoryId) ? x.categoryId : null;
    services.push({
      id,
      categoryId,
      name,
      durationMinutes: minutes,
      priceMinor: penceOf(x.priceMinor),
      requiresPatchTest: x.requiresPatchTest === true,
      description: typeof x.description === "string" ? x.description.trim().replace(/\s+/g, " ").slice(0, DESCRIPTION_MAX) : "",
      bookableOnline: x.bookableOnline !== false,
      enquireOnline: x.bookableOnline === false && x.enquireOnline === true,
      rebookWeeks,
      rebookServiceId: rebookWeeks && typeof x.rebookServiceId === "string" ? x.rebookServiceId : null,
      ...("depositRule" in x ? cleanDeposit(x.depositRule, x.depositFixedMinor) : {}),
    });
  }
  // A rebooking target must be on the list, and not the service itself.
  const serviceIds = new Set(services.map((s) => s.id));
  for (const s of services) {
    if (s.rebookServiceId && (!serviceIds.has(s.rebookServiceId) || s.rebookServiceId === s.id)) s.rebookServiceId = null;
  }
  return { ok: true, catalogue: { categories, services } };
}

/** Names used by two services or two categories, for the editor to mark. */
export function clashingNames(catalogue: Catalogue): string[] {
  const out: string[] = [];
  for (const list of [catalogue.services, catalogue.categories]) {
    const seen = new Map<string, number>();
    for (const x of list) if (cleanName(x.name)) seen.set(nameKey(x.name), (seen.get(nameKey(x.name)) ?? 0) + 1);
    for (const [k, n] of seen) if (n > 1) out.push(list.find((x) => nameKey(x.name) === k)!.name.trim());
  }
  return out;
}

/**
 * The price list as everything that books reads it (SalonService), in its
 * order: what the screens use to pick, colour and price services.
 */
export function servicesOf(catalogue: Catalogue): SalonService[] {
  const category = new Map(catalogue.categories.map((c) => [c.id, c]));
  const byId = new Map(catalogue.services.map((s) => [s.id, s]));
  return catalogue.services
    .filter((s) => cleanName(s.name))
    .map((s) => {
      const c = s.categoryId ? category.get(s.categoryId) : undefined;
      const rebook = s.rebookServiceId ? byId.get(s.rebookServiceId) : undefined;
      return {
        id: s.id,
        categoryId: c?.id ?? null,
        name: cleanName(s.name),
        durationMinutes: s.durationMinutes,
        requiresPatchTest: s.requiresPatchTest,
        priceMinor: s.priceMinor,
        ...(s.rebookWeeks ? { rebookWeeks: s.rebookWeeks } : {}),
        ...(s.rebookWeeks && rebook ? { rebookAs: cleanName(rebook.name) } : {}),
        ...(c?.colour ? { colour: c.colour } : {}),
        ...(c ? { category: c.name } : {}),
        ...(s.description ? { description: s.description } : {}),
        ...(s.bookableOnline ? {} : { bookableOnline: false }),
        ...(!s.bookableOnline && s.enquireOnline ? { enquireOnline: true } : {}),
        ...(s.depositRule && s.depositRule !== "salon" ? { depositRule: s.depositRule } : {}),
        ...(s.depositRule === "fixed" && s.depositFixedMinor ? { depositFixedMinor: s.depositFixedMinor } : {}),
      };
    });
}

/**
 * How a service shows on the salon's website: with a Book button, with an
 * Enquire button (an enquiry, for a callback), or on the price list alone.
 */
export type SiteMode = "book" | "enquire" | "none";

export function siteModeOf(s: { bookableOnline?: boolean; enquireOnline?: boolean }): SiteMode {
  if (s.bookableOnline !== false) return "book";
  return s.enquireOnline ? "enquire" : "none";
}

/** The two flags for a mode. */
export function siteModeFlags(mode: SiteMode): { bookableOnline: boolean; enquireOnline: boolean } {
  return { bookableOnline: mode === "book", enquireOnline: mode === "enquire" };
}

/** The price list with these services' website modes changed, by id. */
export function withSiteModes(catalogue: Catalogue, modes: Record<string, SiteMode>): Catalogue {
  return {
    ...catalogue,
    services: catalogue.services.map((s) => (modes[s.id] ? { ...s, ...siteModeFlags(modes[s.id]) } : s)),
  };
}

/** An empty price list. */
export const EMPTY_CATALOGUE: Catalogue = { categories: [], services: [] };

/**
 * Services read from a photo of a price list (price-import.ts), added to the
 * list: a name already on it takes the new length and price; anything else
 * is a new service under the heading it had on the price list, in a new
 * category of that name if there is none.
 */
export function addImported(catalogue: Catalogue, imported: SalonService[], nextColour: (taken: (string | null)[]) => string): Catalogue {
  const next: Catalogue = { categories: [...catalogue.categories], services: catalogue.services.map((s) => ({ ...s })) };
  for (const s of imported) {
    const name = cleanName(s.name);
    if (!name) continue;
    const same = next.services.find((o) => nameKey(o.name) === nameKey(name));
    if (same) {
      same.durationMinutes = s.durationMinutes;
      if (s.priceMinor !== null) same.priceMinor = s.priceMinor;
      continue;
    }
    const heading = cleanName(s.category);
    let categoryId: string | null = null;
    if (heading) {
      let c = next.categories.find((o) => nameKey(o.name) === nameKey(heading));
      if (!c) {
        c = { id: newId(), name: heading, colour: nextColour(next.categories.map((o) => o.colour)) };
        next.categories.push(c);
      }
      categoryId = c.id;
    }
    next.services.push({
      id: newId(),
      categoryId,
      name,
      durationMinutes: s.durationMinutes,
      priceMinor: s.priceMinor,
      requiresPatchTest: s.requiresPatchTest,
      description: "",
      bookableOnline: true,
      enquireOnline: false,
      rebookWeeks: null,
      rebookServiceId: null,
    });
  }
  return next;
}

/**
 * A service dragged to a new place: into the category given (null for
 * none), just before the service `beforeId`, or after the category's last
 * service when that is null.
 */
export function placeService(catalogue: Catalogue, id: string, categoryId: string | null, beforeId: string | null): Catalogue {
  const moving = catalogue.services.find((s) => s.id === id);
  if (!moving || beforeId === id) return catalogue;
  const rest = catalogue.services.filter((s) => s.id !== id);
  const placed = { ...moving, categoryId };
  let at = beforeId ? rest.findIndex((s) => s.id === beforeId) : -1;
  if (at < 0) {
    const last = rest.findLastIndex((s) => s.categoryId === categoryId);
    at = last < 0 ? rest.length : last + 1;
  }
  return { ...catalogue, services: [...rest.slice(0, at), placed, ...rest.slice(at)] };
}

/** A category dragged to just before `beforeId`, or to the end when that is null. */
export function placeCategory(catalogue: Catalogue, id: string, beforeId: string | null): Catalogue {
  const moving = catalogue.categories.find((c) => c.id === id);
  if (!moving || beforeId === id) return catalogue;
  const rest = catalogue.categories.filter((c) => c.id !== id);
  const found = beforeId ? rest.findIndex((c) => c.id === beforeId) : -1;
  const at = found < 0 ? rest.length : found;
  return { ...catalogue, categories: [...rest.slice(0, at), moving, ...rest.slice(at)] };
}
