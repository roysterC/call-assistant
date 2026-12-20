"use client";

/**
 * When one team member works, in a popup of its own over their edit window:
 * the edit window shows only a line ("Tue–Sat · salon's hours") and opens this.
 *
 * Two ways: the salon's hours on the days they pick (as before), or their own
 * start and finish on each day. Days the salon is shut can't be switched on.
 * Bookings only go in where their hours and the salon's overlap
 * (src/lib/booking/availability.ts), so a finish after closing is allowed
 * here but never booked past closing. Nothing changes until Done.
 */

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { TimeSelect, show } from "@/components/settings/opening-hours-editor";
import { useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";
import type { DayHours } from "@/lib/business-hours";
import { daysOf, parseOwnHours, type OwnHours } from "@/lib/salon-config";
import { cn } from "@/lib/utils";

export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export interface HoursChoice {
  workingDays: number[];
  ownHours?: OwnHours;
}

/** The salon's hours on a weekday, or null when it's shut (or hours aren't set). */
function salonDay(hours: DayHours[], day: number): { open: string; close: string } | null {
  const h = hours.find((x) => x.day === day);
  return h && !h.closed ? { open: h.open, close: h.close } : null;
}

/** Two times share the row; on a phone each takes half of what is left. */
const timeBox = "min-w-0 flex-1 md:w-[6.75rem] md:flex-none [&_select]:h-11 [&_select]:pl-2 [&_select]:pr-6 md:[&_select]:h-9 md:[&_select]:pl-3 md:[&_select]:pr-8";

/** One day's switch, as a 44px tap on a phone. */
function DaySwitch({ on, onFlip, label, disabled }: { on: boolean; onFlip: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onFlip(!on)}
      className="group flex h-11 w-[52px] shrink-0 items-center justify-center rounded-full focus-visible:outline-none disabled:cursor-not-allowed"
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative h-[26px] w-11 rounded-full ring-1 ring-inset transition-colors group-focus-visible:ring-3 group-focus-visible:ring-ring/50",
          on ? "bg-primary ring-primary" : "bg-muted ring-muted-foreground"
        )}
      >
        <span className={cn("absolute top-[3px] left-[3px] h-5 w-5 rounded-full shadow-sm transition-[transform,background-color]", on ? "translate-x-[18px] bg-white" : "bg-muted-foreground")} />
      </span>
    </button>
  );
}

