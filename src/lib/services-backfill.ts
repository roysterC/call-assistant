/**
 * Moving a salon's price list out of OrganizationSettings JSON and into the
 * Service and ServiceCategory tables: the post-deploy backfill.
 *
 * The flat `services` list is the source, because it is what has been booked
 * from all along: one entry per menu service and finish ("Acrylic infill,
 * French tip") and one per extra. Each becomes a Service of the same name,
 * length and price, so every name a salon books under today still books
 * afterwards. Categories are the saved menu's groups, in its order and
 * colours, else the headings the flat list carries; extras go into a
 * category of their own, "Add-ons", and are ordinary services from then on.
 *
 * Then everything that named a service or a category is linked by id:
 * technicians' services, services hidden from online booking, rebooking
 * targets, website photos, rebooking texts and each booking's services
 * (AppointmentService). Names nothing matches are kept as text where there
 * is text to keep (a booking's line, a rebooking text) and dropped where they
 * were only a link (a technician's list).
 *
 * Safe to run any number of times. A salon is moved while it is not marked
 * as moved (OrganizationSettings.servicesMigratedAt); bookings, photos and
 * rebooking texts are linked on every run.
 *
 * The columns it reads from (settings' `services`, `menu` and
 * `onlineHiddenServices`, Technician.services, SitePhoto.serviceGroup) are
 * retired: the app no longer knows them (@ignore), so they are read here by
 * SQL, and only while they are still there. They are dropped by hand once
 * every salon is moved (README, "Retiring the JSON price list").
 */

import { parseColour } from "./colour";
import { parseServices, splitServiceText, type SalonService } from "./salon-config";
import type { Tx } from "./booking-number";
import type { PrismaClient } from "../generated/prisma/client";

type Db = Tx | typeof import("./prisma")["prisma"];

/** The category extras are moved into. */
export const ADD_ONS = "Add-ons";

const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export interface PlannedCategory {
  name: string;
  colour: string | null;
  sortOrder: number;
}

export interface PlannedService {
  name: string;
  durationMinutes: number;
  priceMinor: number | null;
  requiresPatchTest: boolean;
  description: string | null;
  bookableOnline: boolean;
  rebookWeeks: number | null;
  /** The name of the service they are due for instead, if not this again. */
  rebookAs: string | null;
  /** The name of its category, as in `categories`; null for none. */
  category: string | null;
  sortOrder: number;
}

export interface PlannedCatalogue {
  categories: PlannedCategory[];
  services: PlannedService[];
}

/** The groups of a saved menu, in order, as name and colour: all the backfill needs of it. */
function menuGroups(menu: unknown): Array<{ name: string; colour: string | null }> {
  if (!menu || typeof menu !== "object") return [];
  const treatments = (menu as { treatments?: unknown }).treatments;
  if (!Array.isArray(treatments)) return [];
  const out: Array<{ name: string; colour: string | null }> = [];
  for (const t of treatments) {
    if (!t || typeof t !== "object") continue;
    const x = t as Record<string, unknown>;
    const name = typeof x.name === "string" ? x.name.trim().replace(/\s+/g, " ").slice(0, 80) : "";
    if (!name || out.some((o) => key(o.name) === key(name))) continue;
    out.push({ name, colour: parseColour(x.colour ?? x.group) });
  }
  return out;
}

/**
 * The tables' rows for a salon's saved price list: pure, so it can be checked
 * against every shape of list the settings have held.
 */
export function planCatalogue(input: {
  services: unknown;
  menu?: unknown;
  onlineHiddenServices?: readonly string[] | null;
}): PlannedCatalogue {
  const flat: SalonService[] = parseServices(input.services);
  // Extras, as the settings marked them: an Add-ons category of their own.
  const extras = new Set(
    (Array.isArray(input.services) ? input.services : [])
      .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === "object" && (e as Record<string, unknown>).extra === true)
      .map((e) => key(String(e.name ?? "")))
  );
  const hidden = new Set((input.onlineHiddenServices ?? []).map(key));

  // The menu's groups first, in its order, then any heading only the flat
  // list knows, in the order its services come.
  const categories: PlannedCategory[] = [];
  const add = (name: string, colour: string | null) => {
    const found = categories.find((c) => key(c.name) === key(name));
    if (found) {
      if (!found.colour && colour) found.colour = colour;
      return found.name;
    }
    categories.push({ name, colour, sortOrder: categories.length });
    return name;
  };
  for (const g of menuGroups(input.menu)) add(g.name, g.colour);

  const services: PlannedService[] = flat.map((s, i) => {
    const extra = extras.has(key(s.name));
    const heading = extra ? ADD_ONS : s.category?.trim() || null;
    const category = heading ? add(heading, extra ? null : (s.colour ?? null)) : null;
    return {
      name: s.name,
      durationMinutes: s.durationMinutes,
      priceMinor: s.priceMinor,
      requiresPatchTest: s.requiresPatchTest,
      description: s.description?.trim() || null,
      bookableOnline: !hidden.has(key(s.name)),
      rebookWeeks: s.rebookWeeks ?? null,
      rebookAs: s.rebookWeeks && s.rebookAs ? s.rebookAs : null,
      category,
      sortOrder: i,
    };
  });

  // A rebooking target no longer on the list points at nothing.
  const names = new Set(services.map((s) => key(s.name)));
  for (const s of services) if (s.rebookAs && !names.has(key(s.rebookAs))) s.rebookAs = null;

  return { categories, services };
}

