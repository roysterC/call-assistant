"use client";

import { ChevronDown } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { minutesTime, type Clock, type MessageKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { DayHours } from "@/lib/business-hours";

/**
 * Opening hours.
 *
 * These are not decorative: the availability algorithm refuses to offer a slot
 * outside them, and they are rendered into the voice prompt so the agent's
 * spoken hours and the enforced hours come from this one place. Getting a day
 * wrong here means the receptionist offers appointments the salon cannot keep.
 *
 * Each day is a switch and two times, picked from quarter hours and written
 * in the salon's own clock ("9:00am", or "9:00"). The browser's own time box
 * is not used: squeezed into a row it cut "09:00 AM" to "09:00 AI", and on a
 * phone the row ran off the screen.
 */

// Monday first — Sunday-first is a calendar convention, not how anyone
// describes their working week.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const DEFAULT_OPEN = "09:00";
const DEFAULT_CLOSE = "17:30";

/** Quarter hours a salon might open or close at. */
const FIRST = 5 * 60;
const LAST = 23 * 60 + 45;

function toMin(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function toHHMM(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** Every quarter hour, plus the time already set if it falls between. */
function choices(current: string): number[] {
  const out: number[] = [];
  for (let m = FIRST; m <= LAST; m += 15) out.push(m);
  const cur = toMin(current);
  if (cur !== null && !out.includes(cur)) out.push(cur);
  return out.sort((a, b) => a - b);
}

/** A day open with its closing time not after its opening time. */
function wrongWay(d: DayHours): boolean {
  const o = toMin(d.open);
  const c = toMin(d.close);
  return !d.closed && (o === null || c === null || o >= c);
}

/**
 * The first day whose hours cannot be saved (closing before opening), or
 * null. The page holds Save back while there is one, and names the day.
 */
export function hoursProblem(value: DayHours[]): number | null {
  for (const day of DAY_ORDER) {
    const d = value.find((x) => x.day === day);
    if (d && wrongWay(d)) return day;
  }
  return null;
}

/** Whether any day is open with hours that make sense (what setup counts). */
export function hoursSet(value: DayHours[]): boolean {
  return value.some((d) => !d.closed && !wrongWay(d));
}

export function show(hhmm: string, clock: Clock): string {
  const m = toMin(hhmm);
  return m === null ? "–" : minutesTime(m, clock);
}

export function OpeningHoursEditor({
  value,
  onChange,
}: {
  value: DayHours[];
  onChange: (next: DayHours[]) => void;
}) {
  const { t, clock } = useT();
  const dayName = (day: number) => t(`day.${day}` as MessageKey);

  function dayOf(day: number): DayHours {
    return (
      value.find((d) => d.day === day) ?? {
        day,
        closed: true,
        open: "",
        close: "",
      }
    );
  }

  function update(day: number, patch: Partial<DayHours>) {
    const existing = dayOf(day);
    const merged = { ...existing, ...patch };
    onChange([...value.filter((d) => d.day !== day), merged].sort((a, b) => a.day - b.day));
  }

  function toggle(day: number) {
    const d = dayOf(day);
    update(day, {
      closed: !d.closed,
      // Restore sensible times when reopening a day, so the row does not
      // become two empty times that silently fail validation on save.
      open: d.closed ? d.open || DEFAULT_OPEN : d.open,
      close: d.closed ? d.close || DEFAULT_CLOSE : d.close,
    });
  }

  return (
    <ul>
      {DAY_ORDER.map((day) => {
        const d = dayOf(day);
        const bad = wrongWay(d);
        const time = (which: "open" | "close") => (
          <TimeSelect
            value={d[which]}
            onChange={(v) => update(day, { [which]: v })}
            label={t(which === "open" ? "hours.openingTime" : "hours.closingTime", { day: dayName(day) })}
            bad={bad}
            errorId={`hours-bad-${day}`}
            clock={clock}
            className={timeBox}
          />
        );
        return (
          <li key={day} className="border-t border-border py-1 first:border-t-0 md:py-1.5">
            <div className="flex min-h-11 items-center gap-1.5 md:min-h-9 md:gap-3">
              <span className={cn("w-9 shrink-0 text-sm font-semibold md:w-[5.25rem]", d.closed && "text-muted-foreground")}>
                <span className="md:hidden">{t(`dayShort.${day}` as MessageKey)}</span>
                <span className="phone:hidden">{dayName(day)}</span>
              </span>

              {/* A 44px tap on a phone around the switch drawn inside it. */}
              <button
                type="button"
                role="switch"
                aria-checked={!d.closed}
                aria-label={t("hours.dayOpen", { day: dayName(day) })}
                onClick={() => toggle(day)}
                className="group flex shrink-0 items-center rounded-full focus-visible:outline-none phone:h-11"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "relative h-7 w-[46px] rounded-full ring-1 ring-inset transition-colors group-focus-visible:ring-3 group-focus-visible:ring-ring/50 md:h-6 md:w-[42px]",
                    d.closed ? "bg-muted ring-muted-foreground" : "bg-primary ring-primary"
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-[3px] h-[22px] w-[22px] rounded-full shadow-sm transition-[left,background-color] md:h-[18px] md:w-[18px]",
                      d.closed ? "left-[3px] bg-muted-foreground" : "left-[21px] bg-white"
                    )}
                  />
                </span>
              </button>

              {d.closed ? (
                <span className="pl-2.5 text-sm text-muted-foreground">{t("hours.closed")}</span>
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-1 md:gap-2">
                  {time("open")}
                  <span aria-hidden="true" className="text-muted-foreground">–</span>
                  {time("close")}
                </div>
              )}
            </div>
            {bad && (
              <p id={`hours-bad-${day}`} className="pt-1 text-right text-xs font-semibold text-red-700">
                {t("hours.order")}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Two times share the row, each half of what is left, up to a size that still looks like a time. */
const timeBox = "min-w-0 max-w-36 flex-1 [&_select]:pr-6 [&_select]:pl-2.5 phone:[&_select]:h-11 phone:[&_select]:pr-5 phone:[&_select]:pl-2 phone:[&_svg]:right-1.5";

export function TimeSelect({
  value,
  onChange,
  label,
  bad,
  errorId,
  clock,
  className,
}: {
  value: string;
  onChange: (hhmm: string) => void;
  label: string;
  bad: boolean;
  /** The line saying what is wrong, read out with the box. */
  errorId: string;
  clock: Clock;
  /** On the label: its width in a tight row (the team member's hours). */
  className?: string;
}) {
  return (
    <label className={cn("relative min-w-[6.75rem]", className)}>
      <span className="sr-only">{label}</span>
      <select
        value={toMin(value) === null ? "" : toHHMM(toMin(value)!)}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? errorId : undefined}
        className={cn(
          "h-9 w-full appearance-none rounded-[10px] border-[1.5px] bg-card pl-3 pr-8 text-sm font-semibold tabular-nums",
          "focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          bad ? "border-red-300" : "border-input hover:border-tea-green-500"
        )}
      >
        {toMin(value) === null && <option value="">–</option>}
        {choices(value).map((m) => (
          <option key={m} value={toHHMM(m)}>
            {minutesTime(m, clock)}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
    </label>
  );
}
