import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { requestedChannel, resetPersona } from "@/lib/conversation-store";

/**
 * Starts the AI afresh on a conversation: its later replies only see history
 * from now on, ignoring earlier turns that may have referenced an old persona
 * or system prompt. The inbox still shows the full history; only prompt
 * construction is affected (each channel's handler filters its `findMany` by
 * `createdAt >= personaResetAt`).
 *
 * The non-destructive alternative to deleting old assistant messages: the
 * client's messages stay visible, leads stay attached, and the operator can
 * scroll back through context if needed.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;

  try {
    const { id } = await params;
    const channel = await requestedChannel(req, ctx.organizationId);
    if (channel instanceof NextResponse) return channel;

    const personaResetAt = await resetPersona(channel, id, ctx.organizationId);
    if (personaResetAt === null) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ id, personaResetAt });
  } catch (error) {
    console.error("[PERSONA-RESET API] Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