/**
 * A booking's services as lines: each part of its `serviceText` matched to a
 * service by name. A part nothing matches keeps its name with no id. Lengths
 * come from the services, and whatever of the booking's length is left over
 * goes to the parts nothing matched (all of it, for a booking of one).
 */
export function planLines(
  appointment: { serviceText: string; durationMinutes: number; quotedPriceMinor?: number | null },
  byName: Map<string, { id: string; durationMinutes: number; priceMinor: number | null }>
): Array<{ serviceId: string | null; position: number; name: string; durationMinutes: number; priceMinor: number | null }> {
  const parts = splitServiceText(appointment.serviceText);
  if (parts.length === 0) return [];
  const found = parts.map((p) => byName.get(key(p)) ?? null);
  if (parts.length === 1) {
    return [
      {
        serviceId: found[0]?.id ?? null,
        position: 0,
        name: parts[0],
        durationMinutes: appointment.durationMinutes,
        priceMinor: appointment.quotedPriceMinor ?? found[0]?.priceMinor ?? null,
      },
    ];
  }
  const matchedMinutes = found.reduce((n, f) => n + (f?.durationMinutes ?? 0), 0);
  const unmatched = found.filter((f) => !f).length;
  const share = unmatched ? Math.max(0, Math.floor((appointment.durationMinutes - matchedMinutes) / unmatched)) : 0;
  return parts.map((name, position) => ({
    serviceId: found[position]?.id ?? null,
    position,
    name,
    durationMinutes: found[position]?.durationMinutes ?? share,
    priceMinor: found[position]?.priceMinor ?? null,
  }));
}

/**
 * Bring one salon's Service and ServiceCategory rows in line with its saved
 * price list, matching by name, and link its technicians to them. Runs for a
 * salon not yet marked as moved (OrganizationSettings.servicesMigratedAt):
 * one never moved, or one whose price list was saved in Settings since by a
 * build that writes only the settings (which clears the mark). Rows already
 * there keep their ids: a name on the list is that service, brought back if
 * it was archived; one not on the list is archived. Returns whether it ran.
 */
