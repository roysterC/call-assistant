/**
 * One way into the three conversation tables (WhatsApp, website, and social
 * for Instagram and Messenger together) for the inbox's per-conversation
 * endpoints: which channel a request is about, and the changes they make.
 *
 * The tables stay separate on purpose (AGENTS.md, "Three conversation tables
 * stay separate"); this is the cheaper step it describes, so that each
 * endpoint is written once rather than once per table.
 */

import { NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isChannelEnabled, type Channel } from "@/lib/channel-flags";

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
export function isSocial(channel: Channel): channel is "instagram" | "facebook" {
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

/** Marks a conversation read: false if it is not the salon's. */
export async function markRead(channel: Channel, id: string, organizationId: string): Promise<boolean> {
  const where = { id, organizationId };
  const data = { isRead: true };
  const { count } =
    channel === "website"
      ? await prisma.websiteConversation.updateMany({ where, data })
      : channel === "whatsapp"
        ? await prisma.whatsAppConversation.updateMany({ where, data })
        : await prisma.socialConversation.updateMany({ where: { ...where, channel }, data });
  return count > 0;
}
