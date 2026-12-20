"use client";

/**
 * The Services list on a salon's page (salon-site.tsx), kept short to
 * scroll on a phone:
 *
 * - One group open at a time. The first starts open, so prices show before
 *   anything is tapped; opening another closes it, and brings the opened
 *   group's head to the top of the screen.
 * - A row is one line: the name over how long it takes (beside it on a
 *   laptop), the price, and its button: Book (booked online), Enquire (a
 *   short form, enquire-form.tsx), or none (listed with its price, booked
 *   by contacting the salon). With online booking off, only Enquire stays.
 * - The first five of a group, then "Show all N".
 * - With more than one group, a row of group chips stays under the page's
 *   header while the list scrolls past; a search joins it past 20.
 *
 * Closed groups and the rows past five are hidden, not left out, so the
 * whole list is in the page for search engines and for finding with the
 * browser.
 */

import { useId, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Search } from "lucide-react";
import { BookLink } from "./book-link";
import { CREAM, INK, MUTED } from "./fonts";
import { durationText, withQuery } from "./format";
import { formatMoneyShort } from "@/lib/money";
import { menuGroups } from "@/lib/online-booking/salon-page";
import type { PublicService } from "@/lib/online-booking";
import { EnquireForm, type EnquireService } from "./enquire-form";
import styles from "./salon.module.css";

const SEARCH_FROM = 21;
/** Rows a group shows before "Show all". */
const FIRST = 5;

/** Sent to the gallery: show this group's work. */
export const SHOW_WORK = "salon:show-work";

/** A group's place on the list, for a link: its position keeps it unique, the name keeps it readable. */
const anchorFor = (name: string, place: number) => {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `menu-${place + 1}${slug ? `-${slug}` : ""}`;
};

const ROW_BUTTON = `${styles.press} inline-flex min-h-11 min-w-[76px] items-center justify-center justify-self-end whitespace-nowrap rounded-full border-[1.5px] px-4 text-[15px] font-semibold hover:bg-[#16121A] hover:text-[#FFF4E8] active:bg-[#16121A] active:text-[#FFF4E8]`;