export async function syncSalonServices(db: Db, organizationId: string, now = new Date()): Promise<boolean> {
  // One sync per salon at a time: two saves at once would each find no row
  // for a new name and both make one. The lock lasts to the transaction's end.
  await db.$executeRaw`SELECT 1 FROM ca_organization_settings WHERE "organizationId" = ${organizationId} FOR UPDATE`;
  const mark = await db.organizationSettings.findUnique({ where: { organizationId }, select: { servicesMigratedAt: true } });
  if (!mark || mark.servicesMigratedAt) return false;

  const columns = await retiredColumns(db);
  // The old list gone already: nothing to move, and the tables are the list.
  if (!columns.settings) {
    await db.organizationSettings.update({ where: { organizationId }, data: { servicesMigratedAt: now } });
    return true;
  }
  const [settings] = await db.$queryRaw<Array<{ services: unknown; menu: unknown; hidden: string[] | null }>>`
    SELECT services, menu, "onlineHiddenServices" AS hidden FROM ca_organization_settings WHERE "organizationId" = ${organizationId}`;
  const plan = planCatalogue({ services: settings?.services, menu: settings?.menu, onlineHiddenServices: settings?.hidden ?? [] });

  // Live rows first, then archived ones, so a name matches the live one.
  const byKey = <T extends { name: string; archivedAt: Date | null }>(rows: T[]) => {
    const m = new Map<string, T>();
    for (const r of rows.filter((r) => r.archivedAt)) m.set(key(r.name), r);
    for (const r of rows.filter((r) => !r.archivedAt)) m.set(key(r.name), r);
    return m;
  };

  const oldCategories = await db.serviceCategory.findMany({
    where: { organizationId },
    select: { id: true, name: true, archivedAt: true },
    orderBy: { createdAt: "asc" },
  });
  const categoryRows = byKey(oldCategories);
  const categoryId = new Map<string, string>();
  for (const c of plan.categories) {
    const data = { name: c.name, colour: c.colour, sortOrder: c.sortOrder, archivedAt: null };
    const row = categoryRows.get(key(c.name));
    const id = row
      ? (await db.serviceCategory.update({ where: { id: row.id }, data, select: { id: true } })).id
      : (await db.serviceCategory.create({ data: { organizationId, ...data }, select: { id: true } })).id;
    categoryId.set(key(c.name), id);
  }
  const keptCategories = new Set(categoryId.values());
  const goneCategories = oldCategories.filter((c) => !c.archivedAt && !keptCategories.has(c.id)).map((c) => c.id);
  if (goneCategories.length) {
    await db.serviceCategory.updateMany({ where: { id: { in: goneCategories } }, data: { archivedAt: now } });
  }

  const oldServices = await db.service.findMany({
    where: { organizationId },
    select: { id: true, name: true, archivedAt: true },
    orderBy: { createdAt: "asc" },
  });
  const serviceRows = byKey(oldServices);
  const serviceId = new Map<string, string>();
  for (const s of plan.services) {
    const data = {
      categoryId: s.category ? (categoryId.get(key(s.category)) ?? null) : null,
      name: s.name,
      durationMinutes: s.durationMinutes,
      priceMinor: s.priceMinor,
      requiresPatchTest: s.requiresPatchTest,
      description: s.description,
      bookableOnline: s.bookableOnline,
      rebookWeeks: s.rebookWeeks,
      rebookServiceId: null,
      sortOrder: s.sortOrder,
      archivedAt: null,
    };
    const row = serviceRows.get(key(s.name));
    const id = row
      ? (await db.service.update({ where: { id: row.id }, data, select: { id: true } })).id
      : (await db.service.create({ data: { organizationId, ...data }, select: { id: true } })).id;
    serviceId.set(key(s.name), id);
  }
  for (const s of plan.services) {
    if (!s.rebookAs) continue;
    await db.service.update({
      where: { id: serviceId.get(key(s.name))! },
      data: { rebookServiceId: serviceId.get(key(s.rebookAs)) ?? null },
    });
  }
  const keptServices = new Set(serviceId.values());
  const goneServices = oldServices.filter((s) => !s.archivedAt && !keptServices.has(s.id)).map((s) => s.id);
  if (goneServices.length) {
    await db.service.updateMany({ where: { id: { in: goneServices } }, data: { archivedAt: now } });
  }

  // Technicians, from the names on their records (kept in step with the team
  // list by syncSavedTeam): an empty list was "everything"; a list is just
  // those, and a name no longer on the price list is dropped.
  const technicians = columns.technician
    ? await db.$queryRaw<Array<{ id: string; services: string[] | null }>>`
        SELECT id, services FROM ca_technicians WHERE "organizationId" = ${organizationId}`
    : [];
  for (const t of technicians.map((x) => ({ id: x.id, services: x.services ?? [] }))) {
    const ids = [...new Set(t.services.map((n) => serviceId.get(key(n))).filter((id): id is string => Boolean(id)))];
    await db.technician.update({ where: { id: t.id }, data: { doesAllServices: t.services.length === 0 } });
    await db.technicianService.deleteMany({ where: { technicianId: t.id, serviceId: { notIn: ids } } });
    if (ids.length) {
      await db.technicianService.createMany({
        data: ids.map((sid) => ({ technicianId: t.id, serviceId: sid })),
        skipDuplicates: true,
      });
    }
  }

  await db.organizationSettings.update({ where: { organizationId }, data: { servicesMigratedAt: now } });
  return true;
}

/** Which of the retired columns are still there: they are dropped by hand. */
async function retiredColumns(db: Db): Promise<{ settings: boolean; technician: boolean; photo: boolean }> {
  const rows = await db.$queryRaw<Array<{ table_name: string; column_name: string }>>`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND ((table_name = 'ca_organization_settings' AND column_name IN ('services', 'menu', 'onlineHiddenServices'))
        OR (table_name = 'ca_technicians' AND column_name = 'services')
        OR (table_name = 'ca_site_photos' AND column_name = 'serviceGroup'))`;
  const has = (t: string, c: string) => rows.some((r) => r.table_name === t && r.column_name === c);
  return {
    settings: has("ca_organization_settings", "services") && has("ca_organization_settings", "menu") && has("ca_organization_settings", "onlineHiddenServices"),
    technician: has("ca_technicians", "services"),
    photo: has("ca_site_photos", "serviceGroup"),
  };
}

/**
 * Give website photos and rebooking texts of a moved salon that carry only a
 * name the id of the category or service of that name. Safe to run any
 * number of times; returns how many rows were linked.
 */
