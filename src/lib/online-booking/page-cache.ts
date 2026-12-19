/**
 * Refreshing a salon's cached pages (src/app/(salon)/salon-page) when what
 * they show changes: its settings (name, about, hours, services, prices,
 * online-booking options), its team, its photos, its chats, or the salon
 * itself (its slug, switched off, deleted).
 *
 * The pages refresh themselves within a minute regardless (their
 * `revalidate`); this makes a salon's own change show at once. Each is
 * cached once per address it is served on (SalonPageVia), so every one of
 * those is refreshed. The next visit renders it again; nothing is rendered
 * here.
 *
 * Never throws: a save that went through is not failed by its page refresh.
 * Called outside a request (a script, a test), it does nothing.
 */

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { CACHED_SALON_PAGES, type SalonPageVia } from "@/lib/booking-host";

const VIAS: readonly SalonPageVia[] = ["own", "book", "app"];

/** Every cached page a salon has, as the paths Next caches them under. */
export function cachedSalonPagePaths(slug: string): string[] {
  return VIAS.flatMap((via) => [`${CACHED_SALON_PAGES}/${via}/${slug}`, `${CACHED_SALON_PAGES}/${via}/${slug}/book`]);
}

/**
 * Refresh the pages of the salon `organizationId`, and of any slugs it had
 * before (`alsoSlugs`: a renamed or deleted salon, whose page must stop
 * showing). Pass slugs alone for a salon already gone.
 */
export async function refreshSalonPages(
  organizationId: string | null,
  alsoSlugs: (string | null | undefined)[] = []
): Promise<void> {
  try {
    const slugs = new Set(alsoSlugs.filter((s): s is string => Boolean(s)));
    if (organizationId) {
      const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { slug: true } });
      if (org?.slug) slugs.add(org.slug);
    }
    for (const slug of slugs) for (const path of cachedSalonPagePaths(slug)) revalidatePath(path);
  } catch (e) {
    // revalidatePath outside a request throws; so may the lookup. Neither
    // should undo a save: the page catches up within a minute.
    if (!(e instanceof Error && /static generation store|workStore|outside a request/i.test(e.message))) {
      console.error("[SALON PAGE] refresh failed:", e);
    }
  }
}
