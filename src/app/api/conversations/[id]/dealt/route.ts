import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { clearDealtWith, markDealtWith, requestedChannel } from "@/lib/conversation-store";

/**
 * The client's last message, dealt with outside Kikai: answered in the
 * WhatsApp, Instagram or Messenger app, or by phone. The chat leaves "Needs
 * you" until the client writes again (src/lib/conversation-state.ts).
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  try {
    const { id } = await params;
    const channel = await requestedChannel(req, ctx.organizationId);
    if (channel instanceof NextResponse) return channel;

    // The newest message on the screen of whoever pressed it.
    const body = await req.json().catch(() => null);
    const seen = new Date(typeof body?.seen === "string" ? body.seen : NaN);
    if (Number.isNaN(seen.getTime())) {
      return NextResponse.json({ error: "seen: the time of the newest message shown" }, { status: 400 });
    }

    const result = await markDealtWith(channel, id, ctx.organizationId, seen);
    if (result === "missing") return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (result === "newer") {
      return NextResponse.json({ error: "A new message came in", newer: true }, { status: 409 });
    }
    return NextResponse.json({ id, dealtWith: true });
  } catch (error) {
    console.error("[DEALT API] Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** Undo: the chat needs someone again (the snack's Undo after "Dealt with"). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  try {
    const { id } = await params;
    const channel = await requestedChannel(req, ctx.organizationId);
    if (channel instanceof NextResponse) return channel;

    // The mark being undone: the time it was made up to.
    const seen = new Date(req.nextUrl.searchParams.get("seen") ?? NaN);
    if (Number.isNaN(seen.getTime())) {
      return NextResponse.json({ error: "seen: the mark to undo" }, { status: 400 });
    }
    if (!(await clearDealtWith(channel, id, ctx.organizationId, seen))) {
      return NextResponse.json({ error: "Changed since, or not found" }, { status: 409 });
    }
    return NextResponse.json({ id, dealtWith: false });
  } catch (error) {
    console.error("[DEALT API] Undo error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
