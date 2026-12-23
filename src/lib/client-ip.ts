/**
 * Who a request came from, as the web server in front of the app says.
 *
 * Production is behind Caddy, which replaces X-Forwarded-For with the
 * address it saw (it trusts no proxy before it), and passes X-Real-IP
 * through as the client sent it. nginx, if it ever comes back, appends to
 * X-Forwarded-For. So the last X-Forwarded-For entry is the one the proxy
 * wrote, either way; anything before it, and X-Real-IP behind Caddy, can say
 * whatever the client likes. X-Real-IP is only read when there is no
 * X-Forwarded-For at all.
 *
 * Shared by the login throttle and every rate limit, so they cannot disagree
 * about who someone is.
 */
export function clientIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  const last = forwarded?.split(",").pop()?.trim();
  if (last) return last;
  return headers.get("x-real-ip")?.trim() || null;
}

/**
 * The part of an address one customer has: all of an IPv4 address, and the
 * first half of an IPv6 one. A home or phone on IPv6 is given a whole /64 and
 * can use a new address in it for every request, so limiting each address
 * limits nobody. An IPv4 address written the IPv6 way (::ffff:1.2.3.4) is
 * the IPv4 one. Anything that is not an address is given back as it came.
 */
export function networkOf(ip: string): string {
  const address = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (!address.includes(":")) return ip;
  const v4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address);
  if (v4) return v4[1];
  const halves = address.split("::");
  if (halves.length > 2) return ip;
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const head = groups(halves[0]);
  const tail = groups(halves[1]);
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return ip;
  const all = [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (!all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
  return `${all.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
