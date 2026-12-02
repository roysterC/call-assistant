/**
 * What a salon calls the people on its team, chosen from a short list
 * (Settings → Salon, OrganizationSettings.staffWord, stored as the key):
 * team member, stylist, therapist, technician, beautician, barber or artist.
 * A list rather than free text, so every word has a hand-written plural and a
 * proper Vietnamese word, and the bots' rules can be written for each.
 *
 * It is the word clients hear from the receptionist and the chats and read on
 * the salon's website, and the word the CRM's screens use.
 */

export const STAFF_KINDS = ["team", "stylist", "therapist", "technician", "beautician", "barber", "artist"] as const;
export type StaffKind = (typeof STAFF_KINDS)[number];

/** Each word: one, more than one, and the Vietnamese screens' word (Vietnamese has no plural). */
export const STAFF_WORDS: Record<StaffKind, { one: string; many: string; vi: string }> = {
  team: { one: "team member", many: "team members", vi: "nhân viên" },
  stylist: { one: "stylist", many: "stylists", vi: "thợ làm tóc" },
  therapist: { one: "therapist", many: "therapists", vi: "chuyên viên trị liệu" },
  technician: { one: "technician", many: "technicians", vi: "kỹ thuật viên" },
  beautician: { one: "beautician", many: "beauticians", vi: "chuyên viên làm đẹp" },
  barber: { one: "barber", many: "barbers", vi: "thợ cắt tóc" },
  artist: { one: "artist", many: "artists", vi: "nghệ nhân" },
};

/** The word when the salon has not chosen. */
export const DEFAULT_STAFF_KIND: StaffKind = "team";

/**
 * The salon's choice, from what was stored: a key, or a word as it was typed
 * before the list ("Therapist", "therapists"). Anything else is "team".
 */
export function staffKindOf(v: unknown): StaffKind {
  if (typeof v !== "string") return DEFAULT_STAFF_KIND;
  const s = v.trim().toLowerCase();
  if ((STAFF_KINDS as readonly string[]).includes(s)) return s as StaffKind;
  return STAFF_KINDS.find((k) => STAFF_WORDS[k].one === s || STAFF_WORDS[k].many === s) ?? DEFAULT_STAFF_KIND;
}

/** The salon's word in English: one and more than one. */
export function staffWordsOf(v: unknown): { one: string; many: string } {
  const w = STAFF_WORDS[staffKindOf(v)];
  return { one: w.one, many: w.many };
}

function capitalise(word: string): string {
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
export function staffWords(v: unknown, lang: string): StaffWords {
  const w = STAFF_WORDS[staffKindOf(v)];
  const [one, many] = lang === "vi" ? [w.vi, w.vi] : [w.one, w.many];
  return { staff: one, staffs: many, Staff: capitalise(one), Staffs: capitalise(many) };
}

/**
 * The phrases with the salon's word written in: every "{staff}", "{staffs}",
 * "{Staff}" and "{Staffs}" in them. Done once, where the phrases are loaded,
 * so no screen has to pass the word to each phrase.
 */
export function withStaffWords<T>(messages: T, words: StaffWords): T {
  const fill = (s: string) => s.replace(/\{(staffs?|Staffs?)\}/g, (_m, k: keyof StaffWords) => words[k]);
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
 * The salon's choice, kept on the device (the kikai-staff cookie) so the
 * server renders the screens with it from the first byte; the screens then
 * follow /api/me.
 */
export const STAFF_COOKIE = "kikai-staff";

/** What the cookie says, or null for nothing usable. */
export function readStaffCookie(v: string | undefined | null): StaffKind | null {
  return v && (STAFF_KINDS as readonly string[]).includes(v) ? (v as StaffKind) : null;
}
