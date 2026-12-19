/**
 * A salon's services and service categories, from the Service and
 * ServiceCategory tables: the one place the app reads them from.
 *
 * Everything that books works in `SalonService` (salon-config.ts), so each
 * row is read as one, carrying its id and its category's id, name and
 * colour. Until a salon's price list is in the tables (servicesMigratedAt,
 * set by the post-deploy backfill and by every save), loadCatalogue answers
 * null and the caller reads the settings' `services` as before.
 *
 * A booking's services are kept as lines with ids (AppointmentService),
 * written here whenever its services are set (writeServiceLines).
 */

import { planLines } from "./services-backfill";
import type { SalonService, Stylist } from "./salon-config";
import type { Tx } from "./booking-number";

type Db = Tx | typeof import("./prisma")["prisma"];

export interface ServiceCategory {
  id: string;
  name: string;
  /** "#rrggbb", its services' diary colour; null is grey. */
  colour: string | null;
}

export interface Catalogue {
  categories: ServiceCategory[];
  services: SalonService[];
}

const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether a salon's services are read from the tables. */
export async function servicesInTables(db: Db, organizationId: string): Promise<boolean> {
  const s = await db.organizationSettings.findUnique({
    where: { organizationId },
    select: { servicesMigratedAt: true },
  });
  return Boolean(s?.servicesMigratedAt);
}

/**
 * The salon's live categories and services, in their order, or null when
 * its services are not in the tables yet.
 */
export async function loadCatalogue(db: Db, organizationId: string): Promise<Catalogue | null> {
  if (!(await servicesInTables(db, organizationId))) return null;
  const [categories, services] = await Promise.all([
    db.serviceCategory.findMany({
      where: { organizationId, archivedAt: null },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, colour: true },
    }),
    db.service.findMany({
      where: { organizationId, archivedAt: null },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
  ]);
  const category = new Map(categories.map((c) => [c.id, c]));
  const live = new Map(services.map((s) => [s.id, s]));
  return {
    categories,
    services: services.map((s): SalonService => {
      const c = s.categoryId ? category.get(s.categoryId) : undefined;
      const rebook = s.rebookServiceId ? live.get(s.rebookServiceId) : undefined;
      return {
        id: s.id,
        categoryId: c?.id ?? null,
        name: s.name,
        durationMinutes: s.durationMinutes,
        requiresPatchTest: s.requiresPatchTest,
        priceMinor: s.priceMinor,
        ...(s.rebookWeeks ? { rebookWeeks: s.rebookWeeks } : {}),
        ...(s.rebookWeeks && rebook ? { rebookAs: rebook.name } : {}),
        ...(c?.colour ? { colour: c.colour } : {}),
        ...(c ? { treatment: c.name } : {}),
        ...(s.description ? { details: s.description } : {}),
        ...(s.bookableOnline ? {} : { bookableOnline: false }),
      };
    }),
  };
}

/**
 * The team as booking reads it, once its salon's services are in the
 * tables: who does everything, and who does which services by id, with the
 * names of those services (for prompts and screens) as they are now.
 */
export async function withServiceLinks(db: Db, organizationId: string, team: Stylist[], services: SalonService[]): Promise<Stylist[]> {
  const ids = team.map((t) => t.id).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return team;
  const rows = await db.technician.findMany({
    where: { organizationId, id: { in: ids } },
    select: { id: true, doesAllServices: true, serviceLinks: { select: { serviceId: true } } },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const nameOf = new Map(services.filter((s) => s.id).map((s) => [s.id!, s.name]));
  return team.map((t) => {
    const row = t.id ? byId.get(t.id) : undefined;
    if (!row) return t;
    // Only services still on the list: an archived one is not offered.
    const serviceIds = row.serviceLinks.map((l) => l.serviceId).filter((id) => nameOf.has(id));
    return {
      ...t,
      doesAllServices: row.doesAllServices,
      serviceIds: row.doesAllServices ? [] : serviceIds,
      services: row.doesAllServices ? [] : serviceIds.map((id) => nameOf.get(id)!),
    };
  });
}

/**
 * Set a booking's service lines from its service text, matched by name
 * against the salon's services as they are now: called in the same
 * transaction as every write that sets a booking's services. Names were
 * just resolved against this list, so each matches the service booked; one
 * that does not (a name typed at the desk) is kept as a line with no id.
 * Does nothing for a salon whose services are not in the tables yet: the
 * post-deploy backfill links its bookings once they are.
 */
export async function writeServiceLines(
  db: Db,
  appointment: { id: string; organizationId: string; serviceText: string; durationMinutes: number; quotedPriceMinor?: number | null }
): Promise<void> {
  if (!(await servicesInTables(db, appointment.organizationId))) return;
  const rows = await db.service.findMany({
    where: { organizationId: appointment.organizationId },
    select: { id: true, name: true, durationMinutes: true, priceMinor: true, archivedAt: true },
    orderBy: { createdAt: "asc" },
  });
  const byName = new Map<string, { id: string; durationMinutes: number; priceMinor: number | null }>();
  for (const r of rows.filter((r) => r.archivedAt)) byName.set(key(r.name), r);
  for (const r of rows.filter((r) => !r.archivedAt)) byName.set(key(r.name), r);
  const lines = planLines(appointment, byName);
  await db.appointmentService.deleteMany({ where: { appointmentId: appointment.id } });
  if (lines.length) {
    await db.appointmentService.createMany({ data: lines.map((l) => ({ ...l, appointmentId: appointment.id })) });
  }
}

/** A service's id by its name on the salon's live list, or null. */
export async function serviceIdFor(db: Db, organizationId: string, name: string | null | undefined): Promise<string | null> {
  const n = name?.trim();
  if (!n) return null;
  const row = await db.service.findFirst({
    where: { organizationId, archivedAt: null, name: { equals: n, mode: "insensitive" } },
    select: { id: true },
  });
  return row?.id ?? null;
}
