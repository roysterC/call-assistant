import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { websiteVisitorLabel } from "@/lib/visitor-label";
import { enabledChannels, type Channel } from "@/lib/channel-flags";
import { conversationState, OUTCOME_WINDOW_MS, type ConversationState } from "@/lib/conversation-state";

type NormalizedConversation = {
  id: string;
  channel: Channel;
  contactName: string | null;
  identifier: string; // phone, siteId+sessionId, IG scoped id, or Messenger PSID
  lastMessage: string | null;
  lastMessageAt: string;
  isRead: boolean;
  starred: boolean;
  status: string;
  createdAt: string;
  messageCount: number;
  lead: {
    id: string;
    name: string | null;
    company: string | null;
  } | null;
  siteName?: string;
  // Social-channel profile data, populated for IG/FB only.
  // Used by the conversation list + contact panel to render avatars
  // and @handles instead of an opaque externalUserId.
  profilePicUrl?: string | null;
  handle?: string | null;
  /** Whether it needs someone, Kikai has it, or it is done, and what happened (conversation-state.ts). */
  state?: ConversationState;
  /** Who sent the last message: "user" (the client), "assistant" (Kikai), "agent" (staff). */
  lastRole?: string | null;
  /** Website only, for the state: "human" once staff took over. */
  handoffState?: string | null;
};

/** What every channel's row is listed with: its lead, how many messages, and the last one. */
const LIST_INCLUDE = {
  lead: { select: { id: true, name: true, company: true } },
  _count: { select: { messages: true } },
  messages: { orderBy: { createdAt: "desc" }, take: 1, select: { content: true, role: true } },
} as const;

/** The fields every channel's row has, from any of the three tables. */
function listed(c: {
  id: string;
  lastMessageAt: Date;
  createdAt: Date;
  isRead: boolean;
  starred: boolean;
  status: string;
  lead: NormalizedConversation["lead"];
  _count: { messages: number };
  messages: Array<{ content: string; role: string }>;
}) {
  return {
    id: c.id,
    lastMessage: c.messages[0]?.content || null,
    lastRole: c.messages[0]?.role ?? null,
    lastMessageAt: c.lastMessageAt.toISOString(),
    isRead: c.isRead,
    starred: c.starred,
    status: c.status,
    createdAt: c.createdAt.toISOString(),
    messageCount: c._count.messages,
    lead: c.lead,
  };
}

/** Case-insensitive "contains", as Prisma writes it. */
const like = (search: string) => ({ contains: search, mode: "insensitive" as const });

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

    const base = {
      organizationId: ctx.organizationId,
      ...(filter === "unread"
        ? { isRead: false }
        : filter === "starred"
          ? { starred: true }
          : filter === "recent"
            ? { lastMessageAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } }
            : {}),
    };
    const leadNamed = search ? { lead: { name: like(search) } } : null;
    const orderBy = { lastMessageAt: "desc" } as const;

    const whatsapp = async (): Promise<[NormalizedConversation[], number]> => {
      const where = search
        ? { ...base, OR: [{ contactName: like(search) }, { phoneNumber: { contains: search } }, leadNamed!] }
        : base;
      const [rows, total] = await Promise.all([
        prisma.whatsAppConversation.findMany({ where, include: LIST_INCLUDE, orderBy, take }),
        prisma.whatsAppConversation.count({ where }),
      ]);
      return [
        rows.map((c) => ({
          ...listed(c),
          channel: "whatsapp",
          contactName: c.contactName || c.lead?.name || null,
          identifier: c.phoneNumber,
        })),
        total,
      ];
    };

    const website = async (): Promise<[NormalizedConversation[], number]> => {
      const where = search
        ? { ...base, OR: [{ visitorName: like(search) }, { visitorEmail: like(search) }, leadNamed!] }
        : base;
      const [rows, total] = await Promise.all([
        prisma.websiteConversation.findMany({
          where,
          include: { ...LIST_INCLUDE, site: { select: { name: true, siteId: true } } },
          orderBy,
          take,
        }),
        prisma.websiteConversation.count({ where }),
      ]);
      return [
        rows.map((c) => ({
          ...listed(c),
          channel: "website",
          contactName: c.visitorName || c.lead?.name || null,
          identifier: c.visitorEmail || websiteVisitorLabel(c.sessionId),
          siteName: c.site.name,
          handoffState: c.handoffState,
        })),
        total,
      ];
    };

    // Instagram and Messenger share one table.
    const social = async (): Promise<[NormalizedConversation[], number]> => {
      const channels = (["instagram", "facebook"] as const).filter(wanted);
      const where = {
        ...base,
        channel: { in: [...channels] },
        ...(search ? { OR: [{ contactName: like(search) }, { externalUserId: { contains: search } }, leadNamed!] } : {}),
      };
      const [rows, total] = await Promise.all([
        prisma.socialConversation.findMany({ where, include: LIST_INCLUDE, orderBy, take }),
        prisma.socialConversation.count({ where }),
      ]);
      return [
        rows.map((c) => ({
          ...listed(c),
          channel: c.channel as "instagram" | "facebook",
          contactName: c.contactName || c.lead?.name || null,
          // Not Meta's own sender id, which reads like a 16-digit phone
          // number: the list falls back through the name, the @handle and
          // the channel's name.
          identifier: "",
          profilePicUrl: c.profilePicUrl,
          handle: c.contactHandle,
        })),
        total,
      ];
    };

    // One channel at a time (each its rows and its count together), so one
    // inbox holds at most two database connections, as the polling allows for.
    const parts: Array<[NormalizedConversation[], number]> = [];
    if (wanted("whatsapp")) parts.push(await whatsapp());
    if (wanted("website")) parts.push(await website());
    if (wanted("instagram") || wanted("facebook")) parts.push(await social());

    // Newest last message first, across the channels.
    const results = parts
      .flatMap(([rows]) => rows)
      .sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
    const total = parts.reduce((n, [, count]) => n + count, 0);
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
async function addStates(organizationId: string, rows: NormalizedConversation[]): Promise<void> {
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
