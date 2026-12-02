/**
 * What the receptionist, the chat bots and the diary's assistant know about
 * the trade, never how the diary works. Kikai is for any salon or clinic
 * (beauty, spa, hair, nails, brows and lashes, barbers), so nothing here names
 * a treatment: a salon's treatments are its own, the bots' general knowledge
 * answers "what does a facial involve?", and what the phone listens for comes
 * from the salon's own service names (keyterms.ts).
 *
 * - what the team are called (the salon's own word, staff-word.ts);
 * - the examples in the rules for questions (what to ask when a request could
 *   be several services, what "not on the list" looks like);
 * - why a price is a "from" price, and which health questions go to the team;
 * - ordinary words in service names the phone hears fine already;
 * - extra phone rules (walk-ins).
 */

import { pluralOf, staffWordFor } from "@/lib/staff-word";

/** Walk-ins: answered when asked about, never suggested (Roy, Nov 2026). */
const WALK_INS =
  "- **Walk-ins:** only if they ask whether they can come in now, check today's diary and offer the " +
  "soonest free time today. Never suggest coming in without a booking otherwise.";

/** The trade, with the salon's own word for its team: what the prompts and the recogniser are given. */
export interface Trade {
  /** The salon's word for one of its team: "therapist", else "team member". */
  staff: string;
  /** More than one of them: "therapists". */
  staffPlural: string;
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
  /** Health matters the bots never advise on, as a phrase: "allergies, … or skin conditions". */
  healthTopics: string;
  /** Services whose booking needs the skin test mentioned. */
  skinTestFor: string[];
  /** Ordinary words in service names, heard fine already. */
  everyday: string[];
  /** Phone rules, as bullet lines. */
  phoneRules: string[];
}

const HEALTH = ["allergies", "skin reactions", "pregnancy", "medical conditions", "medication", "skin conditions"];

// Words the phone hears fine already, so a menu's slots go to its own
// unusual words ("Dermalogica", "microdermabrasion", "BIAB") instead.
const EVERYDAY = (
  "face facial facials body back neck shoulder shoulders leg legs arm arms hand hands foot feet " +
  "massage wax waxing hot stone therapy care package packages brow brows eyebrow eyebrows lash lashes " +
  "lip chin underarm underarms bikini line manicure pedicure tan tanning spray removal session course " +
  "nail nails polish gel set sets infill infills file shape tip tips art design designs french " +
  "toe toes toenail toenails extension extensions take off redo tier without normal change"
).split(" ");

/** The trade, with `staffWord` the salon's own word for its team, if it has set one. */
export function tradeFor(staffWord?: string | null): Trade {
  const staff = staffWordFor(staffWord);
  return {
    staff,
    staffPlural: pluralOf(staff),
    generalQuestions:
      "questions about the treatments themselves, such as what a treatment involves, how long it takes or how long its results usually last",
    notListedExample: "a salon that lists one kind of facial has not said it does every kind",
    notIncludedExample: "an add-on or an extra",
    ambiguous: 'a request like "a wax" or "a massage" when several listed services fit: which one, which area, how long',
    priceReason: "some treatments are priced after a consultation or on the day",
    healthTopics: orList(HEALTH),
    skinTestFor: ["tints", "henna", "lash and brow lifts", "hair colour"],
    everyday: EVERYDAY,
    phoneRules: [WALK_INS],
  };
}

/** "a, b or c". */
export function orList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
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
