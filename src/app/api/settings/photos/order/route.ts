/**
 * The gallery's order (src/lib/photos), for Settings › Website & booking.
 *
 *   PUT { ids: [...] }   every work photo's id, once, in the order to show
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { reorderWork } from "@/lib/photos";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";

export async function PUT(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids) && body.ids.every((x) => typeof x === "string") ? (body.ids as string[]) : null;
  if (!ids) return NextResponse.json({ error: "Send every photo's id, in order." }, { status: 400 });
  const ok = await reorderWork(ctx.organizationId, ids);
  if (ok) await refreshSalonPages(ctx.organizationId);
  return ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "The photos changed while you were arranging them. Reload and try again." }, { status: 409 });
}
