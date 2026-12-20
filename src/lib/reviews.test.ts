import { describe, expect, it } from "vitest";
import { hashToken, parseReview, shownName } from "./reviews";

describe("shownName", () => {
  it("shows the first name and the last name's initial", () => {
    expect(shownName("Sarah Kent")).toBe("Sarah K.");
    expect(shownName("  mai  thi   lan ")).toBe("mai L.");
    expect(shownName("Sarah")).toBe("Sarah");
    expect(shownName("Đào Ánh")).toBe("Đào Á.");
  });
});

describe("parseReview", () => {
  const ok = { rating: 5, text: "Lovely", name: "Jane Example", email: "Jane@Example.com" };
  it("takes a full review, the email in lower case", () => {
    expect(parseReview(ok)).toEqual({ ok: true, review: { rating: 5, text: "Lovely", name: "Jane Example", email: "jane@example.com" } });
  });
  it("asks for a rating from one to five", () => {
    expect(parseReview({ ...ok, rating: 0 }).ok).toBe(false);
    expect(parseReview({ ...ok, rating: 6 }).ok).toBe(false);
    expect(parseReview({ ...ok, rating: 4.5 }).ok).toBe(false);
  });
  it("needs words, a name and an email", () => {
    expect(parseReview({ ...ok, text: " " }).ok).toBe(false);
    expect(parseReview({ ...ok, name: "" }).ok).toBe(false);
    expect(parseReview({ ...ok, email: "" }).ok).toBe(false);
    expect(parseReview({ ...ok, email: "jane@" }).ok).toBe(false);
  });
});

describe("hashToken", () => {
  it("never stores the token itself", () => {
    expect(hashToken("abc")).not.toContain("abc");
    expect(hashToken("abc")).toBe(hashToken("abc"));
  });
});
