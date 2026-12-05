"use client";

/**
 * Insights: what Kikai has booked the salon, as one big number. This week,
 * month or year, or ever; set against the same stretch of the period before;
 * what it is in the salon's own favourite treatment; where it came from (a
 * call, or which chat); and the bookings themselves, each opening in the
 * diary, so the number can be checked. One light line of personality, not
 * a routine: this is the page that says whether Kikai is worth it.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Minus, RotateCw, TrendingDown, TrendingUp } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { bookingHref } from "@/lib/booking-link";
import { withAsOrg } from "@/lib/api-fetch";
import { useT } from "@/components/providers/language-provider";
import { useMe, useMeStatus } from "@/components/providers/me-provider";
import { apiFetch } from "@/lib/api-fetch";
import { formatMoneyShort } from "@/lib/money";
import type { MessageKey } from "@/lib/i18n";
import type { BookedChannel, BookedValue } from "@/lib/booked-value";
import { cn } from "@/lib/utils";

type Period = "week" | "month" | "year" | "all";
const PERIODS: Period[] = ["week", "month", "year", "all"];

interface Booked extends BookedValue {
  period: Period;
  /** The first day counted, "YYYY-MM-DD"; null for "all" before any booking. */
  from: string | null;
  today: string;
  timeZone: string;
  /** The same stretch of the period before; null for "all time". */
  previous: { totalMinor: number; from: string } | null;
  /** The newest bookings behind the number. */
  recent: { id: string; bookedAt: string; startsAt: string; client: string | null; service: string; valueMinor: number | null; channel: BookedChannel }[];
}

/** The chats' own names stay as they are in every language. */
const BRAND: Partial<Record<BookedChannel, string>> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Messenger",
};

/**
 * Coloured by rank, not by channel: the largest three in the sage ramp,
 * darkest first, the rest together as "other". Each 3:1 or more on the card
 * and told apart by lightness; no warm colour, which means someone waiting.
 * The list beside the bar names every channel, so nothing rests on colour.
 */
const RANK_BG = ["bg-tea-green-100", "bg-tea-green-200", "bg-tea-green-300"];
const OTHER_BG = "bg-cornsilk-100";

/** Bookings listed before "Show all". */
const FIRST_BOOKINGS = 8;

/** Whole pounds: the big number is no place for pence. */
const pounds = (minor: number) => formatMoneyShort(Math.round(minor / 100) * 100);

