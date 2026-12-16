"use client";

/**
 * The week the diary is on, as seven equal days under the date: the day's
 * letter and its number, no buttons drawn round them. The day showing has
 * its number in a dark rounded square; today, when another day is showing,
 * in a pale one; a day the salon is closed is faded. The same on a phone
 * and a wide screen, which adds arrows to move a week.
 */

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { INTL_LOCALE } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function weekOf(date: string): string[] {
  const [y, m, d] = date.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  // Monday first, as the month panel.
  const back = (at.getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(y, m - 1, d - back + i)).toISOString().slice(0, 10));
}

export function WeekStrip({
  selected,
  today,
  closed,
  onSelect,
  onShiftWeek,
}: {
  selected: string;
  today: string;
  /** Days the salon is shut. */
  closed: (date: string) => boolean;
  onSelect: (date: string) => void;
  /** A week back or on (−7 or 7); a wide screen shows arrows for it. */
  onShiftWeek?: (days: number) => void;
}) {
  const { t, lang } = useT();
  const days = weekOf(selected);
  // "M", "T", "W"… in every language: one letter fits the column, and the
  // owner asked for the same letters in Vietnamese.
  const letter = (date: string) =>
    new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "narrow", timeZone: "UTC" });
  const arrow =
    "flex w-9 shrink-0 items-center justify-center rounded-[9px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

  return (
    <div className="flex items-stretch gap-1">
      {onShiftWeek && (
        <button type="button" onClick={() => onShiftWeek(-7)} aria-label={t("diary.prevWeek")} className={arrow}>
          <ChevronLeft className="h-4 w-4" />
        </button>
      )}
      <div role="tablist" aria-label={t("diary.thisWeek")} className="grid flex-1 grid-cols-7">
        {days.map((date) => {
          const on = date === selected;
          const isToday = date === today;
          const shut = closed(date);
          return (
            <button
              key={date}
              type="button"
              role="tab"
              aria-selected={on}
              aria-current={isToday ? "date" : undefined}
              aria-label={new Date(`${date}T12:00:00Z`).toLocaleDateString(INTL_LOCALE[lang], {
                weekday: "long",
                day: "numeric",
                month: "long",
                timeZone: "UTC",
              })}
              onClick={() => onSelect(date)}
              className={cn(
                "group flex h-12 min-w-0 flex-col items-center justify-start gap-0.5 rounded-[9px] outline-none",
                shut && !on && !isToday && "opacity-50"
              )}
            >
              <span
                className={cn(
                  "text-[11px] font-semibold leading-[14px]",
                  on || isToday ? "text-foreground" : "text-muted-foreground"
                )}
              >
                {letter(date)}
              </span>
              <span
                className={cn(
                  "flex h-[30px] w-[30px] items-center justify-center rounded-[9px] text-[14px] leading-none tabular-nums transition-colors md:h-8 md:w-8 md:text-[15px]",
                  "group-focus-visible:ring-3 group-focus-visible:ring-ring/50",
                  on
                    ? "bg-foreground font-bold text-background"
                    : isToday
                      ? "bg-tea-green-700 font-bold text-foreground"
                      : "font-medium text-foreground group-hover:bg-muted"
                )}
              >
                {Number(date.slice(8))}
              </span>
            </button>
          );
        })}
      </div>
      {onShiftWeek && (
        <button type="button" onClick={() => onShiftWeek(7)} aria-label={t("diary.nextWeek")} className={arrow}>
          <ChevronRight className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
