import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { markRead, requestedChannel } from "@/lib/conversation-store";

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

    if (!(await markRead(channel, id, ctx.organizationId))) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ id, isRead: true });
  } catch (error) {
    console.error("[READ API] Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
