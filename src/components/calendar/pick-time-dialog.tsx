"use client";

/**
 * A booking started from a day rather than a time (the agenda's day
 * headings): who it is with, then one of their free start times that day.
 * Picking a time goes on to New booking, as tapping that time in the day
 * view would. Times someone is already booked are left out, as are those
 * already gone today.
 */

import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, PHONE_FULL_SCREEN } from "@/components/ui/dialog";
import { useT } from "@/components/providers/language-provider";
import { INTL_LOCALE, minutesTime } from "@/lib/i18n";
import { minutesOfDay, salonDate } from "@/lib/calendar-layout";
import { StylistBadge, type CalendarAppointment, type CalendarStylist } from "@/components/calendar/day-grid";
import { CloseButton } from "@/components/calendar/client-picker";
import { cn } from "@/lib/utils";

const STEP = 15;

/** Free start times, in minutes of the day, for one person on one day. */
export function freeStarts({
  date,
  stylist,
  hours,
  appointments,
  timeZone,
  notBefore,
}: {
  date: string;
  stylist: string;
  hours: { openMin: number; closeMin: number };
  appointments: CalendarAppointment[];
  timeZone: string;
  /** Today: nothing earlier than this. */
  notBefore: number | null;
}): number[] {
  const busy = appointments
    .filter(
      (a) =>
        a.status !== "cancelled" &&
        a.stylistName.toLowerCase() === stylist.toLowerCase() &&
        salonDate(new Date(a.startsAt), timeZone) === date
    )
    .map((a) => [minutesOfDay(new Date(a.startsAt), timeZone), minutesOfDay(new Date(a.endsAt), timeZone)] as const);
  const out: number[] = [];
  for (let m = hours.openMin; m + STEP <= hours.closeMin; m += STEP) {
    if (notBefore !== null && m < notBefore) continue;
    if (busy.some(([from, to]) => m >= from && m < to)) continue;
    out.push(m);
  }
  return out;
}

export function PickTimeDialog({
  date,
  people,
  hoursFor,
  appointments,
  timeZone,
  nowMin,
  onPick,
  onClose,
}: {
  /** The day to book; null when closed. */
  date: string | null;
  /** Everyone who can be booked, working that day first. */
  people: CalendarStylist[];
  hoursFor: (date: string) => { openMin: number; closeMin: number } | null;
  appointments: CalendarAppointment[];
  timeZone: string;
  /** Minutes of the day now, when the day is today. */
  nowMin: number | null;
  onPick: (slot: { date: string; time: string; stylistName: string }) => void;
  onClose: () => void;
}) {
  const { t, lang, clock } = useT();
  const [picked, setPicked] = useState<{ date: string; name: string } | null>(null);
  const who =
    (picked && date === picked.date && people.find((p) => p.name === picked.name)) ||
    people.find((p) => p.worksToday) ||
    people[0];
  const hours = date ? hoursFor(date) : null;
  const times =
    date && who && hours
      ? freeStarts({ date, stylist: who.name, hours, appointments, timeZone, notBefore: nowMin })
      : [];
  const dayText = date
    ? new Date(`${date}T12:00:00Z`).toLocaleDateString(INTL_LOCALE[lang], {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
    : "";
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

  return (
    <Dialog open={Boolean(date)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className={cn(PHONE_FULL_SCREEN, "flex flex-col gap-4 rounded-3xl p-5 sm:max-w-md md:max-h-[min(860px,calc(100dvh-2rem))] md:overflow-y-auto phone:max-h-none phone:rounded-none")}>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-tea-green-300">{t("diary.pickKicker")}</p>
            <DialogTitle className="font-heading text-2xl font-semibold tracking-tight">{t("diary.pickTitle")}</DialogTitle>
          </div>
          <CloseButton onClose={onClose} />
        </div>
        <span className="inline-flex h-[30px] items-center gap-1.5 self-start rounded-full bg-tea-green-800 px-3 text-[13px] font-semibold">
          <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
          {dayText}
        </span>

        {people.length > 1 && (
          <div className="flex flex-col gap-2">
            <p id="pick-with" className="text-[13px] font-semibold text-muted-foreground">
              {t("diary.pickWith")}
            </p>
            <div role="radiogroup" aria-labelledby="pick-with" className="grid grid-cols-2 gap-2">
              {people.map((p) => {
                const on = p.name === who?.name;
                return (
                  <button
                    key={p.name}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => date && setPicked({ date, name: p.name })}
                    className={cn(
                      "flex min-h-12 min-w-0 items-center gap-2 rounded-xl px-3 text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      on ? "bg-foreground text-background" : "border border-input hover:bg-muted",
                      !p.worksToday && !on && "text-muted-foreground"
                    )}
                  >
                    <StylistBadge stylist={{ ...p, worksToday: true }} size="sm" />
                    <span className="truncate">{p.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <p id="pick-time" className="text-[13px] font-semibold text-muted-foreground">
            {t("diary.pickFree", { name: who?.name ?? "" })}
          </p>
          {times.length === 0 ? (
            <p className="rounded-xl bg-muted px-3 py-3 text-sm text-muted-foreground">
              {hours ? t("diary.pickNone", { name: who?.name ?? "" }) : t("diary.closedDay")}
            </p>
          ) : (
            <div role="group" aria-labelledby="pick-time" className="grid grid-cols-4 gap-2">
              {times.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => date && who && onPick({ date, time: hhmm(m), stylistName: who.name })}
                  className="h-11 rounded-[10px] border border-input bg-card text-sm font-semibold tabular-nums transition-colors hover:bg-muted active:bg-foreground active:text-background focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {minutesTime(m, clock)}
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("diary.pickHint")}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
