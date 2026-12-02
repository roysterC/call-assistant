/**
 * What a salon calls the people on its team: "nail technician", "therapist",
 * "stylist", or "team member" when it has not said. One word (or a few), the
 * salon's own, set in Settings → Salon (OrganizationSettings.staffWord).
 *
 * It is the word clients hear from the receptionist and the chats and read on
 * the salon's website, and the word the CRM's English screens use. Screens in
 * another language use that language's word for the salon's trade
 * (STAFF_WORDS_VI): a word the salon typed in English is not translated.
 */

import type { BusinessType } from "@/lib/business-types";

/** The longest word a salon may set. */
export const STAFF_WORD_MAX = 30;

/** A trade's word when the salon has not set its own. */
export const DEFAULT_STAFF_WORD: Record<BusinessType, string> = {
  nails: "nail technician",
  general: "team member",
};

/** The Vietnamese screens' word, by trade: thợ is what a nail bar calls its own. */
export const STAFF_WORDS_VI: Record<BusinessType, { one: string; many: string }> = {
  nails: { one: "thợ", many: "thợ" },
  general: { one: "nhân viên", many: "nhân viên" },
};

/**
 * The salon's word, tidied: lower case unless it carries capitals of its own
 * (a brand: "BIAB specialist"), letters, spaces, hyphens and apostrophes only.
 * Null when there is nothing usable, so the trade's word is used.
 */
export function cleanStaffWord(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const word = v
    .replace(/[^\p{L}\p{M}' -]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, STAFF_WORD_MAX)
    .trim();
  if (!word) return null;
  // "Therapist" as typed at the start of a box is an ordinary word; only a
  // capital past the first letter says the salon means it.
  return /\p{Lu}/u.test(word.slice(1)) ? word : word[0].toLowerCase() + word.slice(1);
}

/** The salon's word, or its trade's. */
export function staffWordFor(trade: BusinessType, own?: string | null): string {
  return cleanStaffWord(own) ?? DEFAULT_STAFF_WORD[trade];
}

/**
 * More than one: "therapists", "team members", "beauticians", "brow
 * technicians". English plurals of the words salons use; the last word takes
 * the ending.
 */
export function pluralOf(word: string): string {
  if (!word) return word;
  // "Tech" is said with a hard ch: techs, never teches.
  if (/tech$/i.test(word)) return `${word}s`;
  if (/(?:s|sh|ch|x|z)$/i.test(word)) return `${word}es`;
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}

export function capitalise(word: string): string {
  return word ? word[0].toUpperCase() + word.slice(1) : word;
}

/** The forms the screens fill in: {staff}, {staffs}, {Staff}, {Staffs}. */
export interface StaffWords {
  staff: string;
  staffs: string;
  Staff: string;
  Staffs: string;
}

/** The forms of a salon's word, in a screen's language. */
export function staffWords(trade: BusinessType, own: string | null | undefined, lang: string): StaffWords {
  if (lang === "vi") {
    const vi = STAFF_WORDS_VI[trade];
    return { staff: vi.one, staffs: vi.many, Staff: capitalise(vi.one), Staffs: capitalise(vi.many) };
  }
  const one = staffWordFor(trade, own);
  const many = pluralOf(one);
  return { staff: one, staffs: many, Staff: capitalise(one), Staffs: capitalise(many) };
}

/**
 * The phrases with the salon's word written in: every "{staff}", "{staffs}",
 * "{Staff}" and "{Staffs}" in them. Done once, where the phrases are loaded,
 * so no screen has to pass the word to each phrase. The word is quoted for
 * ICU (an apostrophe doubled), so it is shown exactly as written.
 */
export function withStaffWords<T>(messages: T, words: StaffWords): T {
  const icu = (s: string) => s.replace(/'/g, "''").replace(/([{}])/g, "'$1'");
  const fill = (s: string) => s.replace(/\{(staffs?|Staffs?)\}/g, (_m, k: keyof StaffWords) => icu(words[k]));
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return node.includes("{") ? fill(node) : node;
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) out[k] = walk(v);
      return out;
    }
    return node;
  };
  return walk(messages) as T;
}

/**
 * The salon's trade and word, kept on the device (the kikai-staff cookie) so
 * the server renders the screens with it from the first byte; the screens
 * then follow /api/me. "nails" or "general", a tab, then the salon's word.
 */
export const STAFF_COOKIE = "kikai-staff";

export interface StaffChoice {
  trade: BusinessType;
  word: string | null;
}

export function staffCookieValue(c: StaffChoice): string {
  return encodeURIComponent(`${c.trade}\t${c.word ?? ""}`);
}

/** What the cookie says, or null for nothing usable (the screens then use a general salon's word). */
export function readStaffCookie(v: string | undefined | null): StaffChoice | null {
  if (!v) return null;
  let raw: string;
  try {
    raw = decodeURIComponent(v);
  } catch {
    return null;
  }
  const [trade, word = ""] = raw.split("\t");
  if (trade !== "nails" && trade !== "general") return null;
  return { trade, word: cleanStaffWord(word) };
}
