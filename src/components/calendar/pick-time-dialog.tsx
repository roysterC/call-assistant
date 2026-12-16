"use client";

/**
 * A booking started from a day rather than a time (the agenda's day
 * headings): what it is for, then who with, then one of their free start
 * times that day, long enough for what was chosen. Picking a time goes on to
 * New booking with the services already ticked, as tapping that time in the
 * day view would. Times that would run into someone's booking or past
 * closing are left out, as are those already gone today.
 */

import { useState } from "react";
import { CalendarDays, ChevronLeft, Clock, Search } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, PHONE_FULL_SCREEN } from "@/components/ui/dialog";
import { useT } from "@/components/providers/language-provider";
import { INTL_LOCALE, minutesTime } from "@/lib/i18n";
import { minutesOfDay, salonDate } from "@/lib/calendar-layout";
import { StylistBadge, type CalendarAppointment, type CalendarStylist } from "@/components/calendar/day-grid";
import { CloseButton } from "@/components/calendar/client-picker";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/money";
import { combineServices, type SalonService } from "@/lib/salon-config";

const STEP = 15;

/** Free start times, in minutes of the day, for one person on one day. */
export function freeStarts({
  date,
  stylist,
  hours,
  appointments,
  timeZone,
  notBefore,
  minutes = STEP,
}: {
  date: string;
  stylist: string;
  hours: { openMin: number; closeMin: number };
  appointments: CalendarAppointment[];
  timeZone: string;
  /** Today: nothing earlier than this. */
  notBefore: number | null;
  /** How long the booking runs. */
  minutes?: number;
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
  const length = Math.max(minutes, STEP);
  for (let m = hours.openMin; m + length <= hours.closeMin; m += STEP) {
    if (notBefore !== null && m < notBefore) continue;
    // Free for the whole of it: nothing of theirs starts or runs inside it.
    if (busy.some(([from, to]) => m < to && m + length > from)) continue;
    out.push(m);
  }
  return out;
}

export function PickTimeDialog({
  date,
  services,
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
  /** What can be booked; chosen first, so the times fit. */
  services: SalonService[];
  /** Everyone who can be booked, working that day first. */
  people: CalendarStylist[];
  hoursFor: (date: string) => { openMin: number; closeMin: number } | null;
  appointments: CalendarAppointment[];
  timeZone: string;
  /** Minutes of the day now, when the day is today. */
  nowMin: number | null;
  onPick: (slot: { date: string; time: string; stylistName: string; serviceNames: string[] }) => void;
  onClose: () => void;
}) {
  const { t, lang, clock } = useT();
  const [picked, setPicked] = useState<{ date: string; name: string } | null>(null);
  // What it is for, chosen first; kept per day so another day starts afresh.
  const [chosen, setChosen] = useState<{ date: string; names: string[]; ready: boolean } | null>(null);
  const [query, setQuery] = useState("");
  const names = chosen && chosen.date === date ? chosen.names : [];
  const onTimes = services.length === 0 || Boolean(chosen && chosen.date === date && chosen.ready && names.length);
  const parts = names.map((n) => services.find((x) => x.name === n)).filter((x): x is SalonService => Boolean(x));
  const combined = parts.length ? combineServices(parts) : null;
  const toggle = (name: string) => {
    if (!date) return;
    setChosen({ date, ready: false, names: names.includes(name) ? names.filter((n) => n !== name) : [...names, name] });
  };
  const close = () => {
    setChosen(null);
    setPicked(null);
    setQuery("");
    onClose();
  };
  const who =
    (picked && date === picked.date && people.find((p) => p.name === picked.name)) ||
    people.find((p) => p.worksToday) ||
    people[0];
  const hours = date ? hoursFor(date) : null;
  const times =
    date && who && hours
      ? freeStarts({ date, stylist: who.name, hours, appointments, timeZone, notBefore: nowMin, minutes: combined?.durationMinutes })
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
    <Dialog open={Boolean(date)} onOpenChange={(o) => !o && close()}>
      <DialogContent showCloseButton={false} className={cn(PHONE_FULL_SCREEN, "flex flex-col gap-4 rounded-3xl p-5 sm:max-w-md md:max-h-[min(860px,calc(100dvh-2rem))] md:overflow-y-auto phone:max-h-none phone:rounded-none")}>
        <div className="flex items-start gap-3">
          {onTimes && services.length > 0 && (
            <button
              type="button"
              onClick={() => date && setChosen({ date, names, ready: false })}
              aria-label={t("common.back")}
              className="-ml-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-tea-green-300">
              {services.length > 0 ? t(onTimes ? "diary.pickStep2" : "diary.pickStep1") : t("diary.pickKicker")}
            </p>
            <DialogTitle className="font-heading text-2xl font-semibold tracking-tight">
              {t(onTimes ? "diary.pickTitle" : "diary.pickServiceTitle")}
            </DialogTitle>
          </div>
          <CloseButton onClose={close} />
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex h-[30px] items-center gap-1.5 rounded-full bg-tea-green-800 px-3 text-[13px] font-semibold">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
            {dayText}
          </span>
          {onTimes && combined && (
            <span className="inline-flex h-[30px] min-w-0 items-center gap-1.5 rounded-full bg-tea-green-800 px-3 text-[13px] font-semibold">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{t("diary.pickFor", { services: combined.name, n: combined.durationMinutes })}</span>
            </span>
          )}
        </div>

        {!onTimes && (
          <ServiceStep
            services={services}
            names={names}
            query={query}
            onQuery={setQuery}
            onToggle={toggle}
            total={combined}
            onNext={() => date && setChosen({ date, names, ready: true })}
          />
        )}
        {onTimes && (
        <>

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
                  onClick={() => {
                    if (!date || !who) return;
                    onPick({ date, time: hhmm(m), stylistName: who.name, serviceNames: names });
                    setChosen(null);
                    setPicked(null);
                    setQuery("");
                  }}
                  className="h-11 rounded-[10px] border border-input bg-card text-sm font-semibold tabular-nums transition-colors hover:bg-muted active:bg-foreground active:text-background focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {minutesTime(m, clock)}
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("diary.pickHint")}</p>
        </div>
        </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What the booking is for: the services as cards to tick, then on to the times. */
function ServiceStep({
  services,
  names,
  query,
  onQuery,
  onToggle,
  total,
  onNext,
}: {
  services: SalonService[];
  names: string[];
  query: string;
  onQuery: (q: string) => void;
  onToggle: (name: string) => void;
  total: { durationMinutes: number; priceMinor: number | null } | null;
  onNext: () => void;
}) {
  const { t } = useT();
  const q = query.trim().toLowerCase();
  const shown = services.filter((s) => !q || s.name.toLowerCase().includes(q));
  return (
    <div className="flex flex-col gap-3">
      {services.length > 10 && (
        <label className="relative block">
          <span className="sr-only">{t("diary.pickSearch")}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder={t("diary.pickSearch")}
            className="h-11 w-full rounded-xl border border-input bg-card pl-9 pr-3 text-[15px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {shown.map((s) => {
          const on = names.includes(s.name);
          return (
            <button
              key={s.name}
              type="button"
              onClick={() => onToggle(s.name)}
              aria-pressed={on}
              className={cn(
                "flex min-h-14 items-center gap-2.5 rounded-[14px] border-[1.5px] px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                on ? "border-primary bg-tea-green-900" : "border-tea-green-700 bg-card hover:border-tea-green-500"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px]",
                  on ? "border-primary bg-primary text-primary-foreground" : "border-tea-green-500 bg-card text-transparent"
                )}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m5 12 5 5L20 7" />
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{s.name}</span>
                <span className="block text-[12.5px] text-muted-foreground">{t("form.minShort", { n: s.durationMinutes })}</span>
              </span>
              <span className="shrink-0 text-sm font-bold tabular-nums">
                {s.priceMinor === null ? <span className="font-normal text-muted-foreground">{t("form.noPrice")}</span> : formatMoney(s.priceMinor)}
              </span>
            </button>
          );
        })}
        {shown.length === 0 && <p className="py-2 text-sm text-muted-foreground">{t("form.noServiceMatch", { q: query.trim() })}</p>}
      </div>
      <button
        type="button"
        onClick={onNext}
        disabled={names.length === 0}
        className="sticky bottom-0 mt-1 flex h-12 items-center justify-center rounded-[14px] bg-primary px-4 text-[15px] font-bold text-primary-foreground shadow-[0_-8px_16px_var(--background)] disabled:opacity-50"
      >
        {total
          ? t("diary.pickNextTotal", { n: total.durationMinutes, price: total.priceMinor === null ? "" : ` · ${formatMoney(total.priceMinor)}` })
          : t("diary.pickNext")}
      </button>
    </div>
  );
}
