"use client";

/**
 * One day, one column per stylist, time running down.
 *
 * Every stylist keeps a column whether or not they are rostered, so the shape
 * of the screen does not change as you page through the week — a column that
 * moves under the cursor is how a busy front desk books the wrong person.
 * A stylist who is not working today is shaded and refuses clicks instead.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  closedBands,
  hourMarks,
  isOnDate,
  layoutColumn,
  minutesOfDay,
  rowFromOffset,
  spanGeometry,
  quarterMarks,
  freeGaps,
  timeOfRow,
  rowCount,
  HOUR_HEIGHT_PX,
  OVERBOOK_GUTTER_PX,
  SLOT_MINUTES,
  type DiaryWindow,
  type PlacedBlock,
} from "@/lib/calendar-layout";
import { NEW_BOOKING, toneFor, type ServiceTone } from "@/lib/service-colours";
import { DepositBadge, depositWords } from "@/components/calendar/deposit-badge";
import type { PaymentSummary } from "@/lib/deposits/summary";
import { FaceImage, useTeamFace } from "@/components/team-face";
import { FORMER_STYLIST_COLOUR, stylistInitials } from "@/lib/stylist-colours";
import { useT } from "@/components/providers/language-provider";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { minutesTime, type Clock, type Translate } from "@/lib/i18n";
import { blocksTechnician, isTechnicians } from "@/lib/technician-match";

export interface CalendarAppointment {
  id: string;
  bookingNumber: number | null;
  serviceText: string;
  durationMinutes: number;
  stylistName: string;
  /** Her permanent id (src/lib/technicians.ts); her name is stylistName. */
  technicianId?: string | null;
  startsAt: string;
  endsAt: string;
  status: string;
  source: string;
  patchTestRequired: boolean;
  amountMinor: number | null;
  clientType: string;
  notes: string | null;
  /** Photos the client sent when booking by message: ids for /api/chat-photos/[id]. */
  photos?: { id: string }[];
  /** Booked by the receptionist and not yet opened by whoever is looking. */
  unseen?: boolean;
  /** The confirmation text: when it went, or why it did not. */
  confirmationSentAt?: string | null;
  confirmationError?: string | null;
  /** A design quoted in the chat: its price, in pence, instead of the price list's. */
  quotedPriceMinor?: number | null;
  /** Deposits asked of the client, newest first (src/lib/deposits). */
  payments?: PaymentSummary[];
  lead: {
    id: string;
    name: string | null;
    firstName: string | null;
    lastName: string | null;
    phone: string | null;
    email: string | null;
    notes: string | null;
    /** Reached through another client's number (a child on a parent's phone). */
    contactLead?: { id: string; name: string | null; phone: string | null } | null;
    /** Set once the client was deleted: the booking stays, who they were does not. */
    anonymisedAt?: string | null;
  };
}

/** The line, and the pill on the clock, at the time it is now. */
// The --now token (globals.css): light enough for ink on its pill to clear 4.5:1.
const NOW_COLOUR = "var(--now)";

/**
 * A time inside the diary, on the reader's clock: "10:45", "2:15" or "14:15".
 * No am or pm: the hour labels beside it say which, and a salon's day leaves
 * no doubt.
 */
function shortTime(min: number, clock: Clock): string {
  return minutesTime(min, clock, false);
}

/** "45 min", "1 h", "1 h 30". */
function lengthLabel(min: number, t: Translate): string {
  if (min < 60) return t("grid.lenMin", { n: min });
  const h = Math.floor(min / 60);
  return min % 60 ? t("grid.lenHoursMin", { h, m: min % 60 }) : t("grid.lenHours", { h });
}

/** Who a booking is for, as the diary names them. */
export function clientLabel(lead: CalendarAppointment["lead"], t: Translate): string {
  if (lead.anonymisedAt) return t("grid.deletedClient");
  return lead.name ?? t("grid.client");
}

/**
 * Time nobody can be booked into, blocked or outside opening hours: one look
 * for both, so a closed morning and a stylist's lunch read the same.
 *
 * Drawn once, behind every column, rather than on each band: a pattern
 * starts from the corner of whatever it is drawn on, so a closed morning
 * striped column by column had its stripes break at every divider. Each
 * column paints itself white and leaves holes where it is unavailable
 * (`columnBackground`), so the one pattern shows through them all.
 */
const UNAVAILABLE_BG: React.CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(135deg, color-mix(in oklab, var(--muted-foreground) 14%, transparent) 0 6px, transparent 6px 12px)",
  backgroundColor: "color-mix(in oklab, var(--muted) 55%, var(--card))",
};

/**
 * A column's own background: card white, with see-through holes where it is
 * closed or blocked so the stripes behind the grid show there.
 */
