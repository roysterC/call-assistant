import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { loadOnlineSalon } from "@/lib/online-booking";
import { bookingOrigin, salonDomain, salonOrigin, salonUrls, type SalonPageVia } from "@/lib/booking-host";

/**
 * What the cached salon pages (src/app/(salon)/salon-page) are built from:
 * the salon, and its page addresses for the address the page is being served
 * on, which the proxy puts in the path (`via`: src/lib/booking-host.ts,
 * salonPageRewrite), since a cached page cannot read the request's Host.
 *
 * Once per render (React's cache): the page and its title share one load.
 */
export const loadCachedSalonPage = cache(async (viaRaw: string, slug: string, path: "/" | "/book") => {
  const via = parseVia(viaRaw);
  if (!via) notFound();
  const online = await loadOnlineSalon(slug);
  if (!online) notFound();
  const domain = salonDomain();
  const own = salonOrigin(online.salon.slug, domain);
  // The proxy sends a salon with an address of its own here only on that
  // address: anywhere else it goes to /s/<slug>, which sends the visitor on
  // with their query. Should one arrive here all the same (SALON_DOMAIN
  // changed under a running proxy), on to its address, query or not.
  if (own && via !== "own") redirect(`${own}${path}`);
  if (!own && via === "own") notFound();
  const urls = salonUrls(online.salon.slug, {
    origin: bookingOrigin(),
    domain,
    onBookingHost: via === "book",
    onSalonHost: via === "own",
  });
  return { online, urls };
});

function parseVia(raw: string): SalonPageVia | null {
  return raw === "own" || raw === "book" || raw === "app" ? raw : null;
}
