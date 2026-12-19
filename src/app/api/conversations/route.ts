import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { enabledChannels, type Channel } from "@/lib/channel-flags";
import { addStates, CHANNELS, listConversations } from "@/lib/conversation-store";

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
