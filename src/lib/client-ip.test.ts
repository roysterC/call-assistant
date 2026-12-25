import { describe, expect, it } from "vitest";
import { clientIp, networkOf } from "./client-ip";

describe("clientIp", () => {
  it("takes the address the proxy wrote, not one the client did", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 9.9.9.9" }))).toBe("9.9.9.9");
  });

  it("ignores an X-Real-IP the client sent past Caddy", () => {
    expect(clientIp(new Headers({ "x-real-ip": "6.6.6.6", "x-forwarded-for": "9.9.9.9" }))).toBe("9.9.9.9");
  });

  it("falls back to X-Real-IP when there is no X-Forwarded-For", () => {
    expect(clientIp(new Headers({ "x-real-ip": "9.9.9.9" }))).toBe("9.9.9.9");
  });

  it("is null when the proxy says nothing", () => {
    expect(clientIp(new Headers())).toBeNull();
    expect(clientIp(new Headers({ "x-forwarded-for": " " }))).toBeNull();
  });
});

describe("networkOf", () => {
  it("keeps an IPv4 address whole, however it is written", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("gives every IPv6 address one home can use the same key", () => {
    const home = "2001:db8:12:34::/64";
    expect(networkOf("2001:db8:12:34:aaaa:bbbb:cccc:dddd")).toBe(home);
    expect(networkOf("2001:0DB8:0012:0034::1")).toBe(home);
    expect(networkOf("2001:db8:12:34::")).toBe(home);
    expect(networkOf("2001:db8:12:35::1")).not.toBe(home);
    expect(networkOf("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(networkOf("::1")).toBe("0:0:0:0::/64");
  });

  it("gives back what is not an address as it came", () => {
    for (const odd of ["unknown", "", "1:2", "a::b::c", "2001:db8:zzzz::1", "1:2:3:4:5:6:7:8:9"]) {
      expect(networkOf(odd)).toBe(odd);
    }
  });
});
