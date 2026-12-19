"use client";

/**
 * The price list on a salon's page (salon-site.tsx). The first group starts
 * open, so prices show before anything is tapped; every other starts closed, as one row: its name, how many treatments and the lowest price,
 * with a round arrow to open it. Inside, each treatment says how long and how
 * much, books itself, and opens its details on tap.
 *
 * A long menu gets help: group buttons across the top past 12 treatments
 * (each opens and jumps to its group), and a search past 20 (a group's name
 * finds the whole group). A group with photos tagged to it links to them in
 * "Our work" (salon-gallery.tsx), which shows just that group.
 *
 * Closed groups are hidden, not left out, so the whole menu is in the page
 * for search engines and for finding with the browser.
 */

import { useId, useState } from "react";
import { ArrowRight, ChevronDown, Search } from "lucide-react";
import { BookLink } from "./book-link";
import { CREAM, INK, MUTED } from "./fonts";
import { durationText, withQuery } from "./format";
import { formatMoneyShort } from "@/lib/money";
import { menuGroups } from "@/lib/online-booking/salon-page";
import type { PublicService } from "@/lib/online-booking";
import styles from "./salon.module.css";

/** Group buttons once the menu runs past a screen or two; a search once it's long. */
const TOOLS_FROM = 13;
const SEARCH_FROM = 21;

/** Sent to the gallery: show this group's work. */
export const SHOW_WORK = "salon:show-work";

/** A group's place on the menu, for a link: its position keeps it unique, the name keeps it readable. */
const anchorFor = (name: string, place: number) => {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `menu-${place + 1}${slug ? `-${slug}` : ""}`;
};

