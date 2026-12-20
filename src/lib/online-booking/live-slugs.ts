/**
 * Which salons have a page at all, for the proxy (src/proxy.ts) to decide,
 * before anything is rendered, whether a salon's address may be served from
 * the page cache (src/app/(salon)/salon-page).
 *
 * Only a salon that has a page is cached. Any other name (a typo, a salon
 * switched off, someone trying names) goes to the page rendered per request,
 * /s/<slug>, which says "not found" and keeps nothing: otherwise every name
 * anyone ever typed would be kept on disk as a cached "not found", without
 * limit.
 *
 * One query for every salon's slug (a few hundred bytes for a thousand
 * salons), kept for REFRESH_MS and refreshed in the background while the
 * old list answers. A salon that switched its page on since is served, by
 * the per-request page, until the next refresh; one switched off is no
 * longer cached once its page is refreshed (page-cache.ts) and the list
 * catches up. If the database cannot be read, nothing is cached.
 */

import { prisma } from "@/lib/prisma";
import { PAGE_UP } from "./page-up";

const REFRESH_MS = 30_000;
/** Older than this, the list is not trusted at all: wait for a fresh one. */
const MAX_AGE_MS = 5 * 60_000;

let slugs: Set<string> | null = null;
let at = 0;
let loading: Promise<void> | null = null;

function load(): Promise<void> {
  loading ??= prisma.organization
    .findMany({
      // Whose page is up (page-up.ts), as onlineSalonWhere (./index.ts).
      where: { enabled: true, settings: PAGE_UP },
      select: { slug: true },
    })
    .then((rows) => {
      slugs = new Set(rows.map((r) => r.slug));
      at = Date.now();
    })
    .catch((e) => {
      console.error("[SALON PAGE] could not read which salons have a page:", e);
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** Whether `slug` is a salon with a page, as of the last REFRESH_MS or so. */
export async function hasSalonPage(slug: string, now: number = Date.now()): Promise<boolean> {
  const age = now - at;
  if (!slugs || age > MAX_AGE_MS) await load();
  else if (age > REFRESH_MS) void load();
  return slugs?.has(slug) ?? false;
}
