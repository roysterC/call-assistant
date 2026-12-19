/**
 * One way into the three conversation tables (WhatsApp, website, and social
 * for Instagram and Messenger together) for the inbox's endpoints: which
 * channel a request is about and whether it is on, the inbox list and one
 * conversation (the reads, one function per table), and the star, read and
 * persona-reset writes, and "dealt with".
 *
 * The tables stay separate on purpose (AGENTS.md, "Three conversation tables
 * stay separate"); this is the cheaper step it describes, so that a new
 * channel is added here. The staff reply and the take-over / hand-back
 * (conversations/[id]/reply and handoff) are website-only by design and use
 * its table directly.
 */

import { NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isChannelEnabled, type Channel } from "@/lib/channel-flags";
import { websiteVisitorLabel } from "@/lib/visitor-label";
import { conversationState, OUTCOME_WINDOW_MS, type ConversationState } from "@/lib/conversation-state";

export const CHANNELS: readonly Channel[] = ["whatsapp", "website", "instagram", "facebook"];

/**
 * The channel a request names (`?channel=`, WhatsApp when it names none),
 * if it is switched on for the salon. Otherwise the response to send: 400
 * for a channel that does not exist, and 404 for one that is off, as for an
 * unknown conversation, so a switched-off channel cannot be probed by URL.
 */
