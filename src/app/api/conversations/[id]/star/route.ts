import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { requestedChannel, toggleStar } from "@/lib/conversation-store";

/**
 * Stars or unstars a conversation, as one UPDATE … RETURNING
 * (conversation-store.ts): reading the flag first and writing its opposite
 * lost one of two quick clicks.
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

    const starred = await toggleStar(channel, id, ctx.organizationId);
    if (starred === null) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ id, starred });
  } catch (error) {
    console.error("[STAR API] Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
