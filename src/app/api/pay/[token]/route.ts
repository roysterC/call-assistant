import { NextRequest, NextResponse } from "next/server";
import { openCheckout, payView } from "@/lib/deposits/payments";
import { clientIpFromHeaders, rateLimit } from "@/lib/rate-limit";

/**
 * A client's deposit, by the link only they were given (src/lib/deposits):
 * GET says where it stands, for the page waiting to hear it is paid; POST
 * gives Stripe's page to pay it on.
 */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  // One look every few seconds, from a few people on a salon's wifi.
  if (!rateLimit("pay-read", clientIpFromHeaders(req.headers), { tokens: 60, refillPerSecond: 1 }).allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  const found = await payView((await params).token);
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ state: found.view.state, textSent: found.view.textSent });
}

export async function POST(req: NextRequest, { params }: Params) {
  if (!rateLimit("pay-open", clientIpFromHeaders(req.headers), { tokens: 10, refillPerSecond: 1 / 10 }).allowed) {
    return NextResponse.json({ error: "Too many tries. Please wait a minute." }, { status: 429 });
  }
  const found = await payView((await params).token);
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const page = await openCheckout(found.payment.id);
  if (page.ok) return NextResponse.json({ url: page.url });
  if (page.reason === "stripe") {
    return NextResponse.json({ error: "The payment page would not open. Please try again in a minute." }, { status: 502 });
  }
  // Paid or let go since the page was opened: it shows which.
  return NextResponse.json({ error: "This has changed since you opened it.", reload: true }, { status: 409 });
}