export async function linkNamedRows(db: Db, organizationId: string): Promise<number> {
  const settings = await db.organizationSettings.findUnique({
    where: { organizationId },
    select: { servicesMigratedAt: true },
  });
  if (!settings?.servicesMigratedAt) return 0;
  let linked = 0;

  const photos = (await retiredColumns(db)).photo
    ? await db.$queryRaw<Array<{ id: string; serviceGroup: string }>>`
        SELECT id, "serviceGroup" FROM ca_site_photos
        WHERE "organizationId" = ${organizationId} AND "serviceGroup" IS NOT NULL AND "categoryId" IS NULL`
    : [];
  if (photos.length) {
    const categories = await db.serviceCategory.findMany({
      where: { organizationId, archivedAt: null },
      select: { id: true, name: true },
    });
    const byName = new Map(categories.map((c) => [key(c.name), c.id]));
    for (const p of photos) {
      const id = byName.get(key(p.serviceGroup));
      if (id) linked += (await db.sitePhoto.updateMany({ where: { id: p.id, categoryId: null }, data: { categoryId: id } })).count;
    }
  }

  const texts = await db.rebookText.findMany({
    where: { organizationId, serviceId: null },
    select: { service: true },
    distinct: ["service"],
  });
  if (texts.length) {
    const services = await db.service.findMany({
      where: { organizationId },
      select: { id: true, name: true, archivedAt: true },
      orderBy: { createdAt: "asc" },
    });
    const byName = new Map<string, string>();
    for (const r of services.filter((r) => r.archivedAt)) byName.set(key(r.name), r.id);
    for (const r of services.filter((r) => !r.archivedAt)) byName.set(key(r.name), r.id);
    for (const t of texts) {
      const id = byName.get(key(t.service));
      if (!id) continue;
      linked += (
        await db.rebookText.updateMany({
          where: { organizationId, serviceId: null, service: { equals: t.service, mode: "insensitive" } },
          data: { serviceId: id },
        })
      ).count;
    }
  }
  return linked;
}

const LINK_BATCH = 500;

/**
 * Give every booking of a moved salon that has no service lines its lines,
 * from its `serviceText`. Safe to run any number of times. Returns how many
 * bookings were given lines.
 */
export async function linkAppointmentLines(db: Db, organizationId: string): Promise<number> {
  const settings = await db.organizationSettings.findUnique({
    where: { organizationId },
    select: { servicesMigratedAt: true },
  });
  if (!settings?.servicesMigratedAt) return 0;

  // Live services first, then archived ones under the same name, so a name
  // that was deleted and added again links to the live one.
  const rows = await db.service.findMany({
    where: { organizationId },
    select: { id: true, name: true, durationMinutes: true, priceMinor: true, archivedAt: true },
    orderBy: { createdAt: "asc" },
  });
  const byName = new Map<string, { id: string; durationMinutes: number; priceMinor: number | null }>();
  for (const r of rows.filter((r) => r.archivedAt)) byName.set(key(r.name), r);
  for (const r of rows.filter((r) => !r.archivedAt)) byName.set(key(r.name), r);

  let linked = 0;
  let cursor: string | undefined;
  for (;;) {
    const batch = await db.appointment.findMany({
      where: { organizationId, serviceLines: { none: {} }, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, serviceText: true, durationMinutes: true, quotedPriceMinor: true },
      orderBy: { id: "asc" },
      take: LINK_BATCH,
    });
    if (batch.length === 0) return linked;
    cursor = batch[batch.length - 1].id;
    const lines = batch.flatMap((a) => planLines(a, byName).map((l) => ({ ...l, appointmentId: a.id })));
    if (lines.length) await db.appointmentService.createMany({ data: lines, skipDuplicates: true });
    linked += batch.filter((a) => splitServiceText(a.serviceText).length > 0).length;
  }
}

/**
 * The post-deploy backfill: every salon's price list moved and its bookings
 * linked. One salon failing is reported and the rest still go; until a salon
 * is moved, its services are read from the settings as before.
 */
export async function backfillServices(
  client: PrismaClient
): Promise<{ salons: number; moved: number; linked: number; failed: string[] }> {
  // moved: salons whose rows were brought in line with their saved list;
  // linked: bookings given service lines, and photos and texts given ids.
  const db = client as unknown as typeof import("./prisma")["prisma"];
  const salons = await db.organizationSettings.findMany({ select: { organizationId: true } });
  let moved = 0;
  let linked = 0;
  const failed: string[] = [];
  for (const { organizationId } of salons) {
    try {
      if (await db.$transaction((tx) => syncSalonServices(tx, organizationId), { timeout: 120_000, maxWait: 10_000 })) moved++;
      linked += await linkAppointmentLines(db, organizationId);
      linked += await linkNamedRows(db, organizationId);
    } catch (err) {
      console.error(`[SERVICES] backfill failed for ${organizationId}:`, err instanceof Error ? err.message : err);
      failed.push(organizationId);
    }
  }
  return { salons: salons.length, moved, linked, failed };
}
