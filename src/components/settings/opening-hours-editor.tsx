"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { useT } from "@/components/providers/language-provider";
import { minutesTime, type Clock, type MessageKey, type Translate } from "@/lib/i18n";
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
 * phone the row ran off the screen. A phone shows each day's hours as one
 * button that opens both times in a sheet.
 *
 * A day's hours can be copied to the others ("Copy to…"), so a new salon
 * sets Monday once instead of seven times.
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

/** "8h 30", "9h". */
function lengthText(min: number, t: Translate): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? t("hours.lengthHM", { h, m: String(m).padStart(2, "0") }) : t("hours.lengthH", { h });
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
  copy = true,
}: {
  value: DayHours[];
  onChange: (next: DayHours[]) => void;
  /** "Copy to…" on each day: left out where the usual hours are already set for every day at once (onboarding). */
  copy?: boolean;
}) {
  const { t, clock } = useT();
  const dayName = (day: number) => t(`day.${day}` as MessageKey);
  // The day whose times are open in the phone's sheet.
  const [editing, setEditing] = useState<number | null>(null);
  // The day whose hours are being copied to others.
  const [copying, setCopying] = useState<number | null>(null);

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

  /** One day's hours (open or closed) onto each of `days`. */
  function copyTo(from: number, days: number[]) {
    const src = dayOf(from);
    const rest = value.filter((d) => !days.includes(d.day));
    onChange([...rest, ...days.map((day) => ({ ...src, day }))].sort((a, b) => a.day - b.day));
  }

  const sheetDay = editing === null ? null : dayOf(editing);

  return (
    <div>
      <ul className="border-t border-border">
        {DAY_ORDER.map((day) => {
          const d = dayOf(day);
          const bad = wrongWay(d);
          const o = toMin(d.open);
          const c = toMin(d.close);
          return (
            <li key={day} className="flex min-h-14 items-center gap-3 border-b border-border md:min-h-[52px] md:gap-3.5">
              <span className={cn("w-11 shrink-0 text-[0.95rem] font-semibold md:w-28 md:text-sm", d.closed && "text-muted-foreground")}>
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
                className="group flex shrink-0 items-center rounded-full focus-visible:outline-none phone:h-11 phone:w-[54px] phone:justify-center"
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
                <span className="text-sm text-muted-foreground phone:ml-auto">{t("hours.closed")}</span>
              ) : (
                <>
                  {/* A wide screen: the two times, each a list of quarter hours. */}
                  <div className="hidden items-center gap-2 md:flex">
                    <TimeSelect
                      value={d.open}
                      onChange={(v) => update(day, { open: v })}
                      label={t("hours.openingTime", { day: dayName(day) })}
                      bad={bad}
                      errorId={`hours-bad-${day}`}
                      clock={clock}
                    />
                    <span className="text-[13px] text-muted-foreground">{t("hours.to")}</span>
                    <TimeSelect
                      value={d.close}
                      onChange={(v) => update(day, { close: v })}
                      label={t("hours.closingTime", { day: dayName(day) })}
                      bad={bad}
                      errorId={`hours-bad-${day}`}
                      clock={clock}
                    />
                    {bad ? (
                      <span id={`hours-bad-${day}`} className="ml-1 text-xs font-semibold text-red-700">{t("hours.order")}</span>
                    ) : (
                      o !== null &&
                      c !== null && <span className="ml-1 whitespace-nowrap text-xs text-muted-foreground tabular-nums">{lengthText(c - o, t)}</span>
                    )}
                  </div>

                  {/* A phone: one button for the day's hours, opening a sheet. */}
                  <button
                    type="button"
                    onClick={() => setEditing(day)}
                    aria-label={`${dayName(day)}: ${show(d.open, clock)} ${t("hours.to")} ${show(d.close, clock)}`}
                    className={cn(
                      "ml-auto flex h-11 items-center gap-2 rounded-[11px] border-[1.5px] bg-card pl-3 pr-2 text-sm font-semibold tabular-nums md:hidden",
                      bad ? "border-red-300 text-red-700" : "border-input"
                    )}
                  >
                    {show(d.open, clock)} – {show(d.close, clock)}
                    <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  </button>
                </>
              )}

              {/* A wide screen: copy this day's hours to others. (A phone's is in its sheet.) */}
              {/* Only from a day that is open: copying "closed" is the switch's job. */}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={cn("ml-auto hidden text-muted-foreground", copy && !d.closed && "md:inline-flex")}
                onClick={() => setCopying(day)}
                aria-label={t("hours.copyFrom", { day: dayName(day) })}
              >
                <Copy aria-hidden="true" />
                {t("hours.copy")}
              </Button>
            </li>
          );
        })}
      </ul>

      <p className="pt-3 text-xs text-muted-foreground">{t("hours.lastSlot")}</p>

      <HoursSheet
        open={editing !== null}
        day={editing === null ? "" : dayName(editing)}
        hours={sheetDay}
        clock={clock}
        bad={sheetDay ? wrongWay(sheetDay) : false}
        onPick={(patch) => editing !== null && update(editing, patch)}
        onCopy={copy ? () => {
          const from = editing;
          setEditing(null);
          setCopying(from);
        } : undefined}
        onClose={() => setEditing(null)}
      />

      <CopyHours
        from={copying}
        dayName={dayName}
        summary={(day) => {
          const d = dayOf(day);
          return d.closed ? t("hours.closed") : `${show(d.open, clock)} – ${show(d.close, clock)}`;
        }}
        onCopy={(days) => copying !== null && copyTo(copying, days)}
        onClose={() => setCopying(null)}
      />
    </div>
  );
}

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

