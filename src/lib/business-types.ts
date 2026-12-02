/**
 * The trades Kikai serves (Dec 2026): any salon or clinic ("general"), and
 * nail salons ("nails"), which keep their own examples, starter price list
 * and the nail chooser on their website. Hair, beauty and barber profiles
 * existed once and were dropped; a general salon now covers them, with its
 * own treatments, its own groups and its own word for its team.
 *
 * The profile says what the receptionist, the chat bots and the diary's
 * assistant know about the trade, never how the diary works:
 *
 * - what the team are called when the salon has not said (staff-word.ts);
 * - the examples in the rules for questions (what to ask when a request could
 *   be several services, what "not on the list" looks like);
 * - why a price is a "from" price, and which health questions go to the team;
 * - the trade's words the phone listens for (keyterms.ts);
 * - extra phone rules (walk-ins);
 * - the starter price list a new salon is given.
 *
 * A salon has one trade, stored in Organization.businessType. One stored
 * before there was a choice (every salon then was a nail salon, a few saved
 * as "hair") is read as nails.
 */

import type { SalonService } from "@/lib/salon-config";
import { flattenMenu, STARTER_MENU, type SalonMenu } from "@/lib/nail-menu";
import { DEFAULT_STAFF_WORD, pluralOf, staffWordFor } from "@/lib/staff-word";