export function columnBackground(spans: Array<{ topPct: number; heightPct: number }>): string {
  const holes = spans
    .map((b) => [Math.max(b.topPct, 0), Math.min(b.topPct + b.heightPct, 100)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const merged: Array<[number, number]> = [];
  for (const [a, b] of holes) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  if (merged.length === 0) return "var(--diary-lane)";
  const stops: string[] = [];
  let at = 0;
  for (const [a, b] of merged) {
    if (a > at) stops.push(`var(--diary-lane) ${at}% ${a}%`);
    stops.push(`transparent ${a}% ${b}%`);
    at = b;
  }
  if (at < 100) stops.push(`var(--diary-lane) ${at}% 100%`);
  return `linear-gradient(to bottom, ${stops.join(", ")})`;
}

/** A stretch of blocked time as the diary fetch returns it. */
export interface DiaryBlock {
  blockId: string;
  stylistName: string | null;
  label: string;
  allDay: boolean;
  repeat: "none" | "weekly";
  /** Salon date the stretch starts on. */
  date: string;
  start: string;
  end: string;
}

export interface CalendarStylist {
  /** Her permanent id, when she is on the team (src/lib/technicians.ts). */
  id?: string;
  name: string;
  worksToday: boolean;
  bookable: boolean;
  /**
   * No longer on the team, but has bookings this day. Shown so they are never
   * hidden: the desk moves them to someone else from here. Nothing new can be
   * booked into the column.
   */
  former?: boolean;
  /** Their badge colour, from `stylistColour` by team order. */
  colour?: string;
}

/** A stylist's photo, or without one their initials on their colour: who a column, or a tab, belongs to. */
export function StylistBadge({
  stylist,
  size = "md",
}: {
  stylist: CalendarStylist;
  size?: "sm" | "md";
}) {
  const photo = useTeamFace(stylist);
  const off = !stylist.worksToday && !stylist.former && "opacity-60";
  if (photo) {
    return <FaceImage photo={photo} px={size === "md" ? 28 : 20} className={cn("ring-2 ring-card", size === "md" ? "size-7" : "size-5", off)} />;
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-card",
        size === "md" ? "h-7 w-7 text-[11px]" : "h-5 w-5 text-[9px]",
        off
      )}
      style={{ background: stylist.former ? FORMER_STYLIST_COLOUR : (stylist.colour ?? FORMER_STYLIST_COLOUR) }}
    >
      {stylistInitials(stylist.name)}
    </span>
  );
}

/**
 * A strip above the first hour and below the last, so their labels, drawn
 * centred on the line, are not cut in half by the header and the bottom edge.
 * Carries the column edges so the dividers run unbroken.
 */
function EdgeStrip({ count }: { count: number }) {
  return (
    <div className="flex h-2.5" aria-hidden="true">
      <div className="w-14 shrink-0" />
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex-1 min-w-0 border-l-[6px] border-card" />
      ))}
    </div>
  );
}

interface DayGridProps {
  date: string;
  timeZone: string;
  stylists: CalendarStylist[];
  appointments: CalendarAppointment[];
  blocks: DiaryBlock[];
  /** Opening window in minutes past midnight, or null when shut. */
  open: { openMin: number; closeMin: number } | null;
  /** Minutes elapsed today, or null when the day shown is not today. */
  nowMinutes: number | null;
  /** The whole day is behind us. */
  isPastDay: boolean;
  /** Service name (lower-cased) to colour, built from the salon's list. */
  tones: Map<string, ServiceTone>;
  onPickSlot: (stylistName: string, time: string) => void;
  onOpenAppointment: (appointment: CalendarAppointment) => void;
  onOpenBlock: (block: DiaryBlock) => void;
  /** Taller on a phone, so a quarter-hour is about a fingertip high. */
  hourHeightPx?: number;
  /** The stylists' names above their columns. A phone leaves them out: its tabs say whose day it is. */
  showHeader?: boolean;
  /**
   * A booking was dragged to a stylist and time. Asks, never moves: the page
   * confirms before anything changes. Absent, bookings cannot be dragged.
   */
  onMoveAppointment?: (
    appointment: CalendarAppointment,
    stylistName: string,
    time: string
  ) => void;
  /** A swipe across the day: a day on (1) or back (-1). */
  onSwipeDay?: (step: 1 | -1) => void;
  /** The days before and after, lying beside this one to be swiped to. */
  prev?: DayPane | null;
  next?: DayPane | null;
}

/** One day's lanes, as the days beside the one showing are drawn. */
export interface DayPane {
  date: string;
  stylists: CalendarStylist[];
  appointments: CalendarAppointment[];
  blocks: DiaryBlock[];
  open: { openMin: number; closeMin: number } | null;
  nowMinutes: number | null;
  isPastDay: boolean;
}

/** A booking being dragged, and where on it the pointer took hold. */
interface Drag {
  appointment: CalendarAppointment;
  grabOffsetPx: number;
}

/** The tile shown where a press would book: half an hour, the usual shortest booking. */
const GHOST_MINUTES = 30;

/** Midnight to midnight. */
const FULL_DAY: DiaryWindow = { startMin: 0, endMin: 24 * 60 };

