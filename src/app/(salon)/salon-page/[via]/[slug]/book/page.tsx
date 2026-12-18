import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { CREAM } from "@/components/online-booking/fonts";
import { BookingFlow } from "@/components/online-booking/booking-flow";
import { BookingFlowFromQuery } from "@/components/online-booking/booking-flow-from-query";
import { loadCachedSalonPage } from "@/lib/online-booking/cached-page";

/**
 * Book online with a salon, on its own site. ?service= opens on the times for
 * that service; ?start= (with ?service=) on the last step; ?treatment= on
 * choosing among that treatment's services (a tile on the salon's page).
 *
 * Cached as the salon's page is (../page.tsx): the same for every visitor.
 * The query is read in the browser (BookingFlowFromQuery), and free times
 * and the booking itself go to the live API (src/app/api/book), never cached.
 */
export const revalidate = 60;
export const dynamicParams = true;
export function generateStaticParams(): { via: string; slug: string }[] {
  return [];
}
/** The phone's own bar above the page in the page's cream, not the app's green. */
export const viewport: Viewport = { themeColor: CREAM };

type Props = { params: Promise<{ via: string; slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { via, slug } = await params;
  const { online } = await loadCachedSalonPage(via, slug, "/book");
  return { title: `Book · ${online.salon.name}` };
}

export default async function CachedBookPage({ params }: Props) {
  const { via, slug } = await params;
  const { online, urls } = await loadCachedSalonPage(via, slug, "/book");
  const flow = { salon: online.salon, takesBookings: online.takesBookings, mode: "page" as const, homeHref: urls.home };
  return (
    // The cached HTML carries the flow as it opens with no query; in the
    // browser it opens where the link asked.
    <Suspense fallback={<BookingFlow {...flow} />}>
      <BookingFlowFromQuery {...flow} />
    </Suspense>
  );
}
