/**
 * A member of staff's own place on the team (Settings › Team, their own edit
 * window): everyone may change their own details, though only an owner
 * changes the rest of Settings.
 *
 *   GET → { technicianId }   whose window is theirs (null: not on the team)
 *   PUT { name, role, phone, bio, workingDays, ownHours, takesBookings,
 *         doesAllServices, serviceIds }
 *       → { team }           their details saved, the team as it is now
 *
 * Not their email (it is their sign-in) or their access (Owner or Staff):
 * those stay as they are, whatever is sent. Saved as an owner's save would be
 * (src/lib/technicians.ts), so a new name follows onto their bookings.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { refuseIfRestricted } from "@/lib/plan-access";
import { DuplicateTechnicianName, loadTeam, syncTeam } from "@/lib/technicians";
import { syncSalonServices } from "@/lib/services-backfill";
import { catalogueForEditor, saveTeamServices, servicesInTables, withServiceLinks } from "@/lib/services";
import { servicesOf } from "@/lib/catalogue";
import { openWeekdays, parseBusinessHours } from "@/lib/business-hours";
import { constrainWorkingDays, parseStylists, type Stylist } from "@/lib/salon-config";
import { refreshSalonPages } from "@/lib/online-booking/page-cache";

async function mine(organizationId: string, userId: string) {
  return prisma.technician.findFirst({ where: { organizationId, userId, archivedAt: null }, select: { id: true } });
}

export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const me = await mine(ctx.organizationId, ctx.userId);
  return NextResponse.json({ technicianId: me?.id ?? null });
}

export async function PUT(req: NextRequest) {
  const ctx = await requireTenant(req, { members: true });
  if (isErrorResponse(ctx)) return ctx;
  const paused = await refuseIfRestricted(ctx.organizationId, ctx);
  if (paused) return paused;

  const me = await mine(ctx.organizationId, ctx.userId);
  if (!me) return NextResponse.json({ error: "You're not on the team." }, { status: 404 });

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const [sent] = raw && typeof raw === "object" ? parseStylists([{ ...raw, name: raw.name }]) : [];
  if (!sent) return NextResponse.json({ error: "Add your name.", code: "name" }, { status: 400 });

  try {
    if (!(await servicesInTables(prisma, ctx.organizationId))) {
      await prisma.$transaction((tx) => syncSalonServices(tx, ctx.organizationId), { timeout: 30_000, maxWait: 10_000 });
    }
    const saved = await loadTeam(prisma, ctx.organizationId);
    if (!saved) return NextResponse.json({ error: "You're not on the team." }, { status: 404 });
    const services = servicesOf(await catalogueForEditor(prisma, ctx.organizationId));
    const team = await withServiceLinks(prisma, ctx.organizationId, saved, services);
    const at = team.findIndex((s) => s.id === me.id);
    if (at < 0) return NextResponse.json({ error: "You're not on the team." }, { status: 404 });

    // Theirs to change: all but their email, sign-in, access and calendar.
    const was = team[at];
    const next: Stylist = {
      ...was,
      name: sent.name,
      role: sent.role,
      phone: sent.phone,
      bio: sent.bio ?? "",
      workingDays: sent.workingDays,
      ...(sent.ownHours ? { ownHours: sent.ownHours } : { ownHours: undefined }),
      takesBookings: sent.takesBookings !== false,
      doesAllServices: sent.doesAllServices ?? true,
      serviceIds: sent.doesAllServices === false ? (sent.serviceIds ?? []) : [],
      services: [],
    };
    if (!next.ownHours) delete next.ownHours;
    const list = team.map((s, i) => (i === at ? next : s));

    const settings = await prisma.organizationSettings.findUnique({ where: { organizationId: ctx.organizationId }, select: { businessHours: true } });
    const constrained = constrainWorkingDays(list, openWeekdays(parseBusinessHours(settings?.businessHours)));

    const result = await prisma.$transaction(
      async (tx) => {
        const { team: synced } = await syncTeam(tx, ctx.organizationId, constrained);
        const withIds = await saveTeamServices(tx, ctx.organizationId, synced);
        await tx.organizationSettings.update({
          where: { organizationId: ctx.organizationId },
          data: { teamMembers: withIds as unknown as Prisma.InputJsonValue },
        });
        return withIds;
      },
      { timeout: 30_000, maxWait: 10_000 }
    );

    await refreshSalonPages(ctx.organizationId);
    return NextResponse.json({ team: result });
  } catch (e) {
    if (e instanceof DuplicateTechnicianName) {
      return NextResponse.json({ error: `Someone on the team is already called "${e.name}". Use a different name.`, code: "sameName" }, { status: 400 });
    }
    console.error("[TEAM ME] save failed:", e);
    return NextResponse.json({ error: "Your details couldn't be saved. Try again." }, { status: 500 });
  }
}
