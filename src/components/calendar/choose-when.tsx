"use client";

/**
 * New booking's middle steps. After the client: what it is for; then, for a
 * booking started from a day rather than a time (the agenda), who with and
 * when, from their free start times that day with room for the whole of it.
 * They sit in the same card as the client step and the overview, under the
 * same header, so a booking reads as one pop-up whichever view started it.
 */

import { useState } from "react";
import { ChevronLeft, Search } from "lucide-react";
import { DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/components/providers/language-provider";
import { minutesTime } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { minutesOfDay, salonDate } from "@/lib/calendar-layout";
import type { SalonService } from "@/lib/salon-config";
import { StylistBadge, type CalendarAppointment, type CalendarStylist } from "./day-grid";
import { CloseButton } from "./client-picker";
import { ServiceCard } from "./service-card";
import { MenuPicker, menuCovers } from "./menu-picker";
import type { SalonMenu } from "@/lib/price-menu";
import { cn } from "@/lib/utils";

const STEP = 15;

/** Free start times, in minutes of the day, for one person on one day, with room for `minutes`. */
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
  const length = Math.max(minutes, STEP);
  const out: number[] = [];
  for (let m = hours.openMin; m + length <= hours.closeMin; m += STEP) {
    if (notBefore !== null && m < notBefore) continue;
    // Free for the whole of it: nothing of theirs starts or runs inside it.
    if (busy.some(([from, to]) => m < to && m + length > from)) continue;
    out.push(m);
  }
  return out;
}

/** What the day view knows and these steps need, for the day being booked. */
export interface ChooseWhenData {
  /** Everyone who can be booked that day, working that day first. */
  people: (date: string) => CalendarStylist[];
  hoursFor: (date: string) => { openMin: number; closeMin: number } | null;
  appointments: CalendarAppointment[];
  /** Minutes of the day now, when the date is today; else null. */
  nowMin: (date: string) => number | null;
}

/** The header every step of New booking wears: back, kicker, title, what is chosen so far, close. */
function StepHeader({
  kicker,
  title,
  context,
  onBack,
  onClose,
}: {
  kicker: string;
  title: string;
  context?: React.ReactNode;
  onBack?: () => void;
  onClose: () => void;
}) {
  const { t } = useT();
  return (
    <div className="flex shrink-0 items-start gap-4 px-6 pb-4 pt-6 phone:px-4 phone:pt-4">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          aria-label={t("common.back")}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-tea-green-900 text-muted-foreground hover:bg-tea-green-800 hover:text-foreground"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
      )}
      <div className="grid min-w-0 flex-1 gap-2.5">
        <span className="text-xs font-semibold text-tea-green-200">{kicker}</span>
        <DialogTitle className="font-heading text-[26px] font-semibold leading-tight phone:text-[22px]">{title}</DialogTitle>
        {context}
      </div>
      <CloseButton onClose={onClose} />
    </div>
  );
}

