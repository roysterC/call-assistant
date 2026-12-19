import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { getSalonConfig } from "@/lib/booking";
import { resolvePeriod, shiftPeriod } from "@/lib/sales-period";
import { salonDate } from "@/lib/calendar-layout";
import { listPriceLookup } from "@/lib/takings";
import { channelOf, summariseBooked } from "@/lib/booked-value";

const PERIODS = ["week", "month", "year", "all"] as const;
type Period = (typeof PERIODS)[number];

/** The most bookings summed for a period. */
const CAP = 50000;
const SELECT = {
  id: true,
  createdAt: true,
  startsAt: true,
  serviceText: true,
  amountMinor: true,
  notes: true,
  lead: { select: { name: true, anonymisedAt: true } },
} as const;

/**
 * What Kikai has booked the salon this week, month or year, or ever:
 * the bookings the receptionist made on a call or in a chat, by when they
 * were made, cancelled ones left out.
 *
 * With it, for a week, month or year: the same stretch of the one before
 * (to the same point, so a month half gone is set against half of the last),
 * and the newest of the bookings themselves, each opening in the diary.
 *
 *   GET /api/insights/booked?period=month
 */
export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;

  try {
    const period = (new URL(req.url).searchParams.get("period") || "month") as Period;
    if (!PERIODS.includes(period)) {
      return NextResponse.json({ error: `period must be one of: ${PERIODS.join(", ")}` }, { status: 400 });
    }

    const orgId = ctx.organizationId;
    const cfg = await getSalonConfig(orgId);
    const today = salonDate(new Date(), cfg.timeZone);
    const window = period === "all" ? null : resolvePeriod(period, today, cfg.timeZone);

    const now = new Date();
    const booked = (from: Date | null, to: Date | null) =>
      prisma.appointment.findMany({
        where: {
          organizationId: orgId,
          source: "voice",
          status: { not: "cancelled" },
          ...(from && to ? { createdAt: { gte: from, lt: to } } : {}),
        },
        select: SELECT,
        orderBy: { createdAt: "asc" },
        take: CAP,
      });

    // The one before, cut at the same point: how far into this one we are.
    const before = window ? resolvePeriod(period as Exclude<Period, "all">, shiftPeriod(period as Exclude<Period, "all">, today, -1), cfg.timeZone) : null;
    const elapsed = window ? Math.max(0, now.getTime() - new Date(window.from).getTime()) : 0;
    const beforeTo = before ? new Date(Math.min(new Date(before.to).getTime(), new Date(before.from).getTime() + elapsed)) : null;

    const [rows, earlier] = await Promise.all([
      booked(window ? new Date(window.from) : null, window ? new Date(window.to) : null),
      before && beforeTo ? booked(new Date(before.from), beforeTo) : Promise.resolve(null),
    ]);
    const priceOf = listPriceLookup(cfg);
    // The newest fifty: from the end of the list, unless it was cut short at
    // its cap, when the end is not the newest and they are asked for apart.
    const newest =
      rows.length < CAP
        ? rows.slice(-50).reverse()
        : await prisma.appointment.findMany({
            where: {
              organizationId: orgId,
              source: "voice",
              status: { not: "cancelled" },
              ...(window ? { createdAt: { gte: new Date(window.from), lt: new Date(window.to) } } : {}),
            },
            select: SELECT,
            orderBy: { createdAt: "desc" },
            take: 50,
          });

    return NextResponse.json({
      period,
      // The first day counted: the window's, or the first booking Kikai made.
      from: window ? window.firstDate : rows[0] ? salonDate(rows[0].createdAt, cfg.timeZone) : null,
      today,
      timeZone: cfg.timeZone,
      ...summariseBooked({ rows, priceOf, hours: cfg.hours, timeZone: cfg.timeZone }),
      // The same stretch of the period before, for "↑ £620 on last month".
      previous:
        earlier && before
          ? { totalMinor: summariseBooked({ rows: earlier, priceOf, hours: [], timeZone: cfg.timeZone }).totalMinor, from: before.firstDate }
          : null,
      // The newest bookings behind the number, to check it against.
      recent: newest.map((r) => ({
          id: r.id,
          bookedAt: r.createdAt.toISOString(),
          startsAt: r.startsAt.toISOString(),
          // Their bookings stay counted after they are deleted; who they were does not.
          client: r.lead?.anonymisedAt ? null : (r.lead?.name ?? null),
          service: r.serviceText,
          valueMinor: r.amountMinor ?? priceOf(r.serviceText),
          channel: channelOf(r.notes),
        })),
    });
  } catch (error) {
    console.error("[INSIGHTS BOOKED API] GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
