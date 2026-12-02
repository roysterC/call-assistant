import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { enabledChannels, type Channel } from "@/lib/channel-flags";
import { conversationState, OUTCOME_WINDOW_MS } from "@/lib/conversation-state";
import { CHANNELS, listConversations, type ListedConversation } from "@/lib/conversation-store";

export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;

  try {
    const { searchParams } = new URL(req.url);
    const pageRaw = parseInt(searchParams.get("page") || "1");
    const limitRaw = parseInt(searchParams.get("limit") || "50");
    const filter = searchParams.get("filter");
    const search = searchParams.get("search");
    const channel = searchParams.get("channel") || "all";

    // A switched-off channel lists nothing, though its conversations stay in
    // the database until it is switched back on (channel-flags.ts).
    const enabled = await enabledChannels(ctx.organizationId);
    const wanted = (c: Channel) => enabled[c] && (channel === "all" || channel === c);

    // Clamp untrusted inputs. Max limit 100; max page 500 (hard stop on
    // runaway deep-paging — a tenant hitting page 501 has bigger problems).
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 50, 1), 100);
    const page = Math.min(Math.max(Number.isFinite(pageRaw) ? pageRaw : 1, 1), 500);

    // Window each channel query to `limit * page` rows so the merge-sort
    // across channels remains correct up to the requested page without
    // fetching the entire dataset. Capped at 1000 per channel.
    const take = Math.min(limit * page, 1000);

    const { rows, total } = await listConversations({
      organizationId: ctx.organizationId,
      channels: CHANNELS.filter(wanted),
      filter,
      search,
      take,
    });

    // Newest last message first, across the channels.
    const results = rows.sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
    const start = (page - 1) * limit;
    const conversations = results.slice(start, start + limit);
    await addStates(ctx.organizationId, conversations);

    return NextResponse.json({
      conversations,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("[CONVERSATIONS API] GET error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

/**
 * Each conversation's state: what its client's latest booking and callback
 * were, read in two queries for the whole page, then conversation-state.ts.
 */
async function addStates(organizationId: string, rows: ListedConversation[]): Promise<void> {
  const leadIds = [...new Set(rows.map((r) => r.lead?.id).filter((x): x is string => Boolean(x)))];
  const oldest = rows.reduce((t, r) => Math.min(t, new Date(r.lastMessageAt).getTime()), Date.now());
  const since = new Date(oldest - OUTCOME_WINDOW_MS);
  // Quotes waiting for a price, by chat: a quote belongs to its conversation,
  // not to a client, who may not have given a number yet.
  const waiting = await prisma.quote.findMany({
    where: { organizationId, status: "requested", conversationId: { in: rows.map((r) => r.id) } },
    select: { channel: true, conversationId: true, createdAt: true, items: true },
  });
  const [bookings, callbacks] = leadIds.length
    ? await Promise.all([
        prisma.appointment.findMany({
          where: { organizationId, leadId: { in: leadIds }, status: { not: "cancelled" }, createdAt: { gte: since } },
          select: { leadId: true, createdAt: true, serviceText: true, startsAt: true },
          orderBy: { createdAt: "desc" },
        }),
        prisma.callback.findMany({
          where: { organizationId, leadId: { in: leadIds }, createdAt: { gte: since } },
          select: { leadId: true, createdAt: true, status: true },
          orderBy: { createdAt: "desc" },
        }),
      ])
    : [[], []];
  const now = new Date();
  for (const r of rows) {
    const last = new Date(r.lastMessageAt);
    // The newest one made by the time of the chat's last message (and a moment after).
    const fits = (at: Date) => at.getTime() <= last.getTime() + 5 * 60 * 1000;
    const booking = r.lead ? bookings.find((b) => b.leadId === r.lead!.id && fits(b.createdAt)) : undefined;
    const callback = r.lead ? callbacks.find((c) => c.leadId === r.lead!.id && fits(c.createdAt)) : undefined;
    const quote = waiting.find((q) => q.conversationId === r.id && q.channel === r.channel);
    r.state = conversationState({
      quote: quote ? { createdAt: quote.createdAt, designs: Array.isArray(quote.items) ? quote.items.length : 1 } : null,
      lastRole: r.lastRole ?? null,
      lastMessageAt: last,
      handoffState: r.handoffState,
      booking: booking ? { createdAt: booking.createdAt, service: booking.serviceText, startsAt: booking.startsAt } : null,
      callback: callback ? { createdAt: callback.createdAt, pending: callback.status === "pending" } : null,
      now,
    });
  }
}
