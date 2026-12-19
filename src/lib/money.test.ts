import { describe, expect, it } from "vitest";
import { parseMoney } from "./money";

describe("parseMoney", () => {
  it("reads pounds and pence as typed", () => {
    expect(parseMoney("12.50")).toBe(1250);
    expect(parseMoney("£3")).toBe(300);
    expect(parseMoney(" 1,250 ")).toBe(125000);
  });

  it("reads a comma before the last one or two digits as a decimal point", () => {
    // A phone set to a comma-decimal region: 12,50 is twelve pounds fifty, not £1,250.
    expect(parseMoney("12,50")).toBe(1250);
    expect(parseMoney("12,5")).toBe(1250);
  });

  it("gives null for what is not a price", () => {
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("")).toBeNull();
  });
});
