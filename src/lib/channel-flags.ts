import { prisma } from "@/lib/prisma";

/**
 * The four messaging channels surfaced on the conversations page.
 *
 * Voice ("phone") doesn't show in the conversations tab and is excluded
 * here on purpose — it has its own page.
 */
export type Channel = "whatsapp" | "website" | "instagram" | "facebook";

const FLAG_FIELD: Record<Channel, "whatsappEnabled" | "chatbotEnabled" | "instagramEnabled" | "facebookEnabled"> = {
  whatsapp: "whatsappEnabled",
  website: "chatbotEnabled",
  instagram: "instagramEnabled",
  facebook: "facebookEnabled",
};

/**
 * Which channels are switched on for an organization: every one off when it
 * has no settings row, the safe default.
 *
 * Read by every conversation endpoint, so a channel a salon switches off
 * hides its conversations from the list and cannot be probed by direct URL
 * either; they stay in the database and come back if it is switched on.
 */
export async function enabledChannels(organizationId: string): Promise<Record<Channel, boolean>> {
  const settings = await prisma.organizationSettings.findUnique({
    where: { organizationId },
    select: { whatsappEnabled: true, chatbotEnabled: true, instagramEnabled: true, facebookEnabled: true },
  });
  const on = (c: Channel) => Boolean(settings?.[FLAG_FIELD[c]]);
  return { whatsapp: on("whatsapp"), website: on("website"), instagram: on("instagram"), facebook: on("facebook") };
}

/** Whether one channel is switched on for an organization (enabledChannels). */
export async function isChannelEnabled(organizationId: string, channel: Channel): Promise<boolean> {
  return (await enabledChannels(organizationId))[channel];
}
