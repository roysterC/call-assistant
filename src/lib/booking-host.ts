/**
 * The addresses salons' pages are given out on: their own,
 * <slug>.getkikai.com (SALON_DOMAIN, below), or book.getkikai.com/<slug>,
 * rather than app.getkikai.com/s/<slug>. With both set, book.getkikai.com
 * keeps serving the booking script and embeds, and a salon's page there
 * sends the visitor on to the salon's own address (the page does, once it
 * knows the salon exists: booking-host-server.ts).
 *
 * Set by BOOKING_URL on the server (e.g. https://book.getkikai.com), pointed
 * at the same app by DNS and Caddy. Unset, nothing here does anything: the
 * pages stay at /s/<slug> on whatever address the app has.
 *
 * On the booking address only the public booking pages exist. The CRM, its
 * login and its API are not served there at all, so nothing private is ever
 * reachable on the name salons put on their flyers and Instagram bios.
 *
 * Plain code, no Next.js: src/proxy.ts applies it.
 */

/**
 * What the booking address serves as it is: folders, exact paths, and the
 * site's icons. Exact rather than prefixes, so a salon called "iconic-hair"
 * is a salon, not an icon.
 */
const PASS_DIRS = ["/_next/", "/api/book/", "/api/health/", "/embed/book/", "/api/website-chat/", "/pay/", "/api/pay/"];
const PASS_EXACT = [
  // The script that puts booking in a salon's own website.
  "/book.js",
  // The salon's chat on its page (siteChatSiteId): the widget, its page and
  // its API, all public, as on any website the chat is put on.
  "/widget.js",
  "/embed",
  "/robots.txt",
  // Browser error reports from the booking pages (instrumentation-client.ts).
  "/api/monitoring",
  "/api/health",
];
const ICON_FILE = /^\/(favicon|icon|apple-icon)[\w-]*\.(ico|png|svg|jpg)$/;

function passes(pathname: string): boolean {
  return PASS_EXACT.includes(pathname) || PASS_DIRS.some((d) => pathname.startsWith(d)) || ICON_FILE.test(pathname);
}

const SLUG = "[a-z0-9][a-z0-9-]{0,62}";
const SALON_PATH = new RegExp(`^/(${SLUG})(/book)?/?$`);
const OLD_SALON_PATH = new RegExp(`^/s/(${SLUG})(/book)?/?$`);

/** The booking address's origin, from BOOKING_URL, or null when not set up. */
export function bookingOrigin(raw: string | undefined = process.env.BOOKING_URL): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** The hostname a request was made to, as Caddy passed it on. */
export function requestHostname(headers: Headers, fallback: string): string {
  const raw = headers.get("x-forwarded-host")?.split(",")[0] || headers.get("host") || fallback;
  return raw.trim().toLowerCase().replace(/:\d+$/, "");
}

/**
 * The domain salons get an address of their own under: <slug>.<SALON_DOMAIN>
 * (production: getkikai.com, so a salon is at maison-nails.getkikai.com).
 * Null when not set up, and then salons stay on BOOKING_URL or /s/<slug>.
 *
 * Needs a wildcard DNS record (*.getkikai.com) to this box and Caddy issuing
 * each salon's certificate on demand, asking /api/salon-tls first: README,
 * "Salons' pages".
 */
export function salonDomain(raw: string | undefined = process.env.SALON_DOMAIN): string | null {
  const v = raw?.trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  return v && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) ? v : null;
}

/**
 * Names under the salon domain that are never a salon's: our own addresses,
 * and ones a mail server, a status page or the marketing site may want. A
 * salon given one of these keeps its page on the booking address instead.
 */
export const RESERVED_SUBDOMAINS: readonly string[] = [
  "www", "app", "book", "api", "admin", "dashboard", "login", "auth", "account", "billing",
  "mail", "email", "webmail", "smtp", "imap", "pop", "mx", "autodiscover", "autoconfig",
  "ns1", "ns2", "dns", "cdn", "static", "assets", "media", "img", "files",
  "status", "help", "support", "docs", "blog", "news", "shop", "store",
  "staging", "dev", "test", "demo", "beta", "preview", "m", "go", "link", "links",
];

/**
 * Whether a salon with this slug can have <slug>.<domain>: a label DNS and
 * Let's Encrypt accept (no dash at either end, none of the "ab--" form,
 * kept for encoded names), and not one of ours.
 */
