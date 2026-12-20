import { describe, expect, it } from "vitest";
import { parseEnquiry } from "./enquiries";

describe("parseEnquiry", () => {
  const ok = { service: "Acrylic full set", name: " Jane  Example ", phone: "07700 900123", email: "", note: " A floral set " };
  it("takes a name and a mobile; email and message are optional", () => {
    const r = parseEnquiry(ok);
    expect(r.ok && r.enquiry).toEqual({ service: "Acrylic full set", name: "Jane Example", phone: "+447700900123", email: null, note: "A floral set" });
  });
  it("says which field is wrong", () => {
    expect(parseEnquiry({ ...ok, name: "" })).toMatchObject({ ok: false, field: "name" });
    expect(parseEnquiry({ ...ok, phone: "12" })).toMatchObject({ ok: false, field: "phone" });
    expect(parseEnquiry({ ...ok, email: "jane@" })).toMatchObject({ ok: false, field: "email" });
  });
  it("keeps a valid email, in lower case", () => {
    const r = parseEnquiry({ ...ok, email: "Jane@Example.com" });
    expect(r.ok && r.enquiry.email).toBe("jane@example.com");
  });
});