/** What it is for: the price menu where the salon has one, else the form's own service cards. */
export function ServiceStep({
  kicker,
  context,
  services,
  menu,
  initial,
  next,
  onBack,
  onClose,
  onNext,
}: {
  kicker: string;
  context: React.ReactNode;
  services: SalonService[];
  menu?: SalonMenu | null;
  initial: string[];
  /** Whether the next step picks the time (from a day) or is the overview (from a time). */
  next: "time" | "overview";
  onBack?: () => void;
  onClose: () => void;
  onNext: (names: string[]) => void;
}) {
  const { t } = useT();
  const [names, setNames] = useState(initial);
  // The price menu, where it lists every service already chosen (as the form decides).
  const [byMenu] = useState(() => Boolean(menu?.treatments.length) && menuCovers(menu, initial));
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = services.filter((s) => !q || s.name.toLowerCase().includes(q));
  const parts = names.map((n) => services.find((s) => s.name === n)).filter((s): s is SalonService => Boolean(s));
  const minutes = parts.reduce((n, s) => n + s.durationMinutes, 0);
  const price = parts.length && parts.every((s) => s.priceMinor !== null) ? parts.reduce((n, s) => n + (s.priceMinor ?? 0), 0) : null;
  const toggle = (name: string) => setNames((now) => (now.includes(name) ? now.filter((n) => n !== name) : [...now, name]));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <StepHeader kicker={kicker} title={t("diary.pickServiceTitle")} context={context} onBack={onBack} onClose={onClose} />
      {byMenu && menu ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-2 md:max-h-[460px] phone:px-4">
          <MenuPicker menu={menu} picked={names} onChange={setNames} />
        </div>
      ) : (
      <>
      {services.length > 10 && (
        <div className="shrink-0 px-6 pb-3 phone:px-4">
          <label className="relative block">
            <span className="sr-only">{t("diary.pickSearch")}</span>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("diary.pickSearch")}
              className="h-[52px] w-full rounded-[14px] border-[1.5px] border-tea-green-500 bg-card pl-12 pr-4 text-base placeholder:text-muted-foreground focus:border-tea-green-300 focus:outline-none focus:ring-3 focus:ring-tea-green-800"
            />
          </label>
        </div>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-2 overflow-y-auto px-6 pb-2 md:max-h-[420px] phone:grid-cols-1 phone:px-4">
        {shown.map((s) => (
          <ServiceCard key={s.name} service={s} on={names.includes(s.name)} onToggle={() => toggle(s.name)} />
        ))}
        {shown.length === 0 && <p className="col-span-full py-3 text-sm text-muted-foreground">{t("form.noServiceMatch", { q: query.trim() })}</p>}
      </div>
      </>
      )}
      <div className="mt-2 shrink-0 border-t border-tea-green-800 px-6 py-4 phone:px-4 phone:pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => onNext(names)}
          disabled={names.length === 0}
          className="flex h-[52px] w-full items-center justify-center rounded-[14px] bg-primary px-4 text-base font-bold text-primary-foreground hover:bg-tea-green-100 disabled:opacity-50"
        >
          {names.length
            ? t(next === "time" ? "diary.pickNextTotal" : "diary.pickNextOverview", {
                n: minutes,
                price: price === null ? "" : ` · ${formatMoney(price)}`,
              })
            : t("diary.pickNext")}
        </button>
      </div>
    </div>
  );
}

/** Who with, then one of their free start times that day (a booking started from a day). */
export function WhenStep({
  kicker,
  context,
  date,
  minutes,
  data,
  timeZone,
  initialWho,
  onBack,
  onClose,
  onPick,
}: {
  kicker: string;
  context: React.ReactNode;
  date: string;
  minutes: number;
  data: ChooseWhenData;
  timeZone: string;
  initialWho?: string;
  onBack: () => void;
  onClose: () => void;
  onPick: (pick: { time: string; stylistName: string }) => void;
}) {
  const { t, clock } = useT();
  const people = data.people(date);
  const [whoName, setWhoName] = useState(initialWho);
  const who = people.find((p) => p.name === whoName) ?? people.find((p) => p.worksToday) ?? people[0];
  const hours = data.hoursFor(date);
  const times =
    who && hours
      ? freeStarts({ date, stylist: who.name, hours, appointments: data.appointments, timeZone, notBefore: data.nowMin(date), minutes })
      : [];
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <StepHeader kicker={kicker} title={t("diary.pickTitle")} context={context} onBack={onBack} onClose={onClose} />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6 md:max-h-[520px] phone:px-4 phone:pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {people.length > 1 && (
          <div className="flex flex-col gap-2">
            <p id="when-with" className="text-xs font-semibold text-muted-foreground">
              {t("diary.pickWith")}
            </p>
            <div role="radiogroup" aria-labelledby="when-with" className="grid grid-cols-2 gap-2">
              {people.map((p) => {
                const on = p.name === who?.name;
                return (
                  <button
                    key={p.name}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setWhoName(p.name)}
                    className={cn(
                      "flex min-h-12 min-w-0 items-center gap-2 rounded-[14px] px-3 text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      on ? "bg-foreground text-background" : "border-[1.5px] border-tea-green-700 hover:bg-tea-green-900",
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
          <p id="when-time" className="text-xs font-semibold text-muted-foreground">
            {t("diary.pickFree", { name: who?.name ?? "" })}
          </p>
          {times.length === 0 ? (
            <p className="rounded-[14px] bg-tea-green-900 px-4 py-3 text-sm text-muted-foreground">
              {hours ? t("diary.pickNone", { name: who?.name ?? "" }) : t("diary.closedDay")}
            </p>
          ) : (
            <div role="group" aria-labelledby="when-time" className="grid grid-cols-4 gap-2 phone:grid-cols-3">
              {times.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => who && onPick({ time: hhmm(m), stylistName: who.name })}
                  className="h-11 rounded-[12px] border-[1.5px] border-tea-green-700 bg-card text-sm font-semibold tabular-nums transition-colors hover:border-tea-green-500 hover:bg-tea-green-900 active:bg-foreground active:text-background focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {minutesTime(m, clock)}
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("diary.pickHint")}</p>
        </div>
      </div>
    </div>
  );
}
