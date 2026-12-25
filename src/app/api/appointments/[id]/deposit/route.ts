/**
 * A booking's deposit, from its card in the diary (src/lib/deposits/desk.ts).
 *
 * GET: whether one can be asked for, and how much the salon's settings make it.
 * POST { action, amountMinor? }: "ask", "resend", "paid_in_person", "waive",
 * "refund", "charge" (a saved card) or "remove_card". Answers with the booking's payments as they now stand.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isErrorResponse, requireTenant } from "@/lib/tenant";
import { refuseIfRestricted } from "@/lib/plan-access";
import { askForDeposit, chargeCard, deskView, dropCard, paidInPerson, refundDeposit, resendLink, waiveDeposit, type DeskResult } from "@/lib/deposits/desk";
import { PAYMENT_SUMMARY_SELECT } from "@/lib/deposits/summary";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  try {
    const view = await deskView(ctx.organizationId, (await params).id);
    return view ? NextResponse.json(view) : NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    console.error("[DEPOSITS API] GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  try {
    const { id } = await params;
    const body = ((await req.json().catch(() => null)) ?? {}) as { action?: unknown; amountMinor?: unknown };
    if (body.action === "ask") {
      // A paused plan takes no new money; what is already asked for can still be settled.
      const paused = await refuseIfRestricted(ctx.organizationId, ctx);
      if (paused) return paused;
    }
    const org = ctx.organizationId;
    const actions: Record<string, () => Promise<DeskResult>> = {
      ask: () => askForDeposit(org, id, body.amountMinor),
      resend: () => resendLink(org, id),
      paid_in_person: () => paidInPerson(org, id, body.amountMinor),
      waive: () => waiveDeposit(org, id),
      refund: () => refundDeposit(org, id),
      charge: () => chargeCard(org, id),
      remove_card: () => dropCard(org, id),
    };
    const act = typeof body.action === "string" && Object.hasOwn(actions, body.action) ? actions[body.action] : null;
    if (!act) return NextResponse.json({ error: `action must be one of: ${Object.keys(actions).join(", ")}` }, { status: 400 });
    const result = await act();
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    const payments = await prisma.payment.findMany({
      where: { appointmentId: id, organizationId: org },
      select: PAYMENT_SUMMARY_SELECT,
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ ...result, payments });
  } catch (error) {
    console.error("[DEPOSITS API] POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