export async function requestedChannel(req: Request, organizationId: string): Promise<Channel | NextResponse> {
  const raw = new URL(req.url).searchParams.get("channel") || "whatsapp";
  const channel = CHANNELS.find((c) => c === raw);
  if (!channel) return NextResponse.json({ error: "Invalid channel" }, { status: 400 });
  if (!(await isChannelEnabled(organizationId, channel))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return channel;
}

/** Instagram and Messenger, which share the social table. */
function isSocial(channel: Channel): channel is "instagram" | "facebook" {
  return channel === "instagram" || channel === "facebook";
}

/** Each channel's table, for the changes Prisma cannot make in one statement. */
const TABLE: Record<Channel, string> = {
  whatsapp: "ca_whatsapp_conversations",
  website: "ca_website_conversations",
  instagram: "ca_social_conversations",
  facebook: "ca_social_conversations",
};

/**
 * One UPDATE … RETURNING on a salon's own conversation, so a change that
 * depends on the row (a toggle) cannot be lost to two clicks at once. Null
 * when the conversation is not the salon's or does not exist.
 */
async function updateReturning<T>(channel: Channel, id: string, organizationId: string, set: Prisma.Sql, returning: Prisma.Sql): Promise<T | null> {
  // The table name comes from TABLE, never from the request. Instagram and
  // Messenger share a table: the row must be of the channel that was checked.
  const ofChannel = isSocial(channel) ? Prisma.sql` AND channel = ${channel}` : Prisma.empty;
  const rows = await prisma.$queryRaw<T[]>(Prisma.sql`
    UPDATE ${Prisma.raw(`"${TABLE[channel]}"`)}
    SET ${set}
    WHERE id = ${id} AND "organizationId" = ${organizationId}${ofChannel}
    RETURNING ${returning}
  `);
  return rows[0] ?? null;
}

/** Stars or unstars a conversation: its new state, or null if it is not the salon's. */
export async function toggleStar(channel: Channel, id: string, organizationId: string): Promise<boolean | null> {
  const row = await updateReturning<{ starred: boolean }>(channel, id, organizationId, Prisma.sql`starred = NOT starred`, Prisma.sql`starred`);
  return row?.starred ?? null;
}

/**
 * Starts the AI afresh from now: its later replies only read the messages
 * after this, while the inbox still shows them all. When, or null if the
 * conversation is not the salon's.
 */
export async function resetPersona(channel: Channel, id: string, organizationId: string): Promise<Date | null> {
  const row = await updateReturning<{ personaResetAt: Date }>(
    channel,
    id,
    organizationId,
    Prisma.sql`"personaResetAt" = NOW()`,
    Prisma.sql`"personaResetAt"`
  );
  return row?.personaResetAt ?? null;
}

/**
 * Sets fields on a salon's own conversation: false if it is not the salon's
 * (or, with `upTo`, if a message came in after it).
 */
async function update(
  channel: Channel,
  id: string,
  organizationId: string,
  data: { isRead?: boolean; dealtWithAt?: Date | null },
  upTo?: Date,
  dealtAt?: Date
): Promise<boolean> {
  const where = {
    id,
    organizationId,
    ...(upTo ? { lastMessageAt: { lte: upTo } } : {}),
    ...(dealtAt ? { dealtWithAt: dealtAt } : {}),
  };
  const { count } =
    channel === "website"
      ? await prisma.websiteConversation.updateMany({ where, data })
      : channel === "whatsapp"
        ? await prisma.whatsAppConversation.updateMany({ where, data })
        : await prisma.socialConversation.updateMany({ where: { ...where, channel }, data });
  return count > 0;
}

/** Marks a conversation read: false if it is not the salon's. */
export async function markRead(channel: Channel, id: string, organizationId: string): Promise<boolean> {
  return update(channel, id, organizationId, { isRead: true });
}

/**
 * The client's messages up to `seen` (the newest one on the screen of
 * whoever pressed it), dealt with outside Kikai: answered on WhatsApp, say,
 * or by phone. The chat leaves "Needs you" until they write again
 * (conversation-state.ts). "newer" when a message came in after `seen`,
 * which nobody has read yet: nothing is marked, so it can't be hidden.
 */
export async function markDealtWith(
  channel: Channel,
  id: string,
  organizationId: string,
  seen: Date
): Promise<"ok" | "newer" | "missing"> {
  if (await update(channel, id, organizationId, { isRead: true, dealtWithAt: seen }, seen)) return "ok";
  const where = { id, organizationId };
  const exists =
    channel === "website"
      ? await prisma.websiteConversation.count({ where })
      : channel === "whatsapp"
        ? await prisma.whatsAppConversation.count({ where })
        : await prisma.socialConversation.count({ where: { ...where, channel } });
  return exists ? "newer" : "missing";
}

/**
 * Undoes "dealt with" (the snack's Undo): the chat needs someone again. Only
 * while it is still the mark that person made (`seen`), so a colleague's
 * later one stays. False otherwise, or if it is not the salon's.
 */
export async function clearDealtWith(channel: Channel, id: string, organizationId: string, seen: Date): Promise<boolean> {
  return update(channel, id, organizationId, { dealtWithAt: null }, undefined, seen);
}

// ── Reading ─────────────────────────────────────────────────────────────────
// What the inbox shows, from each table: one function per table below, so a
// new channel adds one here and one in loadConversation.

/** A conversation as the inbox list shows it, from any of the tables. */
export type ListedConversation = {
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
  /** When someone marked the client's last message dealt with, for the state. */
  dealtWithAt?: string | null;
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
  dealtWithAt: Date | null;
  createdAt: Date;
  isRead: boolean;
  starred: boolean;
  status: string;
  lead: ListedConversation["lead"];
  _count: { messages: number };
  messages: Array<{ content: string; role: string }>;
}) {
  return {
    id: c.id,
    lastMessage: c.messages[0]?.content || null,
    lastRole: c.messages[0]?.role ?? null,
    lastMessageAt: c.lastMessageAt.toISOString(),
    dealtWithAt: c.dealtWithAt?.toISOString() ?? null,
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

/**
 * The salon's conversations on `channels`, newest first per table, at most
 * `take` from each, and how many match in all. One table at a time (its rows
 * and its count together), so one inbox holds at most two database
 * connections, as the polling allows for.
 */
export async function listConversations(q: {
  organizationId: string;
  /** The channels to list, already checked as switched on. */
  channels: Channel[];
  filter: string | null;
  search: string | null;
  take: number;
}): Promise<{ rows: ListedConversation[]; total: number }> {
  const { filter, search, take } = q;
  const base = {
    organizationId: q.organizationId,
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

  const whatsapp = async (): Promise<[ListedConversation[], number]> => {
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

  const website = async (): Promise<[ListedConversation[], number]> => {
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
  const social = async (): Promise<[ListedConversation[], number]> => {
    const channels = (["instagram", "facebook"] as const).filter((c) => q.channels.includes(c));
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

  const parts: Array<[ListedConversation[], number]> = [];
  if (q.channels.includes("whatsapp")) parts.push(await whatsapp());
  if (q.channels.includes("website")) parts.push(await website());
  if (q.channels.some(isSocial)) parts.push(await social());
  return { rows: parts.flatMap(([rows]) => rows), total: parts.reduce((n, [, count]) => n + count, 0) };
}

/** Every channel's conversation comes with its lead and its messages, oldest first. */
const include = { lead: true, messages: { orderBy: { createdAt: "asc" } } } as const;

/** One conversation with its lead and messages, and what only its channel has. */
export async function loadConversation(channel: Channel, where: { id: string; organizationId: string }) {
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

/** What a conversation's state is worked out from (conversation-state.ts). */
export type StateRow = Pick<ListedConversation, "id" | "channel" | "lead" | "lastMessageAt" | "lastRole" | "handoffState" | "dealtWithAt" | "state">;

/**
 * Each conversation's state, for the list and for one opened on its own: what its client's latest booking and callback
 * were, read in two queries for the whole page, then conversation-state.ts.
 */
export async function addStates(organizationId: string, rows: StateRow[]): Promise<void> {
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
      dealtWithAt: r.dealtWithAt ? new Date(r.dealtWithAt) : null,
      booking: booking ? { createdAt: booking.createdAt, service: booking.serviceText, startsAt: booking.startsAt } : null,
      callback: callback ? { createdAt: callback.createdAt, pending: callback.status === "pending" } : null,
      now,
    });
  }
}
