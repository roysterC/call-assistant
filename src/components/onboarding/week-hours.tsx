"use client";

/**
 * Opening hours on one phone screen, for setting up: which days the salon
 * opens (a button a day) and the hours it keeps on them (one pair of times).
 * Most salons keep one set of hours; a day that differs is set in the full
 * day-by-day editor (Settings' own), opened from here in a sheet.
 */

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { OpeningHoursEditor } from "@/components/settings/opening-hours-editor";
import { useT } from "@/components/providers/language-provider";
import { minutesTime, type MessageKey } from "@/lib/i18n";
import type { DayHours } from "@/lib/business-hours";
import { usualHours } from "@/lib/onboarding";
import { cn } from "@/lib/utils";

/** Monday first, as the week is shown. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const mins = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Open days whose hours are not the usual pair: their own, left alone by the pair. */
function ownDays(value: readonly DayHours[], usual: { open: string; close: string }): Set<number> {
  return new Set(value.filter((d) => !d.closed && (d.open !== usual.open || d.close !== usual.close)).map((d) => d.day));
}

/** Every quarter hour from 6am to 11pm, and the time given if it falls between. */
function times(current: string): string[] {
  const out: string[] = [];
  for (let m = 6 * 60; m <= 23 * 60; m += 15) out.push(hhmm(m));
  if (current && !out.includes(current)) {
    out.push(current);
    out.sort();
  }
  return out;
}

export function WeekHours({ value, onChange }: { value: DayHours[]; onChange: (next: DayHours[]) => void }) {
  const { t, clock } = useT();
  const [more, setMore] = useState(false);
  const day = (n: number) => value.find((d) => d.day === n) ?? { day: n, closed: true, open: "", close: "" };
  const isOpen = (n: number) => !day(n).closed;
  // The usual pair is kept here, not worked out afresh from the week: closing
  // days must not swap it for another day's hours, and with every day closed
  // it still has a value to change. Days that keep other hours (set in the
  // sheet) are remembered too, so changing the usual pair never sweeps in a
  // day that happens to match it on the way.
  const [usual, setUsualPair] = useState(() => usualHours(value));
  const [own, setOwn] = useState<Set<number>>(() => ownDays(value, usualHours(value)));
  // Open days keeping other hours: said under the times, changed in the sheet.
  const different = WEEK.filter((n) => isOpen(n) && (day(n).open !== usual.open || day(n).close !== usual.close));
  const wrongWay = mins(usual.close) <= mins(usual.open);
  const show = (s: string) => minutesTime(mins(s), clock);

  const put = (n: number, patch: Partial<DayHours>) =>
    onChange(WEEK.map((d) => (d === n ? { ...day(d), ...patch } : day(d))).sort((a, b) => a.day - b.day));

  /** Open or close a day. Reopened, a day of its own keeps its hours; any other takes the usual. */
  function toggle(n: number) {
    const d = day(n);
    if (isOpen(n)) return put(n, { closed: true });
    put(n, own.has(n) && d.open && d.close ? { closed: false } : { closed: false, open: usual.open, close: usual.close });
  }

  /** A new usual time, for every day that keeps the usual hours (not the days of their own). */
  function setUsual(which: "open" | "close", v: string) {
    const next = { ...usual, [which]: v };
    setUsualPair(next);
    onChange(
      WEEK.map((n) => {
        const d = day(n);
        return d.closed || own.has(n) ? d : { ...d, open: next.open, close: next.close };
      }).sort((a, b) => a.day - b.day)
    );
  }

  /** Back from the day-by-day sheet: what it changed decides the usual pair and the days of their own. */
  function closeSheet(open: boolean) {
    setMore(open);
    if (open) return;
    const u = usualHours(value);
    setUsualPair(u);
    setOwn(ownDays(value, u));
  }

  const select =
    "h-11 w-full appearance-none rounded-xl border-[1.5px] bg-card px-3 text-base font-semibold tabular-nums focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{t("onbh.days")}</legend>
        <div className="grid grid-cols-7 gap-1">
          {WEEK.map((n) => (
            <button
              key={n}
              type="button"
              aria-label={t(isOpen(n) ? "onbh.dayOpen" : "onbh.dayClosed", { day: t(`day.${n}` as MessageKey) })}
              onClick={() => toggle(n)}
              className={cn(
                "flex h-12 flex-col items-center justify-center rounded-xl border-[1.5px] text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                isOpen(n) ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card text-muted-foreground hover:bg-tea-green-900"
              )}
            >
              {t(`dayShort.${n}` as MessageKey)}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1.5">
          <span className="block text-sm font-medium">{t("onbh.opens")}</span>
          <select value={usual.open} onChange={(e) => setUsual("open", e.target.value)} className={cn(select, "border-input")}>
            {times(usual.open).map((v) => (
              <option key={v} value={v}>{show(v)}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className="block text-sm font-medium">{t("onbh.closes")}</span>
          <select
            value={usual.close}
            onChange={(e) => setUsual("close", e.target.value)}
            aria-invalid={wrongWay || undefined}
            aria-describedby={wrongWay ? "usual-wrong" : undefined}
            className={cn(select, wrongWay ? "border-red-300" : "border-input")}
          >
            {times(usual.close).map((v) => (
              <option key={v} value={v}>{show(v)}</option>
            ))}
          </select>
        </label>
      </div>
      {wrongWay && (
        <p id="usual-wrong" className="-mt-3 text-[13px] font-medium text-destructive">
          {t("onbh.wrongWay")}
        </p>
      )}

      <div>
        {different.length > 0 && (
          <p className="mb-1 text-sm text-muted-foreground">
            {t("onbh.different", {
              list: different.map((n) => `${t(`dayShort.${n}` as MessageKey)} ${show(day(n).open)}–${show(day(n).close)}`).join(", "),
            })}
          </p>
        )}
        <button
          type="button"
          onClick={() => setMore(true)}
          className="-ml-1 inline-flex h-11 items-center gap-1 rounded-lg px-1 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {different.length ? t("onbh.changeDays") : t("onbh.someDays")}
          <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <Dialog open={more} onOpenChange={closeSheet}>
        <DialogContent className={cn("gap-4 sm:max-w-[36rem]", PHONE_SHEET)}>
          <DialogTitle className="font-heading text-xl font-semibold">{t("onbh.eachDay")}</DialogTitle>
          <OpeningHoursEditor value={value} onChange={onChange} copy={false} />
          {/* Done in sight on a small phone, however long the week. */}
          <div className="sticky -bottom-5 -mx-5 -mb-5 bg-popover px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2 phone:-bottom-[max(1rem,env(safe-area-inset-bottom))] phone:-mb-[max(1rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={() => closeSheet(false)}
              className="h-12 w-full rounded-[14px] bg-primary text-base font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {t("svc.done")}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