export function SalonMenu({
  services,
  takesBookings,
  bookPath,
  showWho,
  workByGroup,
  slug,
  salonName,
  salonPhone,
}: {
  /** Everything on the list, each with how it is offered (PublicService.mode). */
  services: PublicService[];
  takesBookings: boolean;
  bookPath: string;
  /** Say who does a treatment only one person does: when clients can pick who. */
  showWho: boolean;
  /** How many photos of the salon's work are tagged with each group. */
  workByGroup: Record<string, number>;
  slug: string;
  salonName: string;
  salonPhone: string | null;
}) {
  const uid = useId();
  const all = menuGroups(services);
  const [openKey, setOpenKey] = useState<string | null>(() => all[0]?.heading ?? null);
  const [full, setFull] = useState<Record<string, boolean>>({});
  const [details, setDetails] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState<EnquireService | null>(null);
  const heads = useRef<Record<string, HTMLElement | null>>({});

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

  /** Open one group (closing the rest) and bring its head up under the chips. */
  const openGroup = (heading: string, scroll: boolean) => {
    setOpenKey(heading);
    if (!scroll) return;
    requestAnimationFrame(() => {
      const el = heads.current[heading];
      if (!el) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    });
  };

  return (
    <div className="flex min-w-0 flex-col">
      {!single && (
        <div
          className="sticky top-16 z-[5] -mx-4 flex flex-col gap-3 border-b-[1.5px] px-4 py-3 md:top-[76px] md:mx-0 md:px-0"
          style={{ background: CREAM, borderColor: INK }}
        >
          {total >= SEARCH_FROM && (
            <label className="relative flex h-[52px] max-w-[520px] items-center gap-2.5 rounded-full border-[1.5px] bg-white px-[18px]" style={{ borderColor: INK }}>
              <Search className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className="sr-only">Search services</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${total} services`}
                className="h-full min-w-0 flex-1 bg-transparent text-[17px] outline-none placeholder:text-[#5A4F63]"
              />
            </label>
          )}
          <nav aria-label="Service groups" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
            {groups.map((g) => {
              const on = !q && openKey === g.heading;
              return (
                <a
                  key={g.heading}
                  href={`#${anchorFor(g.heading!, g.place)}`}
                  aria-current={on ? "true" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    setQuery("");
                    openGroup(g.heading!, true);
                  }}
                  className={`${styles.press} inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border-[1.5px] px-4 text-[15px] font-semibold no-underline ${
                    on ? "bg-[#16121A] text-[#FFF4E8]" : "bg-white hover:bg-[#16121A] hover:text-[#FFF4E8]"
                  }`}
                  style={{ borderColor: INK }}
                >
                  {g.heading}
                  <span className="text-[13px] font-medium tabular-nums opacity-70">{g.list.length}</span>
                </a>
              );
            })}
          </nav>
        </div>
      )}

      {q && groups.length === 0 && (
        <p className="my-6 text-[17px]">
          Nothing matches &ldquo;{query.trim()}&rdquo;. Try another word, or get in touch and we&rsquo;ll help.
        </p>
      )}

      {groups.map((g) => {
        const key = g.heading ?? "all";
        const isOpen = single || Boolean(q) || openKey === key;
        const panel = `${uid}-p${g.place}`;
        const priced = g.list.map((s) => s.priceMinor).filter((p): p is number => p !== null);
        const from = priced.length ? Math.min(...priced) : null;
        const work = g.heading ? (workByGroup[g.heading] ?? 0) : 0;
        const n = g.list.length;
        const showAll = Boolean(q) || Boolean(full[key]) || n <= FIRST + 1;
        return (
          <section
            key={key}
            id={g.heading ? anchorFor(g.heading, g.place) : undefined}
            ref={(el) => {
              heads.current[key] = el;
            }}
            aria-label={g.heading ?? undefined}
            className={`scroll-mt-[150px] md:scroll-mt-[164px] ${single ? "" : "border-b-[1.5px]"}`}
            style={{ borderColor: INK }}
          >
            {!single && (
              <h3 className="m-0">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panel}
                  onClick={() => !q && (isOpen ? setOpenKey(null) : openGroup(key, false))}
                  className="group/g grid min-h-[64px] w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 py-2.5 text-left md:min-h-[72px] md:gap-x-6"
                >
                  <span className="min-w-0 text-[20px] font-bold leading-tight group-hover/g:underline group-hover/g:decoration-2 group-hover/g:underline-offset-[5px] md:text-[23px]">
                    {g.heading}
                  </span>
                  <span className="text-right text-[14px] font-medium tabular-nums md:text-[15px]" style={{ color: MUTED }}>
                    {n}
                    <span className="max-sm:hidden"> {n === 1 ? "service" : "services"}</span>
                    {from !== null ? ` · from ${formatMoneyShort(from)}` : ""}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`flex h-10 w-10 items-center justify-center rounded-full border-[1.5px] transition-[transform,background-color,color] duration-200 ease-out motion-reduce:transition-none ${
                      isOpen ? "rotate-180 bg-[#16121A] text-[#FFF4E8]" : "group-hover/g:bg-[#16121A] group-hover/g:text-[#FFF4E8]"
                    }`}
                    style={{ borderColor: INK }}
                  >
                    <ChevronDown className="h-5 w-5" />
                  </span>
                </button>
              </h3>
            )}

            <div id={panel} hidden={!isOpen} className={single ? "" : "pb-5 animate-in fade-in-0 duration-200 motion-reduce:animate-none"}>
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
                {g.list.map((s, i) => {
                  const dKey = `${key}::${s.name}`;
                  const dOpen = Boolean(details[dKey]);
                  const dId = `${uid}-d${g.place}-${i}`;
                  const book = s.mode === "book" && takesBookings;
                  const enquire = s.mode === "enquire";
                  return (
                    <li
                      key={s.name}
                      hidden={!showAll && i >= FIRST}
                      className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3.5 border-t-[1.5px] py-2.5 md:gap-x-7 md:py-3"
                      style={{ borderColor: single && i === 0 ? INK : "rgb(22 18 26 / 0.2)" }}
                    >
                      <span className="flex min-w-0 flex-col md:flex-row md:items-baseline md:gap-3.5">
                        <span className="min-w-0 text-[16px] font-semibold leading-snug md:text-[18px]">{s.name}</span>
                        <span className="text-[13px] tabular-nums md:text-[14px]" style={{ color: MUTED }}>
                          {durationText(s.durationMinutes)}
                          {showWho && s.mode === "book" && s.stylists.length === 1 ? ` · with ${s.stylists[0]}` : ""}
                          {s.description && (
                            <>
                              {" · "}
                              <button
                                type="button"
                                aria-expanded={dOpen}
                                aria-controls={dId}
                                onClick={() => setDetails((d) => ({ ...d, [dKey]: !dOpen }))}
                                className="-my-3 inline-flex min-h-11 items-center gap-1 align-middle font-semibold underline decoration-1 underline-offset-[3px] md:min-h-0"
                              >
                                {dOpen ? "Hide details" : "Details"}
                                <ChevronDown
                                  aria-hidden="true"
                                  className={`h-3.5 w-3.5 transition-transform duration-200 motion-reduce:transition-none ${dOpen ? "rotate-180" : ""}`}
                                />
                              </button>
                            </>
                          )}
                        </span>
                      </span>
                      <span className={`text-right text-[16px] font-bold tabular-nums md:text-[18px] ${book || enquire ? "" : "col-span-2"}`}>
                        {s.priceMinor !== null ? formatMoneyShort(s.priceMinor) : ""}
                      </span>
                      {book && (
                        <BookLink href={withQuery(bookPath, { service: s.name })} aria-label={`Book ${s.name}`} className={ROW_BUTTON} style={{ borderColor: INK }}>
                          Book
                        </BookLink>
                      )}
                      {enquire && (
                        <button
                          type="button"
                          aria-label={`Enquire about ${s.name}`}
                          onClick={() => setAsking({ name: s.name, priceMinor: s.priceMinor, durationMinutes: s.durationMinutes })}
                          className={`${ROW_BUTTON} bg-white`}
                          style={{ borderColor: INK }}
                        >
                          Enquire
                        </button>
                      )}
                      {s.description && (
                        <p id={dId} hidden={!dOpen} className="col-span-full m-0 max-w-[62ch] pb-1 pt-2 text-[15px] leading-relaxed" style={{ color: "#3D3447" }}>
                          {s.description}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!showAll && (
                <button
                  type="button"
                  onClick={() => setFull((f) => ({ ...f, [key]: true }))}
                  className={`${styles.pressWide} mt-1.5 flex min-h-12 w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-dashed text-[15px] font-semibold hover:bg-white`}
                  style={{ borderColor: "rgb(22 18 26 / 0.45)" }}
                >
                  Show all {n}
                  {g.heading ? ` ${g.heading}` : ""}
                  <ChevronDown className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
              )}
            </div>
          </section>
        );
      })}

      <EnquireForm slug={slug} salonName={salonName} salonPhone={salonPhone} service={asking} onClose={() => setAsking(null)} />
    </div>
  );
}
