import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { isSocial, requestedChannel } from "@/lib/conversation-store";
import type { Channel } from "@/lib/channel-flags";
import { websiteVisitorLabel } from "@/lib/visitor-label";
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
    });
  } catch (error) {
    console.error("[CONVERSATION API] GET error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

/** Every channel's conversation comes with its lead and its messages, oldest first. */
const include = { lead: true, messages: { orderBy: { createdAt: "asc" } } } as const;

/** One conversation with its lead and messages, and what only its channel has. */
async function loadConversation(channel: Channel, where: { id: string; organizationId: string }) {
  if (channel === "website") {
    const conv = await prisma.websiteConversation.findFirst({
      where,
      include: { ...include, site: { select: { name: true, siteId: true, botName: true } } },
    });
    if (!conv) return null;
    return {
      conv,
      own: {
        channel: "website" as const,
        // The label the list shows, so a conversation keeps its name when opened.
        contactName: conv.visitorName || conv.lead?.name || conv.visitorEmail || websiteVisitorLabel(conv.sessionId),
        phoneNumber: conv.visitorPhone || "",
        visitorEmail: conv.visitorEmail,
        visitorPhone: conv.visitorPhone,
        // Which side is handling it: the status line and the take-over and
        // hand-back button both read it.
        handoffState: conv.handoffState,
        userAgent: conv.userAgent,
        referrer: conv.referrer,
        site: conv.site,
      },
    };
  }
  if (isSocial(channel)) {
    // Instagram and Messenger share a table: only the channel that was checked.
    const conv = await prisma.socialConversation.findFirst({ where: { ...where, channel }, include });
    if (!conv) return null;
    return {
      conv,
      own: {
        channel: conv.channel,
        contactName: conv.contactName,
        // No phone number: externalUserId is Meta's own sender id, and shown
        // as one it put "4399588490370035" under the name. The inbox falls
        // back to the @handle or the channel's name.
        phoneNumber: "",
        profilePicUrl: conv.profilePicUrl,
        handle: conv.contactHandle,
      },
    };
  }
  const conv = await prisma.whatsAppConversation.findFirst({ where, include });
  if (!conv) return null;
  return { conv, own: { channel: "whatsapp" as const, contactName: conv.contactName, phoneNumber: conv.phoneNumber } };
}