/**
 * A phone: both of a day's times, in two columns of quarter hours, in the
 * app's own sheet (focus moves in and stays; Esc and a tap outside close it).
 */
function HoursSheet({
  open,
  day,
  hours,
  clock,
  bad,
  onPick,
  onCopy,
  onClose,
}: {
  open: boolean;
  day: string;
  hours: DayHours | null;
  clock: Clock;
  bad: boolean;
  onPick: (patch: Partial<DayHours>) => void;
  /** Left out: no Copy, Done alone. */
  onCopy?: () => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const o = hours ? toMin(hours.open) : null;
  const c = hours ? toMin(hours.close) : null;

  const column = (which: "open" | "close") =>
    hours && (
      <div>
        <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{t(which === "open" ? "hours.opens" : "hours.closes")}</p>
        <div
          role="listbox"
          aria-label={t(which === "open" ? "hours.openingTime" : "hours.closingTime", { day })}
          className="h-[230px] overflow-y-auto rounded-[14px] bg-muted p-1"
        >
          {choices(hours[which]).map((m) => {
            const on = toMin(hours[which]) === m;
            return (
              <button
                key={m}
                type="button"
                role="option"
                aria-selected={on}
                // The one chosen scrolls into view as the sheet opens.
                ref={on ? (el) => el?.scrollIntoView({ block: "center" }) : undefined}
                onClick={() => onPick({ [which]: toHHMM(m) })}
                className={cn("h-11 w-full rounded-[10px] text-[0.95rem] tabular-nums", on ? "bg-foreground font-semibold text-background" : "font-medium")}
              >
                {minutesTime(m, clock)}
              </button>
            );
          })}
        </div>
      </div>
    );

  return (
    // Closes even with the times the wrong way round: the row stays red, and
    // the page will not save until it is fixed.
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="gap-0 rounded-t-3xl bg-card px-[18px] pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:hidden"
      >
        <div className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-tea-green-700" aria-hidden="true" />
        <div className="flex items-center gap-3">
          <SheetTitle className="font-heading text-xl font-semibold">{day}</SheetTitle>
          <span className={cn("ml-auto text-[13px] font-semibold tabular-nums", bad ? "text-red-700" : "text-muted-foreground")}>
            {bad ? t("hours.order") : o !== null && c !== null ? t("hours.openFor", { length: lengthText(c - o, t) }) : ""}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("hours.close")}
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          {column("open")}
          {column("close")}
        </div>
        <div className={cn("mt-3.5 grid gap-2", onCopy && "grid-cols-[auto_1fr]")}>
          {onCopy && (
            <Button type="button" variant="outline" className="h-[50px] rounded-[14px] px-4" disabled={bad} onClick={onCopy}>
              <Copy aria-hidden="true" />
              {t("hours.copy")}
            </Button>
          )}
          <button
            type="button"
            onClick={onClose}
            disabled={bad}
            className="h-[50px] w-full rounded-[14px] bg-primary text-base font-semibold text-primary-foreground disabled:bg-tea-green-700 disabled:text-tea-green-200"
          >
            {bad ? t("hours.fixOrder") : t("hours.done")}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** "Copy Monday's hours to…": the other days, ticked, then copied. */
function CopyHours({
  from,
  dayName,
  summary,
  onCopy,
  onClose,
}: {
  from: number | null;
  dayName: (day: number) => string;
  /** "9:00am – 5:30pm", or "Closed". */
  summary: (day: number) => string;
  onCopy: (days: number[]) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const others = DAY_ORDER.filter((d) => d !== from);
  // Ticked to start with: the rest of the week from a weekday, the other
  // weekend day from a weekend. Nothing else is opened unasked.
  const [picked, setPicked] = useState<number[]>([]);
  const [forDay, setForDay] = useState<number | null>(null);
  if (from !== forDay) {
    setForDay(from);
    const weekend = (d: number) => d === 0 || d === 6;
    setPicked(from === null ? [] : others.filter((d) => weekend(d) === weekend(from)));
  }
  const allPicked = picked.length === others.length;
  const toggle = (d: number) => setPicked((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d]));

  return (
    <Dialog open={from !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className={cn("sm:max-w-sm", PHONE_SHEET)}>
        {from !== null && (
          <>
            <DialogTitle className="font-heading text-lg font-semibold">{t("hours.copyTitle", { day: dayName(from) })}</DialogTitle>
            <div className="flex items-center gap-2">
              <DialogDescription className="flex-1 tabular-nums">{summary(from)}</DialogDescription>
              <Button type="button" variant="ghost" size="sm" className="text-primary phone:h-11" onClick={() => setPicked(allPicked ? [] : others)}>
                {allPicked ? t("hours.tickNone") : t("hours.tickAll")}
              </Button>
            </div>
            <ul className="-mx-1">
              {others.map((d) => {
                const on = picked.includes(d);
                return (
                  <li key={d}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => toggle(d)}
                      className="flex min-h-11 w-full items-center gap-3 rounded-lg px-1 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-[1.5px]",
                          on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground"
                        )}
                      >
                        {on && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <span className="flex-1 text-sm font-medium">{dayName(d)}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{summary(d)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <DialogFooter>
              <Button type="button" variant="outline" className="phone:h-11" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                className="phone:h-11"
                disabled={picked.length === 0}
                onClick={() => {
                  onCopy(picked);
                  onClose();
                }}
              >
                {t("hours.copyTo", { n: picked.length })}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
