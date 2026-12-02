import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import {
  cleanStaffWord,
  pluralOf,
  readStaffCookie,
  staffCookieValue,
  staffWordFor,
  staffWords,
  withStaffWords,
} from "@/lib/staff-word";

describe("what a salon calls its team", () => {
  it("is its own word, else its trade's", () => {
    expect(staffWordFor("general", null)).toBe("team member");
    expect(staffWordFor("nails", "")).toBe("nail technician");
    expect(staffWordFor("general", "Therapist")).toBe("therapist");
  });

  it("keeps a word's own capitals, and nothing but letters, spaces, hyphens and apostrophes", () => {
    expect(cleanStaffWord("  BIAB   specialist ")).toBe("BIAB specialist");
    expect(cleanStaffWord("brow-artist")).toBe("brow-artist");
    expect(cleanStaffWord("<b>stylist</b>")).toBe("b stylist b");
    expect(cleanStaffWord("123")).toBeNull();
    expect(cleanStaffWord(42)).toBeNull();
    expect(cleanStaffWord("x".repeat(40))).toHaveLength(30);
  });

  it("says more than one as English does", () => {
    expect(pluralOf("therapist")).toBe("therapists");
    expect(pluralOf("team member")).toBe("team members");
    expect(pluralOf("beautician")).toBe("beauticians");
    expect(pluralOf("brow specialist")).toBe("brow specialists");
    expect(pluralOf("lash tech")).toBe("lash techs");
    expect(pluralOf("barber's boss")).toBe("barber's bosses");
    expect(pluralOf("lady")).toBe("ladies");
    expect(pluralOf("boy")).toBe("boys");
  });

  it("is Vietnamese on Vietnamese screens, whatever the salon typed in English", () => {
    expect(staffWords("nails", "therapist", "vi")).toMatchObject({ staff: "thợ", Staff: "Thợ" });
    expect(staffWords("general", "therapist", "vi")).toMatchObject({ staff: "nhân viên" });
    expect(staffWords("general", "therapist", "en")).toEqual({
      staff: "therapist",
      staffs: "therapists",
      Staff: "Therapist",
      Staffs: "Therapists",
    });
  });
});

describe("the phrases, with the salon's word in them", () => {
  const messages = {
    team: { add: "Add {staff}", title: "Your {staffs}", count: "{n, plural, one {# {staff}} other {# {staffs}}}" },
    other: "Nothing {to} fill",
  };

  it("fills every form of the word, and leaves other blanks alone", () => {
    const out = withStaffWords(messages, staffWords("general", "therapist", "en"));
    expect(out.team.add).toBe("Add therapist");
    expect(out.team.title).toBe("Your therapists");
    expect(out.other).toBe("Nothing {to} fill");
    const t = createTranslator({ locale: "en", messages: out });
    expect(t("team.count", { n: 1 })).toBe("1 therapist");
    expect(t("team.count", { n: 3 })).toBe("3 therapists");
  });

  it("shows a word with an apostrophe exactly as written", () => {
    const out = withStaffWords(messages, staffWords("general", "barber's mate", "en"));
    const t = createTranslator({ locale: "en", messages: out });
    expect(t("team.add")).toBe("Add barber's mate");
    expect(t("team.count", { n: 2 })).toBe("2 barber's mates");
  });

  it("is remembered on the device, and anything odd there is ignored", () => {
    const v = staffCookieValue({ trade: "general", word: "therapist" });
    expect(readStaffCookie(v)).toEqual({ trade: "general", word: "therapist" });
    expect(readStaffCookie(staffCookieValue({ trade: "nails", word: null }))).toEqual({ trade: "nails", word: null });
    expect(readStaffCookie("hair%09x")).toBeNull();
    expect(readStaffCookie("%E0%A4%A")).toBeNull();
    expect(readStaffCookie(undefined)).toBeNull();
  });
});