export const BUSINESS_TYPES = ["general", "nails"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export interface BusinessProfile {
  id: BusinessType;
  /** As the admin shows it. */
  label: string;
  /** In a sentence: "a nail salon". */
  kind: string;
  /** What one of the team is called, to customers, when the salon has not said. */
  staff: string;
  /** "General X questions, such as …": answerable from general knowledge. */
  generalQuestions: string;
  /** A service that sounds listed but is not, for the "not on the list" rule. */
  notListedExample: string;
  /** What a listed service must not be said to include. */
  notIncludedExample: string;
  /** Requests that could be several listed services: ask which. */
  ambiguous: string;
  /** Why a listed price is only a starting price. */
  priceReason: string;
  /** Health matters the bots never advise on. */
  healthTopics: string[];
  /** Services whose booking needs the skin test mentioned. */
  skinTestFor: string[];
  /** The trade's words a recogniser mishears, most important first. */
  keyterms: readonly string[];
  /** Ordinary words in this trade's service names, heard fine already. */
  everyday: readonly string[];
  /** Phone rules for this trade only, as bullet lines. */
  phoneRules: readonly string[];
  /** A new salon's price list (nail-menu.ts): lengths, prices mostly left for the salon. */
  starterMenu: SalonMenu;
}

/** Walk-ins: answered when asked about, never suggested (Roy, Nov 2026). */
const WALK_INS =
  "- **Walk-ins:** only if they ask whether they can come in now, check today's diary and offer the " +
  "soonest free time today. Never suggest coming in without a booking otherwise.";

/**
 * Any salon or clinic: beauty, hair, spa, brows and lashes, barbers. Nothing
 * here names a treatment, since its treatments are its own; the bots' general
 * knowledge answers "what does a facial involve?", and what the phone listens
 * for comes from the salon's own service names (keyterms.ts).
 */
const GENERAL: BusinessProfile = {
  id: "general",
  label: "Salon or clinic",
  kind: "salon",
  staff: DEFAULT_STAFF_WORD.general,
  generalQuestions:
    "questions about the treatments themselves, such as what a treatment involves, how long it takes or how long its results usually last",
  notListedExample: "a salon that lists one kind of facial has not said it does every kind",
  notIncludedExample: "an add-on or an extra",
  ambiguous: "a request like \"a wax\" or \"a massage\" when several listed services fit: which one, which area, how long",
  priceReason: "some treatments are priced after a consultation or on the day",
  healthTopics: [
    "allergies",
    "skin reactions",
    "pregnancy",
    "medical conditions",
    "medication",
    "skin conditions",
  ],
  skinTestFor: ["tints", "henna", "lash and brow lifts", "hair colour"],
  keyterms: [],
  // Words the phone hears fine already, so a menu's slots go to its own
  // unusual words ("Dermalogica", "microdermabrasion") instead.
  everyday: (
    "face facial facials body back neck shoulder shoulders leg legs arm arms hand hands foot feet " +
    "massage wax waxing hot stone therapy care package packages brow brows eyebrow eyebrows lash lashes " +
    "lip chin underarm underarms bikini line manicure pedicure tan tanning spray removal session course"
  ).split(" "),
  phoneRules: [WALK_INS],
  starterMenu: { treatments: [], extras: [] },
};

const NAILS: BusinessProfile = {
  id: "nails",
  label: "Nail salon",
  kind: "nail salon",
  staff: DEFAULT_STAFF_WORD.nails,
  generalQuestions:
    "nail questions, such as the difference between gel, acrylic and BIAB or how long a set usually lasts",
  notListedExample: "a salon that lists gel nails has not said it does BIAB",
  notIncludedExample: "a removal or nail art",
  ambiguous: "nails: gel, acrylic or BIAB; a new set or an infill; hands, feet or both",
  priceReason: "nail art and designs are priced individually",
  healthTopics: ["allergies", "skin reactions", "pregnancy", "nail infections", "damaged nails"],
  skinTestFor: [],
  keyterms: [
    "BIAB",
    "Shellac",
    "OPI",
    "CND",
    "The Gel Bottle",
    "Gel-X",
    "SNS",
    "dip powder",
    "builder gel",
    "polygel",
    "acrylics",
    "infill",
    "soak off",
    "French tip",
    "chrome",
    "cat eye",
    "ombré",
    "nail art",
    "coffin",
    "almond",
    "stiletto",
    "Japanese manicure",
    "paraffin",
  ],
  everyday:
    "nail nails manicure mani pedicure pedi hands hand feet foot toes toe toenail toenails gel polish removal remove soak off art design designs set sets fill fills infill infills shape file french tip tips take redo change extension extensions tier without normal".split(
      " "
    ),
  phoneRules: [WALK_INS],
  starterMenu: STARTER_MENU,
};

export const PROFILES: Record<BusinessType, BusinessProfile> = {
  general: GENERAL,
  nails: NAILS,
};

export function isBusinessType(v: unknown): v is BusinessType {
  return typeof v === "string" && (BUSINESS_TYPES as readonly string[]).includes(v);
}

/**
 * The main type then the others, valid and once each. Anything else stored
 * (nothing, or "hair" from before there was a choice) is a nail salon: every
 * salon was one until general salons came.
 */
export function businessTypesOf(main: unknown, also: unknown = []): BusinessType[] {
  const out: BusinessType[] = [isBusinessType(main) ? main : "nails"];
  for (const t of Array.isArray(also) ? also : []) if (isBusinessType(t) && !out.includes(t)) out.push(t);
  return out;
}

/** A salon's trade, all its types together: what the prompts and the recogniser are given. */
export interface Trade {
  types: BusinessType[];
  /** The salon's word for one of its team, else its main type's. */
  staff: string;
  /** More than one of them: "therapists". */
  staffPlural: string;
  generalQuestions: string;
  notListedExample: string;
  notIncludedExample: string;
  ambiguous: string;
  priceReason: string;
  healthTopics: string;
  skinTestFor: string[];
  keyterms: string[];
  everyday: string[];
  phoneRules: string[];
}

/**
 * The profiles of a salon's types as one: the main type's words for the team
 * and its examples first, then each other type's added on. `staffWord` is
 * the salon's own word for its team, if it has set one.
 */
export function tradeFor(types: readonly BusinessType[] | undefined, staffWord?: string | null): Trade {
  const list = (types?.length ? types.filter(isBusinessType) : []).map((t) => PROFILES[t]);
  if (list.length === 0) list.push(NAILS);
  const main = list[0];
  const uniq = <T,>(xs: T[]) => [...new Set(xs)];
  return {
    types: list.map((p) => p.id),
    staff: staffWordFor(main.id, staffWord),
    staffPlural: pluralOf(staffWordFor(main.id, staffWord)),
    generalQuestions: list.map((p) => p.generalQuestions).join("; or "),
    notListedExample: main.notListedExample,
    notIncludedExample: main.notIncludedExample,
    ambiguous: list.map((p) => p.ambiguous).join("; "),
    priceReason: list.map((p) => p.priceReason).join(", and "),
    healthTopics: orList(uniq(list.flatMap((p) => p.healthTopics))),
    skinTestFor: uniq(list.flatMap((p) => p.skinTestFor)),
    // Taken in turn from each type's list, so a second type's words are not
    // all dropped behind the first's when the recogniser's list fills up.
    keyterms: interleave(list.map((p) => [...p.keyterms])),
    everyday: uniq(list.flatMap((p) => [...p.everyday])),
    phoneRules: uniq(list.flatMap((p) => [...p.phoneRules])),
  };
}

/** "a, b or c". */
export function orList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

function interleave(lists: string[][]): string[] {
  const out: string[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

/**
 * The prompts' own word "stylist" in the salon's word, keeping its capital
 * and plural. Only for text Kikai wrote: a salon's own words are left as
 * they wrote them.
 */
export function inTradeWords(text: string, trade: Pick<Trade, "staff"> & Partial<Pick<Trade, "staffPlural">>): string {
  if (trade.staff === "stylist") return text;
  const plural = trade.staffPlural ?? pluralOf(trade.staff);
  return text.replace(/\b([Ss])tylist(s?)\b/g, (_m, s: string, many: string) => {
    const word = many ? plural : trade.staff;
    return s === "S" ? word[0].toUpperCase() + word.slice(1) : word;
  });
}

/** A new salon's menu (nail-menu.ts): a nail salon's starter list, or an empty one for its own. */
export function starterMenu(types?: readonly BusinessType[]): SalonMenu {
  return structuredClone(PROFILES[types?.find(isBusinessType) ?? "nails"].starterMenu);
}

/** A new salon's flat price list, made from its menu. */
export function starterServices(types?: readonly BusinessType[]): SalonService[] {
  return flattenMenu(starterMenu(types));
}

/**
 * Kikai's own worked examples are a nail salon's (a BIAB infill, a full set or
 * an infill). Any other salon is shown the same lessons with treatments that
 * name no trade, so the model does not take it for a nail bar. Only for text
 * Kikai wrote, like inTradeWords.
 */
const NAIL_EXAMPLES: Array<[string, string]> = [
  ['*"Can I book a BIAB?"* You: *"Is that a full set or an infill?"*', '*"Can I book a massage?"* You: *"Is that the full body massage or the back, neck and shoulders?"*'],
  ['*"Infill."* You:', '*"Full body."* You:'],
  [
    '*"Great. Which BIAB would you like: natural nails or extensions, and a full set or an infill? And what day suits you?"*',
    '*"Great. Which massage would you like: full body, or back, neck and shoulders, and would you like hot stones? And what day suits you?"*',
  ],
  ["a BIAB infill with Lan", "a full body massage with Lan"],
  ["Sarah's BIAB infill", "Sarah's facial"],
];

export function inTradeExample(text: string, trade: Pick<Trade, "types">): string {
  if (trade.types[0] === "nails") return text;
  return NAIL_EXAMPLES.reduce((out, [nail, general]) => out.split(nail).join(general), text);
}
