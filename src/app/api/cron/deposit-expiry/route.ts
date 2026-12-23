import { NextRequest, NextResponse } from "next/server";
import { cronAuthorised } from "@/lib/cron-auth";
import { removeOldCards } from "@/lib/deposits/cards";
import { releaseUnpaid } from "@/lib/deposits/payments";
import { stripeConfigured } from "@/lib/stripe-billing";

/**
 * Frees the time of every booking whose deposit was not paid in time
 * (src/lib/deposits/payments.ts). Called every five minutes by
 * call-assistant-deposits.timer. Also removes saved cards no longer needed.
 */
export async function POST(req: NextRequest) {
  if (!cronAuthorised(req)) {
    console.warn("[CRON] Rejected deposit run: bad or missing CRON_SECRET");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!stripeConfigured()) return NextResponse.json({ skipped: "Stripe is not configured" });
  const released = await releaseUnpaid();
  return NextResponse.json({ ...released, cards: await removeOldCards() });
}
