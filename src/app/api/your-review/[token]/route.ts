import { NextRequest, NextResponse } from "next/server";
import { clientIpFromHeaders, rateLimit } from "@/lib/rate-limit";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";
import { changeReview, deleteReview } from "@/lib/reviews";

/**
 * A client changing or deleting their own review, from the link they were
 * emailed when they posted it (src/app/(salon)/your-review/[token]). The
 * link is the only proof it is theirs.
 *
 *   PATCH { rating, text } → { ok }
 *   DELETE                 → { ok }
 */
export const dynamic = "force-dynamic";

function limited(req: NextRequest) {
  return !rateLimit("your-review", clientIpFromHeaders(req.headers), { tokens: 10, refillPerSecond: 1 / 30 }).allowed;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (limited(req)) return NextResponse.json({ error: "Too many changes. Please wait a few minutes." }, { status: 429 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { token } = await params;
  const res = await changeReview(token, { rating: body.rating, text: body.text });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  await refreshSalonPages(res.organizationId);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (limited(req)) return NextResponse.json({ error: "Too many changes. Please wait a few minutes." }, { status: 429 });
  const { token } = await params;
  const res = await deleteReview(token);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  await refreshSalonPages(res.organizationId);
  return NextResponse.json({ ok: true });
}
