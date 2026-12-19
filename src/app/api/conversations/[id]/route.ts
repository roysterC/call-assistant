import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { addStates, loadConversation, requestedChannel, type StateRow } from "@/lib/conversation-store";
import type { Channel } from "@/lib/channel-flags";
import { conversationExtras } from "@/lib/conversation-client";
import { getSalonConfig } from "@/lib/booking";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  try {
    const { id } = await params;
    // Gated like the list: a switched-off channel 404s even by direct link.
    const channel = await requestedChannel(req, ctx.organizationId);
    if (channel instanceof NextResponse) return channel;

    // The salon's own conversation only: an id alone never reaches another's.
    const where = { id, organizationId: ctx.organizationId };
    const found = await loadConversation(channel, where);
    if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { conv, own } = found;

    const extras = await conversationExtras({
      organizationId: ctx.organizationId,
      channel: own.channel,
      conversationId: conv.id,
      conversationStartedAt: conv.createdAt,
      leadId: conv.leadId,
      messages: conv.messages,
      timeZone: (await getSalonConfig(ctx.organizationId)).timeZone,
    });

    // Where it stands, worked out as the list does: a chat opened from a
    // link, or one a filter has since hidden, still says whether it needs you.
    const last = conv.messages[conv.messages.length - 1];
    const row: StateRow = {
      id: conv.id,
      channel: own.channel as Channel,
      lead: conv.lead ? { id: conv.lead.id, name: conv.lead.name, company: conv.lead.company } : null,
      lastMessageAt: conv.lastMessageAt.toISOString(),
      lastRole: last?.role ?? null,
      handoffState: "handoffState" in own ? own.handoffState : null,
      dealtWithAt: conv.dealtWithAt?.toISOString() ?? null,
    };
    await addStates(ctx.organizationId, [row]);

    // Hand-picked, one shape for every channel: spreading the row leaked
    // internal columns (waId, organizationId) and let the channels drift apart.
    return NextResponse.json({
      ...extras,
      id: conv.id,
      ...own,
      status: conv.status,
      isRead: conv.isRead,
      starred: conv.starred,
      createdAt: conv.createdAt,
      lastMessageAt: conv.lastMessageAt,
      personaResetAt: conv.personaResetAt,
      lead: conv.lead,
      messages: conv.messages,
      state: row.state,
    });
  } catch (error) {
    console.error("[CONVERSATION API] GET error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
