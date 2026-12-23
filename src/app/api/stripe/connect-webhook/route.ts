import { NextRequest, NextResponse } from "next/server";
import { processEvent } from "@/lib/stripe-events";
import { verifyStripeEvent } from "@/lib/stripe-webhook";

/**
 * Stripe's notices about salons' own accounts, where their clients' deposits
 * are paid (src/lib/deposits). A second address from Kikai's billing one
 * (../webhook) because Stripe has a second list of endpoints for them, each
 * with its own secret: STRIPE_CONNECT_WEBHOOK_SECRET. Made in the Stripe
 * dashboard for "events on connected accounts", with:
 *   checkout.session.completed, account.updated,
 *   account.application.deauthorized, charge.refunded,
 *   charge.dispute.created, charge.dispute.closed
 */
export async function POST(req: NextRequest) {
  const body = await req.text();
  const event = verifyStripeEvent(body, req.headers.get("stripe-signature"), process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? "");
  // Without an account it is Kikai's own billing, which this address is not for.
  if (!event?.account) return NextResponse.json({ error: "Bad signature" }, { status: 400 });

  try {
    const outcome = await processEvent(event);
    if (outcome === "busy") return NextResponse.json({ received: true, outcome }, { status: 409 });
    return NextResponse.json({ received: true, outcome });
  } catch (e) {
    // A 500 has Stripe send it again later; why it failed is in the log.
    console.error(`[STRIPE CONNECT WEBHOOK] ${event.type} ${event.id} failed:`, e);
    return NextResponse.json({ error: "Not handled" }, { status: 500 });
  }
}