/** The number counting up to itself when it arrives, unless motion is turned down. */
function useCountUp(target: number): number {
  const [shown, setShown] = useState(target);
  // Where the number is now, so a new target counts on from there.
  const now = useRef(target);
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = now.current;
    if (start === target) return;
    const began = performance.now();
    let frame = 0;
    const tick = (at: number) => {
      const p = reduce ? 1 : Math.min(1, (at - began) / 700);
      now.current = Math.round(start + (target - start) * (1 - Math.pow(1 - p, 3)));
      setShown(now.current);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}

export default function InsightsPage() {
  const { t, locale } = useT();
  const [period, setPeriod] = useState<Period>("month");
  const [data, setData] = useState<Booked | null>(null);
  // The period whose figures could not be loaded, if any.
  const [failedFor, setFailedFor] = useState<Period | null>(null);
  // Bumped by Try again.
  const [attempt, setAttempt] = useState(0);
  const [allBookings, setAllBookings] = useState(false);
  // Only the latest period's answer is shown, however the requests come back.
  const request = useRef(0);
  // Staff are sent on to the diary, so this waits until it is known who is
  // signed in rather than asking for figures it will be refused. If that
  // can't be found out, it asks anyway: the server still refuses staff, and
  // an owner sees the figures or the "couldn't load" message, never a page
  // that waits for ever.
  const me = useMe();
  const meStatus = useMeStatus();
  const mayAsk = me ? me.role !== "member" : meStatus === "failed";

  useEffect(() => {
    if (!mayAsk) return;
    const id = ++request.current;
    apiFetch(`/api/insights/booked?period=${period}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Booked) => {
        if (id !== request.current) return;
        setData(d);
        setFailedFor(null);
      })
      .catch(() => {
        if (id === request.current) setFailedFor(period);
      });
  }, [period, mayAsk, attempt]);

  const shown = data && data.period === period ? data : null;
  const failed = failedFor === period && !shown;
  const total = useCountUp(shown?.totalMinor ?? 0);

  const when = (() => {
    if (!shown) return "";
    const day = (iso: string, opts: Intl.DateTimeFormatOptions) =>
      new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { ...opts, timeZone: "UTC" });
    if (period === "week") return t("insights.whenWeek");
    if (period === "month") return t("insights.whenMonth", { month: day(shown.today, { month: "long" }) });
    if (period === "year") return t("insights.whenYear", { year: shown.today.slice(0, 4) });
    return shown.from ? t("insights.whenAll", { date: day(shown.from, { day: "numeric", month: "long", year: "numeric" }) }) : t("insights.whenNever");
  })();

  const favouriteCount = shown?.favourite ? Math.floor(shown.totalMinor / shown.favourite.priceMinor) : 0;
  const n = (x: number) => x.toLocaleString(locale);

  // One line of personality, the same for a period each time it is shown.
  // No figures in it: they are all on the page already.
  const quips: string[] = [];
  if (shown && shown.bookings > 0) {
    if (shown.bookings > 1) quips.push(t("insights.joke.noBreaks"));
    quips.push(t("insights.joke.hold"));
  }
  const quip = quips.length ? quips[PERIODS.indexOf(period) % quips.length] : null;

  // Against the same stretch of the period before.
  const change = shown?.previous ? shown.totalMinor - shown.previous.totalMinor : null;
  const beforeName = (() => {
    if (!shown?.previous) return "";
    if (period === "week") return t("insights.lastWeek");
    if (period === "year") return t("insights.lastYear");
    return new Date(`${shown.previous.from}T12:00:00Z`).toLocaleDateString(locale, { month: "long", timeZone: "UTC" });
  })();

  // Plain facts in the salon's own terms.
  const priced = shown ? shown.bookings - shown.unpriced : 0;
  const facts: { big: string; small: string }[] = [];
  if (shown?.favourite && favouriteCount > 0) {
    facts.push({
      big: t("insights.factFavourite", { count: n(favouriteCount), service: shown.favourite.service }),
      small: t("insights.factFavouriteSmall", { price: formatMoneyShort(shown.favourite.priceMinor) }),
    });
  }
  if (shown && shown.afterHoursMinor !== null && shown.bookings > 0) {
    facts.push({ big: pounds(shown.afterHoursMinor), small: t("insights.factAfterSmall") });
  }
  if (shown && priced > 0) {
    facts.push({ big: pounds(Math.round(shown.totalMinor / priced)), small: t("insights.factAverageSmall") });
  }
  const valueTotal = shown ? shown.channels.reduce((sum, c) => sum + c.valueMinor, 0) : 0;
  const share = (minor: number) => (valueTotal > 0 ? Math.round((minor / valueTotal) * 100) : 0);
  const channelName = (c: BookedChannel) => BRAND[c] ?? t(`insights.channel.${c}` as MessageKey);
  // One booking's channel: "Phone call", not the legend's "Phone calls".
  const channelOne = (c: BookedChannel) => BRAND[c] ?? t(`insights.channelOne.${c}` as MessageKey);
  // Largest first; the top three get their own colour, the rest share one.
  const ranked = shown ? [...shown.channels].sort((x, y) => y.valueMinor - x.valueMinor) : [];
  const bgOf = (c: BookedChannel) => {
    const i = ranked.findIndex((r) => r.channel === c);
    return i >= 0 && i < RANK_BG.length ? RANK_BG[i] : OTHER_BG;
  };
  const otherMinor = ranked.slice(RANK_BG.length).reduce((sum, c) => sum + c.valueMinor, 0);
  const bookings = shown ? (allBookings ? shown.recent : shown.recent.slice(0, FIRST_BOOKINGS)) : [];
  const whenBooked = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: shown?.timeZone });

  const periodLabel = (p: Period, short: boolean) => t(`insights.${p}${short ? "Short" : ""}` as MessageKey);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 pb-8">
      <PageHeader
        title={t("insights.title")}
        actions={
          <div role="group" aria-label={t("insights.period")} className="flex gap-1.5">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={period === p}
                onClick={() => {
                  setPeriod(p);
                  setAllBookings(false);
                }}
                className={cn(
                  "h-8 shrink-0 rounded-full border px-3 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 phone:h-11 phone:px-4",
                  period === p ? "border-foreground bg-foreground text-background" : "border-tea-green-700 bg-card hover:bg-tea-green-900"
                )}
              >
                <span className="md:hidden">{periodLabel(p, true)}</span>
                <span className="phone:hidden">{periodLabel(p, false)}</span>
              </button>
            ))}
          </div>
        }
      />

      {/* Said once a period's figures are being fetched. */}
      <span role="status" className="sr-only">
        {!shown && !failed ? t("insights.loading") : ""}
      </span>

      {failed ? (
        <div role="alert">
          <EmptyState
            title={t("insights.loadFailed")}
            hint={t("insights.loadFailedHint")}
            action={
              <Button variant="outline" className="phone:h-11" autoFocus={attempt > 0} onClick={() => setAttempt((a) => a + 1)}>
                <RotateCw aria-hidden="true" />
                {t("insights.tryAgain")}
              </Button>
            }
          />
        </div>
      ) : (
        <>
          {/* The number, and what to set it against. */}
          <section aria-busy={!shown} className="rounded-2xl bg-tea-green-100 px-[22px] pb-5 pt-6 text-white md:px-12 md:pb-9 md:pt-10">
            <p className="text-sm font-semibold text-tea-green-500 md:text-[0.95rem]">{t("insights.kicker")}</p>
            <p className="mt-1.5 font-heading text-[62px] font-semibold leading-none tracking-[-0.03em] tabular-nums md:text-[112px]">
              {shown ? pounds(total) : <span className="inline-block h-[62px] w-56 animate-pulse rounded-2xl bg-white/10 md:h-[112px] md:w-[26rem]" />}
            </p>
            <p className="mt-2 min-h-6 text-[0.95rem] font-semibold text-tea-green-800 first-letter:uppercase md:mt-3 md:text-lg">
              {shown &&
                (shown.bookings === 0
                  ? t("insights.nothingYet", { when })
                  : shown.bookings === 1
                    ? t("insights.fromOne", { when })
                    : t("insights.fromMany", { when, n: n(shown.bookings) }))}
            </p>
            {shown && change !== null && (shown.previous!.totalMinor > 0 || shown.totalMinor > 0) && (
              <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold tabular-nums text-tea-green-600">
                {change > 0 ? (
                  <TrendingUp className="h-4 w-4" aria-hidden="true" />
                ) : change < 0 ? (
                  <TrendingDown className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Minus className="h-4 w-4" aria-hidden="true" />
                )}
                {change === 0
                  ? t("insights.same", { before: beforeName })
                  : change > 0
                    ? t("insights.up", { amount: pounds(change), before: beforeName })
                    : t("insights.down", { amount: pounds(-change), before: beforeName })}
              </p>
            )}
            {quip && <p className="mt-4 max-w-2xl text-sm leading-normal text-cornsilk-500 md:mt-6 md:text-base">{quip}</p>}
          </section>

          {/* Nothing yet: what makes it start. */}
          {shown && shown.bookings === 0 && (
            <div className="rounded-2xl bg-card px-4 py-3.5 text-sm ring-1 ring-border md:px-6">
              <p>{t("insights.emptyHow")}</p>
              <Link href={withAsOrg("/settings#chats")} className="mt-1 inline-flex items-center font-semibold text-primary hover:underline phone:min-h-11">
                {t("insights.emptyGo")} →
              </Link>
            </div>
          )}

          {/* What that is, in the salon's own terms. Placeholders while it loads, so nothing jumps. */}
          {(!shown || facts.length > 0) && (
            <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 md:gap-3.5">
              {!shown
                ? [0, 1, 2].map((i) => <div key={i} className={cn("h-[96px] animate-pulse rounded-2xl bg-muted", i === 2 && "phone:hidden")} aria-hidden="true" />)
                : facts.map((f) => (
                    // A third on a phone takes the whole row rather than half of one.
                    <div key={f.small} className="rounded-2xl bg-card p-3.5 ring-1 ring-border md:px-5 md:py-4 [&:nth-child(3)]:col-span-2 md:[&:nth-child(3)]:col-span-1">
                      <p className="break-words font-heading text-lg font-semibold leading-tight tabular-nums md:text-2xl">{f.big}</p>
                      <p className="mt-0.5 text-xs leading-snug text-muted-foreground md:text-[13px]">{f.small}</p>
                    </div>
                  ))}
            </div>
          )}

          {/* Placeholders for the sections below, so a period change doesn't shrink the page. */}
          {!shown && (
            <>
              <div className="h-[170px] animate-pulse rounded-2xl bg-muted" aria-hidden="true" />
              <div className="h-[260px] animate-pulse rounded-2xl bg-muted" aria-hidden="true" />
            </>
          )}

          {/* Where it came from. */}
          {shown && shown.channels.length > 0 && (
            <section className="rounded-2xl bg-card px-4 py-3.5 ring-1 ring-border md:px-6 md:py-5">
              <div className="flex items-baseline">
                <h2 className="text-[0.95rem] font-semibold">{t("insights.whereFrom")}</h2>
                <span className="ml-auto text-[13px] text-muted-foreground tabular-nums">
                  {shown.bookings === 1 ? t("insights.bookingsOne") : t("insights.bookingsMany", { n: n(shown.bookings) })}
                </span>
              </div>
              {valueTotal > 0 && (
                <div aria-hidden="true" className="mt-3 flex h-3 gap-[3px] overflow-hidden rounded-full md:h-3.5">
                  {ranked
                    .slice(0, RANK_BG.length)
                    .filter((c) => c.valueMinor > 0)
                    .map((c) => (
                      <span key={c.channel} className={bgOf(c.channel)} style={{ flexGrow: c.valueMinor }} />
                    ))}
                  {otherMinor > 0 && <span className={OTHER_BG} style={{ flexGrow: otherMinor }} />}
                </div>
              )}
              {/* Largest first, each with its share: the list says all the bar does. */}
              <ul className="mt-3 md:grid md:grid-cols-2 md:gap-x-8">
                {ranked.map((c) => (
                    <li key={c.channel} className="flex min-h-8 items-center gap-2 text-[13px]">
                      <span className={cn("h-2.5 w-2.5 shrink-0 rounded-[3px]", bgOf(c.channel))} aria-hidden="true" />
                      <span className="text-muted-foreground">{channelName(c.channel)}</span>
                      <span className="ml-auto tabular-nums text-muted-foreground">{valueTotal > 0 ? `${share(c.valueMinor)}%` : ""}</span>
                      <strong className="w-16 text-right font-semibold tabular-nums">{pounds(c.valueMinor)}</strong>
                    </li>
                  ))}
              </ul>
            </section>
          )}

          {/* The bookings themselves, newest first: the number, checkable. */}
          {shown && shown.recent.length > 0 && (
            <section className="rounded-2xl bg-card ring-1 ring-border">
              <h2 className="px-4 pt-3.5 text-[0.95rem] font-semibold md:px-6 md:pt-5">{t("insights.theBookings")}</h2>
              <ul className="mt-2">
                {bookings.map((b) => (
                  <li key={b.id} className="border-t border-border/60">
                    <Link
                      href={bookingHref(b.id, b.startsAt, shown.timeZone)}
                      className="flex min-h-12 items-center gap-3 px-4 py-2 text-sm hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-6"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{b.client ?? t("insights.someone")}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {b.service} · {channelOne(b.channel)}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-semibold tabular-nums">{b.valueMinor === null ? "—" : formatMoneyShort(b.valueMinor)}</span>
                        <span className="block text-xs text-muted-foreground tabular-nums">{t("insights.bookedOn", { date: whenBooked(b.bookedAt) })}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {shown.recent.length > FIRST_BOOKINGS && (
                <div className="border-t border-border/60 px-4 py-2 md:px-6">
                  <Button variant="ghost" size="sm" className="text-primary phone:h-11" onClick={() => setAllBookings(!allBookings)}>
                    {allBookings ? t("insights.showFewer") : t("insights.showAll", { n: n(shown.recent.length) })}
                  </Button>
                </div>
              )}
              {shown.bookings > shown.recent.length && (
                <p className="border-t border-border/60 px-4 py-2.5 text-xs text-muted-foreground md:px-6">
                  {t("insights.newestOnly", { n: n(shown.recent.length) })}
                </p>
              )}
            </section>
          )}

          {shown && (
            <p className="text-xs leading-snug text-muted-foreground">
              {t("insights.footnote")}
              {shown.unpriced > 0 && ` ${shown.unpriced === 1 ? t("insights.unpricedOne") : t("insights.unpricedMany", { n: n(shown.unpriced) })}`}
            </p>
          )}
        </>
      )}
    </div>
  );
}
