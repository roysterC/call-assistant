import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const findUnique = vi.fn();
const queryRaw = vi.fn();
const updateMany = { website: vi.fn(), whatsapp: vi.fn(), social: vi.fn() };
const count = { website: vi.fn(), whatsapp: vi.fn(), social: vi.fn() };
vi.mock("@/lib/prisma", () => ({
  prisma: {
    organizationSettings: { findUnique },
    $queryRaw: queryRaw,
    websiteConversation: { updateMany: updateMany.website, count: count.website },
    whatsAppConversation: { updateMany: updateMany.whatsapp, count: count.whatsapp },
    socialConversation: { updateMany: updateMany.social, count: count.social },
  },
}));

const { markDealtWith, markRead, requestedChannel, resetPersona, toggleStar } = await import("./conversation-store");
const { enabledChannels } = await import("./channel-flags");

const on = { whatsappEnabled: true, chatbotEnabled: true, instagramEnabled: true, facebookEnabled: false };
const req = (q = "") => new Request(`http://x/api/conversations/c1${q}`);

beforeEach(() => vi.clearAllMocks());

describe("the channel a request is about", () => {
  it("is WhatsApp when none is named, and the named one when it is on", async () => {
    findUnique.mockResolvedValue(on);
    expect(await requestedChannel(req(), "org")).toBe("whatsapp");
    expect(await requestedChannel(req("?channel=instagram"), "org")).toBe("instagram");
  });

  it("is refused when it does not exist (400) or is switched off (404)", async () => {
    findUnique.mockResolvedValue(on);
    const bad = await requestedChannel(req("?channel=sms"), "org");
    expect(bad).toBeInstanceOf(NextResponse);
    expect((bad as NextResponse).status).toBe(400);
    const off = await requestedChannel(req("?channel=facebook"), "org");
    expect((off as NextResponse).status).toBe(404);
  });

  it("is never on for a salon with no settings", async () => {
    findUnique.mockResolvedValue(null);
    expect(await enabledChannels("org")).toEqual({ whatsapp: false, website: false, instagram: false, facebook: false });
    expect(((await requestedChannel(req(), "org")) as NextResponse).status).toBe(404);
  });
});

describe("the changes", () => {
  it("star and reset in one statement on the channel's own table, scoped to the salon", async () => {
    queryRaw.mockResolvedValueOnce([{ starred: true }]);
    expect(await toggleStar("facebook", "c1", "org")).toBe(true);
    const sql = queryRaw.mock.calls[0][0];
    expect(sql.sql).toContain('UPDATE "ca_social_conversations"');
    expect(sql.sql).toContain("starred = NOT starred");
    // Instagram and Messenger share the table: only a Messenger row is reached.
    expect(sql.sql).toContain("AND channel = ");
    expect(sql.values).toEqual(["c1", "org", "facebook"]);

    const at = new Date();
    queryRaw.mockResolvedValueOnce([{ personaResetAt: at }]);
    expect(await resetPersona("website", "c1", "org")).toBe(at);
    expect(queryRaw.mock.calls[1][0].sql).toContain('UPDATE "ca_website_conversations"');
    expect(queryRaw.mock.calls[1][0].values).toEqual(["c1", "org"]);
  });

  it("say so when the conversation is not the salon's", async () => {
    queryRaw.mockResolvedValue([]);
    expect(await toggleStar("whatsapp", "c1", "other")).toBeNull();
    expect(await resetPersona("whatsapp", "c1", "other")).toBeNull();
    updateMany.whatsapp.mockResolvedValue({ count: 0 });
    expect(await markRead("whatsapp", "c1", "other")).toBe(false);
  });

  it("mark read on the right table", async () => {
    updateMany.social.mockResolvedValue({ count: 1 });
    expect(await markRead("instagram", "c1", "org")).toBe(true);
    expect(updateMany.social).toHaveBeenCalledWith({ where: { id: "c1", organizationId: "org", channel: "instagram" }, data: { isRead: true } });
    expect(updateMany.website).not.toHaveBeenCalled();
  });
});

describe("dealt with", () => {
  const seen = new Date("2026-12-01T10:00:00Z");

  it("marks the messages up to the one on screen, read and dealt with, on the chat's own table", async () => {
    updateMany.whatsapp.mockResolvedValue({ count: 1 });
    expect(await markDealtWith("whatsapp", "c1", "org", seen)).toBe("ok");
    expect(updateMany.whatsapp).toHaveBeenCalledWith({
      where: { id: "c1", organizationId: "org", lastMessageAt: { lte: seen } },
      data: { isRead: true, dealtWithAt: seen },
    });
  });

  it("marks nothing when a message came in after the one on screen, and says so", async () => {
    updateMany.social.mockResolvedValue({ count: 0 });
    count.social.mockResolvedValue(1);
    expect(await markDealtWith("facebook", "c1", "org", seen)).toBe("newer");
    expect(count.social).toHaveBeenCalledWith({ where: { id: "c1", organizationId: "org", channel: "facebook" } });
  });

  it("is missing for a chat that is not the salon's", async () => {
    updateMany.website.mockResolvedValue({ count: 0 });
    count.website.mockResolvedValue(0);
    expect(await markDealtWith("website", "c1", "other", seen)).toBe("missing");
  });
});
