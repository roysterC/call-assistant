import { NextRequest, NextResponse } from "next/server";
import { linkOrigin } from "@/lib/app-origin";
import { refreshConnect, startConnect } from "@/lib/deposits/connect";
import { depositsAvailable } from "@/lib/deposits/available";
import { refuseIfRestricted } from "@/lib/plan-access";
import { isErrorResponse, requireTenant } from "@/lib/tenant";

/**
 * The salon's own Stripe account, for deposits (src/lib/deposits/connect.ts):
 * GET says where it stands, as Stripe has it now; POST gives the link to
 * Stripe's form, to set it up or finish it. The owner's alone: it is their
 * business's bank account.
 */
export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  if (!depositsAvailable()) return NextResponse.json({ status: null });
  try {
    return NextResponse.json({ status: await refreshConnect(ctx.organizationId) });
  } catch (e) {
    console.error("[DEPOSITS] Could not read the salon's Stripe account:", e);
    return NextResponse.json({ error: "Stripe did not answer" }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  if (!depositsAvailable()) return NextResponse.json({ error: "Deposits are not set up" }, { status: 503 });
  const paused = await refuseIfRestricted(ctx.organizationId, ctx);
  if (paused) return paused;
  try {
    return NextResponse.json({ url: await startConnect(ctx.organizationId, linkOrigin(req.nextUrl.origin)) });
  } catch (e) {
    console.error("[DEPOSITS] Could not start Stripe's set-up:", e);
    return NextResponse.json({ error: "Stripe did not answer" }, { status: 502 });
  }
}
