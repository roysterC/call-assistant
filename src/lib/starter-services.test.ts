import { describe, expect, it } from "vitest";
import { STARTER_KINDS, STARTER_KIND_NAMES, STARTER_SERVICES, startersAsServices } from "./starter-services";
import { LANGUAGE_CODES } from "./i18n";

describe("starter services", () => {
  it("has every list named, and every service named and timed, in every language", () => {
    for (const kind of STARTER_KINDS) {
      for (const lang of LANGUAGE_CODES) expect(STARTER_KIND_NAMES[kind][lang]?.trim(), `${kind} ${lang}`).toBeTruthy();
      const names = new Set<string>();
      for (const s of STARTER_SERVICES[kind]) {
        expect(s.minutes, s.name.en).toBeGreaterThan(0);
        for (const lang of LANGUAGE_CODES) expect(s.name[lang]?.trim(), `${s.name.en} ${lang}`).toBeTruthy();
        // Two the same would become one on the price list, in either language.
        for (const lang of LANGUAGE_CODES) {
          const key = `${lang}:${s.name[lang].toLowerCase()}`;
          expect(names.has(key), key).toBe(false);
          names.add(key);
        }
      }
    }
  });

  it("gives the ticked ones as services with no price, under the list's name", () => {
    const [first] = startersAsServices("nails", [0, 99], "vi");
    expect(first).toMatchObject({ name: "Sơn gel tay", durationMinutes: 45, priceMinor: null, treatment: "Làm móng" });
    expect(startersAsServices("nails", [0, 99], "en")).toHaveLength(1);
  });
});