export function SalonMenu({
  services,
  takesBookings,
  bookPath,
  showWho,
  workByGroup,
}: {
  services: PublicService[];
  takesBookings: boolean;
  bookPath: string;
  /** Say who does a treatment only one person does: when clients can pick who. */
  showWho: boolean;
  /** How many photos of the salon's work are tagged with each group. */
  workByGroup: Record<string, number>;
}) {
  const uid = useId();
  // The first group starts open, so the page shows prices before anything is tapped.
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const first = menuGroups(services)[0]?.heading;
    return first ? { [first]: true } : {};
  });
  const [details, setDetails] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");

  const all = menuGroups(services);
  const total = services.length;
  const q = query.trim().toLowerCase();
  // A single list (one group, or no groups) has nothing to open.
  const single = all.length === 1;
  const groups = all
    .map((g, place) => {
      const hit = Boolean(q && g.heading?.toLowerCase().includes(q));
      const list = q && !hit ? g.services.filter((s) => s.name.toLowerCase().includes(q)) : g.services;
      return { ...g, list, place };
    })
    .filter((g) => g.list.length > 0);

  const openGroup = (heading: string) => setOpen((o) => ({ ...o, [heading]: true }));

  return (
    <div className="flex min-w-0 flex-col">
      {total >= TOOLS_FROM && !single && (
        <div
          className="sticky top-16 z-[5] -mx-4 flex flex-col gap-3 border-b-[1.5px] px-4 py-3 md:top-[76px] md:mx-0 md:px-0"
          style={{ background: CREAM, borderColor: INK }}
        >
          {total >= SEARCH_FROM && (
            <label className="relative flex h-[52px] max-w-[520px] items-center gap-2.5 rounded-full border-[1.5px] bg-white px-[18px]" style={{ borderColor: INK }}>
              <Search className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className="sr-only">Search treatments</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${total} treatments`}
                className="h-full min-w-0 flex-1 bg-transparent text-[17px] outline-none placeholder:text-[#5A4F63]"
              />
            </label>
          )}
          <nav aria-label="Treatment groups" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
            {groups.map((g) => (
              <a
                key={g.heading}
                href={`#${anchorFor(g.heading!, g.place)}`}
                onClick={() => openGroup(g.heading!)}
                className={`${styles.press} inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border-[1.5px] px-4 text-[15px] font-semibold no-underline hover:bg-[#16121A] hover:text-[#FFF4E8]`}
                style={{ borderColor: INK }}
              >
                {g.heading}
                <span className="text-[13px] tabular-nums opacity-70">{g.list.length}</span>
              </a>
            ))}
          </nav>
        </div>
      )}

      {q && groups.length === 0 && (
        <p className="my-6 text-[17px]">
          No treatment matches &ldquo;{query.trim()}&rdquo;. Try another word, or get in touch and we&rsquo;ll help.
        </p>
      )}

      {groups.map((g) => {
        const key = g.heading ?? "all";
        const isOpen = single || Boolean(q) || Boolean(open[key]);
        const panel = `${uid}-p${g.place}`;
        const priced = g.list.map((s) => s.priceMinor).filter((p): p is number => p !== null);
        const from = priced.length ? Math.min(...priced) : null;
        const work = g.heading ? (workByGroup[g.heading] ?? 0) : 0;
        const n = g.list.length;
        return (
          <section
            key={key}
            id={g.heading ? anchorFor(g.heading, g.place) : undefined}
            aria-label={g.heading ?? undefined}
            className={`scroll-mt-[220px] ${single ? "" : "border-t-[1.5px] last:border-b-[1.5px]"}`}
            style={{ borderColor: INK }}
          >
            {!single && (
              <h3 className="m-0">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panel}
                  onClick={() => !q && setOpen((o) => ({ ...o, [key]: !isOpen }))}
                  className="group/g grid min-h-[76px] w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-3.5 text-left md:min-h-[88px] md:grid-cols-[minmax(0,1fr)_auto_auto] md:gap-x-6"
                >
                  <span className="col-start-1 row-start-1 text-[22px] font-bold leading-tight group-hover/g:underline group-hover/g:decoration-2 group-hover/g:underline-offset-[5px] md:text-[26px]">
                    {g.heading}
                  </span>
                  <span className="col-start-1 row-start-2 text-[14px] font-medium tabular-nums md:col-start-2 md:row-start-1 md:text-[15px]" style={{ color: MUTED }}>
                    {n} {n === 1 ? "treatment" : "treatments"}
                    {from !== null ? ` · from ${formatMoneyShort(from)}` : ""}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`col-start-2 row-span-2 row-start-1 flex h-11 w-11 items-center justify-center rounded-full border-[1.5px] transition-[transform,background-color,color] duration-200 ease-out motion-reduce:transition-none md:col-start-3 md:row-span-1 ${
                      isOpen ? "rotate-180 bg-[#16121A] text-[#FFF4E8]" : "group-hover/g:bg-[#16121A] group-hover/g:text-[#FFF4E8]"
                    }`}
                    style={{ borderColor: INK }}
                  >
                    <ChevronDown className="h-[22px] w-[22px]" />
                  </span>
                </button>
              </h3>
            )}

            <div id={panel} hidden={!isOpen} className={single ? "" : "pb-6 animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none"}>
              {work > 0 && !q && (
                <a
                  href="#work"
                  onClick={() => window.dispatchEvent(new CustomEvent(SHOW_WORK, { detail: g.heading }))}
                  aria-label={`See our ${g.heading!.toLowerCase()} work, ${work} ${work === 1 ? "photo" : "photos"}`}
                  className="-mt-1 mb-1 inline-flex min-h-11 items-center text-[15px] font-semibold underline decoration-[1.5px] underline-offset-4"
                >
                  See our work ({work})
                  <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                </a>
              )}
              <ul className={`m-0 list-none p-0 ${single ? "border-b-[1.5px]" : ""}`} style={{ borderColor: INK }}>
                {g.list.map((s) => {
                  const dKey = `${key}::${s.name}`;
                  const dOpen = Boolean(details[dKey]);
                  const dId = `${uid}-d${g.place}-${g.services.indexOf(s)}`;
                  return (
                    <li
                      key={s.name}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t-[1.5px] py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:gap-x-6"
                      style={{ borderColor: single ? INK : "rgb(22 18 26 / 0.2)" }}
                    >
                      <span className="min-w-0 text-[18px] font-semibold md:text-[19px]">{s.name}</span>
                      <span className="text-right text-[18px] font-bold tabular-nums sm:order-3 md:text-[19px]">
                        {s.priceMinor !== null ? formatMoneyShort(s.priceMinor) : ""}
                      </span>
                      <span className="text-[15px] tabular-nums sm:order-2" style={{ color: MUTED }}>
                        {durationText(s.durationMinutes)}
                        {showWho && s.stylists.length === 1 ? ` · with ${s.stylists[0]}` : ""}
                      </span>
                      {takesBookings && (
                        <BookLink
                          href={withQuery(bookPath, { service: s.name })}
                          aria-label={`Book ${s.name}`}
                          className={`${styles.press} row-span-2 inline-flex min-h-11 min-w-[72px] items-center justify-center justify-self-end rounded-full border-[1.5px] px-4 text-[15px] font-semibold hover:bg-[#16121A] hover:text-[#FFF4E8] active:bg-[#16121A] active:text-[#FFF4E8] sm:order-4 sm:row-span-1`}
                          style={{ borderColor: INK }}
                        >
                          Book
                        </BookLink>
                      )}
                      {s.description && (
                        <>
                          <button
                            type="button"
                            aria-expanded={dOpen}
                            aria-controls={dId}
                            onClick={() => setDetails((d) => ({ ...d, [dKey]: !dOpen }))}
                            className="col-start-1 inline-flex min-h-11 items-center gap-1.5 justify-self-start text-[14px] font-semibold underline decoration-1 underline-offset-[3px] sm:order-5 sm:min-h-9"
                            style={{ color: MUTED }}
                          >
                            {dOpen ? "Hide details" : "Details"}
                            <ChevronDown
                              aria-hidden="true"
                              className={`h-3.5 w-3.5 transition-transform duration-200 motion-reduce:transition-none ${dOpen ? "rotate-180" : ""}`}
                            />
                          </button>
                          <p
                            id={dId}
                            hidden={!dOpen}
                            className="col-span-full m-0 max-w-[62ch] pb-1 text-[15px] leading-relaxed sm:order-6"
                            style={{ color: "#3D3447" }}
                          >
                            {s.description}
                          </p>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>
        );
      })}
    </div>
  );
}
