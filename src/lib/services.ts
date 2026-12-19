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
import type { Catalogue as EditorCatalogue } from "./catalogue";
import type { Prisma } from "@/generated/prisma/client";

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
        ...(c ? { category: c.name } : {}),
        ...(s.description ? { description: s.description } : {}),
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

/**
 * The price list as Settings edits it (src/lib/catalogue.ts), straight from
 * the rows: every live category and service, with ids for everything a
 * service points at. Null when the salon's services are not in the tables.
 */
export async function catalogueForEditor(db: Db, organizationId: string): Promise<EditorCatalogue | null> {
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
  const live = new Set(services.map((s) => s.id));
  const liveCategory = new Set(categories.map((c) => c.id));
  return {
    categories,
    services: services.map((s) => ({
      id: s.id,
      categoryId: s.categoryId && liveCategory.has(s.categoryId) ? s.categoryId : null,
      name: s.name,
      durationMinutes: s.durationMinutes,
      priceMinor: s.priceMinor,
      requiresPatchTest: s.requiresPatchTest,
      description: s.description ?? "",
      bookableOnline: s.bookableOnline,
      rebookWeeks: s.rebookWeeks,
      rebookServiceId: s.rebookWeeks && s.rebookServiceId && live.has(s.rebookServiceId) ? s.rebookServiceId : null,
    })),
  };
}

/** Temporary ids from the editor, and the real ids their rows were given. */
export type IdMap = Map<string, string>;

type Row = { id: string; name: string; archivedAt: Date | null };

/**
 * Which row each entry of a saved list is: the one with its id, for all of
 * them first; then, for an entry whose id the salon does not have (one made
 * in the editor, or sent again before its page heard back), the live row of
 * its name not yet taken, else a deleted one of its name, brought back.
 * Undefined: a new row. By id first, so a new "Gel" saved above a "Gel"
 * being renamed does not take the renamed one's row.
 */
function matchRows<E extends { id: string; name: string }>(entries: E[], rows: Row[]): Array<Row | undefined> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const used = new Set<string>();
  const out = entries.map((e) => {
    const r = byId.get(e.id);
    if (!r || used.has(r.id)) return undefined;
    used.add(r.id);
    return r;
  });
  entries.forEach((e, i) => {
    if (out[i]) return;
    const k = key(e.name);
    const r =
      rows.find((x) => !used.has(x.id) && !x.archivedAt && key(x.name) === k) ??
      rows.find((x) => !used.has(x.id) && x.archivedAt && key(x.name) === k);
    if (r) {
      used.add(r.id);
      out[i] = r;
    }
  });
  return out;
}

/**
 * Save a price list from Settings (already checked by parseCatalogue) onto
 * the tables, in the caller's transaction: rows are matched by id, an id the
 * salon does not have (one made in the editor) becomes a new row, and a live
 * row left out is archived, its bookings and photos keeping it. The settings'
 * `services` and `onlineHiddenServices` are written as a copy, in the shape
 * the code before the tables read, so a rollback finds the list as it is.
 * Returns the new rows' ids by their temporary ones, and the copy for the
 * caller to save with the rest of the settings.
 */
