import { describe, expect, it } from "vitest";
import { SITE_ADDRESS_MAX } from "@/lib/online-booking/catalogue";
import { ADDRESS_MAX, addressProblem, formatAddress, parseAddress, tidyPostcode } from "./salon-address";

const full = { street: "47 Bridge Street", town: "Aberdeen", postcode: "AB1 2CD" };

describe("the salon's address", () => {
  it("tidies a postcode", () => {
    expect(tidyPostcode("ab12cd")).toBe("AB1 2CD");
    expect(tidyPostcode(" sw1a  1aa ")).toBe("SW1A 1AA");
    expect(tidyPostcode("ab1")).toBe("AB1");
  });

  it("is stored as one line and read back the same", () => {
    expect(formatAddress(full)).toBe("47 Bridge Street, Aberdeen, AB1 2CD");
    for (const a of [
      full,
      { street: "Unit 3, The Arcade", town: "Leeds", postcode: "LS1 6AZ" },
      { street: "", town: "Leeds", postcode: "" },
      { street: "", town: "", postcode: "" },
    ]) {
      expect(addressProblem(a)).toBeNull();
      expect(parseAddress(formatAddress(a))).toEqual(a);
    }
  });

  it("reads addresses typed before the boxes", () => {
    for (const raw of [
      "47 Bridge Street\nAberdeen, AB1 2CD",
      "47 Bridge Street\nAberdeen\nAB1 2CD",
      "47 Bridge Street, Aberdeen ab12cd",
      "47 Bridge Street, Aberdeen, AB1 2CD, UK",
      "47 Bridge Street, AB1 2CD, Aberdeen",
    ]) {
      expect(parseAddress(raw)).toEqual(full);
    }
  });

  it("does not make up a town it cannot tell", () => {
    expect(parseAddress("Unit 3, 47 Bridge Street, AB1 2CD")).toEqual({ street: "Unit 3, 47 Bridge Street", town: "", postcode: "AB1 2CD" });
    expect(parseAddress("Bridge Street AB1 2CD")).toEqual({ street: "Bridge Street", town: "", postcode: "AB1 2CD" });
    expect(parseAddress("47 Bridge Street")).toEqual({ street: "47 Bridge Street", town: "", postcode: "" });
  });

  it("says what is missing or wrong", () => {
    expect(addressProblem({ ...full, town: " " })).toBe("town");
    expect(addressProblem({ ...full, postcode: "" })).toBe("postcodeMissing");
    expect(addressProblem({ ...full, postcode: "AB1" })).toBe("postcodeWrong");
    expect(addressProblem({ ...full, postcode: "ab12cd" })).toBeNull();
    expect(addressProblem({ street: "", town: "", postcode: "nope" })).toBe("postcodeWrong");
  });

  it("fits what is stored, with every box full", () => {
    expect(ADDRESS_MAX.street + ADDRESS_MAX.town + ADDRESS_MAX.postcode + 4).toBeLessThanOrEqual(SITE_ADDRESS_MAX);
  });
});
