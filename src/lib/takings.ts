/**
 * Takings for a window: the figures the Sales report shows, and the ones the
 * personal assistant reads out, from one calculation so the two never differ.
 *
 * Two figures, kept apart on purpose. `takenMinor` is money that actually
 * changed hands — appointments marked done, with the amount the desk recorded.
 * `expectedMinor` is what is still in the diary at list price. Adding them
 * together would produce a number that looks like revenue and is not.
 *
 * Cancellations are excluded entirely; no-shows are listed, because a salon
 * wants to see them, but they count towards neither total.
 */

import { prisma } from "@/lib/prisma";
import { byTechnician, technicianIdFor } from "@/lib/technicians";
import type { SalonConfig } from "@/lib/booking";
import type { Period } from "@/lib/sales-period";
import { salonDate } from "@/lib/calendar-layout";
import { splitServiceText } from "@/lib/salon-config";

/**
 * A service's list price, from the salon's price list, for what has not been
 * rung up yet. Null when it has no price.
 */
export function listPriceLookup(cfg: Pick<SalonConfig, "services">): (serviceText: string) => number | null {
  const listPrice = new Map<string, number | null>();
  for (const s of cfg.services) {
    listPrice.set(s.name.toLowerCase(), s.priceMinor);
  }

  // An appointment covering several services is stored under their joined
  // names, which matches nothing in the list above. Its list price is the
  // sum of the parts — and only a sum when every part still has a price,
  // because a partial total read as a whole one understates the day.
  return (serviceText: string): number | null => {
    const direct = listPrice.get(serviceText.toLowerCase());
    if (direct !== undefined) return direct;

    const parts = splitServiceText(serviceText);
    if (parts.length < 2) return null;

    let total = 0;
    for (const part of parts) {
      const each = listPrice.get(part.toLowerCase());
      if (each === undefined || each === null) return null;
      total += each;
    }
    return total;
  };
}

export async function computeTakings(
  organizationId: string,
  period: Period,
  cfg: SalonConfig,
  /** One stylist's own takings only. */
  stylistName?: string
) {
  const listPriceFor = listPriceLookup(cfg);

  const appointments = await prisma.appointment.findMany({
    where: {
      organizationId,
      startsAt: { gte: new Date(period.from), lt: new Date(period.to) },
      status: { not: "cancelled" },
      ...(stylistName ? byTechnician(await technicianIdFor(prisma, organizationId, stylistName), stylistName) : {}),
    },
    include: {
      lead: { select: { name: true, phone: true, anonymisedAt: true } },
      serviceLines: { select: { serviceId: true, name: true }, orderBy: { position: "asc" } },
    },
    orderBy: { startsAt: "asc" },
    // A year for a busy salon is a few thousand rows. Capped so one wide
    // query cannot pull the box over; the response says when it bit.
    take: 5000,
  });

  // Deposits kept from visits that did not happen: money in, but not for work
  // done, so beside Taken rather than in it. By the day the visit was for.
  const keptDeposits = await prisma.payment.findMany({
    where: {
      organizationId,
      status: "kept",
      appointment: {
        startsAt: { gte: new Date(period.from), lt: new Date(period.to) },
        ...(stylistName ? byTechnician(await technicianIdFor(prisma, organizationId, stylistName), stylistName) : {}),
      },
    },
    select: { amountMinor: true, refundedMinor: true },
  });

  let takenMinor = 0;
  let expectedMinor = 0;
  let takenCount = 0;
  let unpricedCount = 0;

  // By technician id: a technician who left and a new one with her name are
  // two people. Shown under the name on her bookings (kept current on a rename).
  const byStylist = new Map<string, { name: string; minor: number; count: number }>();
  // By service id where a booking's services all have one, under their names
  // now: a service renamed since is one row, not two (src/lib/services.ts).
  const byService = new Map<string, { name: string; minor: number; count: number }>();
  const nameNow = new Map(cfg.services.filter((s) => s.id).map((s) => [s.id!, s.name]));
  const serviceKey = (a: { serviceText: string; serviceLines?: Array<{ serviceId: string | null; name: string }> }) => {
    const lines = a.serviceLines ?? [];
    if (lines.length && lines.every((l) => l.serviceId)) {
      return { key: `id:${lines.map((l) => l.serviceId).join("+")}`, name: lines.map((l) => nameNow.get(l.serviceId!) ?? l.name).join(" + ") };
    }
    return { key: `text:${a.serviceText.toLowerCase()}`, name: a.serviceText };
  };

  const rows = appointments.map((a) => {
    // A design quoted in the chat: its quoted price, not the plain service's.
    const list = a.quotedPriceMinor ?? listPriceFor(a.serviceText);
    const settled = a.status === "completed";
    // Only a recorded amount counts as taken. Falling back to list price
    // here would quietly turn a guess into revenue.
    const amountMinor = settled ? a.amountMinor : null;

    if (settled) {
      takenCount++;
      if (a.amountMinor === null) unpricedCount++;
      else takenMinor += a.amountMinor;
    } else if (a.status === "booked") {
      if (list !== null) expectedMinor += list;
    }

    const contribution = settled && a.amountMinor !== null ? a.amountMinor : 0;
    if (contribution) {
      const who = a.technicianId ?? `name:${a.stylistName.toLowerCase()}`;
      const st = byStylist.get(who) ?? { name: a.stylistName, minor: 0, count: 0 };
      st.minor += contribution;
      st.count++;
      byStylist.set(who, st);

      const k = serviceKey(a);
      const sv = byService.get(k.key) ?? { name: k.name, minor: 0, count: 0 };
      sv.minor += contribution;
      sv.count++;
      byService.set(k.key, sv);
    }

    return {
      id: a.id,
      date: salonDate(a.startsAt, cfg.timeZone),
      startsAt: a.startsAt.toISOString(),
      endsAt: a.endsAt.toISOString(),
      // Their takings stay after they are deleted; who they were does not.
      clientName: a.lead?.anonymisedAt ? "Deleted client" : (a.lead?.name ?? null),
      serviceText: a.serviceText,
      stylistName: a.stylistName,
      status: a.status,
      source: a.source,
      amountMinor,
      listPriceMinor: list,
    };
  });


  return {
    rows,
    totals: {
      takenMinor,
      expectedMinor,
      takenCount,
      // Marked done but with no figure entered — the gap between what the
      // salon did and what the report can prove.
      unpricedCount,
      bookedCount: rows.filter((r) => r.status === "booked").length,
      depositsKeptMinor: keptDeposits.reduce((n, p) => n + p.amountMinor - p.refundedMinor, 0),
      depositsKeptCount: keptDeposits.length,
      noShowCount: rows.filter((r) => r.status === "no_show").length,
      byStylist: [...byStylist.values()].sort((x, y) => y.minor - x.minor),
      byService: [...byService.values()].sort((x, y) => y.minor - x.minor),
    },
    truncated: appointments.length >= 5000,
  };
}
