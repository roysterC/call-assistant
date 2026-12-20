import { NextRequest, NextResponse } from "next/server";
import { loadOnlineSalon } from "@/lib/online-booking";
import { clientIpFromHeaders, rateLimit } from "@/lib/rate-limit";
import { linkOrigin } from "@/lib/app-origin";
import { actionEmail, sendEmail } from "@/lib/email";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";
import { createReview, moreReviews, parseReview } from "@/lib/reviews";

/**
 * The reviews on a salon's page (src/lib/reviews.ts).
 *
 *   GET ?skip=N        → { reviews }: the next ones after the N newest, for Show more
 *   POST { rating, text, name, email, company } → { review, name }
 *
 * A review goes up as soon as it is posted, and the client is emailed a
 * link to change or delete it. Public by design: rate-limited by address
 * and by email, with a field no person fills in to catch bots.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ip = clientIpFromHeaders(req.headers);
  if (!rateLimit("reviews-read", ip, { tokens: 30, refillPerSecond: 1 }).allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  const { slug } = await params;
  const online = await loadOnlineSalon(slug, { photos: false });
  if (!online) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const skip = Number(req.nextUrl.searchParams.get("skip") ?? 0) || 0;
  return NextResponse.json({ reviews: await moreReviews(online.organizationId, skip, 12) });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ip = clientIpFromHeaders(req.headers);
  if (!rateLimit("review-write", ip, { tokens: 3, refillPerSecond: 1 / 300 }).allowed) {
    return NextResponse.json({ error: "Too many reviews from here. Please try again later." }, { status: 429 });
  }
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  if (typeof body.company === "string" && body.company.trim()) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const parsed = parseReview({ rating: body.rating, text: body.text, name: body.name, email: body.email });
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const { slug } = await params;
  const online = await loadOnlineSalon(slug, { photos: false });
  if (!online) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!rateLimit("review-write-email", `${online.organizationId}:${parsed.review.email}`, { tokens: 2, refillPerSecond: 1 / 3600 }).allowed) {
    return NextResponse.json({ error: "You've already left a review here today. Use the link we emailed you to change it." }, { status: 429 });
  }

  try {
    const { review, token } = await createReview(online.organizationId, parsed.review);
    await refreshSalonPages(online.organizationId);
    const first = parsed.review.name.split(" ")[0];
    const url = `${linkOrigin(req.nextUrl.origin)}/your-review/${token}`;
    await sendEmail(
      actionEmail({
        to: parsed.review.email,
        subject: `Your review of ${online.salon.name}`,
        heading: `Thanks for your review, ${first}`,
        lines: [`It's up on ${online.salon.name}'s page now. To change what you wrote, or delete it, use this link.`],
        button: "Change or delete it",
        url,
        footer: "Keep this email: the link is the only way to change your review. If you didn't write it, use the link to delete it.",
        salon: online.salon.name,
      })
    ).catch(() => null);
    return NextResponse.json({ review, name: first }, { status: 201 });
  } catch (err) {
    console.error("[REVIEWS] Could not post a review:", err);
    return NextResponse.json({ error: "Sorry, something went wrong and your review didn't post. Try again." }, { status: 500 });
  }
}
