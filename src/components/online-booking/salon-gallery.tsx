"use client";

/**
 * "Our work" on a salon's page: its own photos, in the order the owner set
 * (Settings › Website & booking). When some are tagged with menu groups, buttons above
 * show one group's at a time; a group's "See our work" link on the menu
 * (salon-menu.tsx) opens the gallery on that group.
 *
 * Photos sit in rounded squares, cropped from the centre as Settings shows
 * them; a portrait photo takes two rows on a wide screen, so it isn't cut to
 * a sliver.
 */

import { useEffect, useState } from "react";
import { INK, MUTED } from "./fonts";
import { SHOW_WORK } from "./salon-menu";
import type { PublicPhoto } from "@/lib/online-booking";
import styles from "./salon.module.css";

const ALL = "All";

export function SalonGallery({ photos, salonName }: { photos: Array<PublicPhoto & { group: string | null }>; salonName: string }) {
  const [filter, setFilter] = useState(ALL);

  useEffect(() => {
    const show = (e: Event) => {
      const g = (e as CustomEvent<string>).detail;
      if (typeof g === "string") setFilter(g);
    };
    window.addEventListener(SHOW_WORK, show);
    return () => window.removeEventListener(SHOW_WORK, show);
  }, []);

  const groups = photos.map((p) => p.group).filter((g, i, a): g is string => Boolean(g) && a.indexOf(g) === i);
  const shown = photos.filter((p) => filter === ALL || p.group === filter);
  // Buttons only when they would show something different from "All".
  const chips = groups.length >= 2 || (groups.length === 1 && photos.some((p) => !p.group)) ? [ALL, ...groups] : [];

  return (
    <div className="flex flex-col gap-5">
      {chips.length > 1 && (
        <div role="group" aria-label="Show work from" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
          {chips.map((c) => {
            const on = c === filter;
            const n = c === ALL ? photos.length : photos.filter((p) => p.group === c).length;
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(c)}
                className={`${styles.press} inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border-[1.5px] px-4 text-[15px] font-semibold ${
                  on ? "bg-[#16121A] text-[#FFF4E8]" : "hover:bg-[#16121A] hover:text-[#FFF4E8]"
                }`}
                style={{ borderColor: INK }}
              >
                {c}
                <span className="text-[13px] tabular-nums opacity-70">{n}</span>
              </button>
            );
          })}
        </div>
      )}

      <ul className="m-0 grid list-none grid-flow-dense grid-cols-2 gap-2.5 p-0 md:grid-cols-4 md:gap-3.5" aria-live="polite">
        {shown.map((p, i) => {
          // Portrait photos take two rows on a wide screen, in the full gallery.
          const tall = filter === ALL && p.height > p.width * 1.15;
          return (
            <li
              key={p.src}
              className={`overflow-hidden rounded-[16px] md:rounded-[18px] ${tall ? "aspect-square md:row-span-2 md:aspect-auto" : "aspect-square"}`}
              style={{ background: "rgb(22 18 26 / 0.06)" }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={p.src}
                srcSet={p.srcSet}
                sizes="(min-width: 768px) 25vw, 50vw"
                width={p.width}
                height={p.height}
                loading={i < 4 ? "eager" : "lazy"}
                decoding="async"
                alt={p.alt ?? (p.group ? `${p.group} at ${salonName}` : `Work by ${salonName}`)}
                className="block h-full w-full object-cover"
              />
            </li>
          );
        })}
      </ul>
      {filter !== ALL && (
        <button
          type="button"
          onClick={() => setFilter(ALL)}
          className="inline-flex min-h-11 items-center self-start text-[15px] font-semibold underline decoration-[1.5px] underline-offset-4"
          style={{ color: MUTED }}
        >
          See all our work ({photos.length})
        </button>
      )}
    </div>
  );
}
