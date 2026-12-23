"use client";

/**
 * The diary as a list: the week's days one under another, each with its
 * bookings in time order (time, client, service, whose). Tapping a booking
 * opens it as the day view does; tapping a day's heading starts a booking on
 * that day. Today carries the now line between what is done and what is to
 * come, and the list opens at the day picked in the week above.
 */

import { useEffect, useRef } from "react";
import { Plus } from "lucide-react";
import { DepositBadge } from "@/components/calendar/deposit-badge";
import { useT } from "@/components/providers/language-provider";
import { INTL_LOCALE, clockTime } from "@/lib/i18n";
import { minutesOfDay, salonDate } from "@/lib/calendar-layout";
import { toneFor, NEW_BOOKING, type ServiceTone } from "@/lib/service-colours";
import { StylistBadge, clientLabel, type CalendarAppointment, type CalendarStylist } from "@/components/calendar/day-grid";
import { cn } from "@/lib/utils";

export function AgendaView({
  days,
  selected,
  today,
  now,
  appointments,
  stylists,
  tones,
  timeZone,
  closed,
  nobodyIn,
  onOpen,
  onBookDay,
}: {
  days: string[];
  selected: string;
  today: string;
  /** The time now, for the now line and fading what is done; null until known. */
  now: Date | null;
  appointments: CalendarAppointment[];
  /** Whose bookings to show: everyone ticked in the team list. */
  stylists: CalendarStylist[];
  tones: Map<string, ServiceTone>;
  timeZone: string;
  closed: (date: string) => boolean;
  nobodyIn: (date: string) => boolean;
  onOpen: (a: CalendarAppointment) => void;
  onBookDay: (date: string) => void;
}) {
  const { t, lang, clock } = useT();
  const byName = new Map(stylists.map((s) => [s.name.toLowerCase(), s]));
  const byDay = new Map<string, CalendarAppointment[]>();
  for (const a of appointments) {
    if (a.status === "cancelled" || !byName.has(a.stylistName.toLowerCase())) continue;
    const d = salonDate(new Date(a.startsAt), timeZone);
    byDay.set(d, [...(byDay.get(d) ?? []), a]);
  }
  for (const list of byDay.values()) list.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const nowMin = now ? minutesOfDay(now, timeZone) : null;

  // Open at the day picked in the week above, and move to it when another is picked.
  const scroller = useRef<HTMLDivElement>(null);
  const heads = useRef(new Map<string, HTMLElement>());
  useEffect(() => {
    const el = scroller.current;
    const head = heads.current.get(selected);
    if (!el || !head) return;
    el.scrollTop = Math.max(0, head.offsetTop - 4);
  }, [selected]);

  const dayName = (date: string) =>
    new Date(`${date}T12:00:00Z`).toLocaleDateString(INTL_LOCALE[lang], {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });

  return (
    <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto border-t border-border pt-2 pb-4 md:pb-6">
      {days.map((date) => {
        const list = byDay.get(date) ?? [];
        const isToday = date === today;
        const shut = closed(date);
        const name = isToday ? t("diary.todayHeading", { date: dayName(date) }) : dayName(date);
        // The now line goes before the first booking still to start.
        const past = date < today;
        const heading = (
          <span
            className={cn(
              "whitespace-nowrap font-heading text-[15px] font-bold md:text-base",
              isToday ? "text-foreground" : shut ? "text-muted-foreground/70" : "text-muted-foreground"
            )}
          >
            {name}
          </span>
        );
        const count =
          list.length > 0 ? (
            <span className="text-xs font-medium text-muted-foreground">
              {t(list.length === 1 ? "diary.countOne" : "diary.countMany", { n: list.length })}
            </span>
          ) : null;
        const nowAt = isToday && nowMin !== null ? list.findIndex((a) => minutesOfDay(new Date(a.startsAt), timeZone) >= nowMin) : -2;
        return (
          <section
            key={date}
            ref={(el) => {
              if (el) heads.current.set(date, el);
              else heads.current.delete(date);
            }}
            aria-label={name}
            className="flex flex-col gap-1.5 border-b border-tea-green-800 py-3 md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-5 md:py-4"
          >
            <h2 className="m-0">
              {past ? (
                // A day gone by takes no new bookings, as in the day view.
                <span className="flex min-h-11 w-full items-center gap-2 md:min-h-0 md:flex-col md:items-start md:gap-0.5 md:pt-1">
                  {heading}
                  {count}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onBookDay(date)}
                  aria-label={t("diary.bookOn", { date: name })}
                  className="group flex min-h-11 w-full items-center gap-2 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 md:min-h-0 md:flex-col md:items-start md:gap-0.5 md:pt-1"
                >
                  <span className="flex items-center gap-2">
                    {heading}
                    <span
                      aria-hidden="true"
                      className="hidden h-[22px] w-[22px] items-center justify-center rounded-full border border-input bg-card text-primary group-hover:bg-muted md:flex"
                    >
                      <Plus className="h-3 w-3" strokeWidth={2.5} />
                    </span>
                  </span>
                  {count}
                  <span
                    aria-hidden="true"
                    className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-input bg-card text-primary group-active:bg-muted md:hidden"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                  </span>
                </button>
              )}
            </h2>
            <div className="flex flex-col gap-1.5">
              {list.length === 0 && (
                <p className="m-0 text-[13px] text-muted-foreground md:pt-1.5">
                  {shut ? t("diary.closedDay") : nobodyIn(date) ? t("grid.nobodyIn") : t("diary.nothingBooked")}
                </p>
              )}
              {list.map((a, i) => {
                const who = byName.get(a.stylistName.toLowerCase());
                const tone = a.unseen ? NEW_BOOKING : toneFor(a.serviceText, tones);
                const done = now !== null && new Date(a.endsAt) <= now;
                return (
                  <div key={a.id} className="contents">
                    {nowAt === i && <NowLine now={now!} timeZone={timeZone} />}
                    <button
                      type="button"
                      onClick={() => onOpen(a)}
                      className={cn(
                        "flex min-h-14 items-center gap-3 rounded-[14px] bg-card px-3 py-2 text-left border border-border transition-colors hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 md:min-h-12",
                        done && "opacity-60"
                      )}
                    >
                      <span className="flex w-[4.5rem] shrink-0 flex-col whitespace-nowrap tabular-nums md:w-40 md:flex-row md:gap-1">
                        <span className="text-sm font-bold">{clockTime(new Date(a.startsAt), clock, timeZone)}</span>
                        <span className="text-xs text-muted-foreground md:text-sm md:font-bold md:text-foreground">
                          <span className="hidden md:inline">– </span>
                          {clockTime(new Date(a.endsAt), clock, timeZone)}
                        </span>
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col md:flex-row md:items-baseline md:gap-2.5">
                        <span className="truncate text-[15px] font-semibold">{clientLabel(a.lead, t)}</span>
                        {/* The service's group colour as a dot, as the diary's legend shows it. */}
                        <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
                          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: tone.border }} />
                          <span className="truncate">{a.serviceText}</span>
                        </span>
                      </span>
                      {a.status === "booked" && <DepositBadge payments={a.payments} className="px-2 py-0.5 text-[11px]" />}
                      {(a.status === "completed" || a.status === "no_show") && (
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold",
                            a.status === "no_show" ? "bg-red-50 text-red-800" : "bg-tea-green-700 text-tea-green-100"
                          )}
                        >
                          {t(a.status === "no_show" ? "grid.noShow" : "grid.done")}
                        </span>
                      )}
                      {who && stylists.length > 1 && (
                        <span className="flex shrink-0 items-center gap-2 text-[13px] md:w-40">
                          <StylistBadge stylist={{ ...who, worksToday: true }} size="sm" />
                          <span className="hidden truncate md:inline">{who.name}</span>
                          <span className="sr-only md:hidden">{who.name}</span>
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
              {/* Everything today is done: the now line after the last of it. */}
              {nowAt === -1 && list.length > 0 && <NowLine now={now!} timeZone={timeZone} />}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function NowLine({ now, timeZone }: { now: Date; timeZone: string }) {
  const { clock } = useT();
  return (
    <div aria-hidden="true" className="flex h-3 items-center gap-1.5">
      <span className="rounded-md bg-[var(--now)] px-1.5 py-0.5 text-xs font-bold leading-none text-tea-green-100 tabular-nums">
        {clockTime(now, clock, timeZone)}
      </span>
      <span className="h-0.5 flex-1 bg-[var(--now)]" />
    </div>
  );
}