export function hasOwnSubdomain(slug: string): boolean {
  return (
    new RegExp(`^${SLUG}$`).test(slug) &&
    !slug.endsWith("-") &&
    slug.slice(2, 4) !== "--" &&
    !RESERVED_SUBDOMAINS.includes(slug)
  );
}

/** The hostnames the app itself answers on (AUTH_URL, NEXTAUTH_URL, BOOKING_URL): never a salon's. */
function appHostnames(env: Record<string, string | undefined> = process.env): string[] {
  return [env.AUTH_URL, env.NEXTAUTH_URL, env.BOOKING_URL].flatMap((u) => {
    try {
      return u ? [new URL(u).hostname.toLowerCase()] : [];
    } catch {
      return [];
    }
  });
}

/** The salon whose own address `hostname` is, or null. */
export function salonFromHost(hostname: string, domain: string | null, notHosts: string[] = appHostnames()): string | null {
  if (!domain || notHosts.includes(hostname)) return null;
  const suffix = `.${domain}`;
  if (!hostname.endsWith(suffix)) return null;
  const label = hostname.slice(0, -suffix.length);
  return hasOwnSubdomain(label) ? label : null;
}

/** A salon's own address, https://<slug>.<domain>, or null when it has none. */
export function salonOrigin(slug: string, domain: string | null): string | null {
  return domain && hasOwnSubdomain(slug) ? `https://${slug}.${domain}` : null;
}

export function isBookingHost(hostname: string, origin: string | null): boolean {
  return origin !== null && new URL(origin).hostname === hostname;
}

/**
 * A salon's pages: on its own address when it has one, else on the booking
 * address when there is one, else /s/<slug> on the app. Paths are for links
 * on the address the request came in on; the absolute ones are where the
 * pages are given out.
 */
export function salonUrls(
  slug: string,
  opts: { origin: string | null; onBookingHost: boolean; domain?: string | null; onSalonHost?: boolean }
): { home: string; book: string; absoluteHome: string | null; absoluteBook: string | null } {
  const own = salonOrigin(slug, opts.domain ?? null);
  const base = opts.onSalonHost ? "" : opts.onBookingHost ? `/${slug}` : `/s/${slug}`;
  const absolute = own ?? (opts.origin ? `${opts.origin}/${slug}` : null);
  return {
    home: base || "/",
    book: `${base}/book`,
    absoluteHome: own ? `${own}/` : absolute,
    absoluteBook: absolute ? `${absolute}/book` : null,
  };
}

export type HostRoute =
  | { kind: "pass" }
  | { kind: "rewrite"; path: string }
  | { kind: "redirect"; location: string }
  | { kind: "not_found" };

/**
 * Which address a cached salon page is being served on: the salon's own
 * (<slug>.getkikai.com), the booking address (book.getkikai.com/<slug>), or
 * the app's (/s/<slug>). A page's links and canonical address differ between
 * them, and a cached page cannot read the request's Host, so the proxy puts
 * it in the path it rewrites to.
 */
export type SalonPageVia = "own" | "book" | "app";

/**
 * Where the cached salon pages live (src/app/(salon)/salon-page): only ever
 * reached by the proxy's rewrites, never asked for by that name.
 */
export const CACHED_SALON_PAGES = "/salon-page";

/**
 * The page a salon's address is served from. The cached one,
 * /salon-page/<via>/<slug>, everywhere but one case: a salon that has an
 * address of its own (salonOrigin), opened somewhere else. Then /s/<slug>,
 * rendered for each request, which sends the visitor on to its address
 * with their whole query if the salon exists (sendToOwnAddress), and says
 * "not found" if not.
 */
export function salonPageRewrite(
  slug: string,
  book: boolean,
  via: SalonPageVia,
  domain: string | null
): string {
  const page = book ? "/book" : "";
  if (via !== "own" && salonOrigin(slug, domain)) return `/s/${slug}${page}`;
  return `${CACHED_SALON_PAGES}/${via}/${slug}${page}`;
}

/** The salon a cached-page path is for, and whether it is the booking flow; null for any other path. */
export function cachedSalonPageSlug(path: string): { slug: string; book: boolean } | null {
  const m = new RegExp(`^${CACHED_SALON_PAGES}/(?:own|book|app)/(${SLUG})(/book)?$`).exec(path);
  return m ? { slug: m[1], book: Boolean(m[2]) } : null;
}

