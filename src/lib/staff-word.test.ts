import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import { readStaffCookie, STAFF_KINDS, STAFF_WORDS, staffKindOf, staffWords, staffWordsOf, withStaffWords } from "@/lib/staff-word";

describe("what a salon calls its team", () => {
  it("is one of a short list, team member when not chosen", () => {
    expect(staffKindOf("therapist")).toBe("therapist");
    expect(staffKindOf(null)).toBe("team");
    expect(staffKindOf("brow wizard")).toBe("team");
    expect(staffWordsOf("barber")).toEqual({ one: "barber", many: "barbers" });
    expect(staffWordsOf(undefined)).toEqual({ one: "team member", many: "team members" });
  });

  it("reads a word stored as typed before the list", () => {
    expect(staffKindOf("Therapist")).toBe("therapist");
    expect(staffKindOf(" stylists ")).toBe("stylist");
  });

  it("has a plural and a Vietnamese word for every choice", () => {
    for (const k of STAFF_KINDS) {
      expect(STAFF_WORDS[k].many).toMatch(/s$/);
      expect(STAFF_WORDS[k].vi.length).toBeGreaterThan(0);
    }
  });

  it("is said in the screen's language", () => {
    expect(staffWords("barber", "vi")).toEqual({ staff: "thợ cắt tóc", staffs: "thợ cắt tóc", Staff: "Thợ cắt tóc", Staffs: "Thợ cắt tóc" });
    expect(staffWords("therapist", "en")).toEqual({ staff: "therapist", staffs: "therapists", Staff: "Therapist", Staffs: "Therapists" });
  });
});

describe("the phrases, with the salon's word in them", () => {
  const messages = {
    team: { add: "Add {staff}", title: "Your {staffs}", count: "{n, plural, one {# {staff}} other {# {staffs}}}" },
    other: "Nothing {to} fill",
  };

  it("fills every form of the word, and leaves other blanks alone", () => {
    const out = withStaffWords(messages, staffWords("therapist", "en"));
    expect(out.team.add).toBe("Add therapist");
    expect(out.team.title).toBe("Your therapists");
    expect(out.other).toBe("Nothing {to} fill");
    const t = createTranslator({ locale: "en", messages: out });
    expect(t("team.count", { n: 1 })).toBe("1 therapist");
    expect(t("team.count", { n: 3 })).toBe("3 therapists");
  });

  it("is remembered on the device, and anything odd there is ignored", () => {
    expect(readStaffCookie("barber")).toBe("barber");
    expect(readStaffCookie("brow%20wizard")).toBeNull();
    expect(readStaffCookie(undefined)).toBeNull();
  });
});
