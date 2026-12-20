import type { Metadata, Viewport } from "next";
import { CREAM } from "@/components/online-booking/fonts";
import { YourReview } from "@/components/online-booking/your-review";
import { reviewByToken } from "@/lib/reviews";
import { brandStyle } from "@/components/online-booking/format";
import { DEFAULT_BRAND_COLOR } from "@/lib/online-booking/catalogue";

/**
 * A client's own review, from the link emailed when they posted it
 * (src/lib/reviews.ts): change the stars and words, or delete it. The link
 * is the proof it is theirs, so the page is never indexed.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your review", robots: { index: false, follow: false } };
export const viewport: Viewport = { themeColor: CREAM };

export default async function YourReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await reviewByToken(token);
  const salonName = found ? found.organization.settings?.businessName?.trim() || found.organization.name : null;
  return (
    <YourReview
      token={token}
      review={found ? { rating: found.rating, text: found.text, name: found.name } : null}
      salonName={salonName}
      salonPath={found?.organization.slug ? `/s/${found.organization.slug}#reviews` : null}
      style={brandStyle(found?.organization.settings?.siteBrandColor || DEFAULT_BRAND_COLOR, CREAM)}
    />
  );
}