export async function saveCatalogue(
  db: Tx,
  organizationId: string,
  catalogue: EditorCatalogue,
  now = new Date()
): Promise<{ ids: IdMap; copy: { services: Prisma.InputJsonValue; onlineHiddenServices: string[] } }> {
  // One save at a time per salon: two at once would each make the same new rows.
  await db.$executeRaw`SELECT 1 FROM ca_organization_settings WHERE "organizationId" = ${organizationId} FOR UPDATE`;
  const ids: IdMap = new Map();

  const catRows = await db.serviceCategory.findMany({
    where: { organizationId },
    select: { id: true, name: true, archivedAt: true },
    orderBy: { createdAt: "asc" },
  });
  // A new one with the name of a deleted one is that one back, photos and all.
  const catMatch = matchRows(catalogue.categories, catRows);
  const catUsed = new Set<string>();
  for (const [i, c] of catalogue.categories.entries()) {
    const data = { name: c.name, colour: c.colour, sortOrder: i, archivedAt: null };
    const row = catMatch[i];
    if (row) {
      catUsed.add(row.id);
      await db.serviceCategory.update({ where: { id: row.id }, data });
      ids.set(c.id, row.id);
    } else {
      const made = await db.serviceCategory.create({ data: { organizationId, ...data }, select: { id: true } });
      catUsed.add(made.id);
      ids.set(c.id, made.id);
    }
  }
  const gone = catRows.filter((r) => !r.archivedAt && !catUsed.has(r.id)).map((r) => r.id);
  if (gone.length) await db.serviceCategory.updateMany({ where: { id: { in: gone } }, data: { archivedAt: now } });

  const rows = await db.service.findMany({
    where: { organizationId },
    select: { id: true, name: true, archivedAt: true },
    orderBy: { createdAt: "asc" },
  });
  const match = matchRows(catalogue.services, rows);
  const used = new Set<string>();
  for (const [i, s] of catalogue.services.entries()) {
    const data = {
      categoryId: s.categoryId ? (ids.get(s.categoryId) ?? null) : null,
      name: s.name,
      durationMinutes: s.durationMinutes,
      priceMinor: s.priceMinor,
      requiresPatchTest: s.requiresPatchTest,
      description: s.description || null,
      bookableOnline: s.bookableOnline,
      rebookWeeks: s.rebookWeeks,
      sortOrder: i,
      archivedAt: null,
    };
    const row = match[i];
    if (row) {
      used.add(row.id);
      await db.service.update({ where: { id: row.id }, data });
      ids.set(s.id, row.id);
    } else {
      const made = await db.service.create({ data: { organizationId, ...data }, select: { id: true } });
      used.add(made.id);
      ids.set(s.id, made.id);
    }
  }
  const off = rows.filter((r) => !r.archivedAt && !used.has(r.id)).map((r) => r.id);
  if (off.length) await db.service.updateMany({ where: { id: { in: off } }, data: { archivedAt: now } });
  for (const s of catalogue.services) {
    const target = s.rebookWeeks && s.rebookServiceId ? (ids.get(s.rebookServiceId) ?? null) : null;
    await db.service.update({ where: { id: ids.get(s.id)! }, data: { rebookServiceId: target } });
  }

  // The copy, as the settings' services were kept before the tables.
  const category = new Map(catalogue.categories.map((c) => [c.id, c]));
  const nameOf = new Map(catalogue.services.map((s) => [s.id, s.name]));
  const services = catalogue.services.map((s) => {
    const c = s.categoryId ? category.get(s.categoryId) : undefined;
    const rebookAs = s.rebookWeeks && s.rebookServiceId ? nameOf.get(s.rebookServiceId) : undefined;
    return {
      name: s.name,
      durationMinutes: s.durationMinutes,
      requiresPatchTest: s.requiresPatchTest,
      priceMinor: s.priceMinor,
      ...(s.rebookWeeks ? { rebookWeeks: s.rebookWeeks } : {}),
      ...(rebookAs ? { rebookAs } : {}),
      ...(c?.colour ? { colour: c.colour } : {}),
      ...(c ? { treatment: c.name } : {}),
      ...(s.description ? { details: s.description } : {}),
    };
  });
  const onlineHiddenServices = catalogue.services.filter((s) => !s.bookableOnline).map((s) => s.name);
  return { ids, copy: { services, onlineHiddenServices } };
}

/**
 * Hide the services named, and only those, from online booking: a save from
 * a page that still sends the hidden list by name.
 */
export async function hideOnlineByName(db: Tx, organizationId: string, hidden: string[]): Promise<void> {
  const rows = await db.service.findMany({ where: { organizationId, archivedAt: null }, select: { id: true, name: true } });
  const off = new Set(hidden.map(key));
  for (const r of rows) {
    await db.service.update({ where: { id: r.id }, data: { bookableOnline: !off.has(key(r.name)) } });
  }
}

/**
 * Who does which services, from a team list just saved (each entry with
 * its technician's id): an entry that says doesAllServices does everything;
 * one with serviceIds does those (temporary ids read through `ids`, and only
 * this salon's live services); one with neither, from an older page, is read
 * from its service names. Returns the team with each entry's ids and names
 * as saved, for the settings' copy.
 */
export async function saveTeamServices(db: Tx, organizationId: string, team: Stylist[], ids: IdMap = new Map()): Promise<Stylist[]> {
  const live = await db.service.findMany({ where: { organizationId, archivedAt: null }, select: { id: true, name: true } });
  const nameOf = new Map(live.map((s) => [s.id, s.name]));
  const byName = new Map(live.map((s) => [key(s.name), s.id]));
  const out: Stylist[] = [];
  for (const t of team) {
    if (!t.id) {
      out.push(t);
      continue;
    }
    const all = t.doesAllServices ?? (t.serviceIds ? false : t.services.length === 0);
    const wanted = all
      ? []
      : t.serviceIds
        ? t.serviceIds.map((id) => ids.get(id) ?? id)
        : t.services.map((n) => byName.get(key(n))).filter((id): id is string => Boolean(id));
    const serviceIds = [...new Set(wanted.filter((id) => nameOf.has(id)))];
    const services = serviceIds.map((id) => nameOf.get(id)!);
    await db.technician.update({ where: { id: t.id }, data: { doesAllServices: all, services } });
    await db.technicianService.deleteMany({ where: { technicianId: t.id } });
    if (serviceIds.length) {
      await db.technicianService.createMany({ data: serviceIds.map((serviceId) => ({ technicianId: t.id!, serviceId })) });
    }
    out.push({ ...t, doesAllServices: all, serviceIds, services });
  }
  return out;
}

/**
 * The names of the services each technician does, on their record, after a
 * price list save renamed or removed some: the copy that the code before
 * the tables reads.
 */
export async function refreshTechnicianServiceNames(db: Tx, organizationId: string): Promise<void> {
  const rows = await db.technician.findMany({
    where: { organizationId, archivedAt: null, doesAllServices: false },
    select: { id: true, services: true, serviceLinks: { select: { service: { select: { name: true, archivedAt: true } } } } },
  });
  for (const r of rows) {
    const names = r.serviceLinks.filter((l) => !l.service.archivedAt).map((l) => l.service.name);
    if (names.join("\n") !== r.services.join("\n")) await db.technician.update({ where: { id: r.id }, data: { services: names } });
  }
}