export function DayGrid({
  date,
  timeZone,
  stylists,
  appointments,
  blocks,
  open,
  nowMinutes,
  isPastDay,
  tones,
  onPickSlot,
  onOpenAppointment,
  onOpenBlock,
  onMoveAppointment,
  onSwipeDay,
  prev = null,
  next = null,
  hourHeightPx = HOUR_HEIGHT_PX,
  showHeader = true,
}: DayGridProps) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropAt, setDropAt] = useState<{ stylistName: string; row: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const names = useRef<HTMLDivElement>(null);

  // The whole day, midnight to midnight: a booking at any hour has a place,
  // with the time outside opening hours shaded rather than cut off.
  const win = FULL_DAY;
  const hours = 24;
  const hourPx = hourHeightPx;

  // Open at the time it is now, an hour of it above, wherever the day: the
  // diary is mostly looked at for what is next. Only when it first appears;
  // moving to another day keeps the hours being looked at.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const target = Math.max(0, minutesOfDay(new Date(), timeZone) - 60);
    // Measured from the hours themselves; the names stay stuck to the top, so
    // the hour goes just under them.
    const top = body.current
      ? body.current.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - (names.current?.offsetHeight ?? 0)
      : 0;
    el.scrollTop = top + (target / 60) * hourPx;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The days either side lie beside this one, off screen, and a swipe
  // drags the strip of them under a still clock: the lanes follow the finger
  // one for one, the next day sliding in with its own bookings, and on
  // letting go spring on to it (a third of the way, or a flick) or back.
  // A two-finger sideways swipe on a trackpad does the same. Only when the
  // day is not scrolling sideways itself (several team members on a narrow
  // screen), and only for a swipe that is mostly sideways.
  const content = useRef<HTMLDivElement>(null);
  const lane = useRef<HTMLDivElement>(null);
  const setSwipe = (x: number, animate: boolean) => {
    const c = content.current;
    if (!c) return;
    c.style.setProperty("--swipe-t", animate ? "transform 320ms cubic-bezier(0.22, 1, 0.36, 1)" : "none");
    c.style.setProperty("--swipe", `${x}px`);
    // The tile showing where a press would book has no place mid-swipe.
    if (x === 0) delete c.dataset.swiping;
    else c.dataset.swiping = "";
  };
  const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const settling = useRef(false);
  const settle = (dx: number, velocity: number) => {
    const width = lane.current?.clientWidth ?? 0;
    const step: 1 | -1 = dx < 0 ? 1 : -1;
    const go =
      Boolean(onSwipeDay) &&
      width > 0 &&
      Boolean(step === 1 ? next : prev) &&
      (Math.abs(dx) > width / 3 || (Math.abs(velocity) > 0.45 && Math.abs(dx) > 24));
    if (!go) {
      setSwipe(0, !reduceMotion());
      return;
    }
    if (reduceMotion()) {
      onSwipeDay!(step);
      return;
    }
    settling.current = true;
    setSwipe(step === 1 ? -width : width, true);
    window.setTimeout(() => {
      settling.current = false;
      onSwipeDay!(step);
    }, 320);
  };
  // The new day is where the next one was: back to the middle, unmoved.
  useLayoutEffect(() => {
    setSwipe(0, false);
  }, [date]);
  const sideways = () => {
    const el = scroller.current;
    return !el || el.scrollWidth > el.clientWidth + 1;
  };
  // Held back past the last day there is to show.
  const resisted = (dx: number) => ((dx < 0 && !next) || (dx > 0 && !prev) ? dx * 0.25 : dx);
  const swipe = useRef<{ x: number; y: number; dx: number; on: boolean; lastX: number; lastT: number; v: number } | null>(null);
  const wheel = useRef<{ x: number; timer: number | null; quietUntil: number }>({ x: 0, timer: null, quietUntil: 0 });
  const swipeHandlers = onSwipeDay
    ? {
        onTouchStart: (e: React.TouchEvent) => {
          if (e.touches.length !== 1 || settling.current || sideways()) return;
          const t0 = e.touches[0];
          swipe.current = { x: t0.clientX, y: t0.clientY, dx: 0, on: false, lastX: t0.clientX, lastT: e.timeStamp, v: 0 };
        },
        onTouchMove: (e: React.TouchEvent) => {
          const g = swipe.current;
          if (!g) return;
          const x = e.touches[0].clientX;
          const dx = x - g.x;
          const dy = e.touches[0].clientY - g.y;
          if (!g.on) {
            if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
              swipe.current = null;
              return;
            }
            if (Math.abs(dx) < 10) return;
            g.on = true;
          }
          const dt = e.timeStamp - g.lastT;
          if (dt > 0) g.v = (x - g.lastX) / dt;
          g.lastX = x;
          g.lastT = e.timeStamp;
          g.dx = dx;
          setSwipe(resisted(dx), false);
        },
        onTouchEnd: () => {
          const g = swipe.current;
          swipe.current = null;
          if (g?.on) settle(g.dx, g.v);
        },
        onTouchCancel: () => {
          swipe.current = null;
          setSwipe(0, !reduceMotion());
        },
        onWheel: (e: React.WheelEvent) => {
          const w = wheel.current;
          if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || settling.current || e.timeStamp < w.quietUntil || sideways()) return;
          w.x -= e.deltaX;
          setSwipe(resisted(w.x), false);
          if (w.timer !== null) window.clearTimeout(w.timer);
          w.timer = window.setTimeout(() => {
            const dx = w.x;
            w.x = 0;
            w.timer = null;
            // The trackpad's own glide keeps sending after the fingers lift.
            w.quietUntil = performance.now() + 600;
            settle(dx, 0);
          }, 120);
        },
      }
    : {};
  const { clock } = useT();
  const marks = hourMarks(win);
  const lines = quarterMarks(win);
  const shaded = closedBands(open, win);
  const nowShown = nowMinutes !== null && nowMinutes >= win.startMin && nowMinutes <= win.endMin;
  /** A clock label the now pill would sit on top of. */
  const nearNow = (min: number) => nowShown && Math.abs(min - nowMinutes!) < 14;
  // Nobody to book all day: closed, or everyone off. Said once, across the grid.
  const nobodyToday = stylists.length > 0 && (!open || stylists.every((s) => !s.worksToday));

  return (
    <div
      ref={scroller}
      {...swipeHandlers}
      className="flex-1 min-w-0 min-h-0 overflow-auto overscroll-x-contain rounded-xl border border-border bg-card shadow-surface"
    >
      {/* min-width keeps columns readable; the container scrolls rather than
          letting four stylists squeeze into thumbnails on a laptop. One
          column (a phone) needs no such help. */}
      <div
        ref={content}
        className={stylists.length > 1 ? "min-w-[560px]" : undefined}
        style={{ "--swipe": "0px", "--swipe-t": "none" } as React.CSSProperties}
      >
        {showHeader && (
          <div ref={names} className="flex sticky top-0 z-20 bg-card border-b border-border">
            <div className="w-14 shrink-0" />
            <div className="relative min-w-0 flex-1 overflow-x-clip">
              <div className="flex" style={TRACK}>
                {stylists.map((s) => (
                  <StylistName key={s.name} stylist={s} />
                ))}
              </div>
              {[prev, next].map(
                (p, k) =>
                  p && (
                    <div
                      key={p.date}
                      aria-hidden="true"
                      inert
                      className={cn("absolute inset-y-0 flex w-full", k === 0 ? "right-full" : "left-full")}
                      style={TRACK}
                    >
                      {p.stylists.map((s) => (
                        <StylistName key={s.name} stylist={s} />
                      ))}
                    </div>
                  )
              )}
            </div>
          </div>
        )}

        <EdgeStrip count={stylists.length} />
        <div
          ref={body}
          className="flex relative"
          style={{ height: `${hours * hourPx}px` }}
        >
          {/* The clock: every time at one small size, the hours a little
              heavier and darker than the half hours between them. The pill
              for now covers whichever label it would sit on. */}
          <div className="w-14 shrink-0 relative bg-card">
            {marks.map((m) => (
              <div
                key={m.hour}
                className={cn(
                  "absolute inset-x-0 pl-1 pr-2.5 -translate-y-1/2 text-right text-xs font-semibold leading-none tabular-nums text-foreground",
                  nearNow(m.hour * 60) && "invisible"
                )}
                style={{ top: `${m.topPct}%` }}
              >
                {/* "14:00" on the 24-hour clock, "2pm" on the 12-hour. */}
                {clock === "24h" ? `${m.hour}:00` : m.label}
              </div>
            ))}
            {lines
              .filter((l) => l.half)
              .map((l) => (
                <div
                  key={l.minutes}
                  className={cn(
                    "absolute inset-x-0 pr-2.5 -translate-y-1/2 text-right text-xs font-medium leading-none tabular-nums text-muted-foreground",
                    nearNow(l.minutes) && "invisible"
                  )}
                  style={{ top: `${l.topPct}%` }}
                >
                  {shortTime(l.minutes, clock)}
                </div>
              ))}
            {nowShown && (
              <div
                aria-hidden="true"
                className="absolute right-1 z-10 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums text-tea-green-100"
                style={{ top: `${minutePct(nowMinutes!, win)}%`, background: NOW_COLOUR }}
              >
                {shortTime(nowMinutes!, clock)}
              </div>
            )}
          </div>

          {/* The lanes: this day, with the days either side lying off
              screen beside it, all moved together by a swipe under the
              clock, which stays where it is. */}
          <div ref={lane} className="relative min-w-0 flex-1 overflow-x-clip">
            <div className="relative flex h-full" style={{ ...TRACK, ...UNAVAILABLE_BG }}>
              {stylists.map((s) => (
                <StylistColumn
                  key={s.name}
                  stylist={s}
                  dayOffLabel={!nobodyToday}
                  timeZone={timeZone}
                  win={win}
                  open={open}
                  shaded={shaded}
                  lines={lines}
                  nowMinutes={nowMinutes}
                  isPastDay={isPastDay}
                  tones={tones}
                  appointments={appointments.filter(
                    (a) =>
                      isTechnicians(a, s) &&
                      // The fetch is bounded to this day, but a block is placed by
                      // its time of day alone — so anything that slipped through
                      // would be drawn here at the right hour on the wrong date.
                      isOnDate(new Date(a.startsAt), date, timeZone)
                  )}
                  blocks={blocks.filter((b) => blocksTechnician(b, s))}
                  date={date}
                  onPickSlot={onPickSlot}
                  onOpenAppointment={onOpenAppointment}
                  onOpenBlock={onOpenBlock}
                  drag={onMoveAppointment ? drag : null}
                  dropRow={dropAt?.stylistName === s.name ? dropAt.row : null}
                  onDragStart={onMoveAppointment ? setDrag : undefined}
                  onDragHover={(row) =>
                    setDropAt(row === null ? null : { stylistName: s.name, row })
                  }
                  onDrop={(row) => {
                    if (drag && onMoveAppointment) {
                      onMoveAppointment(drag.appointment, s.name, timeOfRow(row, win));
                    }
                    setDrag(null);
                    setDropAt(null);
                  }}
                  onDragEnd={() => {
                    setDrag(null);
                    setDropAt(null);
                  }}
                />
              ))}
              {/* A day with nobody to book says so, rather than looking like an
                  empty, open day until a click is refused. */}
              {nobodyToday && <NobodyIn open={open} />}
            </div>
            {[prev, next].map(
              (p, k) =>
                p && (
                  <div
                    key={p.date}
                    aria-hidden="true"
                    inert
                    className={cn("absolute inset-y-0 flex w-full", k === 0 ? "right-full" : "left-full")}
                    style={{ ...TRACK, ...UNAVAILABLE_BG }}
                  >
                    <NeighbourDay pane={p} timeZone={timeZone} win={win} lines={lines} tones={tones} />
                  </div>
                )
            )}
          </div>
        </div>
        <EdgeStrip count={stylists.length} />
      </div>
    </div>
  );
}

