import { describe, expect, it } from "vitest";
import type { SalonConfig } from "@/lib/booking";
import { composeVoicePrompt } from "@/lib/receptionist/instructions";
import { buildChatSystem, buildSystem } from "@/lib/receptionist/prompt";
import { salonFactsForChat } from "@/lib/salon-knowledge";
import { salonKeyterms } from "@/lib/receptionist/voice/keyterms";
import { instructions } from "@/lib/voice-booking/assistant";
import { inTradeWords, tradeFor } from "./trade";

/** A salon's words, held as snapshots: changes to them show in review. */
const salon = {
  diary: "native",
  timeZone: "Europe/London",
  hours: [
    { day: 2, closed: false, open: "09:00", close: "18:00" },
    { day: 6, closed: false, open: "08:30", close: "17:00" },
  ],
  services: [
    { name: "Prescription facial", durationMinutes: 60, requiresPatchTest: false, priceMinor: 3000 },
    { name: "Dermalogica microdermabrasion", durationMinutes: 45, requiresPatchTest: false, priceMinor: 3500 },
    { name: "Full body massage", durationMinutes: 60, requiresPatchTest: false, priceMinor: null },
    { name: "BIAB infill", durationMinutes: 60, requiresPatchTest: false, priceMinor: 3500 },
  ],
  stylists: [
    { name: "Jo Bloggs", workingDays: [2, 6], services: [], bookable: true },
    { name: "Lan", workingDays: [2], services: ["BIAB infill"], bookable: true },
  ],
  calComApiKey: null,
  calComEventTypeId: null,
  staffWord: "therapist",
} as unknown as SalonConfig;

describe("a salon's words, as snapshots", () => {
  it("the receptionist's instructions", () => {
    expect(composeVoicePrompt(salon, "The salon's own words.", "Parking: on the street.").prompt).toMatchSnapshot();
    expect(buildSystem(salon, "Glow", null, new Date("2026-11-09T10:00:00Z"), "+447700900123")[0].text).toMatchSnapshot();
  });

  it("the chat bots' facts", () => {
    expect(
      salonFactsForChat({ cfg: salon, faq: "Parking: on the street.", businessName: "Glow", contactPhone: "01234 567890" })
    ).toMatchSnapshot();
  });

  it("the words the phone listens for", () => {
    expect(salonKeyterms({ businessName: "Glow", stylists: salon.stylists, services: salon.services, trade: tradeFor() })).toMatchSnapshot();
  });

  it("the assistant's instructions", () => {
    expect(instructions("Glow", "Roy (full access)", tradeFor("therapist"))).toMatchSnapshot();
  });
});

describe("the team, in the salon's own word", () => {
  const prompt = composeVoicePrompt(salon, "Their own stylist words stay.", null).prompt;

  it("is said, plural and all, and the salon's own words are left alone", () => {
    expect(prompt).toContain("The team are therapists: call them that, never stylists.");
    expect(prompt).toContain('Say "from", and that the therapist confirms the final price, since some treatments are priced after a consultation or on the day.');
    expect(prompt).toContain("Their own stylist words stay.");
    const ours = prompt.replace("Their own stylist words stay.", "").replace(/never stylists|The tools' "stylist"/g, "");
    expect(ours).not.toMatch(/stylist/i);
    expect(instructions("Glow", "Ann", tradeFor("therapist"))).toContain('The team are therapists; the tools\' "stylist" means the same person.');
  });

  it("is a team member when the salon has not said", () => {
    expect(tradeFor().staff).toBe("team member");
    expect(tradeFor().staffPlural).toBe("team members");
    expect(tradeFor("barber").staffPlural).toBe("barbers");
  });

  it("never rewrites the salon's own service names, team or FAQ", () => {
    const hair = {
      ...salon,
      staffWord: null,
      services: [{ name: "Senior stylist cut & finish", durationMinutes: 60, requiresPatchTest: false, priceMinor: 4500 }],
      stylists: [{ name: "Ana", role: "Senior stylist", workingDays: [2], services: [], bookable: true }],
    } as unknown as SalonConfig;
    const p = composeVoicePrompt(hair, null, "Ask for a stylist consultation first.").prompt;
    expect(p).toContain("Senior stylist cut & finish");
    expect(p).toContain("Ask for a stylist consultation first.");
    expect(p).not.toContain("Senior team member cut");
  });

  it("rewords only the prompts' own 'stylist', keeping capitals and plurals", () => {
    const t = { staff: "therapist", staffPlural: "therapists" };
    expect(inTradeWords("Stylists and a stylist; stylistic", t)).toBe("Therapists and a therapist; stylistic");
    expect(inTradeWords("a stylist", { staff: "stylist", staffPlural: "stylists" })).toBe("a stylist");
    // What the salon wrote, quoted inside Kikai's text, is left as it wrote it.
    expect(inTradeWords("Ask the stylist about: Senior stylist cut.", t, ["Senior stylist cut"])).toBe(
      "Ask the therapist about: Senior stylist cut."
    );
    // A short name inside a longer passage does not split it.
    expect(inTradeWords("FAQ: Ann is our top stylist. A stylist will help.", t, ["Ann", "Ann is our top stylist."])).toBe(
      "FAQ: Ann is our top stylist. A therapist will help."
    );
    // A role that is only the word does not keep Kikai's own uses of it.
    expect(inTradeWords("Ann (Stylist). Ask a stylist.", t, ["Stylist"])).toBe("Ann (Therapist). Ask a therapist.");
    // Kept as whole words only, so a short name never splits Kikai's word.
    expect(inTradeWords("Ask a stylist about List (a $5 add-on).", t, ["list", "List (a $5 add-on)"])).toBe(
      "Ask a therapist about List (a $5 add-on)."
    );
  });
});

describe("the rules, for any salon", () => {
  const prompt = composeVoicePrompt(salon, null, null).prompt;

  it("ask which one when a request fits several, and answer walk-ins only when asked", () => {
    expect(prompt).toContain('a request like "a wax" or "a massage" when several listed services fit');
    expect(prompt).toContain("only if they ask whether they can come in now");
  });

  it("teach by a massage, not a nail treatment", () => {
    const chat = buildChatSystem(salon, "Glow", "whatsapp", null, new Date("2026-11-09T10:00:00Z"), null)[0].text;
    expect(chat).toContain("Can I book a massage?");
    expect(chat).not.toMatch(/Can I book a BIAB/);
  });

  it("listen for the salon's own unusual words, and not for everyday ones", () => {
    const terms = salonKeyterms({ businessName: "Glow", services: salon.services, trade: tradeFor() });
    expect(terms).toEqual(expect.arrayContaining(["Glow", "Prescription", "Dermalogica", "microdermabrasion", "BIAB"]));
    expect(terms).not.toContain("massage");
    expect(terms).not.toContain("infill");
  });
});