/**
 * What a request to the booking address gets: a salon's page (rewritten onto
 * the page that serves it: salonPageRewrite), something the pages need, a
 * redirect, or nothing at all.
 */
export function routeOnBookingHost(
  pathname: string,
  search: string,
  origin: string,
  domain: string | null = null
): HostRoute {
  // The bare address: the company's own site, one level up
  // (book.getkikai.com -> getkikai.com).
  if (pathname === "/" || pathname === "") {
    const host = new URL(origin).hostname.split(".");
    const parent = host.length > 2 ? host.slice(1).join(".") : host.join(".");
    return { kind: "redirect", location: `${new URL(origin).protocol}//${parent}/` };
  }
  if (passes(pathname)) return { kind: "pass" };

  // An old /s/<slug> link: to the address it now has.
  const old = OLD_SALON_PATH.exec(pathname);
  if (old) return { kind: "redirect", location: `${origin}/${old[1]}${old[2] ?? ""}${search}` };

  // A salon with an address of its own is sent on by its page, which knows
  // whether the salon exists: a typo here gets "not found", never a
  // redirect to a name with no certificate.
  const m = SALON_PATH.exec(pathname);
  if (m) return { kind: "rewrite", path: salonPageRewrite(m[1], Boolean(m[2]), "book", domain) };

  return { kind: "not_found" };
}

/**
 * On the app's own address, a salon page asked for at /s/<slug> goes to the
 * booking address, so the links salons were given before keep working and
 * every page has one address. Null for anything else.
 */
export function redirectToBookingHost(pathname: string, search: string, origin: string): string | null {
  const m = OLD_SALON_PATH.exec(pathname);
  return m ? `${origin}/${m[1]}${m[2] ?? ""}${search}` : null;
}

/**
 * What a request on the app's own address gets, once the booking address
 * has had its say (redirectToBookingHost): a salon's page at /s/<slug> from
 * the page that serves it (salonPageRewrite), and the cached pages' own
 * path refused, so no one can ask for a salon's page "as served on" an
 * address it was not asked for on. Everything else passes.
 */
export function routeOnAppHost(pathname: string, domain: string | null): HostRoute {
  if (pathname === CACHED_SALON_PAGES || pathname.startsWith(`${CACHED_SALON_PAGES}/`)) return { kind: "not_found" };
  const m = OLD_SALON_PATH.exec(pathname);
  if (!m) return { kind: "pass" };
  const path = salonPageRewrite(m[1], Boolean(m[2]), "app", domain);
  // /s/<slug> itself: served where it was asked for.
  return path.startsWith(CACHED_SALON_PAGES) ? { kind: "rewrite", path } : { kind: "pass" };
}

/**
 * What a request to a salon's own address (<slug>.getkikai.com) gets: its
 * page at /, its booking flow at /book, what the pages need, or nothing.
 */
export function routeOnSalonHost(pathname: string, search: string, slug: string, domain: string): HostRoute {
  if (pathname === "/" || pathname === "") return { kind: "rewrite", path: salonPageRewrite(slug, false, "own", domain) };
  if (pathname === "/book" || pathname === "/book/") return { kind: "rewrite", path: salonPageRewrite(slug, true, "own", domain) };
  // Its own booking API and embed only, never another salon's under its name.
  const other = /^\/(?:api|embed)\/book\/([^/]+)/.exec(pathname);
  if (other && other[1] !== slug) return { kind: "not_found" };
  if (passes(pathname)) return { kind: "pass" };
  // Its own old /s/<slug> path, typed onto the new address.
  const old = OLD_SALON_PATH.exec(pathname);
  if (old && old[1] === slug) return { kind: "redirect", location: `https://${slug}.${domain}${old[2] ?? "/"}${search}` };
  return { kind: "not_found" };
}

/**
 * Whether `hostname` serves only salons' public pages (the booking address,
 * or a salon's own), so the CRM's chrome, session and crawl rules stay off it.
 */
export function servesOnlySalonPages(
  hostname: string,
  env: Record<string, string | undefined> = process.env
): boolean {
  return (
    isBookingHost(hostname, bookingOrigin(env.BOOKING_URL)) ||
    salonFromHost(hostname, salonDomain(env.SALON_DOMAIN), appHostnames(env)) !== null
  );
}