/** Both lanes' strips (names and days) move by the same swipe. */
const TRACK: React.CSSProperties = { transform: "translateX(var(--swipe))", transition: "var(--swipe-t)" };

/** A team member's name over their lane, and why it cannot be booked if it cannot. */
function StylistName({ stylist: s }: { stylist: CalendarStylist }) {
  const { t } = useT();
  return (
    <div className="flex-1 min-w-0 px-2 py-2 border-l-[6px] border-card flex items-center justify-center gap-2">
      <StylistBadge stylist={s} />
      <div className="min-w-0 text-left">
        <div className="text-sm font-semibold leading-tight truncate">{s.name}</div>
        <div
          className={cn(
            "text-[11px] leading-tight truncate",
            s.former ? "font-medium text-papaya-whip-100" : "text-muted-foreground"
          )}
        >
          {s.former ? t("grid.notOnTeam") : !s.bookable ? t("grid.noCalendar") : s.worksToday ? null : t("grid.notIn")}
        </div>
      </div>
    </div>
  );
}

function NobodyIn({ open }: { open: { openMin: number; closeMin: number } | null }) {
  const { t } = useT();
  return (
    <div className="pointer-events-none absolute inset-x-0 top-8 z-20 flex justify-center px-4">
      <span className="rounded-full bg-card px-4 py-2 text-center text-sm font-semibold shadow-raised ring-1 ring-border">
        {!open ? t("grid.closedDay") : t("grid.nobodyIn")}
      </span>
    </div>
  );
}

