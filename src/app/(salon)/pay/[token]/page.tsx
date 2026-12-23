import type { Metadata, Viewport } from "next";
import { CREAM } from "@/components/online-booking/fonts";
import { brandStyle } from "@/components/online-booking/format";
import { PayPage } from "@/components/online-booking/pay-page";
import { salonDomain, bookingOrigin, salonUrls } from "@/lib/booking-host";
import { checkPaid, payView } from "@/lib/deposits/payments";
import { DEFAULT_BRAND_COLOR } from "@/lib/online-booking/catalogue";

/**
 * A client's deposit (src/lib/deposits), from the link only they were given:
 * what it is for and the terms, a button to Stripe's page, and, back from
 * there, that they are booked. Never indexed.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your deposit", robots: { index: false, follow: false } };
export const viewport: Viewport = { themeColor: CREAM };

export default async function PayDepositPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ paid?: string }>;
}) {
  const [{ token }, { paid }] = await Promise.all([params, searchParams]);
  let found = await payView(token);
  const back = paid === "1";
  if (found && back && found.payment.status === "awaiting") {
    // Often quicker than Stripe's own notice.
    await checkPaid(found.payment);
    found = await payView(token);
  }
  const salon = found?.view.salon;
  const urls = salon?.booksOnline
    ? salonUrls(salon.slug, { origin: bookingOrigin(), domain: salonDomain(), onBookingHost: false })
    : null;
  return (
    <PayPage
      token={token}
      view={found?.view ?? null}
      justPaid={back}
      bookUrl={urls ? (urls.absoluteBook ?? urls.book) : null}
      style={brandStyle(salon?.brandColor || DEFAULT_BRAND_COLOR, CREAM)}
    />
  );
}