export function HoursPicker({
  open,
  onOpenChange,
  name,
  businessHours,
  value,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Their first name, for the title. */
  name: string;
  businessHours: DayHours[];
  value: HoursChoice;
  onChange: (next: HoursChoice) => void;
}) {
  const { t, clock } = useT();
  const errorId = useId();
  const [own, setOwn] = useState(false);
  const [days, setDays] = useState<number[]>([]);
  const [times, setTimes] = useState<Record<number, { open: string; close: string }>>({});
  const [seeded, setSeeded] = useState(false);
  const hoursSet = businessHours.some((h) => !h.closed);
  const isOpen = (d: number) => !hoursSet || salonDay(businessHours, d) !== null;

  // Opened: start from what they have now. (Set during render, once per opening.)
  if (open && !seeded) {
    setSeeded(true);
    setOwn(Boolean(value.ownHours));
    const now = value.ownHours ? daysOf(value.ownHours) : value.workingDays;
    // No days ticked means every day the salon opens: shown as just that.
    setDays(now.length ? now.filter(isOpen) : DAY_ORDER.filter((d) => hoursSet && isOpen(d)));
    const seed: Record<number, { open: string; close: string }> = {};
    for (const d of DAY_ORDER) {
      seed[d] = value.ownHours?.[String(d)] ?? salonDay(businessHours, d) ?? { open: "09:00", close: "17:00" };
    }
    setTimes(seed);
  }
  if (!open && seeded) setSeeded(false);

  const dayShort = (d: number) => t(`dayShort.${d}` as MessageKey);
  const dayLong = (d: number) => t(`day.${d}` as MessageKey);
  const wrong = own ? days.filter((d) => !(times[d] && times[d].close > times[d].open)) : [];

  function flip(d: number, on: boolean) {
    setDays((now) => (on ? [...now, d].sort((a, b) => a - b) : now.filter((x) => x !== d)));
  }

  // No days at all would read as "any day the salon opens": not offered.
  const blocked = wrong.length > 0 || days.length === 0;

  function done() {
    if (blocked) return;
    const ordered = DAY_ORDER.filter((d) => days.includes(d));
    if (own) {
      const ownHours = parseOwnHours(Object.fromEntries(ordered.map((d) => [String(d), times[d]])));
      onChange(ownHours ? { workingDays: daysOf(ownHours), ownHours } : { workingDays: [] });
    } else {
      // Every open day ticked is "any open day": a day the salon opens later is theirs too.
      const everyOpen = hoursSet && DAY_ORDER.filter(isOpen).every((d) => ordered.includes(d));
      onChange({ workingDays: everyOpen ? [] : [...ordered].sort((a, b) => a - b) });
    }
    onOpenChange(false);
  }

  const n = days.length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent dimNested className={cn("gap-0 p-0 sm:max-w-[34rem]", PHONE_SHEET)}>
        <DialogHeader className="px-5 pt-5 pr-14 md:px-6">
          <DialogTitle className="font-heading text-lg font-semibold">{t("sty.hours.title", { name })}</DialogTitle>
          <p className="text-[13px] text-muted-foreground">{t("sty.hours.sub", { name })}</p>
        </DialogHeader>
        <div className="flex flex-col gap-3.5 px-5 pt-4 pb-5 md:px-6">
          <Segmented
            label={t("sty.hours.label")}
            value={own ? "own" : "salon"}
            onChange={(v) => setOwn(v === "own")}
            options={[
              { value: "salon", label: t("sty.hours.salon") },
              { value: "own", label: t("sty.hours.own") },
            ]}
          />
          <ul className="overflow-hidden rounded-[14px] border border-border bg-card">
            {DAY_ORDER.map((d) => {
              const salon = salonDay(businessHours, d);
              const dayOpen = isOpen(d);
              const on = dayOpen && days.includes(d);
              const tm = times[d];
              const bad = own && on && wrong.includes(d);
              return (
                <li key={d} className="flex min-h-[52px] items-center gap-1.5 border-b border-tea-green-900 px-2.5 last:border-b-0 md:gap-3 md:px-3">
                  <span className={cn("w-9 shrink-0 text-sm font-semibold md:w-10", !on && "text-muted-foreground")}>{dayShort(d)}</span>
                  {dayOpen ? (
                    <DaySwitch on={on} onFlip={(v) => flip(d, v)} label={dayLong(d)} />
                  ) : (
                    <span className="w-[52px] shrink-0" aria-hidden="true" />
                  )}
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px] text-muted-foreground md:gap-2">
                    {!dayOpen ? (
                      t("sty.hours.salonClosed")
                    ) : !on ? (
                      t("sty.hours.off")
                    ) : own && tm ? (
                      <>
                        <TimeSelect
                          value={tm.open}
                          onChange={(v) => setTimes((x) => ({ ...x, [d]: { ...x[d], open: v } }))}
                          label={t("sty.hours.from", { day: dayLong(d) })}
                          bad={bad}
                          errorId={errorId}
                          clock={clock}
                          className={timeBox}
                        />
                        <span aria-hidden="true">–</span>
                        <TimeSelect
                          value={tm.close}
                          onChange={(v) => setTimes((x) => ({ ...x, [d]: { ...x[d], close: v } }))}
                          label={t("sty.hours.until", { day: dayLong(d) })}
                          bad={bad}
                          errorId={errorId}
                          clock={clock}
                          className={timeBox}
                        />
                      </>
                    ) : (
                      <span className="tabular-nums text-foreground">{salon ? `${show(salon.open, clock)} – ${show(salon.close, clock)}` : t("sty.hours.whenOpen")}</span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <p id={errorId} className={cn("text-xs", blocked ? "font-semibold text-destructive" : "text-muted-foreground")} role={blocked ? "alert" : undefined}>
            {wrong.length
              ? t("sty.hours.wrongWay", { day: dayLong(wrong[0]) })
              : days.length === 0
                ? t("sty.hours.pickOne", { name })
                : own
                  ? t("sty.hours.both", { name })
                  : t("sty.hours.salonHint")}
          </p>
        </div>
        <DialogFooter className="m-0 flex-row items-center gap-2 rounded-none border-t bg-popover px-5 py-3.5 md:px-6">
          <span className="mr-auto text-[13px] tabular-nums text-muted-foreground">{n > 0 && t("sty.hours.daysN", { n })}</span>
          <Button type="button" variant="outline" className="h-11 md:h-10" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="button" className="h-11 px-6 md:h-10" onClick={done} disabled={blocked}>
            {t("pick.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