/** A day beside the one showing, drawn as it will be, to be swiped to; nothing in it can be pressed. */
function NeighbourDay({
  pane: p,
  timeZone,
  win,
  lines,
  tones,
}: {
  pane: DayPane;
  timeZone: string;
  win: DiaryWindow;
  lines: Array<{ minutes: number; topPct: number; major: boolean; half: boolean }>;
  tones: Map<string, ServiceTone>;
}) {
  const shaded = closedBands(p.open, win);
  const nobody = p.stylists.length > 0 && (!p.open || p.stylists.every((s) => !s.worksToday));
  const none = () => {};
  return (
    <>
      {p.stylists.map((s) => (
        <StylistColumn
          key={s.name}
          stylist={s}
          dayOffLabel={!nobody}
          timeZone={timeZone}
          win={win}
          open={p.open}
          shaded={shaded}
          lines={lines}
          nowMinutes={p.nowMinutes}
          isPastDay={p.isPastDay}
          tones={tones}
          appointments={p.appointments.filter((a) => isTechnicians(a, s) && isOnDate(new Date(a.startsAt), p.date, timeZone))}
          blocks={p.blocks.filter((b) => blocksTechnician(b, s))}
          date={p.date}
          onPickSlot={none}
          onOpenAppointment={none}
          onOpenBlock={none}
          drag={null}
          dropRow={null}
          onDragHover={none}
          onDrop={none}
          onDragEnd={none}
        />
      ))}
      {nobody && <NobodyIn open={p.open} />}
    </>
  );
}

/** Where a time of day sits down the grid, as a percentage. */
function minutePct(min: number, win: DiaryWindow): number {
  return ((min - win.startMin) / (win.endMin - win.startMin)) * 100;
}

function StylistColumn({
  stylist,
  timeZone,
  win,
  open,
  shaded,
  lines,
  nowMinutes,
  isPastDay,
  tones,
  appointments,
  blocks,
  date,
  onPickSlot,
  onOpenAppointment,
  onOpenBlock,
  drag,
  dropRow,
  onDragStart,
  onDragHover,
  onDrop,
  onDragEnd,
  dayOffLabel = true,
}: {
  stylist: CalendarStylist;
  /** "Day off" in the lane; not when the whole day already says nobody is in. */
  dayOffLabel?: boolean;
  timeZone: string;
  win: DiaryWindow;
  open: { openMin: number; closeMin: number } | null;
  shaded: Array<{ topPct: number; heightPct: number }>;
  lines: Array<{ minutes: number; topPct: number; major: boolean; half: boolean }>;
  nowMinutes: number | null;
  isPastDay: boolean;
  tones: Map<string, ServiceTone>;
  appointments: CalendarAppointment[];
  blocks: DiaryBlock[];
  date: string;
  onPickSlot: (stylistName: string, time: string) => void;
  onOpenAppointment: (appointment: CalendarAppointment) => void;
  onOpenBlock: (block: DiaryBlock) => void;
  drag: Drag | null;
  /** Where a dragged booking would land in this column, if over it. */
  dropRow: number | null;
  onDragStart?: (drag: Drag) => void;
  onDragHover: (row: number | null) => void;
  onDrop: (row: number) => void;
  onDragEnd: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { t, clock } = useT();
  const { notify } = useDialogs();
  const bookable = stylist.worksToday && stylist.bookable && !isPastDay;

  // How much of the column has already been and gone. Booking into it would
  // be accepted by the database and rejected by physics.
  const elapsedPct =
    nowMinutes === null
      ? isPastDay
        ? 100
        : 0
      : Math.min(
          Math.max(((nowMinutes - win.startMin) / (win.endMin - win.startMin)) * 100, 0),
          100
        );

  const blockSpans = blocks.flatMap((b) => {
    const g = spanGeometry(new Date(b.start), new Date(b.end), date, timeZone, win);
    return g ? [{ block: b, ...g }] : [];
  });

  // A cancelled booking no longer holds its time: it is drawn as a slip in
  // the strip down the lane's edge (still there to open and book again),
  // and the lane beside it books like any free time.
  const placed: PlacedBlock<CalendarAppointment>[] = layoutColumn(
    appointments.filter((a) => a.status !== "cancelled"),
    (a) => ({ startsAt: new Date(a.startsAt), endsAt: new Date(a.endsAt) }),
    timeZone,
    win
  );

  // Room for another booking: every stretch of half an hour or more, from
  // now (or opening) to closing, around the bookings and blocked time. Read
  // off what is drawn, so a note never sits over a block beside it. Hidden
  // while a booking is being dragged, which has its own outline.
  const toMin = (pct: number) => Math.round(win.startMin + (pct / 100) * (win.endMin - win.startMin));
  const gaps =
    bookable && open && !drag
      ? freeGaps(
          [
            ...placed.map((b): [number, number] => [toMin(b.topPct), toMin(b.topPct + b.heightPct)]),
            ...blockSpans.map((g): [number, number] => [toMin(g.topPct), toMin(g.topPct + g.heightPct)]),
          ],
          Math.max(
            open.openMin,
            win.startMin,
            nowMinutes === null ? 0 : Math.ceil(nowMinutes / SLOT_MINUTES) * SLOT_MINUTES
          ),
          Math.min(open.closeMin, win.endMin)
        )
      : [];

  /**
   * The quarter-hour row the dragged booking's top edge is over, snapped to
   * the nearest, or null where it may not go (the past, a day off).
   */
  const dropRowAt = (clientY: number): number | null => {
    const el = ref.current;
    if (!el || !drag || !bookable) return null;
    const box = el.getBoundingClientRect();
    const top = clientY - drag.grabOffsetPx - box.top;
    const row = Math.min(Math.max(Math.round((top / box.height) * rowCount(win)), 0), rowCount(win) - 1);
    if (nowMinutes !== null && win.startMin + row * SLOT_MINUTES < nowMinutes) return null;
    return row;
  };

  /**
   * A click on empty time: open a booking there, or say why not. Refusals
   * used to be silent, so a click on this morning simply did nothing and
   * looked broken.
   */
  const pick = (clientY: number) => {
    const el = ref.current;
    if (!el) return;
    if (!bookable) {
      notify(
        isPastDay
          ? t("grid.refusePastDay")
          : stylist.former
            ? t("grid.refuseFormer", { name: stylist.name })
            : !stylist.bookable
              ? t("grid.refuseNoCalendar", { name: stylist.name })
              : t("grid.refuseNotIn", { name: stylist.name }),
        "info"
      );
      return;
    }
    const box = el.getBoundingClientRect();
    const row = rowFromOffset((clientY - box.top) / box.height, win);

    // Refuse a time that has already passed. The phone path enforces a lead
    // time through `earliestBookableStart`; the desk had no equivalent, so a
    // click on this morning would happily book into it.
    if (nowMinutes !== null && win.startMin + row * SLOT_MINUTES < nowMinutes) {
      notify(t("grid.refusePast"), "info");
      return;
    }

    onPickSlot(stylist.name, timeOfRow(row, win));
  };

  // Where a booking would go, shown under the finger as it presses (and under
  // a mouse as it hovers): a dashed tile with its time, before anything opens.
  // Only on free time that can be booked; never over a booking or a block.
  const [ghost, setGhost] = useState<number | null>(null);
  const ghostAt = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || !bookable || drag || (e.target as HTMLElement).closest("button")) return null;
    const box = el.getBoundingClientRect();
    const row = rowFromOffset((e.clientY - box.top) / box.height, win);
    const min = win.startMin + row * SLOT_MINUTES;
    return nowMinutes !== null && min < nowMinutes ? null : row;
  };

  return (
    <div
      ref={ref}
      onClick={(e) => pick(e.clientY)}
      onPointerDown={(e) => setGhost(ghostAt(e))}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse") return;
        const row = ghostAt(e);
        if (row !== ghost) setGhost(row);
      }}
      onPointerUp={(e) => e.pointerType !== "mouse" && setGhost(null)}
      onPointerCancel={() => setGhost(null)}
      onPointerLeave={() => setGhost(null)}
      onDragOver={(e) => {
        const row = dropRowAt(e.clientY);
        if (row === null) return onDragHover(null);
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (row !== dropRow) onDragHover(row);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onDragHover(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const row = dropRowAt(e.clientY);
        if (row !== null) onDrop(row);
        else onDragEnd();
      }}
      className={cn(
        "flex-1 min-w-0 relative border-l-[6px] border-card",
        bookable ? "cursor-copy" : "cursor-not-allowed"
      )}
      // Closed hours look like blocked time: either way, nobody can be
      // booked then. Both are holes onto the stripes behind the grid.
      style={{ background: stylist.worksToday ? columnBackground([...shaded, ...blockSpans]) : "transparent" }}
    >

      {/* A day off is hatched like closed time (the stripes behind the grid)
          and says so in the lane, not only in small type under the name. */}
      {dayOffLabel && !stylist.worksToday && !stylist.former && (
        // Pinned under the sticky lane headers as the day scrolls.
        <span className="pointer-events-none sticky top-16 z-[6] mx-auto mt-3 block w-fit max-w-[90%] truncate rounded-full bg-card px-2.5 py-1 text-xs font-semibold text-muted-foreground ring-1 ring-border">
          {t("grid.dayOff")}
        </span>
      )}

      {/* The overbook strip. Faintly marked so it reads as somewhere you may
          click, rather than as dead space beside a full column. */}
      {bookable && placed.length > 0 && (
        <div
          className="absolute inset-y-0 right-0 border-l border-dashed border-border/60 bg-accent/10 pointer-events-none"
          style={{ width: `${OVERBOOK_GUTTER_PX}px` }}
          aria-hidden="true"
        />
      )}

      {elapsedPct > 0 && (
        <div
          className="absolute inset-x-0 top-0 bg-muted/30 pointer-events-none"
          style={{ height: `${elapsedPct}%` }}
        />
      )}

      {lines.map((l) => (
        <div
          key={l.minutes}
          className={cn(
            "absolute inset-x-0 border-t pointer-events-none",
            // Every quarter-hour visible, the hour plainest, the quarter
            // past and to only just there: enough to aim a click at without
            // ruling the day into a ledger.
            l.major
              ? "border-tea-green-500"
              : l.half
                ? "border-tea-green-600"
                : "border-tea-green-700/55"
          )}
          style={{ top: `${l.topPct}%` }}
        />
      ))}

      {nowMinutes !== null && nowMinutes >= win.startMin && nowMinutes <= win.endMin && (
        <div
          aria-hidden="true"
          className="absolute inset-x-0 z-[5] border-t-2 pointer-events-none"
          style={{ top: `${minutePct(nowMinutes, win)}%`, borderColor: NOW_COLOUR }}
        />
      )}

      {ghost !== null && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-1.5 z-[4] flex items-start [[data-swiping]_&]:hidden gap-1.5 overflow-hidden rounded-[12px] border-[1.5px] border-dashed border-tea-green-400 bg-tea-green-800/95 px-2.5 pt-1.5 text-[13px] font-bold tabular-nums text-tea-green-100 animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none"
          style={{
            top: `${minutePct(win.startMin + ghost * SLOT_MINUTES, win)}%`,
            height: `${(Math.min(GHOST_MINUTES, win.endMin - (win.startMin + ghost * SLOT_MINUTES)) / (win.endMin - win.startMin)) * 100}%`,
          }}
        >
          <Plus className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />
          {shortTime(win.startMin + ghost * SLOT_MINUTES, clock)}
        </div>
      )}

      {/* Blocked time sits under the bookings, so a booking made into a
          block (the desk may) is still there to click. */}
      {blockSpans.map(({ block: b, ...g }) => {
        return (
          <button
            key={`${b.blockId}-${b.date}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenBlock(b);
            }}
            title={b.stylistName === null ? t("grid.everyone", { label: b.label }) : b.label}
            className="absolute inset-x-0 overflow-hidden border-y border-border/60 px-1.5 py-1 text-left text-[11px] leading-tight text-muted-foreground hover:text-foreground focus-visible:ring-2"
            style={{ top: `${g.topPct}%`, height: `${g.heightPct}%` }}
          >
            <span className="font-medium">{b.label}</span>
          </button>
        );
      })}

      {/* Free time, as words at the top of each gap and nothing more: a
          click there lands on the column, which books the time clicked. */}
      {gaps.map(([from, to]) => (
        <span
          key={from}
          className="pointer-events-none absolute left-0 max-w-full truncate whitespace-nowrap px-2 pt-1 text-[11.5px] font-medium leading-tight text-tea-green-200"
          style={{ top: `${minutePct(from, win)}%` }}
        >
          {t("grid.free", { len: lengthLabel(to - from, t) })}
        </span>
      ))}

      {drag && dropRow !== null && (
        <div
          className="absolute inset-x-1 z-10 rounded-md border-2 border-dashed border-foreground/70 bg-foreground/5 pointer-events-none"
          style={{
            top: `${(dropRow / rowCount(win)) * 100}%`,
            height: `${(drag.appointment.durationMinutes / (win.endMin - win.startMin)) * 100}%`,
          }}
          aria-hidden="true"
        >
          <span className="block px-1.5 py-0.5 text-[11px] font-medium">
            {timeOfRow(dropRow, win)}
          </span>
        </div>
      )}

      {appointments
        .filter((a) => a.status === "cancelled")
        .map((a) => {
          const g = spanGeometry(new Date(a.startsAt), new Date(a.endsAt), date, timeZone, win);
          if (!g) return null;
          const s0 = minutesOfDay(new Date(a.startsAt), timeZone);
          const e0 = minutesOfDay(new Date(a.endsAt), timeZone);
          const label = `${shortTime(s0, clock)}–${shortTime(e0, clock)}, ${clientLabel(a.lead, t)}, ${a.serviceText}, ${t("grid.cancelled")}`;
          // One line at its start time, on the right so a "free" note at the
          // left still reads. The strip across the lane is the container the
          // narrow-lane rule measures and lets clicks through; only the pill
          // takes them, so the cancelled time books like any free time.
          return (
            <div
              key={a.id}
              className="@container pointer-events-none absolute left-1 z-[6] flex justify-end"
              style={{ top: `calc(${g.topPct}% + 2px)`, right: `${OVERBOOK_GUTTER_PX + 2}px` }}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenAppointment(a);
                }}
                aria-label={label}
                title={label}
                className="pointer-events-auto flex h-[22px] min-w-0 max-w-full items-center gap-1 rounded-full border border-tea-green-600 bg-card px-2 text-[11px] font-medium leading-none text-muted-foreground hover:text-foreground focus-visible:ring-2"
              >
                <span className="shrink-0 tabular-nums">{shortTime(s0, clock)}</span>
                <span className="min-w-0 truncate line-through">{clientLabel(a.lead, t)}</span>
                {/* The word goes before the name on a narrow lane; the strike
                    and the name, its label and its sheet still say it. */}
                <span className="hidden shrink-0 @min-[10rem]:inline">· {t("grid.cancelled")}</span>
              </button>
            </div>
          );
        })}

      {placed.map((b) => {
        const a = b.item;
        const startMin = minutesOfDay(new Date(a.startsAt), timeZone);
        const endMin = minutesOfDay(new Date(a.endsAt), timeZone);
        const length = a.durationMinutes || endMin - startMin;
        // Half an hour has room for two lines: the time leads the name. Longer
        // bookings give the time a line of its own.
        const roomy = length > 30;
        // New from the receptionist: its own colour until it is opened.
        const tone = a.unseen ? NEW_BOOKING : toneFor(a.serviceText, tones);
        // Two bookings at once for one person (an overbook from the desk,
        // ordinary in a salon) share the column side by side, across its
        // whole width (the overbook strip gives way to them there), and look
        // like any other booking; each sizes its time to its own width.
        const shared = b.lanes > 1;
        const done = a.status === "completed";
        const noShow = a.status === "no_show";
        const statusWord = done ? t("grid.done") : noShow ? t("grid.noShow") : null;
        const statusChip = statusWord && (
          <span
            className={cn(
              "mt-0.5 inline-flex w-fit max-w-full shrink-0 items-center gap-0.5 truncate rounded-full px-1.5 py-px text-[10.5px] font-bold",
              noShow ? "bg-red-50 text-red-800" : "bg-tea-green-700 text-tea-green-100"
            )}
          >
            {done && <Check className="h-3 w-3 shrink-0" strokeWidth={3} aria-hidden="true" />}
            {/* A half-width booking keeps the tick; the word is in its name. */}
            <span className={cn(done && "@max-[4.5rem]:sr-only")}>{statusWord}</span>
          </span>
        );
        // Only a booking still to come can be moved; judged by the same
        // "now" the grid greys the past with.
        const draggable =
          Boolean(onDragStart) &&
          stylist.bookable &&
          a.status === "booked" &&
          !isPastDay &&
          (nowMinutes === null ||
            minutesOfDay(new Date(a.startsAt), timeZone) > nowMinutes);
        return (
          <button
            key={a.id}
            type="button"
            draggable={draggable}
            onDragStart={(e) => {
              if (!onDragStart) return;
              e.dataTransfer.effectAllowed = "move";
              // Firefox will not start a drag without some data.
              e.dataTransfer.setData("text/plain", a.id);
              onDragStart({
                appointment: a,
                grabOffsetPx: e.clientY - e.currentTarget.getBoundingClientRect().top,
              });
            }}
            onDragEnd={onDragEnd}
            onClick={(e) => {
              e.stopPropagation();
              onOpenAppointment(a);
            }}
            title={`${a.unseen ? t("grid.newBooking") : ""}${shortTime(startMin, clock)}–${shortTime(endMin, clock)} ${clientLabel(a.lead, t)} — ${a.serviceText}`}
            aria-label={[
              `${shortTime(startMin, clock)}–${shortTime(endMin, clock)}`,
              clientLabel(a.lead, t),
              a.serviceText,
              stylist.name,
              a.unseen ? t("grid.new") : null,
              statusWord,
              depositWords(a.payments, t)?.text,
            ]
              .filter(Boolean)
              .join(", ")}
            className={cn(
              shared && "px-1.5",
              // Content from the top, where the booking starts: a button
              // centres it otherwise, putting a long booking's time halfway down.
              // Lines keep their height and the card clips at the bottom, rather
              // than squeezing a chip on top of the line above it.
              "@container absolute flex flex-col justify-start rounded-[12px] border-[1.5px] px-2 py-1.5 text-left overflow-hidden text-foreground [&>*]:shrink-0",
              "text-[12px] leading-tight shadow-[0_1px_2px_0_rgb(45_51_26/0.06),0_4px_10px_-4px_rgb(45_51_26/0.10)] transition-shadow hover:shadow-[0_2px_4px_0_rgb(45_51_26/0.08),0_10px_20px_-8px_rgb(45_51_26/0.18)] focus-visible:ring-2",
              // Colour carries the service, so status has its own channel:
              // a word on the booking, and a quieter fill for one that is done
              // (never opacity, which took its text below 4.5:1).
              noShow && "border-dashed",
              b.clippedStart && "rounded-t-none",
              b.clippedEnd && "rounded-b-none",
              a.unseen && "border-2"
            )}
            style={{
              background: done ? "var(--secondary)" : tone.fill,
              borderColor: tone.border,
              top: `${b.topPct}%`,
              height: `${b.heightPct}%`,
              // Every block sits inside the column minus the overbook strip,
              // so there is always bare column left to click on.
              left: shared
                ? `calc(100% * ${b.lane / b.lanes} + 2px)`
                : "2px",
              width: shared
                ? `calc(100% / ${b.lanes} - 4px)`
                : `calc(100% - ${OVERBOOK_GUTTER_PX}px - 4px)`,
              // Above the now line, which shows only in the gaps.
              zIndex: 6 + b.lane,
            }}
          >
            {/* The start time is the headline, the largest thing on the
                booking, so the day can be read from a step back; the end
                time sits small beside it. Half-hour and quarter-hour
                bookings put it before the name, a little smaller. */}
            {roomy && (
              <span className="flex flex-wrap items-baseline gap-x-1.5 min-w-0">
                {/* Smaller on a narrow (shared) booking, never cut mid-number. */}
                <span className="shrink-0 text-[20px] font-extrabold leading-[1.1] tracking-[-0.01em] tabular-nums text-tea-green-100 @max-[6rem]:text-[16px] @max-[3.5rem]:text-[13px]">
                  {shortTime(startMin, clock)}
                </span>
                {/* Dropped, not cut mid-number, when the booking is too narrow. */}
                <span className="whitespace-nowrap text-[12.5px] font-semibold tabular-nums text-foreground/80 @max-[8.75rem]:hidden">
                  – {shortTime(endMin, clock)}
                </span>
              </span>
            )}
            <span className={cn("flex items-baseline gap-1.5 font-semibold min-w-0 text-[13px]", roomy && "mt-0.5")}>
              {!roomy && (
                <span
                  className={cn(
                    "shrink-0 font-extrabold leading-[1.1] tracking-[-0.01em] tabular-nums text-tea-green-100",
                    length <= 15 ? "text-[15px]" : "text-[17px]"
                  )}
                >
                  {shortTime(startMin, clock)}
                </span>
              )}
              {a.unseen && (
                <span
                  className="shrink-0 rounded px-1 text-[9px] font-bold uppercase tracking-wide text-white"
                  style={{ background: NEW_BOOKING.chip }}
                >
                  {t("grid.new")}
                </span>
              )}
              <span className="truncate">{clientLabel(a.lead, t)}</span>
            </span>
            {length > 15 && <span className="block truncate text-foreground/80">{a.serviceText}</span>}
            {statusChip}
            {a.status === "booked" && <DepositBadge payments={a.payments} className="mt-0.5" />}
            {a.patchTestRequired && (
              <span className="block truncate font-medium text-papaya-whip-100">{t("grid.patchTest")}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
